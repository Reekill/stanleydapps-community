// Single-service stdio bridge. No shell, arbitrary URLs, or owner API.
import { createInterface } from "node:readline";
const url = new URL(process.env.DESK_URL || "http://127.0.0.1:8787");
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  url.protocol !== "http:"
)
  throw Error("Use the local dashboard or an SSH tunnel");
const protocol = "2025-11-25";
const tool = {
  name: "service_checks",
  description:
    "Read up to 60 recent status checks for the paired service. Times are Unix milliseconds. A demo snapshot is synthetic. A healthy probe alone cannot prove customer impact or recovery.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
};
const emit = (v) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...v }) + "\n");
let initialized = false;
for await (const line of createInterface({ input: process.stdin })) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    emit({ id: null, error: { code: -32700, message: "Parse error" } });
    continue;
  }
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    emit({ id: null, error: { code: -32600, message: "Invalid request" } });
    continue;
  }
  const { id, method, params } = msg;
  if (id === undefined) {
    if (method === "notifications/initialized") initialized = true;
    continue;
  }
  const result = (value) => emit({ id, result: value });
  const error = (code, message) => emit({ id, error: { code, message } });
  if (method === "initialize") {
    result({
      protocolVersion: ["2025-06-18", "2025-03-26", "2024-11-05"].includes(
        params?.protocolVersion,
      )
        ? params.protocolVersion
        : protocol,
      capabilities: { tools: {} },
      serverInfo: { name: "stanleydapps-community", version: "0.2.0" },
    });
    continue;
  }
  if (method === "ping") {
    result({});
    continue;
  }
  if (!initialized) {
    error(-32002, "Not initialized");
    continue;
  }
  if (method === "tools/list") {
    result({ tools: [tool] });
    continue;
  }
  if (method !== "tools/call") {
    error(-32601, "Unknown method");
    continue;
  }
  if (
    params?.name !== tool.name ||
    Object.keys(params.arguments ?? {}).length
  ) {
    error(-32602, "Expected service_checks without arguments");
    continue;
  }
  try {
    const response = await fetch(new URL("/api/agent", url), {
      headers: { Authorization: "Bearer " + process.env.DESK_AGENT_KEY },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error();
    result({
      content: [{ type: "text", text: JSON.stringify(await response.json()) }],
    });
  } catch {
    result({
      isError: true,
      content: [
        { type: "text", text: "Check local access and the 24-hour agent key." },
      ],
    });
  }
}
