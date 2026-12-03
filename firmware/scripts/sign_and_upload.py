#!/usr/bin/env python3
"""Compute SHA-256, Ed25519-sign the digest, and upload a firmware .bin.

The signature is Ed25519 over the raw 32-byte SHA-256 of the file (not the
hex encoding). The private key is read from the OTA_SIGNING_KEY environment
variable (PEM). The key is never printed.

The HTTP upload uses curl rather than Python urllib: Cloudflare returns
error 1010 (browser-integrity) for urllib's default client signature.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
from pathlib import Path

from cryptography.hazmat.primitives.serialization import load_pem_private_key


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: sign_and_upload.py <firmware.bin>", file=sys.stderr)
        return 2
    bin_path = Path(sys.argv[1])
    if not bin_path.is_file():
        print(f"firmware not found: {bin_path}", file=sys.stderr)
        return 1
    version = os.environ.get("FW_VERSION", "").strip()
    if not version:
        print("FW_VERSION is not set", file=sys.stderr)
        return 1
    pem = os.environ.get("OTA_SIGNING_KEY", "").encode()
    token = os.environ.get("FIRMWARE_UPLOAD_TOKEN", "").strip()
    base = os.environ.get("WORKER_BASE_URL", "").rstrip("/")
    if not pem or not token or not base:
        print("OTA_SIGNING_KEY, FIRMWARE_UPLOAD_TOKEN and WORKER_BASE_URL must be set", file=sys.stderr)
        return 1
    if not shutil.which("curl"):
        print("curl is required to upload the firmware (urllib is blocked by Cloudflare 1010)", file=sys.stderr)
        return 1
    data = bin_path.read_bytes()
    digest = hashlib.sha256(data).digest()
    key = load_pem_private_key(pem, password=None)
    signature = key.sign(digest)
    sha_hex = digest.hex()
    sig_hex = signature.hex()
    print(f"firmware {bin_path.name}: version={version} size={len(data)} sha256={sha_hex}")

    # Token is passed to curl as a header and is not printed.
    result = subprocess.run(
        [
            "curl",
            "-sS",
            "-X",
            "POST",
            "-A",
            "FridgeMonitorOTA/1.0",
            "-H",
            f"Authorization: Bearer {token}",
            "-F",
            f"version={version}",
            "-F",
            f"sha256={sha_hex}",
            "-F",
            f"signature={sig_hex}",
            "-F",
            f"file=@{bin_path};type=application/octet-stream",
            "--max-time",
            "120",
            "-w",
            "\nhttp_code:%{http_code}",
            f"{base}/api/firmware/release",
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    out = (result.stdout or "") + (("\n" + result.stderr) if result.stderr else "")
    # Never echo the token if curl debug leaked it (it should not).
    out = out.replace(token, "[redacted]")
    code = 0
    body = out
    if "http_code:" in out:
        body, _, tail = out.rpartition("http_code:")
        try:
            code = int(tail.strip().split()[0])
        except ValueError:
            code = 0
    print(f"upload HTTP {code}: {body.strip()}")
    if result.returncode != 0 or code < 200 or code >= 300:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
