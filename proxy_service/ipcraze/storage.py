from __future__ import annotations

import json
import os
import sqlite3
import threading
from datetime import datetime
from pathlib import Path
from typing import Any


class StateStore:
    """Lightweight WAL-mode SQLite persistence for config, tenants, proxies, and quarantine."""

    def __init__(self, db_path: str) -> None:
        self._db_path = db_path.strip()
        self._lock = threading.Lock()
        self._enabled = bool(self._db_path)
        if self._enabled:
            self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._db_path, timeout=10.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        return conn

    def _init_schema(self) -> None:
        try:
            parent = Path(self._db_path).parent
            if str(parent) and str(parent) != ".":
                parent.mkdir(parents=True, exist_ok=True)
            with self._lock, self._connect() as conn:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS kv_state (
                        k TEXT PRIMARY KEY,
                        v TEXT NOT NULL
                    );
                    CREATE TABLE IF NOT EXISTS tenants (
                        id TEXT PRIMARY KEY,
                        user_id TEXT UNIQUE NOT NULL,
                        payload TEXT NOT NULL
                    );
                    CREATE TABLE IF NOT EXISTS proxies (
                        id TEXT PRIMARY KEY,
                        payload TEXT NOT NULL,
                        username TEXT,
                        password TEXT
                    );
                    CREATE TABLE IF NOT EXISTS quarantine (
                        id TEXT PRIMARY KEY,
                        until_iso TEXT NOT NULL
                    );
                    """
                )
            try:
                if os.path.exists(self._db_path):
                    os.chmod(self._db_path, 0o600)
            except OSError:
                pass
        except OSError:
            # Read-only filesystem fallback: operate cleanly in memory
            self._enabled = False

    def load_kv(self, key: str) -> Any | None:
        if not self._enabled:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT v FROM kv_state WHERE k = ?", (key,)).fetchone()
            if not row:
                return None
            try:
                return json.loads(row["v"])
            except json.JSONDecodeError:
                return None

    def save_kv(self, key: str, value: Any) -> None:
        if not self._enabled:
            return
        encoded = json.dumps(value)
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO kv_state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                (key, encoded),
            )

    def load_tenants(self) -> list[dict[str, Any]]:
        if not self._enabled:
            return []
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT payload FROM tenants").fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                try:
                    out.append(json.loads(r["payload"]))
                except json.JSONDecodeError:
                    continue
            return out

    def upsert_tenant(self, tenant_id: str, user_id: str, payload: dict[str, Any]) -> None:
        if not self._enabled:
            return
        encoded = json.dumps(payload)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO tenants (id, user_id, payload) VALUES (?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET user_id = excluded.user_id, payload = excluded.payload
                """,
                (tenant_id, user_id, encoded),
            )

    def load_proxies(self) -> list[tuple[dict[str, Any], str | None, str | None]]:
        if not self._enabled:
            return []
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT payload, username, password FROM proxies").fetchall()
            out: list[tuple[dict[str, Any], str | None, str | None]] = []
            for r in rows:
                try:
                    out.append((json.loads(r["payload"]), r["username"], r["password"]))
                except json.JSONDecodeError:
                    continue
            return out

    def replace_proxies(
        self, items: list[tuple[str, dict[str, Any], str | None, str | None]]
    ) -> None:
        if not self._enabled:
            return
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM proxies")
            conn.executemany(
                "INSERT INTO proxies (id, payload, username, password) VALUES (?, ?, ?, ?)",
                [(pid, json.dumps(p), user, pw) for pid, p, user, pw in items],
            )

    def load_quarantine(self) -> list[tuple[str, datetime]]:
        if not self._enabled:
            return []
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT id, until_iso FROM quarantine").fetchall()
            out: list[tuple[str, datetime]] = []
            for r in rows:
                try:
                    out.append((r["id"], datetime.fromisoformat(r["until_iso"])))
                except ValueError:
                    continue
            return out

    def replace_quarantine(self, entries: list[tuple[str, datetime]]) -> None:
        if not self._enabled:
            return
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM quarantine")
            conn.executemany(
                "INSERT INTO quarantine (id, until_iso) VALUES (?, ?)",
                [(pid, dt.isoformat()) for pid, dt in entries],
            )

    def remove_file(self) -> None:
        if self._enabled and os.path.exists(self._db_path):
            os.remove(self._db_path)
