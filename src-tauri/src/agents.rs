use super::*;
#[cfg(test)]
#[path = "agent_tests.rs"]
mod tests;

fn catalog() -> Value {
    serde_json::from_str(include_str!(
        "../../plugins/stanleydapps-community/scripts/tools.json"
    ))
    .unwrap()
}
fn scopes() -> Vec<String> {
    let mut result = Vec::new();
    for spec in catalog()
        .as_object()
        .unwrap()
        .values()
        .filter(|v| v[3] != "server")
    {
        for s in spec[0].as_str().unwrap().split_whitespace() {
            if !result.iter().any(|v| v == s) {
                result.push(s.to_string())
            }
        }
    }
    result
}
fn check(ok: bool) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err("Access denied or selection changed".into())
    }
}
pub(super) fn owner(db: &Db, op: &str, b: &Value) -> Result<Value> {
    match op {
        "agent-grants" => {
            let mut grants=list(db,"SELECT id,name,coalesce(project,'*') AS project,scopes,expires,used FROM agent_grants WHERE expires>? ORDER BY rowid DESC",[now()])?;
            for g in &mut grants {
                g["scopes"] = serde_json::from_str(text(g, "scopes")?).map_err(err)?
            }
            return Ok(json!({"scopes":scopes(),"grants":grants,
 "files":list(db,"SELECT id,name,project FROM files LEFT JOIN agent_files ON fid=id WHERE data IS NOT NULL ORDER BY name",[])?,
 "audit":list(db,"SELECT * FROM agent_audit ORDER BY rowid DESC LIMIT 50",[])?}));
        }
        "agent-grant" => {
            let name = clean(b, "name", 48)?;
            let project = clean(b, "project", 64)?;
            let valid = scopes();
            let requested = b["scopes"].as_array().ok_or("Choose permissions")?;
            check(!requested.is_empty() && requested.iter().all(|s| valid.iter().any(|v| s == v)))?;
            let hours = b["hours"]
                .as_i64()
                .filter(|v| (1..=720).contains(v))
                .ok_or("Invalid lifetime")?;
            let secret = token();
            let key = id();
            db.execute("DELETE FROM agent_grants WHERE expires<=?", [now()])
                .map_err(err)?;
            db.execute("INSERT INTO agent_grants(id,digest,name,project,scopes,expires) VALUES(?,?,?,NULLIF(?,'*'),?,?)",params![key,hash(&secret),name,project,b["scopes"].to_string(),now()+hours*3600000]).map_err(err)?;
            return Ok(json!({"secret":secret,"id":key}));
        }
        "agent-revoke" => {
            check(
                db.execute("DELETE FROM agent_grants WHERE id=?", [text(b, "id")?])
                    .map_err(err)?
                    == 1,
            )?;
        }
        "agent-link" => {
            let file = text(b, "id")?;
            let project = text(b, "project")?;
            check(
                !list(
                    db,
                    "SELECT id FROM files WHERE id=? AND data IS NOT NULL",
                    [file],
                )?
                .is_empty(),
            )?;
            db.execute("DELETE FROM agent_files WHERE fid=?", [file])
                .map_err(err)?;
            if !project.is_empty() {
                db.execute(
                    "INSERT INTO agent_files VALUES(?,?)",
                    params![file, project],
                )
                .map_err(err)?;
            }
        }
        _ => return Err("Unknown owner action".into()),
    }
    Ok(json!({}))
}

pub fn call(db: &Db, k: &str, request: &Value) -> Result<Value> {
    let name = text(request, "name")?;
    let catalog = catalog();
    let spec = catalog.get(name).ok_or("Unknown tool")?;
    let tx = db.unchecked_transaction().map_err(err)?;
    let grant = list(
        &tx,
        "SELECT id,name,project,expires,scopes FROM agent_grants WHERE digest=? AND expires>?",
        params![hash(k), now()],
    )?
    .pop()
    .ok_or("Expired grant")?;
    let scopes: Vec<String> = serde_json::from_str(text(&grant, "scopes")?).map_err(err)?;
    let allowed = |spec: &Value| {
        spec[3] != "server"
            && (spec[3] != "global" || grant["project"].is_null())
            && spec[0]
                .as_str()
                .unwrap()
                .split_whitespace()
                .all(|s| scopes.iter().any(|v| v == s))
    };
    let tools: Vec<_> = catalog
        .as_object()
        .unwrap()
        .iter()
        .filter(|(_, spec)| allowed(spec))
        .map(|(n, _)| n)
        .collect();
    tx.execute_batch("SAVEPOINT operation").map_err(err)?;
    let result = (|| {
        check(allowed(spec))?;
        let b = &request["arguments"];
        let args = b.as_object().ok_or("Missing arguments")?;
        let fields = spec[2].as_str().unwrap_or("");
        check(args.keys().all(|k| {
            fields
                .split_whitespace()
                .any(|s| s.trim_end_matches('?') == k)
        }))?;
        for key in fields.split_whitespace() {
            let field = key.trim_end_matches('?');
            if key != field && !args.contains_key(field) {
                continue;
            }
            let v = &b[field];
            check(match field {
                "confirmed" => v == true,
                "at" | "step" | "since" => v.is_i64(),
                "paused" => v.is_boolean(),
                "steps" => v.is_array(),
                "ttlMinutes" => v.is_null() || v.is_i64(),
                "encoding" => v == "base64" || v == "utf8",
                _ => v.is_string(),
            })?;
        }
        if name == "connection_status" {
            return Ok(
                json!({"project":grant["project"].as_str().unwrap_or("*"),"expires":grant["expires"],"scopes":scopes,"tools":tools}),
            );
        }
        dispatch(&tx, name, b, &grant["project"])
    })();
    if result.is_err() {
        tx.execute_batch("ROLLBACK TO operation").map_err(err)?;
    }
    tx.execute_batch("RELEASE operation").map_err(err)?;
    let key = text(&grant, "id")?;
    tx.execute(
        "UPDATE agent_grants SET used=? WHERE id=?",
        params![now(), key],
    )
    .map_err(err)?;
    tx.execute(
        "INSERT INTO agent_audit VALUES(?,?,?,?,?)",
        params![key, text(&grant, "name")?, name, now(), result.is_ok()],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    result
}

fn dispatch(db: &Db, name: &str, b: &Value, project: &Value) -> Result<Value> {
    let visible = |row: &Value| {
        (project.is_null() || row == project)
            && (name == "assign_project" || b.get("project").is_none() || row == &b["project"])
    };
    let sid = b["id"].as_str().unwrap_or("");
    let valid_project = |p: &Value| -> Result<()> {
        check(
            visible(p)
                && !list(
                    db,
                    "SELECT id FROM projects WHERE id=?",
                    [p.as_str().ok_or("Project required")?],
                )?
                .is_empty(),
        )
    };
    if name == "list_projects" || name == "get_project" {
        let rows: Vec<_> = projects(db)?
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| visible(&v["id"]))
            .cloned()
            .collect();
        return if name == "list_projects" {
            Ok(json!(rows))
        } else {
            rows.into_iter()
                .find(|v| v["id"] == sid)
                .ok_or("Unavailable".into())
        };
    }
    if name == "create_project" {
        return action(db, "new-project", b);
    }
    if matches!(name, "rename_project" | "delete_project") {
        valid_project(&b["id"])?;
        if name == "rename_project" {
            return action(db, "rename-project", b);
        }
        check(list(db,"SELECT sid FROM membership WHERE project=?1 UNION SELECT fid FROM agent_files WHERE project=?1",[sid])?.is_empty())?;
        return action(db, "delete-project", b);
    }
    if name.contains("project_file") {
        let files=list(db,"SELECT f.id,name,at,length(data) AS size,project,coalesce(parent,'') AS parent FROM files f JOIN agent_files ON fid=f.id LEFT JOIN placement p USING(id) WHERE data IS NOT NULL",[])?;
        let mut rows: Vec<_> = files
            .into_iter()
            .filter(|v| visible(&v["project"]))
            .collect();
        if name == "list_project_files" {
            for row in &mut rows {
                row.as_object_mut().unwrap().remove("parent");
            }
            return Ok(json!(rows));
        }
        let mut body = b.clone();
        let create = name == "write_project_file" && b.get("id").is_none();
        if create {
            valid_project(&b["project"])?;
            body["parent"] = json!("");
            check(b.get("at").is_none())?;
        } else {
            let row = rows
                .iter()
                .find(|v| v["id"] == sid)
                .ok_or("File unavailable")?;
            if name == "read_project_file" {
                let mut data = action(db, "file", b)?;
                if b["encoding"] != "base64" {
                    data = json!(String::from_utf8(
                        B64.decode(data.as_str().unwrap()).map_err(err)?
                    )
                    .map_err(err)?)
                }
                return Ok(json!({"id":sid,"name":row["name"],"at":row["at"],"data":data}));
            }
            if name == "delete_project_file" {
                return action(db, "drive-delete", b);
            }
            body["parent"] = row["parent"].clone();
        }
        if name == "write_project_file" && b["encoding"] != "base64" {
            body["data"] = json!(B64.encode(text(b, "data")?))
        }
        let result = action(db, if create { "drive-new" } else { "drive-edit" }, &body)?;
        if create {
            db.execute(
                "INSERT INTO agent_files VALUES(?,?)",
                params![text(&result, "id")?, text(b, "project")?],
            )
            .map_err(err)?;
        }
        return Ok(result);
    }
    let services = overview(db)?;
    let all = services.as_array().unwrap();
    let service = |id: &Value| {
        all.iter()
            .find(|s| s["id"] == *id && visible(&s["project"]))
            .ok_or("Service unavailable")
    };
    if name.contains("vps_sequence") {
        purge_expired(db)?;
        let seqs = sequences(db)?;
        let rows: Vec<_> = seqs
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| {
                service(&v["service"]).is_ok()
                    && (name != "list_vps_sequences"
                        || b.get("service").is_none()
                        || v["service"] == b["service"])
            })
            .collect();
        if name == "list_vps_sequences" {
            return Ok(json!(rows));
        }
        if matches!(name, "create_vps_sequence" | "update_vps_sequence") {
            service(&b["service"])?;
        }
        if name == "create_vps_sequence" {
            action(db, "sequence", b)?;
            return Ok(
                list(db, "SELECT id FROM seq ORDER BY rowid DESC LIMIT 1", [])?
                    .pop()
                    .unwrap(),
            );
        }
        let row = rows
            .into_iter()
            .find(|v| v["id"] == sid)
            .ok_or("Sequence unavailable")?;
        let op = match name {
            "get_vps_sequence" => return Ok(row.clone()),
            "update_vps_sequence" => "edit-sequence",
            "delete_vps_sequence" => "remove",
            "run_vps_sequence" => {
                let t = text(b, "transition")?;
                check(matches!(t, "start" | "advance" | "finish" | "cancel"))?;
                t
            }
            _ => return Err("Unknown tool".into()),
        };
        let result = action(db, op, b)?;
        purge_expired(db)?;
        return Ok(result);
    }
    let public = |s: &Value| json!({"id":s["id"],"name":s["name"],"host":s["host"],"project":s["project"],"demo":s["demo"],"paused":s["paused"],"state":s["state"]});
    if matches!(name, "list_vps_hosts" | "get_vps_host") {
        let mut groups = std::collections::BTreeMap::new();
        for s in all.iter().filter(|s| {
            visible(&s["project"]) && (name == "list_vps_hosts" || s["host"] == b["host"])
        }) {
            groups
                .entry(text(s, "host")?)
                .or_insert_with(Vec::new)
                .push(public(s));
        }
        return Ok(json!(groups));
    }
    let s = service(&b["id"])?;
    if name == "get_monitoring" {
        let mut row = public(s);
        row["samples"] = s["samples"].clone();
        return Ok(row);
    }
    if name == "get_vps_logs" {
        return Ok(
            json!({"events":list(db,"SELECT at,kind,status,ms FROM events WHERE sid=? ORDER BY seq DESC LIMIT 100",[sid])?}),
        );
    }
    check(s["demo"] == 0)?;
    match name {
        "assign_project" => {
            let mut body = b.clone();
            if b["previous"] == "" {
                body["previous"] = Value::Null;
            }
            action(db, "assign-project", &body)
        }
        "update_vps_service" => action(
            db,
            "edit-service",
            &json!({"id":sid,"name":b["name"],"host":b["host"],"url":s["url"],"before":s["url"],"seconds":s["seconds"],"timeout":s["timeout"]}),
        ),
        "set_vps_monitoring" => action(
            db,
            if b["paused"] == true {
                "pause"
            } else {
                "resume"
            },
            b,
        ),
        "delete_vps_service" => {
            check(
                list(
                    db,
                    "SELECT id FROM seq WHERE sid=?1 UNION SELECT id FROM agenda WHERE service=?1",
                    [sid],
                )?
                .is_empty(),
            )?;
            action(db, "delete", b)
        }
        _ => Err("Unknown tool".into()),
    }
}
