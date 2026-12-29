//! Direct distribution. All network destinations are fixed at build time.
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, time::Duration};
use tauri::Emitter;
#[cfg(target_os = "android")]
use tauri::Manager;
const EDITION: &str = "community";
type R<T> = Result<T, &'static str>;
const INVALID: &str = "invalid";
static PENDING: tokio::sync::Mutex<Option<(String, String)>> = tokio::sync::Mutex::const_new(None);
fn config() -> Option<(&'static str, &'static str)> {
    if option_env!("SDA_CHANNEL") != Some("direct") {
        return None;
    }
    let key = option_env!("SDA_COMMUNITY_UPDATE_KEY")?;
    let raw = option_env!("SDA_COMMUNITY_UPDATE_URL")?;
    if key.trim().is_empty() || !valid_feed(raw) {
        return None;
    }
    Some((key, raw))
}
fn valid_feed(raw: &str) -> bool {
    tauri::Url::parse(raw).is_ok_and(|u| {
        u.scheme() == "https"
            && u.host_str().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && u.fragment().is_none()
            && u.query().is_none()
            && u.path()
                .ends_with(&format!("/{EDITION}/stable/latest.json"))
    })
}
#[cfg(desktop)]
pub fn attach(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    if let Some((key, _)) = config() {
        return builder.plugin(tauri_plugin_updater::Builder::new().pubkey(key).build());
    }
    builder
}
#[derive(Deserialize)]
struct Envelope {
    payload: String,
    signature: String,
}
#[derive(Deserialize)]
struct Feed {
    edition: String,
    channel: String,
    version: String,
    platforms: BTreeMap<String, Asset>,
}
#[derive(Deserialize)]
struct Asset {
    size: usize,
    sha256: String,
    signature: String,
}
fn target() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("android", "aarch64" | "x86_64") => Some("android.apk"),
        ("windows", "x86_64") => Some("windows-x64.msi"),
        ("macos", "aarch64" | "x86_64") => Some("macos-universal.app.tar.gz"),
        _ => None,
    }
}
fn decode(s: &str) -> R<String> {
    String::from_utf8(STANDARD.decode(s.trim()).map_err(|_| INVALID)?).map_err(|_| INVALID)
}
fn verify(key: &str, bytes: &[u8], sig: &str, version: &str) -> R<()> {
    let key = PublicKey::decode(&decode(key)?).map_err(|_| INVALID)?;
    let sig = Signature::decode(&decode(sig)?).map_err(|_| INVALID)?;
    key.verify(bytes, &sig, true).map_err(|_| INVALID)?;
    let versions: Vec<_> = sig
        .trusted_comment()
        .split('\t')
        .filter_map(|s| s.strip_prefix("version:"))
        .collect();
    if versions != [version] {
        return Err(INVALID);
    }
    Ok(())
}
fn parse(key: &str, data: &[u8], platform: &str, current: &str) -> R<Option<(String, Asset)>> {
    let env: Envelope = serde_json::from_slice(data).map_err(|_| INVALID)?;
    let bytes = STANDARD.decode(env.payload).map_err(|_| INVALID)?;
    let mut feed: Feed = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    verify(key, &bytes, &env.signature, &feed.version)?;
    let version = semver::Version::parse(&feed.version).map_err(|_| INVALID)?;
    if feed.edition != EDITION
        || feed.channel != "stable"
        || !version.pre.is_empty()
        || !version.build.is_empty()
    {
        return Err(INVALID);
    }
    let asset = feed.platforms.remove(platform).ok_or("unavailable")?;
    if asset.size == 0
        || asset.size > 256 * 1024 * 1024
        || asset.sha256.len() != 64
        || !asset.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        || asset.signature.is_empty()
    {
        return Err(INVALID);
    }
    if version <= semver::Version::parse(current).map_err(|_| INVALID)? {
        return Ok(None);
    }
    Ok(Some((feed.version, asset)))
}
fn verify_package(key: &str, data: &[u8], a: &Asset, v: &str) -> R<()> {
    if data.len() != a.size || format!("{:x}", Sha256::digest(data)) != a.sha256 {
        return Err(INVALID);
    }
    verify(key, data, &a.signature, v)
}
async fn fetch(
    client: &reqwest::Client,
    url: &str,
    cookie: Option<&str>,
    size: Option<usize>,
    app: &tauri::AppHandle,
) -> R<Vec<u8>> {
    let mut req = client
        .get(url)
        .timeout(Duration::from_secs(if size.is_some() { 420 } else { 20 }))
        .header("Cache-Control", "no-cache");
    if let Some(c) = cookie {
        req = req.header(reqwest::header::COOKIE, c)
    }
    let mut res = req.send().await.map_err(|_| "network")?;
    match res.status().as_u16() {
        200 => (),
        401 | 403 => return Err("login"),
        _ => return Err("network"),
    }
    let limit = size.unwrap_or(65536);
    if res.content_length().is_some_and(|n| n > limit as u64) {
        return Err(INVALID);
    }
    let mut bytes = Vec::new();
    let mut progress = 0;
    while let Some(chunk) = res.chunk().await.map_err(|_| "network")? {
        if bytes.len() + chunk.len() > limit {
            return Err(INVALID);
        }
        bytes.extend_from_slice(&chunk);
        if let Some(total) = size {
            let n = bytes.len() * 100 / total;
            if n > progress {
                progress = n;
                let _ = app.emit("update-progress", n);
            }
        }
    }
    Ok(bytes)
}
#[tauri::command]
pub async fn updates(app: tauri::AppHandle, expected: Option<String>) -> Result<String, String> {
    run(app, expected).await.map_err(str::to_string)
}
async fn run(app: tauri::AppHandle, expected: Option<String>) -> R<String> {
    let (Some((key, url)), Some(platform)) = (config(), target()) else {
        return Ok("offline".into());
    };
    let mut pending = PENDING.try_lock().map_err(|_| "busy")?;
    let old = pending.take();
    let cookie: Option<String> = None;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "network")?;
    let bytes = fetch(&client, url, cookie.as_deref(), None, &app).await?;
    let Some((v, asset)) = parse(key, &bytes, platform, env!("CARGO_PKG_VERSION"))? else {
        return Ok("current".into());
    };
    let ticket = (v.clone(), asset.sha256.clone());
    if let Some(requested) = expected {
        if requested != v || old.as_ref() != Some(&ticket) {
            return Err("changed");
        }
    } else {
        *pending = Some(ticket);
        return Ok(v);
    }
    #[cfg(target_os = "android")]
    {
        let plugin = &app.state::<crate::Share>().0;
        let result = plugin
            .run_mobile_plugin::<serde_json::Value>("allowUpdate", serde_json::json!({}))
            .map_err(|_| "permission")?;
        if result["ready"] != true {
            return Ok("permission".into());
        }
    }
    let package = format!(
        "{}/{}/{}",
        url.strip_suffix("/latest.json").ok_or(INVALID)?,
        v,
        platform
    );
    let data = fetch(&client, &package, cookie.as_deref(), Some(asset.size), &app).await?;
    verify_package(key, &data, &asset, &v)?;

    #[cfg(target_os = "android")]
    {
        let path = app
            .path()
            .app_cache_dir()
            .map_err(|_| "install")?
            .join("verified-update.apk");
        std::fs::write(&path, data).map_err(|_| "install")?;
        let result = app
            .state::<crate::Share>()
            .0
            .run_mobile_plugin::<serde_json::Value>(
                "installUpdate",
                serde_json::json!({"version":v}),
            )
            .map_err(|_| "install")?;
        if result["ready"] != true {
            return Err("install");
        }
        return Ok("installer".into());
    }
    #[cfg(desktop)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let updater = app
            .updater_builder()
            .endpoints(vec![tauri::Url::parse(url).map_err(|_| INVALID)?])
            .map_err(|_| INVALID)?
            .build()
            .map_err(|_| INVALID)?;
        let u = updater
            .restore_update(
                serde_json::json!({"version":v,"url":package,"signature":asset.signature}),
            )
            .map_err(|_| INVALID)?
            .ok_or(INVALID)?;
        u.verify(&data).map_err(|_| INVALID)?;
        u.install(data).map_err(|_| "install")?;
        app.restart()
    }
    #[cfg(target_os = "ios")]
    Err("unavailable")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn update_boundaries() {
        let url = format!("https://stanleydapps.com/updates/v1/{EDITION}/stable/latest.json");
        assert!(valid_feed(&url));
        for bad in [
            url.replace("https:", "http:"),
            url.replace(EDITION, "other"),
            url.replace("https://", "https://user@"),
            format!("{url}?token=x"),
        ] {
            assert!(!valid_feed(&bad))
        }
        assert!(parse("bad", b"{}", "android.apk", "0.0.1").is_err());
    }
    #[test]
    fn signed_fixture() {
        let Ok(path) = std::env::var("SDA_TEST_FEED") else {
            return;
        };
        let p = std::path::Path::new(&path);
        let key = std::fs::read_to_string(p.join("key.pub")).unwrap();
        let file = std::fs::read(p.join("latest.json")).unwrap();
        // Validate both a stand-alone Mac feed and the combined stable feed.
        let env: Envelope = serde_json::from_slice(&file).unwrap();
        let feed: Feed = serde_json::from_slice(&STANDARD.decode(env.payload).unwrap()).unwrap();
        let platforms = ["android.apk", "windows-x64.msi", "macos-universal.app.tar.gz"];
        assert!(!feed.platforms.is_empty());
        assert!(feed.platforms.keys().all(|name| platforms.contains(&name.as_str())));
        for platform in feed.platforms.keys().map(String::as_str) {
            let (v, a) = parse(&key, &file, platform, "0.0.1").unwrap().unwrap();
            assert!(parse(&key, &file, platform, &v).unwrap().is_none());
            assert!(parse(&key, &file, platform, "99.0.0").unwrap().is_none());
            let mut bytes = std::fs::read(p.join(&v).join(platform)).unwrap();
            verify_package(&key, &bytes, &a, &v).unwrap();
            assert!(verify(&key, &bytes, &a.signature, "0.0.1").is_err());
            bytes[0] ^= 1;
            assert!(verify_package(&key, &bytes, &a, &v).is_err());
            assert!(verify(&key, &bytes, &a.signature, &v).is_err());
        }
        assert!(parse(&key, &file, "other", "0.0.1").is_err());
        let mut envelope: serde_json::Value = serde_json::from_slice(&file).unwrap();
        let mut bytes = STANDARD
            .decode(envelope["payload"].as_str().unwrap())
            .unwrap();
        bytes.push(b' ');
        envelope["payload"] = serde_json::json!(STANDARD.encode(bytes));
        assert!(parse(
            &key,
            &serde_json::to_vec(&envelope).unwrap(),
            feed.platforms.keys().next().unwrap(),
            "0.0.1"
        )
        .is_err());
    }
}
