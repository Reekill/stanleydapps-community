use super::*;
use store::{apply, observe, open};
fn mem() -> rusqlite::Connection {
    open(std::path::Path::new(":memory:")).unwrap()
}
fn service(db: &mut rusqlite::Connection) -> Value {
    apply(
        db,
        "create",
        &json!({"name":"QA","host":"local","url":"http://127.0.0.1:8787/healthz"}),
    )
    .unwrap()
}
#[test]
fn examples_and_report() {
    let mut db = mem();
    apply(&mut db, "examples", &Value::Null).unwrap();
    let rows = apply(&mut db, "services", &Value::Null).unwrap();
    assert_eq!(rows.as_array().unwrap().len(), 4);
    let sid = rows[0]["id"].as_str().unwrap();
    let r = apply(&mut db, &format!("report/{sid}/7"), &Value::Null).unwrap();
    assert_eq!(r["checks"]["total"], 60);
    assert_eq!(r["checks"]["failed"], 7);
    assert_eq!(r["work"][0]["prior"], "http:503");
    assert_eq!(r["work"][0]["following"], "http:200");
    apply(&mut db, "clear-examples", &Value::Null).unwrap();
    assert_eq!(apply(&mut db, "services", &Value::Null).unwrap(), json!([]));
}
#[test]
fn sequence_requires_fresh_success() {
    let mut db = mem();
    let s = service(&mut db);
    let sid = s["id"].as_str().unwrap();
    observe(&db, sid, "http:200", 99).unwrap();
    apply(
        &mut db,
        "sequence",
        &json!({"name":"Maintenance","service":sid,"steps":["Review"]}),
    )
    .unwrap();
    let get =
        |db: &mut rusqlite::Connection| apply(db, "sequences", &Value::Null).unwrap()[0].clone();
    let initial = get(&mut db);
    apply(&mut db, "start", &initial).unwrap();
    assert!(apply(&mut db, "start", &initial).is_err());
    let started = get(&mut db);
    apply(&mut db, "advance", &started).unwrap();
    let end = get(&mut db);
    assert!(apply(&mut db, "finish", &end).is_err());
    std::thread::sleep(Duration::from_millis(25));
    observe(&db, sid, "http:503", 44).unwrap();
    assert!(apply(&mut db, "finish", &end).is_err());
    observe(&db, sid, "http:204", 42).unwrap();
    apply(&mut db, "finish", &end).unwrap();
    apply(&mut db, "delete", &s).unwrap();
    assert_eq!(
        apply(&mut db, "sequences", &Value::Null).unwrap(),
        json!([])
    )
}
#[test]
fn tokens_scoped_and_revocable() {
    let mut db = mem();
    let s = service(&mut db);
    let k = apply(&mut db, "reader", &s).unwrap();
    let secret = k["secret"].as_str().unwrap();
    let data = store::agent(&db, secret).unwrap();
    assert_eq!(data, json!({"samples":[],"state":"Waiting","demo":false}));
    assert!(!apply(&mut db, "export", &Value::Null)
        .unwrap()
        .to_string()
        .contains(secret));
    apply(&mut db, "revoke-reader", &s).unwrap();
    assert!(store::agent(&db, secret).is_err());
}
#[test]
fn file_roundtrip_and_vault_concurrency() {
    let mut db = mem();
    let id = apply(&mut db, "files", &json!({"name":"1.txt","data":"aGVsbG8="})).unwrap();
    assert_eq!(apply(&mut db, "file", &id).unwrap(), "aGVsbG8=");
    apply(&mut db, "delete-file", &id).unwrap();
    assert!(apply(&mut db, "file", &id).is_err());
    let v = json!({"rev":0,"payload":B64.encode([5u8;60])});
    apply(&mut db, "vault", &v).unwrap();
    assert!(apply(&mut db, "vault", &v).is_err());
    assert_eq!(apply(&mut db, "vault", &Value::Null).unwrap()["rev"], 1);
}
#[test]
fn origins_and_paths() {
    for url in [
        "http://example.org",
        "https://user:pw@example.org",
        "file:///example",
        "https://example.org/path",
        "https://example.org/?query",
    ] {
        assert!(network::origin(url).is_err())
    }
    assert!(network::origin("https://example.org").is_ok());
    assert!(health_url("http://127.0.0.1:9000/health").is_ok());
}
#[test]
fn offline_persistence() {
    let dir = std::env::temp_dir().join(store::id());
    {
        let mut db = open(&dir).unwrap();
        service(&mut db);
    }
    {
        let mut db = open(&dir).unwrap();
        assert_eq!(
            apply(&mut db, "services", &Value::Null).unwrap()[0]["name"],
            "QA"
        );
    }
    std::fs::remove_file(dir).unwrap();
}

fn local_http(status: u16, body: &str) -> (String, std::thread::JoinHandle<String>) {
    use std::io::{Read, Write};
    let srv = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", srv.local_addr().unwrap());
    let payload = format!(
        "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let thread = std::thread::spawn(move || {
        let (mut stream, _) = srv.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut req = vec![];
        let mut buf = [0u8; 4096];
        loop {
            let count = stream.read(&mut buf).unwrap();
            if count == 0 {
                break;
            }
            req.extend_from_slice(&buf[..count]);
            let msg = String::from_utf8_lossy(&req);
            if let Some((headers, data)) = msg.split_once("\r\n\r\n") {
                let n = headers
                    .lines()
                    .filter_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length: ")
                            .and_then(|v| v.parse::<usize>().ok())
                    })
                    .next()
                    .unwrap_or(0);
                if data.len() >= n {
                    break;
                }
            }
        }
        stream.write_all(payload.as_bytes()).unwrap();
        String::from_utf8(req).unwrap()
    });
    (url, thread)
}
#[test]
fn relay_and_real_http_probe() {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    tauri::async_runtime::block_on(async {
        let mut db = mem();
        let (url, srv) = local_http(204, "");
        let dev = apply(
            &mut db,
            "create",
            &json!({"name":"QA","host":"test","url":format!("{url}/check")}),
        )
        .unwrap();
        let state = AppData {
            db: Mutex::new(db),
            client: network::client(),
            remote: Mutex::new(None),
        };
        network::probe(&state, dev["id"].as_str().unwrap())
            .await
            .unwrap();
        assert!(srv.join().unwrap().starts_with("GET /check "));
        assert_eq!(
            apply(&mut state.db.lock().unwrap(), "services", &Value::Null).unwrap()[0]["state"],
            "Healthy"
        );
        for code in [200, 401] {
            let (url, srv) = local_http(code, r#"{"paired":true}"#);
            let auth = "b".repeat(64);
            let result = network::relay(&state, &url, &auth, "device-session", &Value::Null).await;
            assert_eq!(result.is_ok(), code == 200);
            let req = srv.join().unwrap();
            assert!(req.starts_with("GET /api/device-session "));
            assert!(req
                .to_lowercase()
                .contains(&format!("authorization: bearer {auth}")));
        }
    });
}
#[test]
fn storage_on_loopback() {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    tauri::async_runtime::block_on(async {
        let id = format!("{}_sample.txt", store::id());
        let xml=format!("<ListBucketResult><Name>tests</Name><Prefix>community-device/</Prefix><KeyCount>1</KeyCount><MaxKeys>500</MaxKeys><IsTruncated>false</IsTruncated><Contents><Key>community-device/{id}</Key><LastModified>2026-01-01T00:00:00Z</LastModified><Size>5</Size><StorageClass>STANDARD</StorageClass></Contents></ListBucketResult>");
        for (action, method, code, payload) in [
            ("s3-put", "PUT", 200, ""),
            ("s3-list", "GET", 200, xml.as_str()),
            ("s3-get", "GET", 206, "hello"),
            ("s3-delete", "DELETE", 204, ""),
        ] {
            let (url, srv) = local_http(code, payload);
            let args = json!({"config":{"endpoint":url,"bucket":"tests","region":"local","access":"sample","secret":"test"},"id":id,"name":"sample.txt","data":"aGVsbG8="});
            let result = network::objects(action, &args).await.unwrap();
            let req = srv.join().unwrap();
            assert!(req.starts_with(&format!("{method} /tests/")));
            assert!(req
                .to_lowercase()
                .contains("authorization: aws4-hmac-sha256"));
            match action {
                "s3-get" => assert_eq!(result, "aGVsbG8="),
                "s3-list" => assert_eq!(result["files"][0]["id"], id),
                "s3-put" => assert!(req.ends_with("hello")),
                _ => assert!(req.contains(&id)),
            }
        }
    });
}

#[test]
fn project_membership_and_host_transaction() {
    let mut db = mem();
    let s = service(&mut db);
    let p = apply(&mut db, "new-project", &json!({"name":"Shop"})).unwrap();
    let link = json!({"id":s["id"],"project":p["project"]});
    apply(&mut db, "assign-project", &link).unwrap();
    assert!(apply(&mut db, "assign-project", &link).is_err());
    let h = json!({"host":"local","ids":[s["id"],"unknown"]});
    assert!(apply(&mut db, "host-pause", &h).is_err());
    let export = apply(&mut db, "export", &Value::Null).unwrap();
    assert_eq!(export["services"][0]["paused"], 0);
    assert_eq!(
        export["services"][0]["project"],
        export["projects"][0]["id"]
    );
    let h = json!({"host":"local","ids":[s["id"]]});
    apply(&mut db, "host-pause", &h).unwrap();
    assert!(store::due(&db).unwrap().is_empty());
    apply(&mut db, "host-resume", &h).unwrap();
    apply(&mut db, "delete-project", &json!({"id":p["project"]})).unwrap();
    let rows = apply(&mut db, "services", &Value::Null).unwrap();
    assert!(rows[0]["project"].is_null());
    assert_eq!(rows[0]["id"], s["id"]);
}

#[test]
fn gateway_scope_and_consent() {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    tauri::async_runtime::block_on(async {
        let client = network::client();
        let (origin, srv) = local_http(
            200,
            r#"{"title":"Inbox","items":[],"actions":[{"key":"dial","label":"Dial"}],"extra":"private"}"#,
        );
        let mut args = json!({"kind":"mail","token":"sample","origin":origin});
        let panel = integrations::request(&client, &args).await.unwrap();
        assert_eq!(panel["actions"], json!([]));
        assert!(panel.get("extra").is_none());
        assert!(srv.join().unwrap().starts_with("GET /community/v1/mail "));
        args["action"] = json!("dial");
        args["confirmed"] = json!(true);
        assert!(integrations::request(&client, &args).await.is_err());
        args["kind"] = json!("phone");
        args["confirmed"] = json!(false);
        let (url, srv) = local_http(200, r#"{"accepted":true}"#);
        args["origin"] = json!(url);
        assert!(integrations::request(&client, &args).await.is_err());
        args["confirmed"] = json!(true);
        integrations::request(&client, &args).await.unwrap();
        let req = srv.join().unwrap();
        assert!(req.starts_with("POST /community/v1/phone "));
        assert!(req.ends_with(r#"{"action":"dial"}"#));
    });
}

#[test]
fn folders_and_revisions() {
    let mut db = mem();
    let folder = apply(
        &mut db,
        "drive-new",
        &json!({"name":"A","isDir":true,"parent":"","confirmed":true}),
    )
    .unwrap();
    let child = apply(
        &mut db,
        "drive-new",
        &json!({"name":"B","isDir":true,"parent":folder["id"],"confirmed":true}),
    )
    .unwrap();
    let mut a = apply(&mut db, "drive-list", &Value::Null).unwrap()[0].clone();
    a["confirmed"] = json!(true);
    assert!(apply(&mut db, "drive-delete", &a).is_err());
    a["parent"] = child["id"].clone();
    assert!(apply(&mut db, "drive-edit", &a).is_err());
    let mut f = json!({"name":"a.txt","parent":child["id"],"confirmed":true,"data":"YQ=="});
    f["id"] = apply(&mut db, "drive-new", &f).unwrap()["id"].clone();
    assert!(apply(&mut db, "drive-new", &f).is_err());
    f["at"] = apply(&mut db, "files", &Value::Null).unwrap()["files"][0]["at"].clone();
    f["data"] = json!("Yg==");
    f["parent"] = json!("");
    f["name"] = json!("b.txt");
    apply(&mut db, "drive-edit", &f).unwrap();
    assert_eq!(apply(&mut db, "file", &f).unwrap(), "Yg==");
    assert!(apply(&mut db, "drive-delete", &f).is_err());
}
#[test]
fn change_check_interval() {
    let mut db = mem();
    let s = service(&mut db);
    let mut edit = json!({"name":"new","host":"local","before":"http://127.0.0.1:8787/healthz","url":"https://example.org/","id":s["id"],"seconds":300,"timeout":3});
    apply(&mut db, "edit-service", &edit).unwrap();
    assert_eq!(
        apply(&mut db, "services", &Value::Null).unwrap()[0]["seconds"],
        300
    );
    assert!(apply(&mut db, "edit-service", &edit).is_err());
    edit["seconds"] = json!(2);
    assert!(apply(&mut db, "create", &edit).is_err());
}

#[test]
fn sequence_deadlines() {
    let mut db = mem();
    let sid = service(&mut db);
    let mut b = json!({"name":"Temp","service":sid["id"],"steps":["one"],"ttlMinutes":0});
    assert!(apply(&mut db, "sequence", &b).is_err());
    b["ttlMinutes"] = json!(15);
    apply(&mut db, "temporary-sequence", &b).unwrap();
    let mut seq = apply(&mut db, "sequences", &Value::Null).unwrap()[0].clone();
    assert!(seq["expiresAt"].as_i64().unwrap() > now());
    seq["name"] = json!("Renamed");
    apply(&mut db, "edit-sequence", &seq).unwrap();
    let a = apply(&mut db, "sequences", &Value::Null).unwrap()[0].clone();
    assert_eq!(a["expiresAt"], seq["expiresAt"]);
    apply(&mut db, "start", &a).unwrap();
    db.execute("UPDATE seq SET expiresAt=1", []).unwrap();
    let running = apply(&mut db, "sequences", &Value::Null).unwrap()[0].clone();
    apply(&mut db, "cancel", &running).unwrap();
    assert_eq!(
        apply(&mut db, "sequences", &Value::Null).unwrap(),
        json!([])
    );
    apply(&mut db, "sequence", &b).unwrap();
    let old = apply(&mut db, "sequences", &Value::Null).unwrap()[0].clone();
    db.execute("UPDATE seq SET expiresAt=1", []).unwrap();
    assert!(apply(&mut db, "start", &old).is_err());
    assert_eq!(
        apply(&mut db, "sequences", &Value::Null).unwrap(),
        json!([])
    );
}

#[test]
fn encrypted_export_payload_and_rollback() {
    let mut db = mem();
    let s = service(&mut db);
    let sid = &s["id"];
    let secret = apply(&mut db, "reader", &json!({"id":sid})).unwrap();
    let folder = apply(
        &mut db,
        "drive-new",
        &json!({"confirmed":true,"isDir":true,"name":"A","parent":""}),
    )
    .unwrap();
    apply(
        &mut db,
        "drive-new",
        &json!({"confirmed":true,"name":"a.txt","data":"b2s=","parent":folder["id"]}),
    )
    .unwrap();
    apply(
        &mut db,
        "sequence",
        &json!({"service":sid,"name":"Example","steps":["test"]}),
    )
    .unwrap();
    apply(
        &mut db,
        "plan",
        &json!({"title":"report","service":sid,"kind":"report","due":1,"repeat":60}),
    )
    .unwrap();
    assert_eq!(
        apply(&mut db, "tick", &Value::Null)
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(apply(&mut db, "tick", &Value::Null).unwrap(), json!([]));
    let snapshot = apply(&mut db, "snapshot", &Value::Null).unwrap();
    assert!(!snapshot
        .to_string()
        .contains(secret["secret"].as_str().unwrap()));
    let mut b = json!({"snapshot":snapshot});
    let checked = apply(&mut db, "check-backup", &b).unwrap();
    assert_eq!(checked["files"], 3);
    assert_eq!(
        apply(&mut db, "services", &Value::Null).unwrap()[0]["paused"],
        0
    );
    b["before"] = checked["before"].clone();
    b["confirmation"] = json!("RESTORE");
    let mut bad = b.clone();
    bad["snapshot"]["files"][0]["name"] = json!("../oops");
    assert!(apply(&mut db, "restore-backup", &bad).is_err());
    assert_eq!(apply(&mut db, "snapshot", &Value::Null).unwrap(), snapshot);
    apply(&mut db, "restore-backup", &b).unwrap();
    assert_eq!(
        apply(&mut db, "services", &Value::Null).unwrap()[0]["paused"],
        1
    );
    assert_eq!(
        apply(&mut db, "agenda", &Value::Null).unwrap()[0]["done"],
        1
    );
    assert!(apply(&mut db, "restore-backup", &b).is_err());
}
