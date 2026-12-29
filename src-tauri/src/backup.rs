use super::*;
const BAD: &str = "Invalid backup";
const LARGE: &str = "Backup too large";
const MAX: usize = 16 * 1024 * 1024;
fn rows<'a>(v: &'a Value, k: &str) -> Result<&'a Vec<Value>> {
    v[k].as_array().ok_or_else(|| BAD.into())
}
fn uid<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    let s = text(v, k)?;
    Uuid::parse_str(s).map_err(|_| BAD)?;
    Ok(s)
}
fn date(v: &Value, k: &str) -> Result<i64> {
    v[k].as_i64()
        .filter(|d| (0..4102444800000).contains(d))
        .ok_or_else(|| BAD.into())
}
pub(super) fn snapshot(db: &Db) -> Result<Value> {
    let (bytes, logs): (i64, i64) = db
        .query_row(
            "SELECT coalesce(sum(length(data)),0),(SELECT count(*) FROM events) FROM files",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(err)?;
    if bytes > 10 * 1024 * 1024 || logs > 100000 {
        return Err(LARGE.into());
    }
    let mut files = action(db, "drive-list", &Value::Null)?;
    for row in files.as_array_mut().ok_or(BAD)? {
        if row["isDir"] == 0 {
            row["data"] = action(db, "file", row)?;
        }
    }
    let mut services = overview(db)?;
    let all = services.as_array_mut().ok_or(BAD)?;
    all.retain(|s| s["demo"] == 0);
    for row in all {
        let map = row.as_object_mut().ok_or(BAD)?;
        for k in ["expires", "samples", "state", "metrics"] {
            map.remove(k);
        }
    }
    let package = json!({"format":1,"projects":projects(db)?,"services":services,"files":files,
 "sequences":sequences(db)?,"vault":vault(db)?,
 "agenda":list(db,"SELECT id,title,due,repeat,kind,service,done FROM agenda ORDER BY rowid",[])?,
 "history":list(db,"SELECT sid,at,kind,status,ms,note FROM events WHERE sid IN (SELECT id FROM svc WHERE demo=0) ORDER BY seq",[])?});
    if package.to_string().len() > MAX {
        return Err(LARGE.into());
    }
    Ok(package)
}
fn version(db: &Db) -> Result<String> {
    let mut digest = Sha256::new();
    for q in [
        "SELECT * FROM svc ORDER BY id",
        "SELECT * FROM membership ORDER BY sid",
        "SELECT * FROM projects ORDER BY id",
        "SELECT * FROM seq ORDER BY id",
        "SELECT * FROM checks_config ORDER BY sid",
        "SELECT * FROM agenda ORDER BY id",
        "SELECT * FROM vault",
        "SELECT id,name,at,length(data) FROM files ORDER BY id",
        "SELECT * FROM placement ORDER BY id",
        "SELECT max(seq) FROM events WHERE kind!='check'",
    ] {
        digest.update(json!(list(db, q, [])?).to_string().as_bytes());
    }
    Ok(format!("{:x}", digest.finalize()))
}
pub(super) fn restore(db: &Db, b: &Value, apply: bool) -> Result<Value> {
    let pack = &b["snapshot"];
    if pack["format"] != 1 || pack.to_string().len() > MAX {
        return Err(BAD.into());
    }
    let before = version(db)?;
    if apply && (b["confirmation"] != "RESTORE" || b["before"] != before) {
        return Err("Workspace changed".into());
    }
    db.execute_batch("DELETE FROM agent_grants;DELETE FROM placement;DELETE FROM files;DELETE FROM agenda;DELETE FROM svc;DELETE FROM projects;DELETE FROM vault;").map_err(err)?;
    for p in rows(pack, "projects")? {
        db.execute(
            "INSERT INTO projects(id,name) VALUES(?,?)",
            params![uid(p, "id")?, clean(p, "name", 48)?],
        )
        .map_err(err)?;
    }
    for s in rows(pack, "services")? {
        let sid = uid(s, "id")?;
        let u = health_url(text(s, "url")?)?;
        let interval = s["seconds"]
            .as_i64()
            .filter(|n| matches!(n, 30 | 60 | 300 | 900 | 3600))
            .ok_or(BAD)?;
        let timeout = s["timeout"]
            .as_i64()
            .filter(|n| matches!(n, 3 | 8 | 15))
            .ok_or(BAD)?;
        db.execute(
            "INSERT INTO svc(id,name,host,url,paused) VALUES(?,?,?,?,1)",
            params![
                sid,
                clean(s, "name", 48)?,
                clean(s, "host", 48)?,
                u.as_str()
            ],
        )
        .map_err(err)?;
        db.execute(
            "INSERT INTO checks_config VALUES(?,?,?)",
            params![sid, interval, timeout],
        )
        .map_err(err)?;
        if !s["project"].is_null() {
            db.execute(
                "INSERT INTO membership VALUES(?,?)",
                params![sid, uid(s, "project")?],
            )
            .map_err(err)?;
        }
    }
    for r in rows(pack, "sequences")? {
        let steps = rows(r, "steps")?;
        let step = r["step"].as_i64().ok_or(BAD)?;
        if steps.is_empty()
            || steps.len() > 20
            || step < -1
            || step > steps.len() as i64
            || steps.iter().any(|v| {
                v.as_str()
                    .is_none_or(|s| s.trim().is_empty() || s.len() > 400)
            })
        {
            return Err(BAD.into());
        }
        let ttl = if r["expiresAt"].is_null() {
            None
        } else {
            Some(date(r, "expiresAt")?)
        };
        db.execute(
            "INSERT INTO seq(id,sid,name,steps,step,since,expiresAt) VALUES(?,?,?,?,?,?,?)",
            params![
                uid(r, "id")?,
                uid(r, "service")?,
                clean(r, "name", 100)?,
                r["steps"].to_string(),
                step,
                date(r, "since")?,
                ttl
            ],
        )
        .map_err(err)?;
    }
    purge_expired(db)?;
    for e in rows(pack, "history")? {
        db.execute(
            "INSERT INTO events(sid,at,kind,status,ms,note) VALUES(?,?,?,?,?,?)",
            params![
                uid(e, "sid")?,
                date(e, "at")?,
                clean(e, "kind", 32)?,
                e["status"].as_str(),
                e["ms"].as_i64(),
                e["note"].as_str()
            ],
        )
        .map_err(err)?;
    }
    for f in rows(pack, "files")? {
        let data = if f["isDir"] == 1 {
            None
        } else {
            Some(decode_file(f)?)
        };
        db.execute(
            "INSERT INTO files VALUES(?,?,?,?)",
            params![uid(f, "id")?, filename(f)?, date(f, "at")?, data],
        )
        .map_err(err)?;
    }
    for f in rows(pack, "files")? {
        if !text(f, "parent")?.is_empty() {
            let parent = uid(f, "parent")?;
            let id = uid(f, "id")?;
            let ok=db.query_row("WITH RECURSIVE ancestors(x) AS (SELECT ? UNION SELECT parent FROM placement JOIN ancestors ON placement.id=ancestors.x) SELECT EXISTS(SELECT 1 FROM files WHERE id=? AND data IS NULL) AND NOT EXISTS(SELECT 1 FROM ancestors WHERE x=?)",params![parent,parent,id],|r|r.get::<_,bool>(0)).map_err(err)?;
            if !ok {
                return Err(BAD.into());
            }
            db.execute("INSERT INTO placement VALUES(?,?)", params![id, parent])
                .map_err(err)?;
        }
    }
    let vault = &pack["vault"];
    if !vault.is_object() {
        return Err(BAD.into());
    }
    if !vault["payload"].is_null() {
        let payload = text(vault, "payload")?;
        if payload.len() > 180000 || B64.decode(payload).map_err(|_| BAD)?.len() < 44 {
            return Err(BAD.into());
        }
        db.execute("INSERT INTO vault VALUES(1,?,?)", params![now(), payload])
            .map_err(err)?;
    }
    for task in rows(pack, "agenda")? {
        plan(db, task, true)?;
    }
    Ok(
        json!({"before":before,"services":rows(pack,"services")?.len(),"projects":rows(pack,"projects")?.len(),"files":rows(pack,"files")?.len(),"runs":sequences(db)?.as_array().ok_or(BAD)?.len(),"history":rows(pack,"history")?.len(),"vault":!vault["payload"].is_null()}),
    )
}
pub(super) fn plan(db: &Db, b: &Value, restore: bool) -> Result<Value> {
    let interval = b["repeat"]
        .as_i64()
        .filter(|n| matches!(n, 0 | 60 | 1440 | 10080))
        .ok_or(BAD)?;
    let kind = text(b, "kind")?;
    if !matches!(kind, "note" | "report" | "backup") {
        return Err(BAD.into());
    }
    let service = if kind == "report" {
        Some(uid(b, "service")?)
    } else {
        None
    };
    let key = if restore || b["id"].is_string() {
        uid(b, "id")?.to_owned()
    } else {
        id()
    };
    db.execute("INSERT INTO agenda(id,title,kind,service,due,repeat,done) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,kind=excluded.kind,service=excluded.service,due=excluded.due,repeat=excluded.repeat,done=excluded.done",params![key,clean(b,"title",100)?,kind,service,date(b,"due")?,interval,restore||b["done"]==true]).map_err(err)?;
    Ok(json!({"id":key}))
}
pub(super) fn tick(db: &Db) -> Result<Value> {
    let mut notices = vec![];
    for task in list(
        db,
        "SELECT * FROM agenda WHERE done=0 AND due<=? ORDER BY due LIMIT 20",
        [now()],
    )? {
        let at = date(&task, "due")?;
        let repeat = task["repeat"].as_i64().unwrap_or_default() * 60000;
        let next = if repeat > 0 {
            at + ((now() - at) / repeat + 1) * repeat
        } else {
            at
        };
        if task["kind"] == "report" {
            let sid = uid(&task, "service")?;
            let data = report(db, sid, 7)?;
            let title = format!("report-{}-{}.json", at, &uid(&task, "id")?[..8]);
            let bytes = json!({"service":sid,"generated":now(),"report":data})
                .to_string()
                .into_bytes();
            if bytes.len() <= LIMIT {
                db.execute(
                    "INSERT INTO files VALUES(?,?,?,?)",
                    params![id(), title, now(), bytes],
                )
                .map_err(err)?;
            } else {
                return Err(LARGE.into());
            }
        }
        db.execute(
            "UPDATE agenda SET done=?,due=?,last=? WHERE id=?",
            params![repeat == 0, next, now(), uid(&task, "id")?],
        )
        .map_err(err)?;
        notices.push(task);
    }
    Ok(json!(notices))
}
