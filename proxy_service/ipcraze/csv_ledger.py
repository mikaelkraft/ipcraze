from __future__ import annotations

import base64
import csv
import hashlib
import hmac
import io
import os
import secrets
from pathlib import Path
from typing import TYPE_CHECKING, Iterable

if TYPE_CHECKING:
    from .models import CsvLedgerRow

CSV_HEADERS: list[str] = [
    "user_id",
    "email",
    "name",
    "tenant_id",
    "key_prefix",
    "status",
    "plan_interval",
    "billing_status",
    "payment_provider",
    "payment_ref",
    "paid_until",
    "grace_until",
    "recovery_token_hash",
    "passcode_vault",
    "created_at",
    "updated_at",
]

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _derive_vault_keys(secret: str) -> tuple[bytes, bytes]:
    raw = (secret or "ipcraze_default_vault_secret").encode("utf-8")
    material = hashlib.scrypt(
        raw,
        salt=b"ipcraze_passcode_vault_v1",
        n=16384,
        r=8,
        p=1,
        dklen=64,
    )
    return material[:32], material[32:]


def _xor_keystream(enc_key: bytes, nonce: bytes, data: bytes) -> bytes:
    out = bytearray(len(data))
    counter = 0
    pos = 0
    while pos < len(data):
        block = hashlib.sha256(enc_key + nonce + counter.to_bytes(4, "big")).digest()
        chunk = data[pos : pos + len(block)]
        for idx, b in enumerate(chunk):
            out[pos + idx] = b ^ block[idx]
        pos += len(chunk)
        counter += 1
    return bytes(out)


def encrypt_passcode_vault(passcode: str, secret: str) -> str:
    """Encrypt a user passcode before persisting into the CSV vault column."""
    if not passcode:
        return ""
    enc_key, mac_key = _derive_vault_keys(secret)
    plaintext = passcode.encode("utf-8")

    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # type: ignore

        iv = secrets.token_bytes(12)
        ciphertext = AESGCM(enc_key).encrypt(iv, plaintext, b"ipcraze-vault-v1")
        # cryptography appends 16-byte tag at the end
        ct_body, tag = ciphertext[:-16], ciphertext[-16:]
        return (
            f"v1:gcm:{base64.urlsafe_b64encode(iv).decode('ascii')}:"
            f"{base64.urlsafe_b64encode(tag).decode('ascii')}:"
            f"{base64.urlsafe_b64encode(ct_body).decode('ascii')}"
        )
    except Exception:
        nonce = secrets.token_bytes(16)
        ct = _xor_keystream(enc_key, nonce, plaintext)
        tag = hmac.new(mac_key, b"ipcraze-vault-v1" + nonce + ct, hashlib.sha256).digest()
        return (
            f"v1:hmac:{base64.urlsafe_b64encode(nonce).decode('ascii')}:"
            f"{base64.urlsafe_b64encode(tag).decode('ascii')}:"
            f"{base64.urlsafe_b64encode(ct).decode('ascii')}"
        )


def decrypt_passcode_vault(vault_payload: str, secret: str) -> str | None:
    if not vault_payload:
        return None
    parts = vault_payload.split(":")
    if len(parts) != 5 or parts[0] != "v1":
        return None
    mode, b64_iv, b64_tag, b64_ct = parts[1], parts[2], parts[3], parts[4]
    enc_key, mac_key = _derive_vault_keys(secret)
    try:
        iv = base64.urlsafe_b64decode(b64_iv)
        tag = base64.urlsafe_b64decode(b64_tag)
        ct = base64.urlsafe_b64decode(b64_ct)
        if mode == "gcm":
            from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # type: ignore

            return AESGCM(enc_key).decrypt(iv, ct + tag, b"ipcraze-vault-v1").decode("utf-8")
        if mode == "hmac":
            expected = hmac.new(
                mac_key, b"ipcraze-vault-v1" + iv + ct, hashlib.sha256
            ).digest()
            if not hmac.compare_digest(expected, tag):
                return None
            return _xor_keystream(enc_key, iv, ct).decode("utf-8")
    except Exception:
        return None
    return None


def sanitize_csv_cell(value: str | None) -> str:
    """Neutralize spreadsheet formula injection while preserving raw data fidelity."""
    if value is None:
        return ""
    text = str(value).replace("\r\n", " ").replace("\n", " ")
    if text and text[0] in _FORMULA_PREFIXES:
        text = f"'{text}"
    return text


def render_csv_ledger(rows: Iterable[CsvLedgerRow]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n", quoting=csv.QUOTE_MINIMAL)
    writer.writerow(CSV_HEADERS)
    for row in rows:
        data = row.model_dump()
        writer.writerow([sanitize_csv_cell(str(data.get(col) or "")) for col in CSV_HEADERS])
    return buf.getvalue()


def write_csv_ledger_file(csv_path: str, rows: Iterable[CsvLedgerRow]) -> str:
    """Atomically write the CSV ledger to disk with owner-only (0600) permissions."""
    csv_text = render_csv_ledger(rows)
    target = Path(csv_path).expanduser().resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_suffix(f"{target.suffix}.tmp.{os.getpid()}")
    fd = os.open(str(tmp_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as handle:
            handle.write(csv_text)
        os.replace(tmp_path, target)
        try:
            os.chmod(target, 0o600)
        except OSError:
            pass
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
    return csv_text
