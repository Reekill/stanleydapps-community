mod communications;
mod updates;
mod preferences;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::{
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
#[cfg(desktop)]
mod bridge;
mod integrations;
mod network;
mod store;
#[cfg(test)]
mod tests;
use network::health_url;
type Result<T> = std::result::Result<T, String>;
const LIMIT: usize = 5 * 1024 * 1024;
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().ok_or_else(|| format!("Missing {k}"))
}
fn clean<'a>(v: &'a Value, k: &str, n: usize) -> Result<&'a str> {
    let s = text(v, k)?.trim();
    if s.is_empty() || s.chars().count() > n || s.chars().any(char::is_control) {
        return Err(format!("Invalid {k}"));
    }
    Ok(s)
}
fn filename(v: &Value) -> Result<&str> {
    let n = clean(v, "name", 120)?;
    if n.contains(['/', '\\']) {
        return Err("Invalid file name".into());
    }
    Ok(n)
}
fn decode_file(v: &Value) -> Result<Vec<u8>> {
    let data = B64.decode(text(v, "data")?).map_err(err)?;
    if data.is_empty() || data.len() > LIMIT {
        return Err("Select a nonempty file up to 5 MiB".into());
    }
    Ok(data)
}
struct AppData {
    db: Mutex<rusqlite::Connection>,
    client: reqwest::Client,
    remote: Mutex<Option<(String, String)>>,
}
#[tauri::command]
async fn desk(state: tauri::State<'_, AppData>, action: String, body: Value) -> Result<Value> {
    if action == "current-origin" {
        return Ok(json!(state
            .remote
            .lock()
            .map_err(err)?
            .as_ref()
            .map(|v| v.0.clone())));
    }
    if action == "connect" {
        let origin = network::origin(text(&body, "origin")?)?;
        let secret = clean(&body, "key", 64)?.to_owned();
        let rows = network::relay(&state, &origin, &secret, "device-session", &Value::Null).await?;
        if rows["paired"] != true {
            return Err("Invalid Community server".into());
        }
        *state.remote.lock().map_err(err)? = Some((origin, secret));
        return Ok(json!({}));
    }
    if action == "disconnect" {
        *state.remote.lock().map_err(err)? = None;
        return Ok(json!({}));
    }
    if action == "gateway" {
        return integrations::request(&state.client, &body).await;
    }
    let remote = state.remote.lock().map_err(err)?.clone();
    if let Some((url, k)) = remote {
        if matches!(
            action.as_str(),
            "restore-backup"
                | "check-backup"
                | "snapshot"
                | "tick"
                | "agenda"
                | "plan"
                | "remove-plan"
                | "complete-plan"
        ) || action.starts_with("drive-")
        {
            return Err("Device mode required".into());
        }
        if action.starts_with("s3-") {
            return Err("Switch to device mode before using direct S3".into());
        }
        return network::relay(&state, &url, &k, &action, &body).await;
    }
    if action == "probe" {
        network::probe(&state, text(&body, "id")?).await?;
        return Ok(json!({}));
    }
    if action.starts_with("s3-") {
        return network::objects(&action, &body).await;
    }
    let mut db = state.db.lock().map_err(err)?;
    store::apply(&mut db, &action, &body)
}
#[cfg(target_os = "android")]
struct Share(tauri::plugin::PluginHandle<tauri::Wry>);
#[tauri::command]
async fn publish_backup(app: tauri::AppHandle, name: String) -> Result<Value> {
    let id = name
        .strip_prefix("backup-")
        .and_then(|s| s.strip_suffix(".sdab"))
        .ok_or("Invalid copy")?;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid copy".into());
    }
    #[cfg(target_os = "android")]
    return app
        .state::<Share>()
        .0
        .run_mobile_plugin::<Value>("backup", json!({"text":name}))
        .map_err(err);
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Android only".into())
    }
}
#[tauri::command]
fn compose(app: tauri::AppHandle, kind: String) -> Result<()> {
    if !matches!(kind.as_str(), "phone" | "mail") {
        return Err("Invalid app".into());
    }
    #[cfg(target_os = "android")]
    {
        app.state::<Share>()
            .0
            .run_mobile_plugin::<Value>("compose", json!({"text":kind}))
            .map_err(err)?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Android only".into())
    }
}
#[tauri::command]
fn share_text(app: tauri::AppHandle, summary: String) -> Result<()> {
    #[cfg(target_os = "android")]
    {
        if summary.len() > 8000 {
            return Err("Selection too large".into());
        }
        app.state::<Share>()
            .0
            .run_mobile_plugin::<Value>("share", json!({"text":summary}))
            .map_err(err)?;
        Ok(())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, summary);
        Err("Use copy on desktop".into())
    }
}
#[cfg(desktop)]
fn tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::{
        menu::{Menu, MenuItem},
        tray::TrayIconBuilder,
    };
    let open = MenuItem::with_id(app, "open", "Open Community", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "exit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::new()
        .tooltip("StanleyDApps Community")
        .icon(app.default_window_icon().unwrap().clone())
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            #[cfg(windows)]
            "open" => communications::reopen(app),
            #[cfg(not(windows))]
            "open" => {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "exit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(windows)]
    let context = {
        let mut c=context;
        if communications::starting_hidden() {
            let w=&mut c.config_mut().app.windows[0];
            w.visible=false;
            w.focus=false;
        }
        c
    };
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    #[cfg(desktop)]
    #[cfg(windows)]
    if let Some(arg)=std::env::args().nth(1).filter(|arg|matches!(arg.as_str(),"--link-communications"|"--check-communications")){
        println!("{}",communications::check_device(arg=="--link-communications"));
        return;
    }
    #[cfg(desktop)]
    if std::env::args().nth(1).as_deref() == Some("--mcp") {
        let base = dirs::data_dir().expect("User data directory missing");
        let path = base
            .join("com.stanleydapps.community")
            .join("community.sqlite");
        if let Ok(db) =
            rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
        {
            if db.execute_batch("PRAGMA foreign_keys=ON;PRAGMA secure_delete=ON;PRAGMA busy_timeout=3000;").is_ok() {
                let _ = bridge::serve(&db);
            }
        }
        return;
    }
    let builder = tauri::Builder::default();
    #[cfg(windows)] let builder=builder.plugin(tauri_plugin_single_instance::init(|app,_,_|communications::reopen(app)));
    let builder=builder.manage(communications::Hub::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("community-share")
            .setup(|app, api| {
                let handle = api.register_android_plugin(
                    "com.stanleydapps.community",
                    "CommunitySharePlugin",
                )?;
                app.manage(Share(handle));
                Ok(())
            })
            .build(),
    );
    #[cfg(desktop)]
    let builder = updates::attach(builder);
    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            #[cfg(windows)] if communications::keep(window.app_handle())&&!communications::talking(window.app_handle()){return}
            api.prevent_close();
            let _ = window.hide();
        }
    });
    let builder=builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = store::open(&dir.join("community.sqlite")).map_err(std::io::Error::other)?;
            app.manage(AppData {
                db: Mutex::new(db),
                client: network::client(),
                remote: Mutex::new(None),
            });
            #[cfg(desktop)]
            tray(app)?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let state = handle.state::<AppData>();
                    let jobs = state
                        .db
                        .lock()
                        .ok()
                        .and_then(|db| store::due(&db).ok())
                        .unwrap_or_default();
                    for (sid, _) in jobs {
                        let st = handle.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = network::probe(&st.state::<AppData>(), &sid).await;
                        });
                    }
                    tokio::time::sleep(Duration::from_secs(15)).await;
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            communications::communications,
            preferences::ui_preferences,
            desk,
            share_text,
            compose,
            publish_backup,
            updates::updates
        ])
        .build(context).expect("Application initialization failed");
    #[cfg(windows)]
    builder.run(communications::lifecycle);
    #[cfg(not(windows))]
    builder.run(|_,_|{});
}
