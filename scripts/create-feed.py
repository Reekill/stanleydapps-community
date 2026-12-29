"""Create a signed, immutable direct-update manifest from approved final packages."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

NAMES = ("android.apk", "windows-x64.msi", "macos-universal.app.tar.gz")


def create(root, version):
    if not re.fullmatch(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)", version, re.ASCII):
        raise ValueError("Expected a release version")
    if not os.environ.get("TAURI_SIGNING_PRIVATE_KEY_PATH"):
        raise ValueError("Set TAURI_SIGNING_PRIVATE_KEY_PATH outside the checkout")
    cli = Path(__file__).resolve().parents[1] / "node_modules/@tauri-apps/cli/tauri.js"
    def sign(path):
        signature = Path(str(path)+".sig")
        if signature.exists():
            raise FileExistsError(signature)
        subprocess.run(["node", str(cli), "signer", "sign", "--app-version", version, str(path)],
                       check=True, stdout=subprocess.DEVNULL)
        return signature.read_text().strip()
    assets = {}
    folder = root / version
    for name in NAMES:
        path = folder / name
        if not path.exists():
            continue
        if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 256*1024*1024:
            raise ValueError(name)
        with path.open("rb") as handle:
            sha = hashlib.sha256()
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                sha.update(chunk)
            digest = sha.hexdigest()
        assets[name] = dict(size=path.stat().st_size, sha256=digest, signature=sign(path))
    if not assets:
        raise ValueError("No release packages")
    payload = dict(channel="stable", edition="community", version=version, platforms=assets)
    manifest = folder / "manifest.json"
    with manifest.open("xb") as handle:
        handle.write(json.dumps(payload, separators=(",", ":")).encode())
    envelope = dict(payload=base64.b64encode(manifest.read_bytes()).decode(), signature=sign(manifest))
    with (root/"latest.json").open("x", encoding="utf8") as handle:
        json.dump(envelope, handle, separators=(",", ":"))


if __name__ == "__main__":
    create(Path(sys.argv[1]).resolve(), sys.argv[2])
