import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { createDesk } from "../src/server.js";
import {
  summary,
  snapshot,
  readSnapshot,
} from "../plugins/stanleydapps-community/scripts/monitor.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const folder = "plugins/stanleydapps-community";
const json = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const name = "stanleydapps-community";
const plugin = join(root, folder);
const random = () => randomBytes(32).toString("hex");
async function listen(t, server) {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => server.close(r)));
  return "http://127.0.0.1:" + server.address().port;
}
test("each marketplace resolves the same isolated plugin and skill", () => {
  const [codex] = json(".agents/plugins/marketplace.json").plugins;
  const [claude] = json(".claude-plugin/marketplace.json").plugins;
  assert.equal(resolve(root, codex.source.path), plugin);
  assert.equal(resolve(root, claude.source), plugin);
  for (const path of [
    "plugin.json",
    ".claude-plugin/plugin.json",
    ".codex-plugin/plugin.json",
  ]) {
    const manifest = json(folder + "/" + path);
    assert.equal(manifest.name, name);
    assert.equal(manifest.version, claude.version);
  }
  assert.match(
    readFileSync(join(plugin, "skills/service-health/SKILL.md"), "utf8"),
    /service_summary/,
  );
});
for (const host of ["codex", "claude"])
  test(
    host + " uses the real Community API with a revocable grant",
    { timeout: 15000 },
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), "community-plugin-"));
      const server = createDesk(dir);
      const origin = await listen(t, server);
      const owner = readFileSync(join(dir, "owner.key"), "utf8");
      async function post(action, data, key = owner) {
        const res = await fetch(origin + "/api/" + action, {
          method: "POST",
          headers: {
            authorization: "Bearer " + key,
            "content-type": "application/json",
          },
          body: JSON.stringify(data),
        });
        assert.equal(res.ok, true, action);
        return res.json();
      }
      const { id, secret } = await post("create", {
        name: "PRIVATE_NAME",
        host: "PRIVATE_HOST",
      });
      await post("observe", { ms: 47, status: "http:200" }, secret);
      await post("work", { id, note: "PRIVATE_NOTE" });
      const { secret: key } = await post("reader", { id });
      const config = (
        host === "codex"
          ? json(folder + "/mcp.json")
          : json(folder + "/.claude-plugin/plugin.json")
      ).mcpServers[name];
      const args = config.args.map((s) =>
        s.replace("$" + "{CLAUDE_PLUGIN_ROOT}", plugin),
      );
      assert.equal(config.command, "node");
      assert.equal(args[1], host);
      if (host === "codex") assert.equal(config.cwd, ".");
      const child = spawn(process.execPath, args, {
        cwd: host === "codex" ? plugin : dir,
        env: {
          ...process.env,
          DESK_AGENT_KEY: key,
          DESK_URL: origin,
          SDA_COMMUNITY_APP: "",
        },
        windowsHide: true,
      });
      const lines = createInterface({ input: child.stdout })[
        Symbol.asyncIterator
      ]();
      let stderr = "";
      child.stderr.on("data", (b) => (stderr += b));
      const ended = new Promise((r) => child.once("exit", r));
      t.after(async () => {
        child.stdin.end();
        await ended;
        rmSync(dir, { recursive: true, force: true });
      });
      let seq = 0;
      async function call(method, params) {
        child.stdin.write(
          JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }) + "\n",
        );
        const { value } = await lines.next();
        assert.ok(value);
        for (const forbidden of ["PRIVATE_", owner, secret, key])
          assert.ok(!value.includes(forbidden));
        const response = JSON.parse(value);
        assert.equal(response.id, seq);
        return response;
      }
      assert.equal((await call("tools/list")).error.code, -32002);
      const hello = await call("initialize", { protocolVersion: "2025-06-18" });
      assert.equal(hello.result.protocolVersion, "2025-06-18");
      child.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }) + "\n",
      );
      const { tools } = (await call("tools/list")).result;
      assert.deepEqual(tools.map((t) => t.name).sort(), [
        "service_checks",
        "service_summary",
      ]);
      assert.ok(tools.every((t) => t.annotations.readOnlyHint));
      const run = (name, args = {}) =>
        call("tools/call", { name, arguments: args });
      assert.equal(
        (await run("service_summary", { url: "http://example.invalid" })).error
          .code,
        -32602,
      );
      assert.equal((await run("delete")).error.code, -32602);
      const result = JSON.parse(
        (await run("service_summary")).result.content[0].text,
      );
      assert.equal(result.httpLatencyMs.p95, 47);
      assert.equal(result.state, "Healthy");
      assert.equal(result.demo, false);
      assert.equal(
        JSON.parse((await run("service_checks")).result.content[0].text).samples
          .length,
        1,
      );
      await post("revoke-reader", { id });
      assert.equal((await run("service_summary")).result.isError, true);
      assert.equal(stderr, "");
    },
  );
test("no remote origin, ambiguous source, redirect, or missing key", async (t) => {
  const key = random();
  for (const url of [
    "https://localhost",
    "http://example.invalid",
    "http://user@localhost",
    "http://localhost/api",
    "http://localhost/?x",
    "file:///tmp/secret",
  ]) {
    await assert.rejects(readSnapshot({ DESK_AGENT_KEY: key, DESK_URL: url }));
  }
  await assert.rejects(readSnapshot({}));
  await assert.rejects(
    readSnapshot({ DESK_AGENT_KEY: key, SDA_COMMUNITY_APP: "node" }),
  );
  let requests = 0;
  const origin = await listen(
    t,
    createServer((req, res) => {
      requests++;
      res.writeHead(302, { location: "/private" });
      res.end();
    }),
  );
  await assert.rejects(
    readSnapshot({
      DESK_AGENT_KEY: key,
      DESK_URL: origin,
      SDA_COMMUNITY_APP: "node",
    }),
  );
  await assert.rejects(readSnapshot({ DESK_AGENT_KEY: key, DESK_URL: origin }));
  assert.equal(requests, 1);
});
test("strict snapshot, target changes, failures, empty windows and percentile semantics", () => {
  const samples = [
    "http:503",
    "target changed",
    "http:200",
    "http:204",
    "inactive",
    "active",
  ].map((status, at) => ({ at, status, ms: at * 10, ignored: "PRIVATE" }));
  const data = snapshot({
    state: "Healthy",
    demo: true,
    samples,
    note: "PRIVATE",
  });
  assert.ok(!JSON.stringify(data).includes("PRIVATE"));
  const s = summary(data);
  assert.deepEqual([s.checks, s.successful, s.failed, s.firstAt], [4, 3, 1, 2]);
  assert.deepEqual(s.httpLatencyMs, { count: 2, p50: 20, p95: 30 });
  assert.equal(summary({ ...data, samples: [] }).httpLatencyMs.p95, null);
  assert.throws(() =>
    snapshot({ ...data, samples: Array(61).fill(samples[0]) }),
  );
  assert.throws(() =>
    snapshot({ ...data, samples: [{ at: 1, status: "internal text", ms: 3 }] }),
  );
});
