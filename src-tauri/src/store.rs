use super::*;
#[path = "agents.rs"]
pub mod agents;
#[path = "backup.rs"]
mod backup;
#[cfg(any(desktop, test))]
use rusqlite::OptionalExtension;
use rusqlite::{params, Connection as Db};
use sha2::{Digest, Sha256};
use uuid::Uuid;
pub fn id() -> String {
    Uuid::new_v4().to_string()
}
fn token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}
fn hash(t: &str) -> String {
    format!("{:x}", Sha256::digest(t))
}
pub fn open(path: &std::path::Path) -> Result<Db> {
    let db = Db::open(path).map_err(err)?;
    db.busy_timeout(Duration::from_secs(3)).map_err(err)?;
    db.execute_batch("PRAGMA foreign_keys=ON;PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS svc(id TEXT PRIMARY KEY,name TEXT,host TEXT,url TEXT,paused INTEGER DEFAULT 0,demo INTEGER DEFAULT 0,reader TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS checks_config(sid TEXT PRIMARY KEY REFERENCES svc(id) ON DELETE CASCADE,seconds INTEGER NOT NULL,timeout INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE);
 CREATE TABLE IF NOT EXISTS membership(sid TEXT PRIMARY KEY REFERENCES svc(id) ON DELETE CASCADE,project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,sid TEXT REFERENCES svc(id) ON DELETE CASCADE,at INTEGER,kind TEXT,status TEXT,ms INTEGER,note TEXT);
 CREATE INDEX IF NOT EXISTS time_idx ON events(sid,seq);
 CREATE TABLE IF NOT EXISTS seq(id TEXT PRIMARY KEY,sid TEXT REFERENCES svc(id) ON DELETE CASCADE,name TEXT,steps TEXT,step INTEGER DEFAULT -1,since INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY,rev INTEGER,payload TEXT);
 CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,name TEXT,at INTEGER,data BLOB);
 CREATE TABLE IF NOT EXISTS agenda(id TEXT PRIMARY KEY,title TEXT,kind TEXT,service TEXT REFERENCES svc(id) ON DELETE CASCADE,due INTEGER,repeat INTEGER,done INTEGER DEFAULT 0,last INTEGER);
 CREATE TABLE IF NOT EXISTS placement(id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,parent TEXT NOT NULL REFERENCES files(id) ON DELETE RESTRICT);
 ").map_err(err)?;
    if db
        .query_row(
            "SELECT count(*) FROM pragma_table_info('seq') WHERE name='expiresAt'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .map_err(err)?
        == 0
    {
        db.execute("ALTER TABLE seq ADD COLUMN expiresAt INTEGER", [])
            .map_err(err)?;
    }
    db.execute_batch(include_str!("../../src/grants.sql")).map_err(err)?;
    purge_expired(&db)?;
    db.execute("DELETE FROM events WHERE at<?", [now() - 2592000000])
        .map_err(err)?;
    Ok(db)
}
fn list(db: &Db, q: &str, p: impl rusqlite::Params) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(q).map_err(err)?;
    let keys = stmt
        .column_names()
        .iter()
        .map(|s| s.to_string())
        .collect::<Vec<_>>();
    let rows = stmt
        .query_map(p, |r| {
            let mut v = json!({});
            for (i, k) in keys.iter().enumerate() {
                use rusqlite::types::ValueRef::*;
                v[k] = match r.get_ref(i)? {
                    Integer(n) => json!(n),
                    Text(s) => json!(String::from_utf8_lossy(s)),
                    _ => Value::Null,
                }
            }
            Ok(v)
        })
        .map_err(err)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}
fn exists(db: &Db, s: &str) -> Result<()> {
    if !db
        .query_row("SELECT EXISTS (SELECT 1 FROM svc WHERE id=?)", [s], |r| {
            r.get::<_, bool>(0)
        })
        .map_err(err)?
    {
        return Err("Service unavailable".into());
    }
    Ok(())
}
fn readings(db: &Db, s: &str) -> Result<Vec<Value>> {
    let mut rows = list(
        db,
        "SELECT at,status,ms FROM events WHERE sid=? AND kind='check' ORDER BY seq DESC LIMIT 60",
        [s],
    )?;
    rows.reverse();
    Ok(rows)
}
fn overview(db: &Db) -> Result<Value> {
    let mut rows = list(
        db,
        "SELECT id,name,host,url,paused,demo,expires,COALESCE((SELECT seconds FROM checks_config WHERE sid=svc.id),60) AS seconds,COALESCE((SELECT timeout FROM checks_config WHERE sid=svc.id),8) AS timeout,(SELECT project FROM membership WHERE sid=svc.id) AS project FROM svc ORDER BY demo,rowid",
        [],
    )?;
    for s in &mut rows {
        let checks = readings(db, text(s, "id")?)?;
        s["state"] = json!(if s["paused"] == 1 {
            "Paused"
        } else if let Some(c) = checks.last() {
            if s["demo"] == 0
                && now() - c["at"].as_i64().unwrap_or(0)
                    > 3000 * s["seconds"].as_i64().unwrap_or(60)
            {
                "Stale"
            } else if passing(&c["status"]) {
                "Healthy"
            } else {
                "Failing"
            }
        } else {
            "Waiting"
        });
        s["samples"] = json!(checks)
    }
    Ok(json!(rows))
}
fn passing(v: &Value) -> bool {
    v == "active" || v.as_str().is_some_and(|s| s.starts_with("http:2"))
}
fn vault(db: &Db) -> Result<Value> {
    Ok(list(db, "SELECT rev,payload FROM vault", [])?
        .pop()
        .unwrap_or(json!({"rev":0,"payload":null})))
}
fn projects(db: &Db) -> Result<Value> {
    Ok(json!(list(
        db,
        "SELECT id,name FROM projects ORDER BY name COLLATE NOCASE",
        []
    )?))
}
fn sequences(db: &Db) -> Result<Value> {
    let mut rows = list(
        db,
        "SELECT id,sid AS service,name,steps,step,since,expiresAt FROM seq ORDER BY rowid",
        [],
    )?;
    for r in &mut rows {
        r["steps"] = serde_json::from_str(text(r, "steps")?).map_err(err)?
    }
    Ok(json!(rows))
}
fn report(db: &Db, id: &str, days: i64) -> Result<Value> {
    exists(db, id)?;
    if ![1, 7, 30].contains(&days) {
        return Err("Invalid window".into());
    }
    let rows = list(
        db,
        "SELECT at,kind,status,ms,note FROM events WHERE sid=? AND at>=? ORDER BY seq",
        params![id, now() - days * 86400000],
    )?;
    let mut work = vec![];
    let mut total = 0;
    let mut failed = 0;
    let mut last = Value::Null;
    let mut first = Value::Null;
    let mut pending = 0;
    for e in rows {
        if e["kind"] == "check" {
            if total == 0 {
                first = e["at"].clone()
            }
            total += 1;
            if !passing(&e["status"]) {
                failed += 1
            }
            for w in &mut work[pending..] {
                let row: &mut Value = w;
                row["following"] = e["status"].clone()
            }
            pending = work.len();
            last = e;
        } else if e["kind"] == "work" {
            work.push(json!({"at":e["at"],"note":e["note"],"prior":last["status"]}))
        }
    }
    work.reverse();
    Ok(
        json!({"checks":{"total":total,"failed":failed,"first":first,"last":last["at"]},"latest":last,"work":work}),
    )
}
fn purge_expired(db: &Db) -> Result<()> {
    db.execute("DELETE FROM seq WHERE step=-1 AND expiresAt<=?", [now()])
        .map_err(err)?;
    Ok(())
}
pub fn due(db: &Db) -> Result<Vec<(String, String)>> {
    purge_expired(db)?;
    let mut stmt=db.prepare("SELECT id,url FROM svc WHERE paused=0 AND demo=0 AND NOT EXISTS(SELECT 1 FROM events WHERE sid=svc.id AND kind='check' AND at>? - 1000*COALESCE((SELECT seconds FROM checks_config WHERE sid=svc.id),60))").map_err(err)?;
    let q = stmt
        .query_map([now()], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?;
    q.collect::<rusqlite::Result<Vec<_>>>().map_err(err)
}
pub fn observe(db: &Db, sid: &str, status: &str, ms: i64) -> Result<()> {
    db.execute("INSERT INTO events(sid,at,kind,status,ms) SELECT id,?,'check',?,? FROM svc WHERE id=? AND paused=0 AND demo=0",params![now(),status,ms,sid]).map_err(err)?;
    db.execute(
        "DELETE FROM events WHERE sid=? AND at<?",
        params![sid, now() - 2592000000],
    )
    .map_err(err)?;
    Ok(())
}
fn sample(db: &Db) -> Result<Value> {
    if db
        .query_row("SELECT count(*) FROM svc WHERE demo=1", [], |r| {
            r.get::<_, i64>(0)
        })
        .map_err(err)?
        > 0
    {
        return Err("Examples already loaded".into());
    }
    let t = now();
    for (i, (name, host)) in [
        ("Checkout API", "store-east"),
        ("Storefront", "web-edge"),
        ("Invoice worker", "jobs-01"),
        ("Account service", "auth-02"),
    ]
    .iter()
    .enumerate()
    {
        let sid = id();
        db.execute(
            "INSERT INTO svc(id,name,host,url,demo) VALUES(?,?,?,'',1)",
            params![sid, name, host],
        )
        .map_err(err)?;
        for j in 0..60 {
            let at = t - (59 - j) * 60000;
            let status = if i == 0 && (39..46).contains(&j) || i == 2 && j >= 55 {
                "http:503"
            } else {
                "http:200"
            };
            db.execute(
                "INSERT INTO events(sid,at,kind,status,ms) VALUES(?,?,'check',?,?)",
                params![sid, at, status, 20 + (j * 17 + i as i64 * 29) % 104],
            )
            .map_err(err)?;
            if i == 0 && j == 45 {
                db.execute("INSERT INTO events(sid,at,kind,note) VALUES(?,?,'work','Restarted the checkout process after reviewing the deployment.')",params![sid,at+10000]).map_err(err)?;
            }
        }
    }
    Ok(json!({}))
}
pub fn apply(db: &mut Db, op: &str, b: &Value) -> Result<Value> {
    let tx = db.transaction().map_err(err)?;
    if matches!(op, "sequences" | "export" | "start" | "edit-sequence") {
        purge_expired(&tx)?;
    }
    let v = action(&tx, op, b)?;
    if matches!(op, "finish" | "cancel") {
        purge_expired(&tx)?;
    }
    if op == "check-backup" {
        tx.rollback().map_err(err)?;
    } else {
        tx.commit().map_err(err)?;
    }
    Ok(v)
}
fn action(db: &Db, op: &str, b: &Value) -> Result<Value> {
    let sid = b["id"].as_str().unwrap_or("");
    if let Some(path) = op.strip_prefix("history/") {
        return Ok(json!(list(
            db,
            "SELECT seq,at,kind,status,ms,note FROM events WHERE sid=? ORDER BY seq DESC LIMIT 200",
            [path]
        )?));
    }
    if let Some(path) = op.strip_prefix("report/") {
        let (s, d) = path.split_once('/').ok_or("Missing period")?;
        return report(db, s, d.parse().map_err(err)?);
    }
    match op {
        "agent-grants" | "agent-grant" | "agent-revoke" | "agent-link" => return agents::owner(db,op,b),
        "projects" => return projects(db),
        "new-project" | "rename-project" => {
            let name = clean(b, "name", 48)?;
            if db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM projects WHERE name=? AND id<>?)",
                    params![name, sid],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(err)?
            {
                return Err("Choose a different project name".into());
            }
            if op == "new-project" {
                let key = id();
                db.execute("INSERT INTO projects VALUES(?,?)", params![key, name])
                    .map_err(err)?;
                return Ok(json!({"project":key}));
            }
            if db
                .execute("UPDATE projects SET name=? WHERE id=?", params![name, sid])
                .map_err(err)?
                != 1
            {
                return Err("Project unavailable".into());
            }
        }
        "delete-project" => {
            db.execute("DELETE FROM projects WHERE id=?", [sid])
                .map_err(err)?;
        }
        "assign-project" => {
            exists(db, sid)?;
            let project = text(b, "project")?;
            let current = list(db, "SELECT project FROM membership WHERE sid=?", [sid])?;
            if current
                .first()
                .map(|r| &r["project"])
                .unwrap_or(&Value::Null)
                != &b["previous"]
            {
                return Err("Project assignment changed. Refresh and try again.".into());
            }
            db.execute("DELETE FROM membership WHERE sid=?", [sid])
                .map_err(err)?;
            if !project.is_empty() {
                db.execute("INSERT INTO membership VALUES(?,?)", params![sid, project])
                    .map_err(|_| "Project unavailable")?;
            }
        }
        "host-pause" | "host-resume" => {
            let host = clean(b, "host", 48)?;
            let paused = op == "host-pause";
            let ids = b["ids"]
                .as_array()
                .filter(|a| !a.is_empty() && a.len() <= 80)
                .ok_or("Choose 1 to 80 services")?;
            for val in ids {
                let service = val.as_str().ok_or("Service unavailable")?;
                if db
                    .execute(
                        "UPDATE svc SET paused=? WHERE host=? AND id=? AND demo=0 AND paused<>?",
                        params![paused, host, service, paused],
                    )
                    .map_err(err)?
                    != 1
                {
                    return Err("Host selection changed. Refresh and try again.".into());
                }
                db.execute(
                    "INSERT INTO events(sid,at,kind,note) VALUES(?,?,'monitoring',?)",
                    params![
                        service,
                        now(),
                        if paused {
                            "Monitoring paused"
                        } else {
                            "Monitoring resumed"
                        }
                    ],
                )
                .map_err(err)?;
            }
        }
        "services" => return overview(db),
        "sequences" => return sequences(db),
        "examples" => return sample(db),
        "clear-examples" => {
            db.execute("DELETE FROM svc WHERE demo=1", [])
                .map_err(err)?;
        }
        "create" | "edit-service" => {
            let name = clean(b, "name", 48)?;
            let host = clean(b, "host", 48)?;
            let url = health_url(text(b, "url")?)?;
            if db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM svc WHERE name=? AND host=? AND id<>?)",
                    params![name, host,if op=="create"{""}else{sid}],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(err)?
            {
                return Err("Service already exists".into());
            }
            let seconds=b["seconds"].as_i64().unwrap_or(60);
            let timeout=b["timeout"].as_i64().unwrap_or(8);
            if !matches!(seconds,30|60|300|900|3600)||!matches!(timeout,3|8|15){return Err("Invalid interval".into())}
            let s=if op=="create"{
              let s=id();
              db.execute("INSERT INTO svc(id,name,host,url,paused) VALUES(?,?,?,?,?)",params![s,name,host,url.as_str(),b["paused"]==true]).map_err(err)?;
              s
            }else{
              if db.execute("UPDATE svc SET name=?,host=?,url=? WHERE id=? AND demo=0 AND url=?",params![name,host,url.as_str(),sid,text(b,"before")?]).map_err(err)?!=1{return Err("Service changed".into())}
              if b["before"]!=url.as_str(){
               db.execute("INSERT INTO events(sid,at,kind,status,ms) VALUES(?,?,'check','target changed',0)",params![sid,now()]).map_err(err)?;
               db.execute("UPDATE svc SET reader=NULL,expires=NULL WHERE id=?",[sid]).map_err(err)?;
              }
              sid.to_string()
            };
            db.execute("INSERT OR REPLACE INTO checks_config VALUES(?,?,?)",params![s,seconds,timeout]).map_err(err)?;
            return Ok(json!({"id":s}));
        }
        "work" => {
            exists(db, sid)?;
            db.execute(
                "INSERT INTO events(sid,at,kind,note) VALUES(?,?,'work',?)",
                params![sid, now(), clean(b, "note", 500)?],
            )
            .map_err(err)?;
        }
        "delete" => {
            db.execute("DELETE FROM svc WHERE id=?", [sid])
                .map_err(err)?;
        }
        "pause" | "resume" => {
            db.execute(
                "UPDATE svc SET paused=? WHERE id=? AND demo=0",
                params![op == "pause", sid],
            )
            .map_err(err)?;
        }
        "vault" if b.is_null() => return vault(db),
        "vault" => {
            let rev = vault(db)?["rev"].as_i64().unwrap_or_default();
            if b["rev"] != rev {
                return Err("Vault changed. Lock and reopen it.".into());
            }
            let payload = clean(b, "payload", 180000)?;
            if B64.decode(payload).map_err(err)?.len() < 46 {
                return Err("Invalid encrypted vault".into());
            }
            db.execute(
                "INSERT OR REPLACE INTO vault VALUES (1,?,?)",
                params![rev + 1, payload],
            )
            .map_err(err)?;
            return Ok(json!({"rev":rev+1}));
        }
        "sequence" | "temporary-sequence" | "edit-sequence" => {
            let expiration=match b.get("ttlMinutes"){
             None|Some(Value::Null)=>None,
             Some(x)=>Some(now()+60000*x.as_i64().filter(|n|(1..=525600).contains(n)).ok_or("Invalid lifetime")?),
            };
            if op=="temporary-sequence" && expiration.is_none(){return Err("Invalid lifetime".into())}
            let service = text(b, "service")?;
            let demo = db
                .query_row("SELECT demo FROM svc WHERE id=?", [service], |r| {
                    r.get::<_, bool>(0)
                })
                .map_err(err)?;
            let steps = b["steps"].as_array().ok_or("Add steps")?;
            if demo
                || steps.is_empty()
                || steps.len() > 20
                || steps.iter().any(|s| {
                    s.as_str()
                        .is_none_or(|v| v.trim().is_empty() || v.len() > 400)
                })
            {
                return Err("Choose a live service and up to 20 steps".into());
            }
            if op=="edit-sequence"{
              if db.execute("UPDATE seq SET sid=?,name=?,steps=?,expiresAt=CASE WHEN ? THEN ? ELSE expiresAt END,since=max(since+1,?) WHERE id=? AND step=-1 AND since=?",params![service,clean(b,"name",100)?,b["steps"].to_string(),b.get("ttlMinutes").is_some(),expiration,now(),sid,b["since"].as_i64().ok_or("Sequence has changed")?]).map_err(err)?!=1{return Err("Sequence has changed".into())}
              return Ok(json!({}))
            }
            db.execute(
                "INSERT INTO seq(id,sid,name,steps,expiresAt) VALUES(?,?,?,?,?)",
                params![
                    id(),
                    service,
                    clean(b, "name", 100)?,
                    b["steps"].to_string(),expiration
                ],
            )
            .map_err(err)?;
        }
        "start" | "advance" | "cancel" | "finish" | "remove" => {
            let x = sequences(db)?
                .as_array()
                .unwrap()
                .iter()
                .find(|x| x["id"] == sid)
                .cloned()
                .ok_or("Sequence missing")?;
            let n = x["step"].as_i64().unwrap();
            let len = x["steps"].as_array().unwrap().len() as i64;
            let service = text(&x, "service")?;
            if x["step"] != b["step"] || x["since"] != b["since"] {
                return Err("Sequence has changed".into());
            }
            let step = match op {
                "start" if n == -1 => 0,
                "advance" if n >= 0 && n < len => n + 1,
                "cancel" if n >= 0 => -1,
                "remove" if n == -1 => {
                    db.execute("DELETE FROM seq WHERE id=?", [sid])
                        .map_err(err)?;
                    return Ok(json!({}));
                }
                "finish" if n == len => {
                    let samples = readings(db, service)?;
                    let paused = db
                        .query_row("SELECT paused FROM svc WHERE id=?", [service], |r| {
                            r.get::<_, bool>(0)
                        })
                        .map_err(err)?;
                    if paused
                        || !samples.last().is_some_and(|c| {
                            passing(&c["status"])
                                && c["at"].as_i64().unwrap()
                                    > x["since"].as_i64().unwrap().max(now() - 180000)
                        })
                    {
                        return Err("Run a fresh passing check after the last step.".into());
                    }
                    -1
                }
                _ => return Err("Invalid transition".into()),
            };
            db.execute(
                "UPDATE seq SET step=?,since=? WHERE id=?",
                params![step, now(), sid],
            )
            .map_err(err)?;
            db.execute(
                "INSERT INTO events(sid,at,kind,note) VALUES(?,?,'sequence',?)",
                params![
                    service,
                    now(),
                    format!(
                        "{} · {} {}",
                        text(&x, "name")?,
                        op,
                        if step > 0 {
                            step.to_string()
                        } else {
                            String::new()
                        }
                    )
                ],
            )
            .map_err(err)?;
        }
        "reader" | "revoke-reader" => {
            exists(db, sid)?;
            let t = (op == "reader").then(token);
            db.execute(
                "UPDATE svc SET reader=?,expires=? WHERE id=?",
                params![
                    t.as_ref().map(|t| hash(t)),
                    t.as_ref().map(|_| now() + 86400000),
                    sid
                ],
            )
            .map_err(err)?;
            return Ok(json!({"secret":t}));
        }
        "snapshot"=>return backup::snapshot(db),
        "check-backup"|"restore-backup"=>return backup::restore(db,b,op=="restore-backup"),
        "plan"=>return backup::plan(db,b,false),
        "agenda"=>return Ok(json!(list(db,"SELECT * FROM agenda ORDER BY done,due",[])?)),
        "complete-plan"=>{db.execute("UPDATE agenda SET done=1 WHERE id=?",[sid]).map_err(err)?;},
        "remove-plan"=>{db.execute("DELETE FROM agenda WHERE id=?",[sid]).map_err(err)?;},
        "tick"=>return backup::tick(db),
        "drive-list" => return Ok(json!(list(db,"SELECT f.id,f.name,f.at,length(f.data) AS size,(f.data IS NULL) AS isDir,COALESCE(p.parent,'') AS parent FROM files f LEFT JOIN placement p ON p.id=f.id ORDER BY f.name COLLATE NOCASE",[])?)),
        "drive-new"|"drive-edit"|"drive-delete"=>{
           if b["confirmed"]!=true{return Err("Confirm changes".into())}
           let create=op=="drive-new";
           let key=if create{id()}else{sid.to_string()};
           if !create{
             let at=db.query_row("SELECT at FROM files WHERE id=?",[sid],|r|r.get::<_,i64>(0)).map_err(|_|"File changed")?;
             if b["at"]!=at{return Err("File changed".into())}
           }
           if op=="drive-delete"{
             if db.execute("DELETE FROM files WHERE id=?",[sid]).is_err(){return Err("Empty the folder first".into())}
             return Ok(json!({}))
           }
           let name=filename(b)?;
           let parent=text(b,"parent")?;
           if matches!(name,"."|".."){return Err("Invalid file name".into())}
           if !parent.is_empty(){
             let ok=db.query_row("WITH RECURSIVE tree(x) AS (SELECT ? UNION SELECT id FROM placement JOIN tree ON tree.x=placement.parent) SELECT EXISTS(SELECT 1 FROM files WHERE id=? AND data IS NULL AND id NOT IN (SELECT x FROM tree))",params![key,parent],|r|r.get::<_,bool>(0)).map_err(err)?;
             if !ok{return Err("Invalid destination".into())}
           }
           if db.query_row("SELECT EXISTS(SELECT 1 FROM files f LEFT JOIN placement p ON f.id=p.id WHERE f.name=? COLLATE NOCASE AND COALESCE(p.parent,'')=? AND f.id<>?)",params![name,parent,key],|r|r.get::<_,bool>(0)).map_err(err)?{return Err("Name already exists".into())}
           if create{
             let data=if b["isDir"]==true{None}else{Some(decode_file(b)?)};
             db.execute("INSERT INTO files VALUES(?,?,?,?)",params![key,name,now(),data]).map_err(err)?;
           }else{
             db.execute("UPDATE files SET name=?,at=max(at+1,?) WHERE id=?",params![name,now(),sid]).map_err(err)?;
             if b["data"].is_string() && db.execute("UPDATE files SET data=? WHERE id=? AND data IS NOT NULL",params![decode_file(b)?,sid]).map_err(err)?!=1{return Err("Invalid file".into())}
             db.execute("DELETE FROM placement WHERE id=?",[sid]).map_err(err)?;
           }
           if !parent.is_empty(){db.execute("INSERT INTO placement VALUES(?,?)",params![key,parent]).map_err(err)?;}
           return Ok(json!({"id":key}))
        }
        "files" if b.is_null() => {
            return Ok(
                json!({"backend":"Device","files":list(db,"SELECT id,name,length(data) AS size,at FROM files WHERE data IS NOT NULL ORDER BY at DESC",[])?}),
            )
        }
        "files" => {
            let bytes = decode_file(b)?;
            let fid = id();
            db.execute(
                "INSERT INTO files VALUES(?,?,?,?)",
                params![fid, filename(b)?, now(), bytes],
            )
            .map_err(err)?;
            return Ok(json!({"id":fid}));
        }
        "file" => {
            let bytes: Vec<u8> = db
                .query_row("SELECT data FROM files WHERE id=?", [sid], |r| r.get(0))
                .map_err(err)?;
            return Ok(json!(B64.encode(bytes)));
        }
        "delete-file" => {
            db.execute("DELETE FROM files WHERE id=?", [sid])
                .map_err(err)?;
        }
        "export" => {
            let mut rows = overview(db)?;
            for s in rows.as_array_mut().unwrap() {
                s["events"] = json!(list(
                    db,
                    "SELECT seq,at,kind,status,ms,note FROM events WHERE sid=? ORDER BY seq DESC",
                    [text(s, "id")?]
                )?)
            }
            return Ok(
                json!({"projects":projects(db)?,"services":rows,"sequences":sequences(db)?,"vault":vault(db)?,"generatedAt":now()}),
            );
        }
        _ => return Err("Unknown action".into()),
    };
    Ok(json!({}))
}
#[cfg(any(desktop, test))]
pub fn agent(db: &Db, k: &str) -> Result<Value> {
    let sid: String = db
        .query_row(
            "SELECT id FROM svc WHERE reader=? AND expires>?",
            params![hash(k), now()],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?
        .ok_or("Key invalid or expired")?;
    let v = overview(db)?;
    let s = v
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == sid)
        .ok_or("Missing service")?;
    Ok(json!({"samples":s["samples"],"state":s["state"],"demo":s["demo"]==1}))
}
