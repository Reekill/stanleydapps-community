import { createInterface } from "node:readline";
import { connection, readSnapshot, summary } from "./monitor.mjs";

const tools = [
  [
    "service_summary",
    "Status, successful and failed checks since the last target change, and nearest-rank p50/p95 for successful HTTP response times in ms. Up to 60 recent samples, Unix ms. Demo data is synthetic.",
  ],
  [
    "service_checks",
    "Read up to 60 checks for the paired Community service in chronological order. Times are Unix ms. Demo data is synthetic.",
  ],
].map(([name, description]) => ({
  name,
  description,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
}));
const protocols = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
function emit(id, body) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
}
let initialized = false,
  ready = false;
for await (const line of createInterface({ input: process.stdin })) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    emit(null, { error: { code: -32700, message: "Parse error" } });
    continue;
  }
  if (
    msg?.jsonrpc !== "2.0" ||
    typeof msg.method !== "string" ||
    (msg.id !== undefined &&
      typeof msg.id !== "string" &&
      !Number.isSafeInteger(msg.id))
  ) {
    emit(null, { error: { code: -32600, message: "Invalid request" } });
    continue;
  }
  const { id, method, params } = msg;
  if (id === undefined) {
    if (initialized && method === "notifications/initialized") ready = true;
    continue;
  }
  const result = (value) => emit(id, { result: value });
  const error = (code, message) => emit(id, { error: { code, message } });
  if (method === "initialize") {
    initialized = true;
    ready = false;
    result({
      protocolVersion: protocols.includes(params?.protocolVersion)
        ? params.protocolVersion
        : protocols[0],
      capabilities: { tools: {} },
      serverInfo: { name: "stanleydapps-community", version: "0.1.0" },
    });
  } else if (method === "ping") result({});
  else if (!ready) error(-32002, "Not initialized");
  else if (method === "tools/list") result({ tools });
  else if (method !== "tools/call") error(-32601, "Unknown method");
  else {
    const args = params?.arguments;
    if (
      !tools.some((tool) => tool.name === params?.name) ||
      (args !== undefined &&
        (!args ||
          typeof args !== "object" ||
          Array.isArray(args) ||
          Object.keys(args).length))
    ) {
      error(-32602, "Expected a listed read-only tool with no arguments");
      continue;
    }
    try {
      const data = await readSnapshot(await connection(process.argv[2]));
      result({
        content: [
          {
            type: "text",
            text: JSON.stringify(
              params.name === "service_summary" ? summary(data) : data,
            ),
          },
        ],
      });
    } catch {
      result({
        isError: true,
        content: [
          {
            type: "text",
            text: "Check the local Community connection and 24-hour read-only key in Connections. Never paste keys in chat.",
          },
        ],
      });
    }
  }
}
