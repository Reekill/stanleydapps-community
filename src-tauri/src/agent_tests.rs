use super::*;

fn request(db: &Db, key: &str, tool: &str, args: Value) -> Result<Value> {
    call(db, key, &json!({"name":tool,"arguments":args}))
}

#[test]
fn project_roles_and_linked_files() {
    let mut db = open(std::path::Path::new(":memory:")).unwrap();
    let p = apply(&mut db, "new-project", &json!({"name":"One"})).unwrap()["project"].clone();
    let other = apply(&mut db, "new-project", &json!({"name":"Other"})).unwrap()["project"].clone();
    let settings = apply(&mut db, "agent-grants", &Value::Null).unwrap();
    let grant = apply(
        &mut db,
        "agent-grant",
        &json!({"name":"QA","project":p,"hours":1,"scopes":settings["scopes"]}),
    )
    .unwrap();
    let k = text(&grant, "secret").unwrap();
    let run = |name: &str, b: Value| request(&db, k, name, b);
    assert_eq!(
        run("list_projects", json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(run("get_project", json!({"id":other})).is_err());
    assert!(run("create_project", json!({"name":"Bad","confirmed":true})).is_err());
    assert!(run("rename_project", json!({"id":p,"name":"Bad"})).is_err());
    assert!(run("vault", json!({})).is_err());
    let tools = run("connection_status", json!({})).unwrap();
    assert!(!tools.to_string().contains("control_vps_service"));
    let f = run(
        "write_project_file",
        json!({"name":"one.txt","project":p,"confirmed":true,"data":"Привет"}),
    )
    .unwrap();
    let row = run("list_project_files", json!({})).unwrap()[0].clone();
    assert_eq!(row["id"], f["id"]);
    assert_eq!(
        run("read_project_file", f.clone()).unwrap()["data"],
        "Привет"
    );
    assert!(run(
        "write_project_file",
        json!({"id":f["id"],"at":row["at"],"project":other,"data":"no","name":"x","confirmed":true})
    )
    .is_err());
    let mut rename = json!({"id":f["id"],"at":row["at"],"name":"new.txt","confirmed":true});
    run("rename_project_file", rename.clone()).unwrap();
    assert!(run("rename_project_file", rename.clone()).is_err());
    rename["at"] = run("read_project_file", f.clone()).unwrap()["at"].clone();
    rename.as_object_mut().unwrap().remove("name");
    assert!(run("delete_project", json!({"id":p,"confirmed":true})).is_err());
    run("delete_project_file", rename).unwrap();
    let settings = apply(&mut db, "agent-grants", &Value::Null).unwrap();
    assert!(!settings.to_string().contains(k));
    assert!(settings["audit"]
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["allowed"] == 0));
    apply(&mut db, "agent-revoke", &grant).unwrap();
    assert!(request(&db, k, "list_projects", json!({})).is_err());
}
#[test]
fn native_service_and_sequence_roles() {
    let mut db = open(std::path::Path::new(":memory:")).unwrap();
    let s = apply(
        &mut db,
        "create",
        &json!({"name":"Example","host":"node","url":"http://127.0.0.1:8787/healthz"}),
    )
    .unwrap();
    let grant = apply(
        &mut db,
        "agent-grant",
        &json!({"name":"Test","hours":1,"project":"*","scopes":scopes()}),
    )
    .unwrap();
    let k = text(&grant, "secret").unwrap();
    let run = |name: &str, b: Value| request(&db, k, name, b).unwrap();
    let p = run("create_project", json!({"name":"local","confirmed":true}));
    let id = &s["id"];
    run(
        "assign_project",
        json!({"project":p["project"],"id":id,"previous":"","confirmed":true}),
    );
    assert!(!run("get_monitoring", s.clone())
        .to_string()
        .contains("127.0."));
    run(
        "update_vps_service",
        json!({"id":id,"name":"Updated","host":"node","confirmed":true}),
    );
    run(
        "set_vps_monitoring",
        json!({"id":id,"paused":true,"confirmed":true}),
    );
    assert_eq!(
        run("get_vps_host", json!({"host":"node"}))["node"][0]["state"],
        "Paused"
    );
    let q = run(
        "create_vps_sequence",
        json!({"name":"Check","service":id,"steps":["verify"],"ttlMinutes":1,"confirmed":true}),
    );
    assert!(request(
        &db,
        k,
        "delete_vps_service",
        json!({"id":id,"confirmed":true})
    )
    .is_err());
    let state = || run("get_vps_sequence", q.clone());
    for op in ["start", "advance", "cancel"] {
        let x = state();
        run(
            "run_vps_sequence",
            json!({"id":q["id"],"step":x["step"],"since":x["since"],"transition":op,"confirmed":true}),
        );
    }
    run(
        "delete_vps_sequence",
        json!({"id":q["id"],"step":-1,"since":state()["since"],"confirmed":true}),
    );
    run("delete_vps_service", json!({"id":id,"confirmed":true}));
    run(
        "delete_project",
        json!({"id":p["project"],"confirmed":true}),
    );
    db.execute("UPDATE agent_grants SET expires=0", []).unwrap();
    assert!(request(&db, k, "connection_status", json!({})).is_err())
}
