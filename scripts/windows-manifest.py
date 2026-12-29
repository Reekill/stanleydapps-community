"""Retain the application identity if the MinGW resource merge lost it."""
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET


def prepare(exe, version):
    data = exe.read_bytes()
    pe = struct.unpack_from("<I", data, 60)[0]
    if data[pe:pe+4] != b"PE\0\0" or struct.unpack_from("<H", data, pe+24)[0] != 0x20b:
        raise ValueError("Expected PE32+")
    if struct.unpack_from("<II", data, pe+24+112+4*8) != (0, 0):
        raise ValueError("Refusing to edit a signed executable")
    ns = "{urn:schemas-microsoft-com:asm.v1}"
    with tempfile.TemporaryDirectory() as folder:
        manifest = Path(folder) / "application.manifest"

        def mt(*args):
            subprocess.run(["mt.exe", "-nologo", *args], check=True)

        def extract():
            mt(f"-inputresource:{exe};#1", f"-out:{manifest}")
            return ET.parse(manifest)

        tree = extract()
        root = tree.getroot()
        if root.find(ns+"assemblyIdentity") is None:
            root.insert(0, ET.Element(ns+"assemblyIdentity", name="StanleyDApps.community",
                        version=version+".0", processorArchitecture="amd64", type="win32"))
            ET.register_namespace("", ns[1:-1])
            tree.write(manifest, encoding="UTF-8", xml_declaration=True)
            mt("-manifest", str(manifest), "-validate_manifest")
            for delay in (1, 2, 4):
                time.sleep(delay)
                try:
                    mt("-manifest", str(manifest), f"-outputresource:{exe};#1")
                    break
                except subprocess.CalledProcessError:
                    if delay == 4:
                        raise
        if extract().getroot().find(ns+"assemblyIdentity") is None:
            raise ValueError("Missing assembly identity")
        mt("-manifest", str(manifest), "-validate_manifest")


if __name__ == "__main__":
    prepare(Path(sys.argv[1]).resolve(), sys.argv[2])
