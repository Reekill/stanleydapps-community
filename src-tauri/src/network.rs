use super::*;
use reqwest::{Method, Url};
pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .expect("HTTP client")
}
pub fn health_url(raw: &str) -> Result<Url> {
    let u = Url::parse(raw).map_err(|_| "Use a complete HTTPS URL")?;
    if !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some()
        || u.fragment().is_some()
        || raw.len() > 1024
    {
        return Err("Use a health URL without credentials, query or fragment".into());
    }
    if u.scheme() != "https"
        && !(u.scheme() == "http"
            && matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")))
    {
        return Err("Use HTTPS or a local loopback HTTP tunnel".into());
    }
    Ok(u)
}
pub fn origin(raw: &str) -> Result<String> {
    let u = health_url(raw)?;
    if u.path() != "/" {
        return Err("Enter the server origin only".into());
    }
    Ok(u.origin().ascii_serialization())
}
pub async fn probe(state: &AppData, sid: &str) -> Result<()> {
    let (url, seconds): (String, u64) = {
        let db = state.db.lock().map_err(err)?;
        db.query_row(
            "SELECT url,COALESCE((SELECT timeout FROM checks_config WHERE sid=svc.id),8) FROM svc WHERE id=? AND demo=0 AND paused=0",
            [sid],
            |r| Ok((r.get(0)?,r.get(1)?)),
        )
        .map_err(|_| "Cannot check an example, paused or missing service")?
    };
    let start = std::time::Instant::now();
    let status = match state
        .client
        .get(health_url(&url)?)
        .timeout(Duration::from_secs(seconds))
        .send()
        .await
    {
        Ok(r) => format!("http:{}", r.status().as_u16()),
        Err(_) => "unreachable".into(),
    };
    let db = state.db.lock().map_err(err)?;
    if !db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM svc WHERE id=? AND url=?)",
            rusqlite::params![sid, url],
            |r| r.get::<_, bool>(0),
        )
        .map_err(err)?
    {
        return Ok(());
    }
    store::observe(&db, sid, &status, start.elapsed().as_millis() as i64)
}
pub async fn relay(
    state: &AppData,
    server: &str,
    secret: &str,
    op: &str,
    b: &Value,
) -> Result<Value> {
    let url = origin(server)?;
    if secret.len() != 64 || !secret.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid device key".into());
    }
    if !op
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"-/".contains(&b))
    {
        return Err("Invalid action".into());
    }
    let mut path = op.to_owned();
    let mut method = if b.is_null() {
        Method::GET
    } else {
        Method::POST
    };
    if matches!(op, "file" | "delete-file") {
        path = format!(
            "files/{}",
            uuid::Uuid::parse_str(text(b, "id")?).map_err(err)?
        );
        method = if op == "file" {
            Method::GET
        } else {
            Method::DELETE
        }
    }
    let mut r = state
        .client
        .request(method, format!("{url}/api/{path}"))
        .bearer_auth(secret);
    if op == "files" && !b.is_null() {
        let name: String = filename(b)?.bytes().map(|x| format!("%{x:02X}")).collect();
        r = r.header("X-Name", name).body(decode_file(b)?);
    } else if !b.is_null() && !matches!(op, "file" | "delete-file") {
        r = r.json(b)
    }
    let mut res = r
        .send()
        .await
        .map_err(|_| "Server unavailable. Check HTTPS and the server address.")?;
    let status = res.status();
    // A paired 0.2 server predates projects and host-wide operations.
    if op == "projects" && status.as_u16() == 404 {
        return Ok(Value::Null);
    }
    if status.as_u16() == 401 {
        return Err("Access revoked or invalid key. Disconnect and pair again.".into());
    }
    let cap = if op == "file" {
        LIMIT
    } else {
        32 * 1024 * 1024
    };
    let mut buf = Vec::new();
    while let Some(c) = res.chunk().await.map_err(|_| "Incomplete response")? {
        if buf.len() + c.len() > cap {
            return Err("Response is too large".into());
        }
        buf.extend_from_slice(&c)
    }
    if !status.is_success() {
        return Err(serde_json::from_slice::<Value>(&buf)
            .ok()
            .and_then(|v| v["error"].as_str().map(String::from))
            .unwrap_or_else(|| format!("Server returned {status}")));
    }
    if op == "file" {
        return Ok(json!(B64.encode(buf)));
    }
    serde_json::from_slice(&buf).map_err(|_| "Not a Community server".into())
}
fn bucket(b: &Value) -> Result<Box<s3::Bucket>> {
    use s3::{creds::Credentials, Bucket, Region};
    let cfg = &b["config"];
    let endpoint = origin(text(cfg, "endpoint")?)?;
    let region = clean(cfg, "region", 80)?.to_string();
    let bucket = clean(cfg, "bucket", 63)?;
    if !bucket
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || b".-".contains(&c))
    {
        return Err("Invalid bucket".into());
    }
    let cred = Credentials::new(
        Some(clean(cfg, "access", 256)?),
        Some(clean(cfg, "secret", 512)?),
        None,
        None,
        None,
    )
    .map_err(|_| "Invalid S3 credentials")?;
    Ok(
        Bucket::new(bucket, Region::Custom { region, endpoint }, cred)
            .map_err(|_| "S3 configuration rejected")?
            .with_path_style(),
    )
}
pub async fn objects(op: &str, b: &Value) -> Result<Value> {
    let store = bucket(b)?;
    let prefix = "community-device/";
    let error = "S3 request failed. Check bucket, endpoint, region and credentials.";
    if op == "s3-list" {
        let mut rows = vec![];
        let mut next = None;
        loop {
            let (list, code) = store
                .list_page(prefix.into(), None, next, None, Some(500))
                .await
                .map_err(|_| error)?;
            if code != 200 {
                return Err(error.into());
            }
            for x in list.contents {
                if let Some(tail) = x.key.strip_prefix(prefix) {
                    if let Some((uid, name)) = tail.split_once('_') {
                        if uuid::Uuid::parse_str(uid).is_ok() && !name.contains('/') {
                            rows.push(
                                json!({"id":tail,"name":name,"size":x.size,"at":x.last_modified}),
                            )
                        }
                    }
                }
            }
            next = list.next_continuation_token;
            if next.is_none() || rows.len() > 10000 {
                break;
            }
        }
        return Ok(json!({"backend":"S3","files":rows}));
    }
    if op == "s3-put" {
        let key = format!("{prefix}{}_{}", store::id(), filename(b)?);
        let r = store
            .put_object(&key, &decode_file(b)?)
            .await
            .map_err(|_| error)?;
        if !(200..300).contains(&r.status_code()) {
            return Err(error.into());
        }
        return Ok(json!({}));
    }
    let suffix = clean(b, "id", 220)?;
    if suffix.contains(['/', '\\'])
        || !suffix
            .split_once('_')
            .is_some_and(|(id, _)| uuid::Uuid::parse_str(id).is_ok())
    {
        return Err("Invalid file".into());
    }
    let key = format!("{prefix}{suffix}");
    if op == "s3-delete" {
        let r = store.delete_object(&key).await.map_err(|_| error)?;
        if !(200..300).contains(&r.status_code()) {
            return Err(error.into());
        }
        return Ok(json!({}));
    }
    if op != "s3-get" {
        return Err("Unsupported operation".into());
    }
    let r = store
        .get_object_range(&key, 0, Some(LIMIT as u64))
        .await
        .map_err(|_| error)?;
    if !(200..300).contains(&r.status_code()) || r.bytes().len() > LIMIT {
        return Err("Object unavailable or over 5 MiB".into());
    }
    Ok(json!(B64.encode(r.bytes())))
}
