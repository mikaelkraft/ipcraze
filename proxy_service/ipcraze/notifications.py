from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import re
import aiohttp

_TME_RE = re.compile(r"^(?:https?://)?(?:www\.)?t\.me/([A-Za-z0-9_]{4,})$", re.IGNORECASE)


async def send_telegram_alert(
    session: aiohttp.ClientSession,
    bot_token: str,
    chat_id: str,
    title: str,
    message: str,
) -> tuple[bool, str | None]:
    token = bot_token.strip()
    raw_chat = chat_id.strip()
    tme_match = _TME_RE.match(raw_chat)
    target_chat = f"@{tme_match.group(1)}" if tme_match else raw_chat
    if not token or not target_chat:
        return False, None

    url = f"https://api.telegram.org/bot{token}/sendMessage"
    text = f"IPcraze Alert — {title}\n\n{message}"
    try:
        timeout = aiohttp.ClientTimeout(total=8.0)
        async with session.post(
            url,
            json={
                "chat_id": target_chat,
                "text": text,
                "disable_web_page_preview": True,
            },
            timeout=timeout,
        ) as resp:
            try:
                data = await resp.json(content_type=None)
            except Exception:
                data = None
            if resp.status >= 400 or (isinstance(data, dict) and data.get("ok") is False):
                desc = (
                    data.get("description")
                    if isinstance(data, dict) and data.get("description")
                    else (await resp.text(errors="ignore"))[:200]
                )
                return False, f"Telegram HTTP {resp.status}: {desc}"
            return True, None
    except Exception as exc:
        return False, f"Telegram error: {type(exc).__name__}: {exc}"


async def send_discord_alert(
    session: aiohttp.ClientSession,
    webhook_url: str,
    title: str,
    message: str,
    level: str = "warning",
) -> tuple[bool, str | None]:
    url = webhook_url.strip()
    if not url:
        return False, None

    color = 0xEF4444 if level == "critical" else 0xF05E0C if level == "warning" else 0x10B981
    payload = {
        "username": "IPcraze Monitor",
        "embeds": [
            {
                "title": f"IPcraze Alert — {title}",
                "description": message,
                "color": color,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        ],
    }
    try:
        timeout = aiohttp.ClientTimeout(total=8.0)
        async with session.post(url, json=payload, timeout=timeout) as resp:
            if resp.status >= 400:
                body = (await resp.text(errors="ignore"))[:200]
                return False, f"Discord HTTP {resp.status}: {body}"
            return True, None
    except Exception as exc:
        return False, f"Discord error: {type(exc).__name__}: {exc}"


async def dispatch_alerts(
    session: aiohttp.ClientSession,
    *,
    telegram_bot_token: str,
    telegram_chat_id: str,
    discord_webhook_url: str,
    title: str,
    message: str,
    level: str = "warning",
) -> tuple[bool, bool, list[str]]:
    errors: list[str] = []
    tg_task = send_telegram_alert(session, telegram_bot_token, telegram_chat_id, title, message)
    dc_task = send_discord_alert(session, discord_webhook_url, title, message, level=level)
    (tg_ok, tg_err), (dc_ok, dc_err) = await asyncio.gather(tg_task, dc_task)
    if tg_err:
        errors.append(tg_err)
    if dc_err:
        errors.append(dc_err)
    return tg_ok, dc_ok, errors
