"""Run after build-macos.sh (internal only). Never touches /Applications."""
import ctypes
import signal
import json
import os
from pathlib import Path
import platform
import secrets
import shutil
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src-tauri"
BASE = SRC / "target/universal-apple-darwin/release/bundle"
CONFIG = json.loads((SRC / "tauri.conf.json").read_text())
VERSION = CONFIG["version"]
EDITION = CONFIG["identifier"].split(".")[-1]
APP = CONFIG["productName"] + ".app"
BIN = "stanleydapps-" + EDITION
ASSET = "macos-universal.app.tar.gz"
RUN = subprocess.run


def fixture(folder):
    # Only the transport is local. Keep the app's actual verification, pending
    # confirmation, platform selection, install and restart code in the test.
    t = folder / "src-tauri"
    (t / "src").mkdir(parents=True)
    (folder / "dist").mkdir()
    (folder / "dist/index.html").write_text("<!doctype html><title>QA</title>")
    for name in ["icons", "capabilities"]:
        shutil.copytree(SRC / name, t / name)
    shutil.copyfile(SRC / "build.rs", t / "build.rs")
    if (ROOT / "LICENSE").exists():
        shutil.copyfile(ROOT / "LICENSE", folder / "LICENSE")
    cfg = json.loads((SRC / "tauri.conf.json").read_text())
    cfg.update(identifier=cfg["identifier"] + ".updaterqa", version="0.0.1")
    cfg["app"]["windows"] = []
    cfg["plugins"] = json.loads((SRC / "direct.conf.json").read_text())["plugins"]
    (t / "tauri.conf.json").write_text(json.dumps(cfg))
    for name in ["Cargo.toml", "Cargo.lock"]:
        text = (SRC / name).read_text()
        stamp = f'name = "{BIN}"\nversion = "{VERSION}"'
        if text.count(stamp) != 1:
            raise ValueError(name)
        (t / name).write_text(text.replace(stamp, f'name = "{BIN}"\nversion = "0.0.1"'))
    source = (SRC / "src/updates.rs").read_text()
    start = source.index("    let mut req =", source.index("async fn fetch("))
    stop = source.index("#[tauri::command]", start)
    source = source[:start] + '''
    let prefix = config().unwrap().1.strip_suffix("latest.json").unwrap();
    let path = url.strip_prefix(prefix).unwrap();
    assert!(path == "latest.json" || path == format!("{}/{}", env!("QA_VERSION"), target().unwrap()));
    assert_eq!(cookie.is_some(), EDITION != "community");
    let mut bytes = std::fs::read(std::path::Path::new(env!("QA_ROOT")).join("stable").join(path)).unwrap();
    if size.is_some() && std::env::var_os("QA_DAMAGE").is_some() { bytes[0] ^= 1; }
    Ok(bytes)
}
''' + source[stop:]
    (t / "src/updates.rs").write_text(source)
    (t / "src/lib.rs").write_text("")
    (t / "src/main.rs").write_text(r'''
mod updates;
mod api { pub struct Account { pub session: Option<String> } }
async fn exercise(h: tauri::AppHandle) {
    let v = env!("QA_VERSION");
    let step = |version: Option<&str>| updates::updates(h.clone(), version.map(str::to_owned));
    assert_eq!(step(Some(v)).await.unwrap_err(), "changed");
    assert_eq!(step(None).await.unwrap(), v);
    assert_eq!(step(Some("0.0.2")).await.unwrap_err(), "changed");
    assert_eq!(step(None).await.unwrap(), v);
    std::env::set_var("QA_DAMAGE", "1");
    assert_eq!(step(Some(v)).await.unwrap_err(), "invalid");
    std::env::remove_var("QA_DAMAGE");
    println!("Rejected missing confirmation, changed version and damaged archive");
    assert_eq!(step(None).await.unwrap(), v);
    eprintln!("Unexpected return: {:?}", step(Some(v)).await);
    std::process::exit(1)
}
fn main() {
    assert_eq!(std::env::current_exe().unwrap().canonicalize().unwrap(),
               std::path::Path::new(env!("QA_BINARY")).canonicalize().unwrap());
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    updates::attach(tauri::Builder::default())
        .manage(tokio::sync::Mutex::new(api::Account { session: Some("fixture".into()) }))
        .setup(|app| {
            tauri::async_runtime::spawn(exercise(app.handle().clone()));
            Ok(())
        }).run(tauri::generate_context!()).expect("QA");
}
''')
    return t


def check(tmp):
    archive = BASE / ASSET
    app = tmp / APP
    exe = app / "Contents/MacOS" / BIN
    source = BASE / "macos" / APP
    folder = tmp / "stable" / VERSION
    folder.mkdir(parents=True)
    shutil.copyfile(archive, folder / ASSET)
    cli = ROOT / "node_modules/@tauri-apps/cli/tauri.js"
    key = tmp / "qa.key"
    password = secrets.token_hex(24)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("TAURI_", "APPLE_", "SDA_"))}
    RUN(["node", cli, "signer", "generate", "--ci", "-w", key, "-p", password],
        check=True, stdout=subprocess.DEVNULL, env=env)
    RUN(["python3", ROOT / "scripts/create-feed.py", folder.parent, VERSION], check=True,
        env=dict(env, TAURI_SIGNING_PRIVATE_KEY_PATH=str(key), TAURI_SIGNING_PRIVATE_KEY_PASSWORD=password))
    key.unlink()
    t = fixture(tmp)
    host = subprocess.check_output(["rustc", "-vV"], text=True).split("host: ")[1].splitlines()[0]
    prefix = "SDA_" + EDITION.upper() + "_UPDATE_"
    env[prefix + "KEY"] = (tmp / "qa.key.pub").read_text().strip()
    env[prefix + "URL"] = f"https://stanleydapps.com/updates/v1/{EDITION}/stable/latest.json"
    env.update(SDA_CHANNEL="direct", QA_ROOT=str(tmp), QA_BINARY=str(exe), QA_VERSION=VERSION)
    RUN(["cargo", "build", "--locked", "--release", "--target", host, "--target-dir", SRC / "target",
         "--features", "tauri/custom-protocol", "--manifest-path", t / "Cargo.toml"], env=env, check=True)
    RUN(["ditto", source, app], check=True)
    exe.unlink()
    shutil.copy2(SRC / "target" / host / "release" / BIN, exe)
    RUN(["codesign", "--force", "--deep", "--sign", "-", app], check=True)
    expected = (source / "Contents/MacOS" / BIN).read_bytes()
    if exe.read_bytes() == expected:
        raise RuntimeError("The updater fixture is missing")
    proc = subprocess.Popen([exe], cwd=tmp, env=env)
    # LaunchServices assigns a fresh PID. Only consider the executable in
    # this test's unique temporary bundle, even if a real client is running.
    lib = ctypes.CDLL("/usr/lib/libproc.dylib")
    def matches(pid):
        buf = ctypes.create_string_buffer(4096)
        return (lib.proc_pidpath(pid, buf, len(buf)) > 0
                and Path(os.fsdecode(buf.value)).resolve() == exe)

    def running():
        pids = subprocess.check_output(["ps", "-ax", "-o", "pid="]).split()
        return [int(pid) for pid in pids if int(pid) != proc.pid and matches(int(pid))]

    try:
        status = proc.wait(timeout=90)
        if status:
            raise RuntimeError(f"Updater exited: {status}")
        RUN(["codesign", "--verify", "--deep", "--strict", app], check=True)
        RUN(["lipo", exe, "-verify_arch", "arm64", "x86_64"], check=True)
        RUN(["cmp", source / "Contents/MacOS" / BIN, exe], check=True)
        for _ in range(30):
            pids = running()
            if len(pids) == 1:
                time.sleep(6)
                if matches(pids[0]):
                    print("Verified signed macOS update, universal binary, code signature and new PID", VERSION)
                    return
            time.sleep(1)
        raise RuntimeError("No stable new application process in the temporary bundle")
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)
        for pid in running():
            if matches(pid):
                os.kill(pid, signal.SIGTERM)


if __name__ == "__main__":
    if platform.system() != "Darwin" or os.getenv("SDA_CHANNEL", "internal") != "internal":
        raise SystemExit("Only for internal macOS builds")
    with tempfile.TemporaryDirectory(prefix="sda-updater-") as temp:
        check(Path(temp).resolve())
