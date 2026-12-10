#!/usr/bin/env python3
"""
Cryptographic primitives for the Band Oefenplayer (BOP1 format).

Format layout:
  [4 bytes]  Magic header: b"BOP1"
  [12 bytes] Random AES-GCM IV (96-bit)
  [N bytes]  AES-256-GCM ciphertext + 16-byte authentication tag (AAD = b"BOP1")

Key derivation:
  PBKDF2-HMAC-SHA256 with 250,000 iterations and a 16-byte random salt.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

MAGIC = b"BOP1"
DEFAULT_ITERATIONS = 250000
KEY_LENGTH = 32
IV_LENGTH = 12


def derive_key(passphrase: str, salt_hex: str, iterations: int = DEFAULT_ITERATIONS) -> bytes:
    """Derive a 256-bit AES-GCM key from passphrase and hex salt."""
    if not passphrase:
        raise ValueError("Passphrase cannot be empty")
    salt = bytes.fromhex(salt_hex)
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=KEY_LENGTH,
        salt=salt,
        iterations=iterations,
    )
    return kdf.derive(passphrase.encode("utf-8"))


def encrypt_bytes(data: bytes, key: bytes) -> bytes:
    """Encrypt raw bytes into BOP1 binary envelope."""
    iv = os.urandom(IV_LENGTH)
    ct_and_tag = AESGCM(key).encrypt(iv, data, MAGIC)
    return MAGIC + iv + ct_and_tag


def decrypt_bytes(blob: bytes, key: bytes) -> bytes:
    """Decrypt a BOP1 binary envelope back into plaintext bytes."""
    if len(blob) < len(MAGIC) + IV_LENGTH + 16:
        raise ValueError("BOP1 blob too short")
    if blob[:4] != MAGIC:
        raise ValueError(f"Invalid BOP1 magic header: {blob[:4]!r}")
    iv = blob[4:16]
    ct_and_tag = blob[16:]
    return AESGCM(key).decrypt(iv, ct_and_tag, MAGIC)


def write_vault_json(out_path: str | Path, salt_hex: str, iterations: int = DEFAULT_ITERATIONS) -> Path:
    """Write public non-secret KDF metadata to data/vault.json (NEVER includes passphrase)."""
    target = Path(out_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "version": 1,
        "format": "BOP1",
        "kdf": "PBKDF2-SHA256",
        "iterations": int(iterations),
        "salt_hex": salt_hex,
    }
    target.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return target


def load_encryption_key_from_config(config_path: str | Path) -> tuple[bytes, dict]:
    """Load config JSON and derive the 256-bit AES key."""
    cfg = json.loads(Path(config_path).read_text(encoding="utf-8"))
    enc = cfg["encryption"]
    key = derive_key(
        passphrase=enc["passphrase"],
        salt_hex=enc["salt_hex"],
        iterations=int(enc.get("iterations", DEFAULT_ITERATIONS)),
    )
    return key, cfg


def main() -> None:
    parser = argparse.ArgumentParser(description="BOP1 AES-256-GCM encryption utility")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_enc = sub.add_parser("encrypt", help="Encrypt a file to BOP1 format")
    p_enc.add_argument("--config", required=True, help="Path to _band_oefenplayer_config.json")
    p_enc.add_argument("--in", dest="inp", required=True, help="Input plaintext file")
    p_enc.add_argument("--out", required=True, help="Output .enc file")

    p_dec = sub.add_parser("decrypt", help="Decrypt a BOP1 file")
    p_dec.add_argument("--config", required=True, help="Path to _band_oefenplayer_config.json")
    p_dec.add_argument("--in", dest="inp", required=True, help="Input .enc file")
    p_dec.add_argument("--out", required=True, help="Output plaintext file")

    p_vj = sub.add_parser("vault-json", help="Write public data/vault.json")
    p_vj.add_argument("--config", required=True, help="Path to _band_oefenplayer_config.json")
    p_vj.add_argument("--out", required=True, help="Output path (e.g. data/vault.json)")

    args = parser.parse_args()
    key, cfg = load_encryption_key_from_config(args.config)

    if args.cmd == "encrypt":
        raw = Path(args.inp).read_bytes()
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_bytes(encrypt_bytes(raw, key))
        print(f"Encrypted {args.inp} -> {args.out} ({out_p.stat().st_size} bytes)")
    elif args.cmd == "decrypt":
        enc_blob = Path(args.inp).read_bytes()
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_bytes(decrypt_bytes(enc_blob, key))
        print(f"Decrypted {args.inp} -> {args.out} ({out_p.stat().st_size} bytes)")
    elif args.cmd == "vault-json":
        enc = cfg["encryption"]
        out_p = write_vault_json(args.out, enc["salt_hex"], int(enc.get("iterations", DEFAULT_ITERATIONS)))
        print(f"Wrote public vault metadata -> {out_p}")


if __name__ == "__main__":
    main()
