import { createInterface } from "node:readline";
import catalog from "./tools.json" with { type: "json" };
import { transport, connection, readSnapshot, summary } from "./monitor.mjs";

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
const types = {
  confirmed: {
    type: "boolean",
    const: true,
    description:
      "Only after the user explicitly approves this change and its target.",
  },
  at: { type: "integer" },
  step: { type: "integer" },
  since: { type: ["integer", "null"] },
  ttlMinutes: { type: ["integer", "null"], minimum: 1, maximum: 525600 },
  steps: {
    type: "array",
    items: { type: "string" },
    minItems: 1,
    maxItems: 20,
  },
  encoding: { type: "string", enum: ["utf8", "base64"] },
  paused: { type: "boolean" },
  transition: {
    type: "string",
    enum: ["start", "advance", "finish", "cancel"],
  },
  operation: { type: "string", enum: ["start", "stop", "restart", "reload"] },
};
function describe(name) {
  const [, description, fields = ""] = catalog[name],
    required = [],
    properties = {};
  for (const key of fields.split(" ").filter(Boolean)) {
    const field = key.replace(/\?$/, "");
    if (key === field) required.push(field);
    properties[field] = types[field] ?? { type: "string" };
  }
  const readOnlyHint = !required.includes("confirmed");
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint,
      destructiveHint: !readOnlyHint,
      idempotentHint: readOnlyHint,
      openWorldHint: [
        "control_vps_service",
        "execute_vps_sequence_step",
      ].includes(name),
    },
  };
}
const invoke = async (name, args) =>
  transport(await connection(process.argv[2]), { name, arguments: args });
async function available() {
  try {
    const status = await invoke("connection_status", {});
    if (
      Array.isArray(status.tools) &&
      status.tools.includes("connection_status")
    )
      return Object.keys(catalog)
        .filter((n) => status.tools.includes(n))
        .map(describe);
  } catch {}
  return tools;
}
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
      serverInfo: { name: "stanleydapps-community", version: "0.2.0" },
    });
  } else if (method === "ping") result({});
  else if (!ready) error(-32002, "Not initialized");
  else if (method === "tools/list") result({ tools: await available() });
  else if (method !== "tools/call") error(-32601, "Unknown method");
  else {
    if (
      typeof params?.name === "string" &&
      Object.hasOwn(catalog, params.name)
    ) {
      const { name, arguments: args = {} } = params;
      const { required, properties } = describe(name).inputSchema;
      if (
        !args ||
        typeof args !== "object" ||
        Array.isArray(args) ||
        required.some((k) => !Object.hasOwn(args, k)) ||
        Object.keys(args).some((k) => !Object.hasOwn(properties, k)) ||
        ("confirmed" in properties && args.confirmed !== true)
      ) {
        error(
          -32602,
          "Check arguments and obtain explicit confirmation for changes",
        );
        continue;
      }
      try {
        const value = await invoke(name, args);
        result({ content: [{ type: "text", text: JSON.stringify(value) }] });
      } catch (e) {
        const message =
          {
            401: "Invalid or expired grant.",
            403: "Permission denied.",
            404: "Resource unavailable.",
            409: "State changed or action blocked. Refresh before continuing.",
            413: "Payload too large.",
            400: "Invalid operation or parameters.",
          }[e.status] ??
          "Check access and current state. Never retry changes automatically.";
        result({ isError: true, content: [{ type: "text", text: message }] });
      }
      continue;
    }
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
