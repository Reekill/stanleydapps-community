"""Check an APK before signing. This is a packaging check, not a security audit."""
import re
import sys
from pathlib import Path
from zipfile import ZipFile

DENIED = re.compile(rb"(?i)(?:[a-z]:[\\/](?:users|projects|documents and settings)[\\/]|/(?:users|home)/[^/\x00]{1,40}/|-----BEGIN [A-Z ]*PRIVATE KEY-----)")
EXTENSIONS = {".env", ".p12", ".pem", ".jks", ".db", ".sqlite", ".sdab", ".keystore", ".dpapi", ".key"}


def verify(path):
    with ZipFile(path) as app:
        if app.testzip() or "AndroidManifest.xml" not in app.namelist():
            raise ValueError("Invalid APK")
        for name in app.namelist():
            if Path(name).suffix.lower() in EXTENSIONS or Path(name).name == ".env":
                raise ValueError("Unexpected data file")
            data = app.read(name)
            if DENIED.search(data) or (name.endswith(".xml") and DENIED.search(data.replace(b"\0", b""))):
                raise ValueError("Local path or private key marker in " + name)
    print("Package paths and file types checked:", Path(path).name)


if __name__ == "__main__":
    for filename in sys.argv[1:]:
        verify(filename)
