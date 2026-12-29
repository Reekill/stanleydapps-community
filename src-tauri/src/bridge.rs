use super::*;
use std::io::{BufRead, Write};
// The plugin wrapper uses community/agent. Legacy service keys stay read-only.
pub fn serve(db: &rusqlite::Connection) -> Result<()> {
    let k = std::env::var("DESK_AGENT_KEY").map_err(|_| "DESK_AGENT_KEY not set")?;
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let call: Value = serde_json::from_str(&line.map_err(err)?).unwrap_or(Value::Null);
        let Some(id) = call.get("id") else { continue };
        let mut r = json!({"id":id,"jsonrpc":"2.0"});
        match call["method"].as_str().unwrap_or("") {
            "initialize" => {
                let protocol = match call["params"]["protocolVersion"].as_str() {
                    Some(v @ ("2024-11-05" | "2025-03-26" | "2025-06-18")) => v,
                    _ => "2025-11-25",
                };
                r["result"] = json!({"protocolVersion":protocol,"serverInfo":{"name":"community-device","version":env!("CARGO_PKG_VERSION")},"capabilities":{"tools":{}}})
            }
            "ping" => r["result"] = json!({}),
            "community/agent" => {
                let data = store::agents::call(db, &k, &call["params"]);
                r["result"] = json!({"isError":data.is_err(),"content":[{"type":"text","text":data.map(|v|v.to_string()).unwrap_or_else(|_|"Access denied or stale request".to_string())}]});
            }
            "tools/list" => {
                r["result"] = json!({"tools":[{"name":"service_checks","description":"Latest 60 checks for the selected service. Timestamps are Unix milliseconds.","inputSchema":{"type":"object","properties":{},"additionalProperties":false},"annotations":{"readOnlyHint":true}}]})
            }
            "tools/call"
                if call["params"]["name"] == "service_checks"
                    && (call["params"]["arguments"].is_null()
                        || call["params"]["arguments"] == json!({})) =>
            {
                let result = store::agent(db, &k);
                r["result"] = json!({"isError":result.is_err(),"content":[{"type":"text","text":result.map(|v|v.to_string()).unwrap_or_else(|_|"Invalid or expired access".to_string())}]});
            }
            _ => r["error"] = json!({"code":-32601,"message":"Unsupported method"}),
        }
        writeln!(out, "{r}").map_err(err)?;
        out.flush().map_err(err)?;
    }
    Ok(())
}
