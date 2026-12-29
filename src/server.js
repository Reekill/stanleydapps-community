import { agentApi } from "./agents.js";
import { fileStore } from "./files.js";
import http from "node:http";
import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore, hash, requireThat } from "./store.js";
const files = new Map(
  [
    ["/", "index.html", "text/html"],
    ["/app.js", "app.js", "text/javascript"],
    ["/style.css", "style.css", "text/css"],
    ["/mark.svg", "mark.svg", "image/svg+xml"],
  ].map(([url, name, type]) => [
    url,
    {
      type,
      content: readFileSync(new URL("../public/" + name, import.meta.url)),
    },
  ]),
);
async function json(req) {
  requireThat(
    req.headers["content-type"]?.split(";")[0] === "application/json",
    "Expected JSON",
    415,
  );
  let size = 0,
    parts = [];
  for await (const part of req) {
    size += part.length;
    requireThat(
      size <=
        (req.url === "/api/vault"
          ? 181000
          : req.url === "/api/agent/call"
            ? 8 * 1024 * 1024
            : 4096),
      "Request too large",
      413,
    );
    parts.push(part);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(parts).toString());
  } catch {}
  requireThat(
    value && typeof value === "object" && !Array.isArray(value),
    "Invalid JSON",
  );
  return value;
}
export function createDesk(dir) {
  const store = openStore(dir);
  const filesApi = fileStore(store.db, dir);
  const agents = agentApi(store, filesApi);
  const expirationTimer = setInterval(store.purgeExpired, 60000).unref();
  const timer = setInterval(store.prune, 3600000).unref();
  const server = http.createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      const send = (value, status = 200) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      );
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-store");
      try {
        const path = req.url,
          method = req.method;
        if (method === "GET" && path === "/healthz") return send({ ok: true });
        if (method === "GET" && files.has(path)) {
          const file = files.get(path);
          res.writeHead(200, { "Content-Type": file.type + "; charset=utf-8" });
          return res.end(file.content);
        }
        const auth = req.headers.authorization || "";
        requireThat(
          /^Bearer [a-f0-9]{64}$/.test(auth),
          "A valid key is required",
          401,
        );
        const digest = hash(auth.slice(7));
        if (path === "/api/agent/call" && method === "POST")
          return send(await agents.call(digest, await json(req)));
        if (path === "/api/probe-actions" && method === "POST")
          return send(agents.probe(digest, await json(req)));
        if (path === "/api/observe" && method === "POST")
          return send(store.observe(digest, await json(req)));
        if (path === "/api/agent" && method === "GET")
          return send(store.agent(digest));
        const owner = timingSafeEqual(
          Buffer.from(digest),
          Buffer.from(store.owner),
        );
        if (path.startsWith("/api/agent-")) {
          requireThat(owner, "Owner access required", 403);
          if (path === "/api/agent-grants" && method === "GET")
            return send(agents.settings());
          if (method === "POST")
            return send(agents.manage(path.slice(5), await json(req)));
          requireThat(false, "Unknown operation", 404);
        }
        if (
          ["/api/devices", "/api/pair-device", "/api/forget-device"].includes(
            path,
          )
        ) {
          requireThat(owner, "Owner access required", 403);
          if (path === "/api/devices" && method === "GET")
            return send(store.devices());
        }
        requireThat(
          owner || store.paired(digest),
          "Invalid or revoked key",
          401,
        );
        if (path === "/api/device-session" && method === "GET") {
          requireThat(
            !owner,
            "Create a separate device key in web Settings",
            403,
          );
          return send({ paired: true });
        }
        if (path === "/api/files" && method === "GET")
          return send(filesApi.list());
        if (path === "/api/files" && method === "POST")
          return send(await filesApi.upload(req));
        if (/^\/api\/files\/[a-f0-9-]+$/.test(path)) {
          const id = path.slice(11);
          if (method === "DELETE") return send(await filesApi.byId(id, true));
          if (method === "GET") {
            const bytes = await filesApi.byId(id, false);
            res.writeHead(200, {
              "Content-Type": "application/octet-stream",
              "Content-Disposition": "attachment",
            });
            return res.end(bytes);
          }
        }
        if (method === "GET" && path === "/api/vault")
          return send(store.vault());
        if (method === "GET" && path === "/api/projects")
          return send(store.projects());
        if (method === "GET" && path === "/api/sequences")
          return send(store.sequences());
        if (method === "GET" && path === "/api/services")
          return send(store.list());
        if (method === "GET" && path === "/api/export")
          return send({
            version: 1,
            projects: store.projects(),
            sequences: store.sequences(),
            vault: store.vault(),
            generatedAt: Date.now(),
            services: store
              .list()
              .map(({ id, name, host, demo, paused, project }) => ({
                id,
                name,
                host,
                demo,
                paused,
                project,
                events: store.history(id, -1),
              })),
          });
        const report = path.match(/^\/api\/report\/([a-f0-9-]+)\/(1|7|30)$/);
        if (method === "GET" && report)
          return send(store.report(report[1], Number(report[2])));
        const m = path.match(/^\/api\/history\/([a-f0-9-]+)$/);
        if (method === "GET" && m) return send(store.history(m[1]));
        if (method === "POST" && /^\/api\/[a-z-]+$/.test(path))
          return send(store.change(path.slice(5), await json(req)));
        send({ error: "Not found" }, 404);
      } catch (e) {
        send(
          { error: e.status ? e.message : "Internal error" },
          e.status || 500,
        );
      }
    },
  );
  server.once("close", () => {
    clearInterval(timer);
    clearInterval(expirationTimer);
    store.db.close();
  });
  return server;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.umask(0o077);
  const server = createDesk(process.env.DATA_DIR || "data");
  server.listen(
    Number(process.env.PORT || 8787),
    process.env.BIND || "127.0.0.1",
    () =>
      console.log(
        "Community ready on port " +
          server.address().port +
          ". Run node src/key.js for the owner key.",
      ),
  );
  for (const sig of ["SIGTERM", "SIGINT"])
    process.on(sig, () => server.close());
}
