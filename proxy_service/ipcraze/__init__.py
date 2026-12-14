"""IPcraze rotating proxy pool microservice package."""

from __future__ import annotations

from typing import Any

__version__ = "1.1.0"
__all__ = [
    "__version__",
    "app",
    "ForwardProxyGateway",
    "ProxyPoolManager",
    "Settings",
    "StateStore",
    "settings",
]


def __getattr__(name: str) -> Any:
    if name == "app":
        from .main import app

        return app
    if name == "ProxyPoolManager":
        from .pool import ProxyPoolManager

        return ProxyPoolManager
    if name in {"Settings", "settings"}:
        from . import config

        return getattr(config, name)
    if name == "ForwardProxyGateway":
        from .gateway import ForwardProxyGateway

        return ForwardProxyGateway
    if name == "StateStore":
        from .storage import StateStore

        return StateStore
    raise AttributeError(f"module 'ipcraze' has no attribute {name!r}")
