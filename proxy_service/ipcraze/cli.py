from __future__ import annotations

import argparse
import os
import sys

import uvicorn

from . import __version__


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="ipcraze",
        description="IPcraze self-hosted rotating proxy pool & HTTP/HTTPS forward proxy gateway.",
    )
    parser.add_argument("--version", action="version", version=f"ipcraze {__version__}")
    parser.add_argument(
        "--host",
        default=os.getenv("HOST", "0.0.0.0"),
        help="Bind host for the FastAPI REST server (default: 0.0.0.0)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.getenv("PORT", "8000")),
        help="Bind port for the FastAPI REST server (default: 8000)",
    )
    parser.add_argument(
        "--env-file",
        default=None,
        help="Optional path to a .env file loaded before startup",
    )
    parser.add_argument(
        "--reload",
        action="store_true",
        help="Enable Uvicorn auto-reload for local development",
    )
    parser.add_argument(
        "--log-level",
        default="info",
        choices=["critical", "error", "warning", "info", "debug"],
        help="Server log level (default: info)",
    )
    return parser


def main(argv: list[str] | None = None) -> None:
    raw_args = list(sys.argv[1:] if argv is None else argv)
    if raw_args and raw_args[0] == "serve":
        raw_args = raw_args[1:]

    args = build_parser().parse_args(raw_args)
    uvicorn.run(
        "ipcraze.main:app",
        host=args.host,
        port=args.port,
        workers=1,
        reload=args.reload,
        env_file=args.env_file,
        log_level=args.log_level,
    )


if __name__ == "__main__":
    main()
