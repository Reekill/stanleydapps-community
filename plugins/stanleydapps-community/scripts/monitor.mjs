import { execFile } from "node:child_process";
import { basename, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { request } from "node:http";

const states = new Set(["Healthy", "Failing", "Stale", "Paused", "Waiting"]);
const statusPattern =
  /^(http:[1-5]\d\d|active|inactive|failed|unknown|unreachable|target changed)$/;
const maxBytes = 64 * 1024;
function requireValid(value) {
  if (!value) throw new Error("Invalid Community connection or response");
}

// Use an explicit field list, including for nested records. Never forward labels,
// notes, URLs, raw API errors or untrusted free text to a model.
export function snapshot(value) {
  const { state, demo, samples } = value;
  requireValid(states.has(state) && typeof demo === "boolean");
  requireValid(Array.isArray(samples) && samples.length <= 60);
  return {
    state,
    demo,
    samples: samples.map(({ at, status, ms }) => {
      requireValid(typeof status === "string" && statusPattern.test(status));
      requireValid(
        Number.isSafeInteger(at) &&
          at >= 0 &&
          Number.isSafeInteger(ms) &&
          ms >= 0,
      );
      return { at, status, ms };
    }),
  };
}

export function summary({ state, demo, samples }) {
  const checks = samples.slice(
    samples.findLastIndex((s) => s.status === "target changed") + 1,
  );
  const successful = checks.filter((s) =>
    /^(active|http:2\d\d)$/.test(s.status),
  );
  const timings = successful
    .filter((s) => s.status.startsWith("http:"))
    .map((s) => s.ms)
    .sort((a, b) => a - b);
  const percentile = (p) =>
    timings.length ? timings[Math.ceil(timings.length * p) - 1] : null;
  return {
    state,
    demo,
    checks: checks.length,
    firstAt: checks[0]?.at ?? null,
    latest: checks.at(-1) ?? null,
    successful: successful.length,
    failed: checks.length - successful.length,
    httpLatencyMs: {
      count: timings.length,
      p50: percentile(0.5),
      p95: percentile(0.95),
    },
  };
}

function serverSnapshot(origin, key, call) {
  const url = new URL(origin);
  requireValid(
    url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash,
  );
  // Resolve localhost without DNS. Do not use the host's HTTP proxy or follow redirects.
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: url.hostname === "[::1]" ? "::1" : "127.0.0.1",
        port: url.port || 80,
        path: call ? "/api/agent/call" : "/api/agent",
        method: call ? "POST" : "GET",
        agent: false,
        headers: {
          ...(call ? { "Content-Type": "application/json" } : {}),
          Authorization: "Bearer " + key,
        },
        signal: AbortSignal.timeout(call ? 30000 : 5000),
      },
      (res) => {
        res.on("error", reject);
        if (res.statusCode !== 200) {
          res.destroy();
          reject(
            Object.assign(new Error("No access"), { status: res.statusCode }),
          );
          return;
        }
        let length = 0;
        const chunks = [];
        res.on("data", (chunk) => {
          length += chunk.length;
          if (length > (call ? 9 * 1024 * 1024 : maxBytes)) {
            res.destroy(new Error("Response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      },
    );
    req.on("error", reject);
    req.end(call ? JSON.stringify(call) : undefined);
  });
}

function desktopSnapshot(app, key, call) {
  requireValid(
    isAbsolute(app) &&
      basename(app) ===
        (process.platform === "win32"
          ? "stanleydapps-community.exe"
          : "stanleydapps-community"),
  );
  const input = [
    {
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "community-plugin", version: "0.2.0" },
      },
    },
    { method: "notifications/initialized" },
    {
      id: 2,
      method: call ? "community/agent" : "tools/call",
      params: call ?? { name: "service_checks", arguments: {} },
    },
  ]
    .map((msg) => JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n")
    .join("");
  return new Promise((resolve, reject) => {
    const env = { DESK_AGENT_KEY: key };
    for (const name of [
      "SystemRoot",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA",
      "HOME",
      "XDG_DATA_HOME",
      "TEMP",
      "TMP",
    ]) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const child = execFile(
      app,
      ["--mcp"],
      {
        env,
        windowsHide: true,
        timeout: 6000,
        maxBuffer: call ? 9 * 1024 * 1024 : maxBytes,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        try {
          const result = stdout
            .trim()
            .split(/\r?\n/)
            .map((line) => JSON.parse(line))
            .find((msg) => msg.id === 2)?.result;
          requireValid(
            result && !result.isError && result.content?.[0]?.type === "text",
          );
          resolve(result.content[0].text);
        } catch (e) {
          reject(e);
        }
      },
    );
    child.stdin.on("error", reject);
    child.stdin.end(input);
  });
}

export async function connection(client) {
  // An explicitly supplied environment always takes priority. Never fall
  // back to another client or to saved settings after a failed request.
  const {
    DESK_AGENT_KEY,
    DESK_URL,
    SDA_COMMUNITY_APP,
    LOCALAPPDATA,
    SystemRoot,
  } = process.env;
  if (
    DESK_AGENT_KEY ||
    DESK_URL ||
    SDA_COMMUNITY_APP ||
    process.platform !== "win32" ||
    !["codex", "claude"].includes(client) ||
    !LOCALAPPDATA ||
    !SystemRoot ||
    !existsSync(
      join(
        LOCALAPPDATA,
        "StanleyDAppsCommunity",
        "PluginKeys",
        client + ".dpapi",
      ),
    )
  )
    return { DESK_AGENT_KEY, DESK_URL, SDA_COMMUNITY_APP };

  const { stdout } = await promisify(execFile)(
    "pwsh.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-File",
      fileURLToPath(new URL("../connect.ps1", import.meta.url)),
      "-Client",
      client,
      "-ReadForPlugin",
    ],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 2048,
    },
  );
  const [target, key] = stdout.trim().split(" ");
  if (target === "desktop")
    return {
      DESK_AGENT_KEY: key,
      SDA_COMMUNITY_APP: join(
        LOCALAPPDATA,
        "StanleyDApps Community",
        "stanleydapps-community.exe",
      ),
    };
  requireValid(/^[1-9]\d{0,4}$/.test(target));
  return { DESK_AGENT_KEY: key, DESK_URL: "http://127.0.0.1:" + target };
}

export async function transport(
  {
    DESK_AGENT_KEY: key,
    DESK_URL: origin,
    SDA_COMMUNITY_APP: app,
  } = process.env,
  call,
) {
  requireValid(typeof key === "string" && /^[a-f0-9]{64}$/.test(key));
  requireValid(!(origin && app));
  const raw = app
    ? await desktopSnapshot(app, key, call)
    : await serverSnapshot(origin || "http://127.0.0.1:8787", key, call);
  return JSON.parse(raw);
}
export async function readSnapshot(env) {
  return snapshot(await transport(env));
}
