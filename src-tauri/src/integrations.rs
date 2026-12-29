use super::*;
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
struct Entry {
    label: String,
    detail: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preview: Option<String>,
}
#[derive(Deserialize, Serialize)]
struct Operation {
    key: String,
    label: String,
}
#[derive(Deserialize, Serialize)]
struct Panel {
    title: String,
    items: Vec<Entry>,
    #[serde(default)]
    actions: Vec<Operation>,
    #[serde(default)]
    sandbox: bool,
}
fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 80
        && key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}

// Never forward an integration key to the paired Community server or follow redirects.
pub async fn request(client: &reqwest::Client, b: &Value) -> Result<Value> {
    let base = network::origin(text(b, "origin")?)?;
    let kind = text(b, "kind")?;
    if !matches!(kind, "mail" | "phone" | "vps" | "custom") {
        return Err("Unsupported connection".into());
    }
    let key = clean(b, "token", 512)?;
    let path = format!("{base}/community/v1/{kind}");
    let write = !b["action"].is_null();
    let req = if write {
        let action = text(b, "action")?;
        if !matches!(kind, "phone" | "vps") || !valid_key(action) || b["confirmed"] != true {
            return Err("Operation not permitted".into());
        }
        client.post(path).json(&json!({"action":action}))
    } else {
        client.get(path)
    };
    let mut res = req
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "Gateway unavailable. Check its state before retrying.")?;
    if !res.status().is_success() {
        return Err(format!("Gateway returned HTTP {}", res.status().as_u16()));
    }
    let mut buf = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "Incomplete response")? {
        if buf.len() + chunk.len() > 65536 {
            return Err("Gateway reply exceeded 64 KiB".into());
        }
        buf.extend_from_slice(&chunk);
    }
    if write {
        let ack: Value =
            serde_json::from_slice(&buf).map_err(|_| "Missing confirmation. Check the gateway.")?;
        if ack["accepted"] != true {
            return Err("Operation not acknowledged. Check the gateway.".into());
        }
        return Ok(json!({"accepted":true}));
    }
    let mut panel: Panel =
        serde_json::from_slice(&buf).map_err(|_| "Invalid Community gateway response")?;
    if panel.items.len() > 100
        || panel.actions.len() > 50
        || panel.actions.iter().any(|a| !valid_key(&a.key))
    {
        return Err("Invalid gateway list".into());
    }
    if !matches!(kind, "phone" | "vps") {
        panel.actions.clear();
    }
    for item in &mut panel.items {
        item.preview = if kind == "mail" {
            item.preview.take().map(|p| p.chars().take(500).collect())
        } else {
            None
        };
    }
    serde_json::to_value(panel).map_err(err)
}
