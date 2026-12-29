"""Local source-tree checks. Does not upload data or scan remote history."""
import json,re,subprocess,sys,tomllib
from pathlib import Path
root=Path(__file__).resolve().parent.parent
def read(name):return (root/name).read_text(encoding="utf8")
def js(name):return json.loads(read(name))
def check():
    cfg=js("src-tauri/tauri.conf.json")
    manifest=tomllib.loads(read("src-tauri/Cargo.toml"))["package"]
    pkg=js("package.json")
    assert cfg["identifier"]=="com.stanleydapps.community"
    assert manifest["name"]==pkg["name"]=="stanleydapps-community"
    assert cfg["version"]==pkg["version"]==manifest["version"]==js("package-lock.json")["packages"][""]["version"]
    assert not cfg.get("plugins",{}).get("updater",{}).get("endpoints")
    assert (root/"LICENSE").is_file() and (root/"NOTICE").is_file()
    if (root/".git").exists():
        names=subprocess.check_output(["git","ls-files","-z"],cwd=root).decode().split("\0")
    else:
        names=[p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file() and not set(p.parts)&{"target","node_modules","dist","build",".gradle",".git"}]
    deny=re.compile(r"(^|/)(\.env(?:\.|$)|node_modules/|target/|local\.properties$|keystore\.properties$)|\.(key|pem|jks|keystore|p12|pfx|dpapi|sqlite[0-9]*|db|sdab|log|apk|aab|exe|msi|dmg)$",re.I)
    pattern=re.compile(rb"(?i)-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|gh[pousr]_[a-zA-Z0-9]{36,}|[a-z]:[\\/](?:users|projects)[\\/]|(?:api_token|access_key|secret_key)\s*=\s*['\"][^'\"]{18,}")
    for name in filter(None,names):
        p=root/name
        if p.is_symlink() or deny.search(name) or not p.resolve().is_relative_to(root) or not p.is_file():
            raise ValueError("Unexpected entry: "+name)
        if pattern.search(p.read_bytes()):
            raise ValueError("Review sensitive content in "+name)
    print("Community",cfg["version"],"source checks OK")
if __name__=="__main__":check()
