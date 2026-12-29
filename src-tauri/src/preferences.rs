use rusqlite::{params, Connection};
use std::collections::BTreeMap;
use tauri::Manager;

type Settings = BTreeMap<String, String>;

fn allowed(key: &str, value: &str) -> bool {
    match key {
        "language" => matches!(value, "ru" | "en"),
        "refreshSeconds" => matches!(value, "15" | "30" | "60" | "300"),
        "lockMinutes" => matches!(value, "1" | "2" | "5" | "10"),
        "reportDays" => matches!(value, "1" | "7" | "30"),
        "alerts" => matches!(value, "yes" | "no"),
        "driveRegion" => matches!(value, "eu" | "ru"),
        "driveView" => matches!(value, "list" | "grid"),
        "driveSort" => matches!(value, "name" | "size" | "date"),
        "sortProjects" => matches!(value, "name" | "sessions" | "recent"),
        "monitorSeconds" => matches!(value, "0" | "30" | "60" | "300"),
        "community.navigation.v1" | "menu" if value.len() <= 4096 => {
            let Ok(serde_json::Value::Object(layout)) = serde_json::from_str(value) else {
                return false;
            };
            layout.len() == 2
                && ["order", "hidden"].iter().all(|k| {
                    layout.get(*k).and_then(|v| v.as_array()).is_some_and(|v| {
                        v.len() <= 32
                            && v.iter().all(|x| {
                                x.as_str().is_some_and(|s| {
                                    !s.is_empty()
                                        && s.len() <= 32
                                        && s.bytes().all(|b| b.is_ascii_alphabetic())
                                })
                            })
                    })
                })
        }
        _ => false,
    }
}
fn update(db: &mut Connection, changes: Settings) -> rusqlite::Result<Settings> {
    if !changes.iter().all(|(k, v)| allowed(k, v)) {
        return Err(rusqlite::Error::InvalidQuery);
    }
    db.execute_batch("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS prefs(name TEXT PRIMARY KEY, value TEXT NOT NULL);")?;
    let tx = db.transaction()?;
    for (k, v) in changes {
        tx.execute(
            "INSERT INTO prefs VALUES (?1,?2) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
            params![k, v],
        )?;
    }
    let mut result = Settings::new();
    {
        let mut query = tx.prepare("SELECT name,value FROM prefs")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let key: String = row.get(0)?;
            let value: String = row.get(1)?;
            if allowed(&key, &value) {
                result.insert(key, value);
            }
        }
    }
    tx.commit()?;
    Ok(result)
}
#[tauri::command]
pub async fn ui_preferences(app: tauri::AppHandle, changes: Settings) -> Result<Settings, String> {
    let path = app.path().app_data_dir().map_err(|_| "preferences")?;
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&path).map_err(|_| "preferences")?;
        let mut db =
            Connection::open(path.join("preferences.sqlite")).map_err(|_| "preferences")?;
        update(&mut db, changes).map_err(|_| "preferences")
    })
    .await
    .map_err(|_| "preferences")?
    .map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_persist_after_reopening() {
        let path = std::env::temp_dir().join(format!(
            "ui-prefs-{}-{}.sqlite",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let changes = Settings::from([
            ("language".into(), "ru".into()),
            ("refreshSeconds".into(), "30".into()),
            ("monitorSeconds".into(), "0".into()),
            (
                "community.navigation.v1".into(),
                r#"{"order":["Files","Overview"],"hidden":["VPS"]}"#.into(),
            ),
        ]);
        update(&mut Connection::open(&path).unwrap(), changes.clone()).unwrap();
        let loaded = update(&mut Connection::open(&path).unwrap(), Settings::new()).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(changes, loaded);
    }
    #[test]
    fn settings_reject_unexpected_keys_and_invalid_values() {
        let mut db = Connection::open_in_memory().unwrap();
        for (k, v) in [
            ("password", "test"),
            ("lockMinutes", "0"),
            ("reportDays", "99"),
            ("menu", r#"{"order":[],"hidden":[],"token":"test"}"#),
        ] {
            assert!(update(
                &mut db,
                Settings::from([("language".into(), "en".into()), (k.into(), v.into())])
            )
            .is_err());
        }
        assert!(update(&mut db, Settings::new()).unwrap().is_empty());
    }
}
