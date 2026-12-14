from __future__ import annotations

import asyncio
import base64
import contextlib
import re
import struct
import socket
from typing import TYPE_CHECKING
from urllib.parse import urlparse

from .security import validate_host_public

if TYPE_CHECKING:
    from .pool import AuthPrincipal, ProxyPoolManager

_HTTP_TOKEN_RE = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")


def _has_control_chars(value: str) -> bool:
    return any(ord(ch) < 32 or ord(ch) == 127 for ch in value)


def _is_safe_target_host(host: str) -> bool:
    if not host or len(host) > 253:
        return False
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in host):
        return False
    return True


async def _pipe_streams(
    reader: asyncio.StreamReader,
    writer: asyncio.StreamWriter,
    idle_timeout_sec: float = 60.0,
) -> None:
    try:
        while True:
            chunk = await asyncio.wait_for(reader.read(16384), timeout=idle_timeout_sec)
            if not chunk:
                break
            writer.write(chunk)
            await writer.drain()
    except (asyncio.TimeoutError, ConnectionResetError, BrokenPipeError, asyncio.CancelledError, OSError):
        pass
    finally:
        with contextlib.suppress(Exception):
            writer.write_eof()


async def _open_upstream_tunnel(
    *,
    protocol: str,
    proxy_host: str,
    proxy_port: int,
    proxy_username: str | None,
    proxy_password: str | None,
    target_host: str,
    target_port: int,
    timeout_sec: float,
) -> tuple[asyncio.StreamReader, asyncio.StreamWriter]:
    if not _is_safe_target_host(target_host) or not (1 <= target_port <= 65535):
        raise ValueError("Invalid tunnel target host or port")
    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(proxy_host, proxy_port),
        timeout=timeout_sec,
    )
    try:
        if protocol == "socks5":
            methods = b"\x00\x02" if (proxy_username and proxy_password) else b"\x00"
            writer.write(bytes([0x05, len(methods)]) + methods)
            await writer.drain()
            greeting = await asyncio.wait_for(reader.readexactly(2), timeout=timeout_sec)
            if greeting[0] != 0x05 or greeting[1] == 0xFF:
                raise ConnectionError("SOCKS5 authentication method rejected")
            if greeting[1] == 0x02:
                u_bytes = (proxy_username or "").encode("utf-8")
                p_bytes = (proxy_password or "").encode("utf-8")
                writer.write(
                    bytes([0x01, len(u_bytes)]) + u_bytes + bytes([len(p_bytes)]) + p_bytes
                )
                await writer.drain()
                auth_resp = await asyncio.wait_for(reader.readexactly(2), timeout=timeout_sec)
                if auth_resp[1] != 0x00:
                    raise ConnectionError("SOCKS5 upstream credentials rejected")

            host_bytes = target_host.encode("utf-8")
            req = (
                bytes([0x05, 0x01, 0x00, 0x03, len(host_bytes)])
                + host_bytes
                + struct.pack("!H", target_port)
            )
            writer.write(req)
            await writer.drain()
            head = await asyncio.wait_for(reader.readexactly(4), timeout=timeout_sec)
            if head[1] != 0x00:
                raise ConnectionError(f"SOCKS5 connect error {head[1]}")
            atyp = head[3]
            if atyp == 0x01:
                await asyncio.wait_for(reader.readexactly(6), timeout=timeout_sec)
            elif atyp == 0x03:
                dlen = (await asyncio.wait_for(reader.readexactly(1), timeout=timeout_sec))[0]
                await asyncio.wait_for(reader.readexactly(dlen + 2), timeout=timeout_sec)
            elif atyp == 0x04:
                await asyncio.wait_for(reader.readexactly(18), timeout=timeout_sec)
            return reader, writer

        if protocol == "socks4":
            try:
                ip_bytes = socket.inet_aton(target_host)
                domain_tail = b""
            except OSError:
                # SOCKS4a domain resolution
                ip_bytes = b"\x00\x00\x00\x01"
                domain_tail = target_host.encode("utf-8") + b"\x00"
            req = (
                b"\x04\x01"
                + struct.pack("!H", target_port)
                + ip_bytes
                + b"\x00"
                + domain_tail
            )
            writer.write(req)
            await writer.drain()
            resp = await asyncio.wait_for(reader.readexactly(8), timeout=timeout_sec)
            if resp[1] != 0x5A:
                raise ConnectionError(f"SOCKS4 connect error {resp[1]}")
            return reader, writer

        # HTTP / HTTPS upstream CONNECT tunnel
        headers = [
            f"CONNECT {target_host}:{target_port} HTTP/1.1",
            f"Host: {target_host}:{target_port}",
            "Proxy-Connection: keep-alive",
        ]
        if proxy_username is not None and proxy_password is not None:
            creds = base64.b64encode(f"{proxy_username}:{proxy_password}".encode("utf-8")).decode(
                "ascii"
            )
            headers.append(f"Proxy-Authorization: Basic {creds}")
        writer.write(("\r\n".join(headers) + "\r\n\r\n").encode("ascii"))
        await writer.drain()

        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = await asyncio.wait_for(reader.read(4096), timeout=timeout_sec)
            if not chunk:
                raise ConnectionError("Upstream proxy closed CONNECT handshake")
            buf += chunk
            if len(buf) > 32768:
                raise ConnectionError("Upstream CONNECT header too large")

        status_line = buf.split(b"\r\n", 1)[0].decode("latin-1", errors="ignore")
        if " 200" not in status_line:
            raise ConnectionError(f"Upstream CONNECT failed: {status_line}")
        return reader, writer
    except Exception:
        writer.close()
        with contextlib.suppress(Exception):
            await writer.wait_closed()
        raise


class ForwardProxyGateway:
    """Drop-in HTTP/HTTPS CONNECT proxy port that authenticates & rotates IPcraze proxies."""

    def __init__(
        self,
        pool: ProxyPoolManager,
        host: str,
        port: int,
        max_connections: int = 256,
        idle_timeout_sec: float = 60.0,
    ) -> None:
        self._pool = pool
        self._host = host
        self._port = port
        self._max_connections = max(1, max_connections)
        self._idle_timeout_sec = max(5.0, idle_timeout_sec)
        self._server: asyncio.AbstractServer | None = None
        self.active_connections: int = 0
        self.bound_port: int = port

    async def start(self) -> None:
        if self._server is not None:
            return
        self._server = await asyncio.start_server(
            self._handle_client,
            host=self._host,
            port=self._port,
            limit=65536,
        )
        sockets = self._server.sockets
        if sockets:
            self.bound_port = int(sockets[0].getsockname()[1])

    async def stop(self) -> None:
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None

    @staticmethod
    async def _send_error(
        writer: asyncio.StreamWriter, status_line: str, body: str, extra_headers: list[str] | None = None
    ) -> None:
        payload = body.encode("utf-8")
        lines = [
            f"HTTP/1.1 {status_line}",
            "Content-Type: text/plain; charset=utf-8",
            f"Content-Length: {len(payload)}",
            "Connection: close",
        ]
        if extra_headers:
            lines.extend(extra_headers)
        writer.write(("\r\n".join(lines) + "\r\n\r\n").encode("ascii") + payload)
        await writer.drain()

    def _authenticate(self, headers: dict[str, str]) -> tuple[AuthPrincipal | None, str | None]:
        auth_val = headers.get("proxy-authorization", "").strip()
        session_id = (
            headers.get("x-ipcraze-session") or headers.get("x-ipcraft-session") or ""
        ).strip() or None
        if not auth_val:
            return None, session_id

        token = ""
        if auth_val.lower().startswith("basic "):
            raw_b64 = auth_val[6:].strip()
            try:
                decoded = base64.b64decode(raw_b64).decode("utf-8", errors="ignore")
            except Exception:
                return None, session_id
            if ":" in decoded:
                username, password = decoded.split(":", 1)
                token = password.strip() or username.strip()
                if "-session-" in username and not session_id:
                    session_id = username.split("-session-", 1)[1].strip()[:64] or None
                elif username.startswith("session-") and not session_id:
                    session_id = username[8:].strip()[:64] or None
            else:
                token = decoded.strip()
        elif auth_val.lower().startswith("bearer "):
            token = auth_val[7:].strip()

        principal = self._pool.authenticate_token(token, require_admin=False)
        return principal, session_id

    async def _handle_client(
        self, client_reader: asyncio.StreamReader, client_writer: asyncio.StreamWriter
    ) -> None:
        if self.active_connections >= self._max_connections:
            with contextlib.suppress(Exception):
                await self._send_error(
                    client_writer,
                    "503 Service Unavailable",
                    "Gateway connection limit reached; retry shortly",
                )
            client_writer.close()
            with contextlib.suppress(Exception):
                await client_writer.wait_closed()
            return

        self.active_connections += 1
        peer_info = client_writer.get_extra_info("peername")
        peer_ip = str(peer_info[0]) if isinstance(peer_info, tuple) and peer_info else "unknown"
        try:
            raw_head = b""
            while b"\r\n\r\n" not in raw_head:
                chunk = await asyncio.wait_for(client_reader.read(8192), timeout=10.0)
                if not chunk:
                    return
                raw_head += chunk
                if len(raw_head) > 65536:
                    await self._send_error(client_writer, "431 Request Header Fields Too Large", "Header too large")
                    return

            head_end = raw_head.index(b"\r\n\r\n")
            head_bytes = raw_head[:head_end]
            leftover = raw_head[head_end + 4 :]

            lines = head_bytes.decode("latin-1", errors="ignore").split("\r\n")
            if not lines:
                return
            parts = lines[0].split()
            if len(parts) != 3:
                await self._send_error(client_writer, "400 Bad Request", "Malformed proxy request")
                return

            method, target, version = parts[0].upper(), parts[1], parts[2]
            if (
                not _HTTP_TOKEN_RE.match(method)
                or len(method) > 16
                or version not in {"HTTP/1.0", "HTTP/1.1"}
                or _has_control_chars(target)
            ):
                await self._send_error(client_writer, "400 Bad Request", "Invalid HTTP request line")
                return

            headers: dict[str, str] = {}
            raw_header_lines: list[str] = []
            for line in lines[1:]:
                if ":" in line:
                    k, v = line.split(":", 1)
                    k_clean = k.strip()
                    v_clean = v.strip()
                    if not _HTTP_TOKEN_RE.match(k_clean) or _has_control_chars(v_clean):
                        await self._send_error(client_writer, "400 Bad Request", "Invalid HTTP header")
                        return
                    k_low = k_clean.lower()
                    headers[k_low] = v_clean
                    if k_low not in {
                        "proxy-authorization",
                        "proxy-connection",
                        "connection",
                        "x-ipcraze-session",
                        "x-ipcraft-session",
                    }:
                        raw_header_lines.append(f"{k_clean}: {v_clean}")

            principal, session_id = self._authenticate(headers)
            if principal is None:
                auth_allowed, auth_retry = self._pool.check_gateway_auth_fail_rate_limit(peer_ip)
                if not auth_allowed:
                    await self._send_error(
                        client_writer,
                        "429 Too Many Requests",
                        "Too many failed proxy authentication attempts",
                        [f"Retry-After: {auth_retry}"],
                    )
                    return
                await self._send_error(
                    client_writer,
                    "407 Proxy Authentication Required",
                    "Valid IPcraze Master or Tenant API key required",
                    ['Proxy-Authenticate: Basic realm="IPcraze Proxy Gateway"'],
                )
                return

            allowed, retry_after = self._pool.check_principal_rate_limit(principal)
            if not allowed:
                await self._send_error(
                    client_writer,
                    "429 Too Many Requests",
                    "Tenant RPM rate limit exceeded",
                    [f"Retry-After: {retry_after}"],
                )
                return

            # Parse destination host/port and enforce destination policy check
            try:
                if method == "CONNECT":
                    if ":" in target:
                        t_host, t_port_str = target.rsplit(":", 1)
                        t_port = int(t_port_str)
                    else:
                        t_host, t_port = target, 443
                    t_host = t_host.strip("[]")
                    if not _is_safe_target_host(t_host) or not (1 <= t_port <= 65535):
                        await self._send_error(client_writer, "400 Bad Request", "Invalid CONNECT host or port")
                        return
                    await validate_host_public(
                        t_host, port=t_port, allow_private=self._pool.allow_private_relay
                    )
                else:
                    parsed = urlparse(target)
                    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
                        await self._send_error(client_writer, "400 Bad Request", "Absolute http/https URL required")
                        return
                    t_host = parsed.hostname
                    t_port = parsed.port or (443 if parsed.scheme == "https" else 80)
                    if not _is_safe_target_host(t_host) or not (1 <= t_port <= 65535):
                        await self._send_error(client_writer, "400 Bad Request", "Invalid target host or port")
                        return
                    await validate_host_public(
                        t_host, port=t_port, allow_private=self._pool.allow_private_relay
                    )
            except ValueError as exc:
                await self._send_error(client_writer, "403 Forbidden", str(exc))
                return

            # Try up to 2 proxies with automatic eviction on failure
            tried: set[str] = set()
            last_err = "No healthy proxies currently available"
            upstream_pair: tuple[asyncio.StreamReader, asyncio.StreamWriter] | None = None
            chosen_lease_id: str | None = None

            for _attempt in range(2):
                lease = self._pool.lease_proxy(
                    exclude_ids=tried,
                    tenant_id=principal.tenant_id,
                    session_id=session_id,
                )
                if lease is None:
                    break
                tried.add(lease.proxy_id)
                proxy_creds = self._pool.get_proxy_auth(lease.proxy_id)
                p_user = proxy_creds[0] if proxy_creds else None
                p_pass = proxy_creds[1] if proxy_creds else None

                try:
                    if method == "CONNECT" or lease.protocol in {"socks4", "socks5", "https"}:
                        up_r, up_w = await _open_upstream_tunnel(
                            protocol=lease.protocol,
                            proxy_host=lease.host,
                            proxy_port=lease.port,
                            proxy_username=p_user,
                            proxy_password=p_pass,
                            target_host=t_host,
                            target_port=t_port,
                            timeout_sec=6.0,
                        )
                    else:
                        # Plain HTTP proxy: direct TCP connect and forward absolute-form HTTP request
                        up_r, up_w = await asyncio.wait_for(
                            asyncio.open_connection(lease.host, lease.port),
                            timeout=6.0,
                        )
                    upstream_pair = (up_r, up_w)
                    chosen_lease_id = lease.proxy_id
                    break
                except Exception as exc:
                    last_err = f"{type(exc).__name__}: {exc}"
                    self._pool.evict_proxy(lease.proxy_id, reason=f"gateway_failed:{type(exc).__name__}")

            if upstream_pair is None or chosen_lease_id is None:
                await self._send_error(client_writer, "502 Bad Gateway", last_err)
                return

            up_reader, up_writer = upstream_pair
            try:
                if method == "CONNECT":
                    client_writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                    await client_writer.drain()
                    if leftover:
                        up_writer.write(leftover)
                        await up_writer.drain()
                else:
                    # Forward HTTP request over tunnel or plain HTTP proxy
                    if chosen_lease_id.startswith("http://"):
                        req_line = f"{method} {target} {version}"
                        proxy_creds = self._pool.get_proxy_auth(chosen_lease_id)
                        if proxy_creds:
                            b64 = base64.b64encode(
                                f"{proxy_creds[0]}:{proxy_creds[1]}".encode("utf-8")
                            ).decode("ascii")
                            raw_header_lines.append(f"Proxy-Authorization: Basic {b64}")
                    else:
                        parsed = urlparse(target)
                        path_q = (parsed.path or "/") + (f"?{parsed.query}" if parsed.query else "")
                        req_line = f"{method} {path_q} {version}"

                    rebuilt = (
                        "\r\n".join([req_line, *raw_header_lines, "Connection: close", "", ""])
                    ).encode("latin-1") + leftover
                    up_writer.write(rebuilt)
                    await up_writer.drain()

                await asyncio.gather(
                    _pipe_streams(client_reader, up_writer, idle_timeout_sec=self._idle_timeout_sec),
                    _pipe_streams(up_reader, client_writer, idle_timeout_sec=self._idle_timeout_sec),
                )
            finally:
                up_writer.close()
                with contextlib.suppress(Exception):
                    await up_writer.wait_closed()

        except (asyncio.TimeoutError, ConnectionResetError, BrokenPipeError, OSError):
            pass
        finally:
            self.active_connections = max(0, self.active_connections - 1)
            client_writer.close()
            with contextlib.suppress(Exception):
                await client_writer.wait_closed()
