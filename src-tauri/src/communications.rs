//! Mail and phone transport. Credentials never go into URLs or events.
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use futures_util::{SinkExt, StreamExt};
use reqwest::{
    multipart::{Form, Part},
    Client, Url,
};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::Manager;
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

#[cfg(windows)]
#[path = "wake.rs"]
mod wake;
#[cfg(windows)]
pub fn starting_hidden() -> bool {
    std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--receive")
        && wake::saved().is_some_and(|v| v["manual"] != true)
}
type R<T> = Result<T, &'static str>;
#[derive(Clone)]
struct Auth {
    origin: String,
    header: &'static str,
    credential: String,
}
impl Auth {
    fn custom(b: &Value) -> R<Self> {
        let u = Url::parse(text(b, "origin")).map_err(|_| "origin")?;
        if u.scheme() != "https"
            || u.host_str().is_none()
            || u.path() != "/"
            || u.port() == Some(0)
            || !u.username().is_empty()
            || u.password().is_some()
            || u.query().is_some()
            || u.fragment().is_some()
        {
            return Err("origin");
        }
        let key = text(b, "token");
        if !(24..=512).contains(&key.len()) || !key.bytes().all(|c| c.is_ascii_graphic()) {
            return Err("token");
        }
        Ok(Self {
            origin: u.origin().ascii_serialization(),
            header: "authorization",
            credential: format!("Bearer {key}"),
        })
    }
}
struct Line {
    auth: Auth,
    http: Client,
    events: Mutex<Channel<Value>>,
    standby: bool,
    boot: bool,
    device: String,
    #[cfg(windows)]
    refresh_sms: tokio::sync::Notify,
    replay: Mutex<(Option<Value>, Option<Value>)>,
    app: AppHandle,
    alerts: bool,
    ru: bool,
}
impl Line {
    fn conversation(&self, _start: bool) -> R<()> {
        #[cfg(target_os = "android")]
        {
            self.app
                .state::<crate::Share>()
                .0
                .run_mobile_plugin::<Value>(
                    if _start {
                        "beginConversation"
                    } else {
                        "endConversation"
                    },
                    json!({}),
                )
                .map_err(|_| "microphone")?;
        }
        Ok(())
    }
}
struct Connection {
    id: String,
    line: Arc<Line>,
    tx: mpsc::Sender<Message>,
    tasks: Vec<tauri::async_runtime::JoinHandle<()>>,
}
impl Drop for Connection {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort()
        }
        let _ = self.line.conversation(false);
    }
}
#[derive(Default)]
pub struct Hub(Mutex<Option<Connection>>);
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
fn form(b: &Value) -> R<Form> {
    let mut form = Form::new();
    for k in ["box", "id", "peer", "subject", "body", "parent", "version"] {
        if let Some(v) = b.get(k).filter(|v| !v.is_null()) {
            form = form.text(
                k,
                v.as_str()
                    .map(String::from)
                    .unwrap_or_else(|| v.to_string()),
            )
        }
    }
    if let Some(keep) = b["keep"].as_array() {
        for id in keep.iter().take(15) {
            form = form.text("keep", id.as_str().ok_or("file")?.to_owned())
        }
    }
    let mut n = 0;
    if let Some(fs) = b["files"].as_array() {
        if fs.len() > 15 {
            return Err("file");
        }
        for f in fs {
            let bytes = B64.decode(text(f, "data")).map_err(|_| "file")?;
            n += bytes.len();
            if n > 12 * 1024 * 1024 {
                return Err("file");
            }
            let name = text(f, "name");
            if name.is_empty() || name.contains(['\r', '\n', '/', '\\']) {
                return Err("file");
            }
            form = form.part("file", Part::bytes(bytes).file_name(name.to_owned()))
        }
    }
    Ok(form)
}
impl Line {
    fn notify(&self, en: &str, ru: &str) {
        if self.alerts {
            let result = self
                .app
                .notification()
                .builder()
                .title(if cfg!(test) { "StanleyDApps · TEST" } else { "StanleyDApps" })
                .body(if self.ru { ru } else { en })
                .show();
            #[cfg(test)]
            assert!(result.is_ok(), "OS notification was rejected");
            #[cfg(not(test))]
            let _ = result;
        }
    }
    fn emit(&self, v: Value) {
        let kind = text(&v, "type");
        #[cfg(windows)]
        if self.alerts && matches!(kind, "changed" | "peers") {
            self.refresh_sms.notify_one();
        }
        if self.standby {
            if let Ok(mut pending) = self.replay.lock() {
                match kind {
                    "peers" => pending.0 = Some(v.clone()),
                    "incoming" | "ringing" | "active" | "connecting" => pending.1 = Some(v.clone()),
                    "offline" => *pending = (None, None),
                    "ended" | "error" => pending.1 = None,
                    _ => {}
                }
            }
            #[cfg(windows)]
            if kind == "incoming" {
                reopen(&self.app)
            }
        }
        if let Ok(ch) = self.events.lock() {
            let _ = ch.send(v);
        }
    }
    async fn fetch(&self, op: &str, b: &Value) -> R<Value> {
        Self::request(&self.auth, &self.http, op, b).await
    }
    async fn request(auth: &Auth, http: &Client, op: &str, b: &Value) -> R<Value> {
        let (prefix, route, post) = match op {
            "list" | "message" | "file" => ("mail-center", op, false),
            "send" | "draft" | "update" => ("mail-center", op, true),
            "state" | "voicemail" => ("phone", op, false),
            "sms" | "seen" => ("phone", op, true),
            "pushPair" => ("phone", "wake/pair", true),
            "pushStatus" => ("phone", "wake/status", true),
            "pushRemove" => ("phone", "wake/remove", true),
            _ => return Err("route"),
        };
        if matches!(op, "send" | "sms") && b["confirm"] != true {
            return Err("confirm");
        }
        let mut url = Url::parse(&format!("{}/api/admin/{prefix}/{route}", auth.origin))
            .map_err(|_| "origin")?;
        let mut req = if post {
            let r = http
                .post(url)
                .header("origin", &auth.origin)
                .header("x-mail-center", "1");
            if matches!(op, "send" | "draft") {
                r.multipart(form(b)?)
            } else {
                r.json(b)
            }
        } else {
            for k in [
                "id",
                "q",
                "box",
                "folder",
                "offset",
                "project",
                "smsOffset",
                "kind",
            ] {
                if let Some(v) = b.get(k).filter(|v| !v.is_null()) {
                    if v.is_number() || v.is_string() {
                        url.query_pairs_mut().append_pair(
                            k,
                            &v.as_str()
                                .map(String::from)
                                .unwrap_or_else(|| v.to_string()),
                        );
                    }
                }
            }
            http.get(url)
        }
        .header(auth.header, &auth.credential)
        .send()
        .await
        .map_err(|_| "network")?;
        if !req.status().is_success() {
            return Err(match req.status().as_u16() {
                401 | 403 => "denied",
                409 => "conflict",
                429 => "limit",
                404 => "missing",
                _ => "server",
            });
        }
        let blob = matches!(op, "file" | "voicemail");
        let mut body = Vec::new();
        while let Some(chunk) = req.chunk().await.map_err(|_| "network")? {
            if body.len() + chunk.len()
                > if blob {
                    13 * 1024 * 1024
                } else {
                    3 * 1024 * 1024
                }
            {
                return Err("size");
            }
            body.extend(chunk);
        }
        if blob {
            return Ok(json!({"data":B64.encode(body)}));
        }
        serde_json::from_slice(&body).map_err(|_| "format")
    }
    #[cfg(windows)]
    async fn background_sms(&self) {
        if !self.alerts {
            return;
        }
        let mut newest = None;
        loop {
            if let Ok(state) = self.fetch("state", &json!({"offset":100000})).await {
                if let Some(messages) = state["messages"].as_array() {
                    if new_sms(messages, &mut newest) {
                        self.notify("New SMS", "Новое SMS");
                    }
                }
            }
            // Debounce bursts from a single phone state change.
            let _ =
                tokio::time::timeout(Duration::from_secs(120), self.refresh_sms.notified()).await;
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }
    }
    async fn inbox(&self) {
        let mut last = None;
        let mut failed = false;
        loop {
            match self.fetch("list", &json!({"folder":"inbox"})).await {
                Ok(v) if v["rows"].is_array() => {
                    let rows = v["rows"].as_array().unwrap();
                    let top = rows.iter().filter_map(|m| m["ts"].as_i64()).max().unwrap_or(0);
                    let count = rows
                        .iter()
                        .filter(|m| {
                            m["ts"].as_i64().unwrap_or(0) > last.unwrap_or(i64::MAX)
                                && (m["unread"] == 1 || m["unread"] == true)
                        })
                        .count();
                    if count > 0 {
                        self.notify("New mail", "Новая почта")
                    }
                    if failed || last != Some(top) {
                        self.emit(json!({"type":"mail","count":count,"data":v}))
                    }
                    last = Some(top.max(last.unwrap_or(0)));
                    failed = false;
                }
                r => {
                    if !failed {
                        self.emit(json!({"type":"mailError","reason":r.err().unwrap_or("format")}))
                    }
                    failed = true
                }
            }
            tokio::time::sleep(Duration::from_secs(if failed { 90 } else { 45 })).await;
        }
    }
    async fn voice(&self, rx: &mut mpsc::Receiver<Message>) -> R<()> {
        let mut ws = Self::socket(&self.auth).await?;
        let name = if cfg!(target_os = "android") {
            "Android"
        } else {
            "Desktop"
        };
        while rx.try_recv().is_ok() {}
        ws.send(Message::text(
            json!({"type":"hello","name":name,"wake":self.device}).to_string(),
        ))
        .await
        .map_err(|_| "offline")?;
        let mut active = false;
        loop {
            tokio::select! {
              frame=rx.recv()=>{let f=frame.ok_or("closed")?;
                if active||!f.is_binary(){tokio::time::timeout(Duration::from_secs(6),ws.send(f)).await.map_err(|_|"offline")?.map_err(|_|"offline")?}
              },
              incoming=tokio::time::timeout(Duration::from_secs(80),ws.next())=>match incoming{
                Ok(Some(Ok(Message::Binary(data)))) if active&&data.len()<=8192&&data.len()%2==0=>self.emit(json!({"type":"pcm","data":B64.encode(data)})),
                Ok(Some(Ok(Message::Text(t))))=>{
                  let v:Value=serde_json::from_str(&t).map_err(|_|"format")?;
                  match text(&v,"type"){
                    "active"=>active=true,
                    "ended"|"error"=>{active=false;let _=self.conversation(false);},
                    "incoming"=>self.notify("Incoming call","Входящий звонок"),
                    "changed"|"peers"|"ringing"|"connecting"=>{},
                    "alert"=>self.notify("Missed call","Пропущенный звонок"),
                    _=>continue
                  }
                  self.emit(v);
                },
                Ok(Some(Ok(Message::Ping(_))))=>{ws.flush().await.map_err(|_|"offline")?},
                Ok(Some(Ok(Message::Pong(_))))|Ok(Some(Ok(Message::Binary(_))))=>{},
                _=>return Err("offline")
              }
            }
        }
    }
}
fn signal(v: &Value) -> R<Message> {
    match text(v, "type") {
        "pcm" => {
            let d = B64.decode(text(v, "data")).map_err(|_| "format")?;
            if d.len() > 8192 || d.len() % 2 != 0 {
                return Err("size");
            }
            return Ok(Message::binary(d));
        }
        "dial" if !text(v, "number").is_empty() && v["confirm"] != true => return Err("confirm"),
        "answer" | "hangup" | "dial" => {}
        _ => return Err("route"),
    }
    let msg = v.to_string();
    if msg.len() > 4096 {
        return Err("size");
    }
    Ok(Message::text(msg))
}
#[tauri::command]
pub async fn communications(
    app: AppHandle,
    hub: State<'_, Hub>,
    op: String,
    id: String,
    body: Value,
    webview: tauri::Webview,
    events: Option<tauri::ipc::JavaScriptChannelId>,
) -> R<Value> {
    #[cfg(target_os = "android")]
    if op == "pickPhone" {
        return app.state::<crate::Share>().0
            .run_mobile_plugin::<Value>("pickPhone", json!({}))
            .map_err(|_| "picker");
    }
    if op == "standby" {
        #[cfg(target_os = "android")]
        {
            let cfg = reception(&app, "stored", "", None)?;
            return Ok(
                json!({"boot":cfg["boot"]==true,"manual":cfg["manual"]==true,"alerts":cfg["alerts"]==true,"running":cfg["credential"].is_string(),"account":cfg["header"]=="cookie"}),
            );
        }
        #[cfg(not(target_os = "android"))]
        {
            let c = hub.0.lock().map_err(|_| "closed")?;
            #[cfg(windows)]
            if c.is_none() {
                if let Some(v) = wake::saved() {
                    return Ok(
                        json!({"running":true,"boot":v["manual"]!=true,"manual":v["manual"]==true,"account":v["account"]==true}),
                    );
                }
            }
            return Ok(c
                .as_ref()
                .filter(|c| c.line.standby)
                .map(|c| json!({"running":true,"boot":c.line.boot,"account":c.line.auth.header=="cookie"}))
                .unwrap_or(json!({"running":false})));
        }
    }
    if op == "cancelStandby" {
        #[cfg(windows)]
        wake::clear()?;
        #[cfg(target_os = "android")]
        reception(&app, "stop", "", None)?;
        *hub.0.lock().map_err(|_| "closed")? = None;
        return Ok(json!(true));
    }
    if op == "open" {
        #[allow(unused_variables)]
        let restore = body["restore"] == true;
        let bg = body["standby"] == true
            && body["alerts"] == true
            && cfg!(any(windows, target_os = "android"));
        let channel = events.ok_or("events")?.channel_on(webview);
        let boot = bg && body["boot"] == true;
        #[cfg(windows)]
        if restore && keep(&app) {
            let mut lock = hub.0.lock().map_err(|_| "closed")?;
            let existing = lock.as_mut().filter(|c| c.line.standby).ok_or("closed")?;
            if existing.line.auth.header == "cookie" {
                return Err("denied");
            }
            existing.id = id;
            *existing.line.events.lock().map_err(|_| "closed")? = channel;
            let replay = existing.line.replay.lock().map_err(|_| "closed")?;
            let target = existing.line.events.lock().map_err(|_| "closed")?;
            for item in [&replay.0, &replay.1].into_iter().flatten() {
                let _ = target.send(item.clone());
            }
            return Ok(json!(true));
        }
        #[allow(unused_mut)]
        let mut source = body.clone();
        #[cfg(windows)]
        if restore {
            source = wake::saved().ok_or("closed")?;
            if (!boot && source["manual"] != true) || source["account"] != body["account"] {
                return Err("closed");
            }
        }
        #[cfg(target_os = "android")]
        if restore {
            let cfg = reception(&app, "stored", "", None)?;
            if cfg["header"] == "authorization" {
                source = json!({"origin":cfg["origin"],"token":text(&cfg,"credential").strip_prefix("Bearer ").ok_or("closed")?});
            } else if cfg["header"] != "cookie" {
                return Err("closed");
            }
        }

        let auth = device_auth(&source).await?;
        let http = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(40))
            .connect_timeout(Duration::from_secs(12))
            .build()
            .map_err(|_| "network")?;
        let line = Arc::new(Line {
            http,
            app,
            events: Mutex::new(channel),
            standby: bg,
            boot,
            device: if bg {
                text(&body, "device").chars().take(64).collect()
            } else {
                String::new()
            },
            #[cfg(windows)]
            refresh_sms: tokio::sync::Notify::new(),
            replay: Mutex::new((None, None)),
            auth,
            alerts: body["alerts"] == true,
            ru: body["ru"] == true,
        });
        let (tx, mut rx) = mpsc::channel(12);
        #[cfg(target_os = "android")]
        if bg {
            let saved = json!({"boot":boot,"device":line.device,"header":line.auth.header,"origin":line.auth.origin,"credential":line.auth.credential,"ru":line.ru});
            let mut lock = hub.0.lock().map_err(|_| "closed")?;
            {
                let callback = line.events.lock().map_err(|_| "closed")?;
                reception(&line.app, "open", &saved.to_string(), Some(&callback))?;
            }
            *lock = Some(Connection {
                id,
                line,
                tx,
                tasks: vec![],
            });
            return Ok(json!(true));
        }
        #[cfg(target_os = "android")]
        if !restore {
            reception(&line.app, "stop", "", None)?;
            if line.auth.header == "authorization" && text(&body,"token").len() == 10 {
                let paired = json!({"manual":true,"alerts":line.alerts,"boot":false,"header":line.auth.header,
                    "origin":line.auth.origin,"credential":line.auth.credential});
                reception(&line.app, "remember", &paired.to_string(), None)?;
            }
        }
        #[cfg(windows)]
        let sms = line.clone();
        #[cfg(windows)]
        if !restore || (boot && source["manual"] == true) {
            if boot {
                wake::enable(&line.auth)?
            } else if text(&body, "token").len() == 10 {
                wake::remember_device(&line.auth)?
            } else if wake::saved().is_some() {
                wake::clear()?
            }
        }
        let a = line.clone();
        let b = line.clone();
        let mut lock = hub.0.lock().map_err(|_| "closed")?;
        *lock = Some(Connection {
            id,
            line,
            tx,
            tasks: vec![
                #[cfg(windows)]
                tauri::async_runtime::spawn(async move { sms.background_sms().await }),
                tauri::async_runtime::spawn(async move { a.inbox().await }),
                tauri::async_runtime::spawn(async move {
                    let mut delay = 2;
                    loop {
                        let now = std::time::Instant::now();
                        let _ = b.voice(&mut rx).await;
                        let _ = b.conversation(false);
                        b.emit(json!({"type":"offline"}));
                        if now.elapsed().as_secs() > 45 {
                            delay = 2
                        }
                        tokio::time::sleep(Duration::from_secs(delay)).await;
                        delay = (delay * 2).min(60);
                    }
                }),
            ],
        });
        return Ok(json!(true));
    }
    let line = {
        let mut lock = hub.0.lock().map_err(|_| "closed")?;
        let c = lock.as_ref().filter(|c| c.id == id).ok_or("closed")?;
        if op == "close" {
            #[cfg(windows)]
            if c.line.boot
                || (body["forget"] == true && wake::saved().is_some_and(|v| v["manual"] == true))
            {
                wake::clear()?
            }
            #[cfg(target_os = "android")]
            if c.line.standby || body["forget"] == true {
                reception(&app, "stop", "", None)?;
            }
            *lock = None;
            return Ok(json!(true));
        }
        if op == "signal" {
            let frame = signal(&body)?;
            let kind = text(&body, "type");
            if matches!(kind, "answer" | "dial") {
                c.line.conversation(true)?
            }
            if kind == "hangup" {
                let _ = c.line.conversation(false);
            }
            #[cfg(target_os = "android")]
            if c.line.standby {
                if reception(&app, "signal", &body.to_string(), None).is_err() {
                    if kind != "pcm" {
                        let _ = c.line.conversation(false);
                    }
                    return Err("offline");
                }
                return Ok(json!(true));
            }
            if c.tx.try_send(frame).is_err() {
                if kind != "pcm" {
                    let _ = c.line.conversation(false);
                }
                return Err("busy");
            }
            return Ok(json!(true));
        }
        c.line.clone()
    };
    if matches!(op.as_str(), "pushPair" | "pushRemove" | "pushStatus") {
        if !line.standby || line.device.len() < 16 {
            return Err("standby");
        }
        let reply = line
            .fetch(
                &op,
                &json!({"device":line.device,"edition":env!("CARGO_PKG_NAME"),"ru":line.ru}),
            )
            .await
            .map_err(|_| "gateway")?;
        if op == "pushPair" {
            let ticket = text(&reply, "ticket");
            if ticket.len() != 43
                || !ticket
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            {
                return Err("gateway");
            }
            let url = format!("{}/api/admin/phone/wake/#{}", line.auth.origin, ticket);
            #[cfg(windows)]
            wake::browser(&url)?;
            #[cfg(target_os = "android")]
            reception(&line.app, "browser", &url, None)?;
            return Ok(json!({"opened":true}));
        }
        return Ok(json!({"paired":reply["paired"]==true}));
    }
    line.fetch(&op, &body).await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict() {
        for host in [
            "http://host",
            "https://user@host",
            "https://host/other",
            "https://host?x=a",
            "file:///tmp",
        ] {
            assert!(
                Auth::custom(&json!({"origin":host,"token":"123456789012345678901234"})).is_err()
            )
        }
        assert!(signal(&json!({"type":"dial","number":"+000"})).is_err());
        assert!(signal(&json!({"type":"hello"})).is_err());
        assert!(signal(&json!({"type":"pcm","data":"AA=="})).is_err());
        assert!(form(&json!({"files":[{"name":"../a","data":"YQ=="}]})).is_err());
    }
}

#[cfg(target_os = "android")]
fn reception(
    app: &AppHandle,
    op: &str,
    payload: &str,
    events: Option<&Channel<Value>>,
) -> R<Value> {
    let mut data = json!({"op":op,"payload":payload});
    if let Some(channel) = events {
        data["events"] = serde_json::to_value(channel).map_err(|_| "events")?;
    }
    app.state::<crate::Share>()
        .0
        .run_mobile_plugin::<Value>("reception", data)
        .map_err(|_| "standby")
}
#[cfg(windows)]
pub fn reopen(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let window = handle.get_webview_window("main").or_else(|| {
            let cfg = handle.config().app.windows.first()?;
            tauri::WebviewWindowBuilder::from_config(&handle, cfg)
                .ok()?
                .build()
                .ok()
        });
        if let Some(w) = window.filter(|_| !cfg!(test)) {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    });
}
#[cfg(windows)]
pub fn keep(app: &AppHandle) -> bool {
    app.try_state::<Hub>().is_some_and(|h| {
        h.0.lock()
            .is_ok_and(|c| c.as_ref().is_some_and(|c| c.line.standby))
    })
}
#[cfg(windows)]
pub fn talking(app: &AppHandle) -> bool {
    app.try_state::<Hub>().is_some_and(|h| {
        h.0.lock().is_ok_and(|c| {
            c.as_ref()
                .is_some_and(|c| c.line.replay.lock().is_ok_and(|r| r.1.is_some()))
        })
    })
}
#[cfg(windows)]
pub fn lifecycle(app: &AppHandle, event: tauri::RunEvent) {
    if let tauri::RunEvent::ExitRequested {
        code: None, api, ..
    } = event
    {
        if keep(app) {
            api.prevent_exit()
        }
    }
}

#[cfg(all(windows, test))]
#[test]
#[ignore = "Requires a WebView2 desktop session"]
fn background_window_cycle() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let mut context = tauri::generate_context!();
    let config = context.config_mut();
    config.identifier.push_str(".standbytest");
    let cfg = &mut config.app.windows[0];
    cfg.visible = false;
    cfg.focus = false;
    cfg.url = tauri::WebviewUrl::External("about:blank".parse().unwrap());
    let app = tauri::Builder::default()
        .any_thread()
        .plugin(tauri_plugin_notification::init())
        .manage(Hub::default())
        .build(context)
        .unwrap();
    let handle = app.handle().clone();
    let ok = Arc::new(AtomicBool::new(false));
    let result = ok.clone();
    let owner = handle.clone();
    let watchdog = ok.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(25));
        if !watchdog.load(Ordering::Acquire) {
            owner.exit(44);
        }
    });
    std::thread::spawn(move || {
        let line=Arc::new(Line{
          app:handle.clone(),http:Client::new(),events:Mutex::new(Channel::new(|_|Ok(()))),
          #[cfg(windows)]
 refresh_sms: tokio::sync::Notify::new(),
 replay: Mutex::new((None,None)),standby:true,boot:false,device:String::new(),alerts:true,ru:false,
          auth:Auth::custom(&json!({"origin":"https://example.invalid","token":"qa-local-inactive-dummy-token"})).unwrap(),
       });
        let (tx, _rx) = mpsc::channel(1);
        *handle.state::<Hub>().0.lock().unwrap() = Some(Connection {
            id: "local".into(),
            line: line.clone(),
            tx,
            tasks: vec![],
        });
        line.emit(json!({"type":"peers","peers":[]}));
        assert!(keep(&handle));
        for _ in 0..150 {
            if handle.get_webview_window("main").is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
        handle.get_webview_window("main").unwrap().close().unwrap();
        for _ in 0..100 {
            if handle.get_webview_window("main").is_none() {
                break;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
        std::thread::sleep(Duration::from_millis(600));
        assert!(handle.get_webview_window("main").is_none() && keep(&handle));
        println!("CLOSED: no window, receiver active");
        let mut cursor = None;
        assert!(!new_sms(&[], &mut cursor));
        assert!(new_sms(&[json!({"dir":"in","ts":1})], &mut cursor));
        line.notify("Test SMS","Тест SMS");
        line.notify("Test mail","Тест почты");
        assert!(handle.get_webview_window("main").is_none());
        line.notify("Test call","Тест звонка");
        println!("TEST NOTIFICATIONS: mail, SMS and call submitted while WebView was closed");
        line.emit(json!({"type":"incoming","id":"local"}));
        for _ in 0..100 {
            if handle.get_webview_window("main").is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(60));
        }
        assert!(handle.get_webview_window("main").is_some() && talking(&handle));
        let events = line.replay.lock().unwrap().clone();
        assert_eq!(events.0.unwrap()["type"], "peers");
        assert_eq!(events.1.unwrap()["id"], "local");
        println!("REOPENED: incoming and peers restored");
        line.emit(json!({"type":"ended"}));
        assert!(!talking(&handle));
        handle.state::<Hub>().0.lock().unwrap().take();
        assert!(!keep(&handle));
        result.store(true, Ordering::Release);
        handle.exit(0);
    });
    let status = app.run_return(lifecycle);
    assert_eq!(status, 0);
    assert!(ok.load(Ordering::Acquire));
}

#[cfg(windows)]
fn new_sms(messages: &[Value], latest: &mut Option<i64>) -> bool {
    let top = messages
        .iter()
        .filter(|m| m["dir"] == "in")
        .filter_map(|m| m["ts"].as_i64())
        .max()
        .unwrap_or(0);
    let changed = latest.is_some_and(|old| top > old);
    *latest = Some(top.max(latest.unwrap_or(0)));
    changed
}
#[cfg(all(test, windows))]
#[test]
fn sms_alerts_skip_history_outgoing_and_repeats() {
    let mut stamp = None;
    let incoming = json!({"ts":100,"dir":"in"});
    assert!(!new_sms(&[incoming.clone()], &mut stamp));
    assert!(!new_sms(&[json!({"ts":101,"dir":"out"})], &mut stamp));
    assert!(!new_sms(&[incoming], &mut stamp));
    assert!(new_sms(&[json!({"ts":102,"dir":"in"})], &mut stamp));
    assert!(!new_sms(&[json!({"ts":102,"dir":"in"})], &mut stamp));
}

impl Line {
    async fn socket(
        auth: &Auth,
    ) -> R<
        tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
    > {
        let mut req = format!(
            "wss://{}/api/admin/phone/live",
            auth.origin.strip_prefix("https://").ok_or("origin")?
        )
        .into_client_request()
        .map_err(|_| "origin")?;
        req.headers_mut()
            .insert(auth.header, auth.credential.parse().map_err(|_| "token")?);
        req.headers_mut()
            .insert("origin", auth.origin.parse().map_err(|_| "origin")?);
        let mut cfg = tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default();
        cfg.max_message_size = Some(65536);
        cfg.max_frame_size = Some(65536);
        let (ws, _) = tokio::time::timeout(
            Duration::from_secs(14),
            tokio_tungstenite::connect_async_with_config(req, Some(cfg), true),
        )
        .await
        .map_err(|_| "network")?
        .map_err(|_| "offline")?;

        Ok(ws)
    }
}

#[cfg(windows)]
pub fn check_device(link: bool) -> Value {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let r: R<Value> = tauri::async_runtime::block_on(async {
        let auth = if link {
            if wake::saved().is_some() {
                return Err("already-linked");
            }
            let mut input = String::new();
            std::io::stdin()
                .read_line(&mut input)
                .map_err(|_| "input")?;
            let v: Value = serde_json::from_str(&input).map_err(|_| "input")?;
            if text(&v, "token").len() != 10
                || !text(&v, "token").bytes().all(|c| c.is_ascii_digit())
            {
                return Err("paircode");
            }
            device_auth(&v).await?
        } else {
            Auth::custom(&wake::saved().ok_or("no-device")?)?
        };
        let c = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(18))
            .build()
            .map_err(|_| "network")?;
        let empty = json!({"offset":100000,"smsOffset":100000});
        let results=async{
    let mail=Line::request(&auth,&c,"list",&empty).await?;
    let phone=Line::request(&auth,&c,"state",&empty).await?;
    let lines=phone["lines"].as_object().ok_or("format")?.values().filter_map(Value::as_str).filter(|n|!n.is_empty()).collect::<std::collections::HashSet<_>>().len();
    let boxes=mail["boxes"].as_array().ok_or("format")?.iter().filter(|v|v["enabled"]==1||v["enabled"]==true).count();
    let mut socket=Line::socket(&auth).await?;
    let _=socket.close(None).await;
    if link{wake::remember_device(&auth)?}
    Ok::<_,&'static str>(json!({"ok":true,"lines":lines,"boxes":boxes,"live":true,"sms":phone["smsEnabled"],"voicemail":phone["voicemail"]}))
  }.await;
        if results.is_err() && link {
            let _ = c
                .post(format!("{}/api/admin/phone/disconnect", auth.origin))
                .header(auth.header, &auth.credential)
                .json(&json!({}))
                .send()
                .await;
        }
        results
    });
    r.unwrap_or_else(|e| json!({"error":e}))
}

// Short-lived owner-approved codes are redeemed only at the selected HTTPS origin.
async fn device_auth(source: &Value) -> R<Auth> {
    let code = text(source, "token");
    if code.len() != 10 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return Auth::custom(source);
    }
    let origin = Url::parse(text(source, "origin")).map_err(|_| "origin")?;
    if origin.scheme() != "https"
        || origin.host_str().is_none()
        || origin.path() != "/"
        || !origin.username().is_empty()
        || origin.password().is_some()
        || origin.query().is_some()
        || origin.fragment().is_some()
        || origin.port() == Some(0)
    {
        return Err("origin");
    }
    let base = origin.origin().ascii_serialization();
    let os = if cfg!(target_os = "android") {
        "Android"
    } else if cfg!(windows) {
        "Windows"
    } else {
        "Desktop"
    };
    let edition = if env!("CARGO_PKG_NAME").ends_with("community") {
        "Community"
    } else {
        "StanleyDApps"
    };
    let http = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "network")?;
    let r = http
        .post(format!("{base}/api/admin/phone/pair"))
        .header("origin", &base)
        .json(&json!({"scope":"communications","code":code,"name":format!("{edition} {os}")}))
        .send()
        .await
        .map_err(|_| "network")?;
    if !r.status().is_success() || r.content_length().unwrap_or(0) > 4096 {
        return Err("paircode");
    }
    let result: Value = r.json().await.map_err(|_| "paircode")?;
    let key = text(&result, "token");
    if result["mail"] != true
        || key.len() != 43
        || !key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("paircode");
    }
    Auth::custom(&json!({"origin":base,"token":key}))
}
