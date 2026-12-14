from __future__ import annotations

import asyncio
import ipaddress
import socket
import time
from collections import OrderedDict, deque
from urllib.parse import urlparse


def _is_blocked_ip(addr: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    ):
        return True
    if isinstance(addr, ipaddress.IPv4Address):
        # Carrier-grade NAT 100.64.0.0/10 & AWS/cloud metadata 169.254.0.0/16
        cgnat = ipaddress.IPv4Network("100.64.0.0/10")
        if addr in cgnat:
            return True
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
        return _is_blocked_ip(addr.ipv4_mapped)
    return False


async def validate_host_public(host: str, port: int = 80, allow_private: bool = False) -> None:
    clean_host = host.strip().strip("[]").lower()
    if not clean_host:
        raise ValueError("Target hostname is missing")
    if allow_private:
        return

    if clean_host in {"localhost", "metadata.google.internal", "metadata"} or clean_host.endswith(
        (".local", ".internal", ".localhost")
    ):
        raise ValueError(f"Blocked internal hostname: {clean_host}")

    try:
        literal = ipaddress.ip_address(clean_host)
    except ValueError:
        literal = None

    if literal is not None:
        if _is_blocked_ip(literal):
            raise ValueError(f"Blocked non-public IP address: {clean_host}")
        return

    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(
            clean_host,
            port,
            family=socket.AF_UNSPEC,
            type=socket.SOCK_STREAM,
        )
    except socket.gaierror as exc:
        raise ValueError(f"DNS resolution failed for {clean_host}: {exc}") from exc

    if not infos:
        raise ValueError(f"No DNS records found for {clean_host}")

    for info in infos:
        sockaddr = info[4]
        raw_ip = sockaddr[0]
        # Strip IPv6 zone id if present
        raw_ip = raw_ip.split("%", 1)[0]
        try:
            resolved = ipaddress.ip_address(raw_ip)
        except ValueError:
            continue
        if _is_blocked_ip(resolved):
            raise ValueError(f"Blocked resolved private/internal IP ({raw_ip}) for {clean_host}")


async def validate_outbound_url(url: str, allow_private: bool = False) -> str:
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("Only http:// and https:// URLs are permitted")
    if not parsed.hostname:
        raise ValueError("URL must contain a valid hostname")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    await validate_host_public(parsed.hostname, port=port, allow_private=allow_private)
    return cleaned


def validate_discord_webhook_url(url: str) -> str:
    cleaned = url.strip()
    if not cleaned:
        return ""
    parsed = urlparse(cleaned)
    if parsed.scheme != "https" or parsed.hostname not in {
        "discord.com",
        "ptb.discord.com",
        "canary.discord.com",
        "discordapp.com",
    }:
        raise ValueError("Discord webhook URL must be an https://discord.com/api/webhooks/... URL")
    if not parsed.path.startswith("/api/webhooks/"):
        raise ValueError("Discord webhook URL must point to /api/webhooks/...")
    return cleaned


class BoundedRateLimiter:
    """Memory-bounded sliding-window rate limiter using LRU buckets."""

    def __init__(self, max_buckets: int = 5000) -> None:
        self._max_buckets = max_buckets
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def check(self, key: str, limit: int, window_sec: float = 60.0) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_sec

        bucket = self._buckets.get(key)
        if bucket is None:
            bucket = deque()
            self._buckets[key] = bucket
            while len(self._buckets) > self._max_buckets:
                self._buckets.popitem(last=False)
        else:
            self._buckets.move_to_end(key)

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= limit:
            retry_after = max(1, int(window_sec - (now - bucket[0])) + 1)
            return False, retry_after

        bucket.append(now)
        return True, 0
