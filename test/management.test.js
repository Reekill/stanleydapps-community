import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { createDesk } from "../src/server.js";
import { openStore } from "../src/store.js";
import { fileStore } from "../src/files.js";
import { agentApi } from "../src/agents.js";
import { hash } from "../src/store.js";
import catalog from "../plugins/stanleydapps-community/scripts/tools.json" with { type: "json" };

for (const host of ["claude", "codex"])
  test(host + " scoped management, probe and revocation", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "community-access-"));
    const server = createDesk(dir);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    t.after(async () => {
      await new Promise((r) => server.close(r));
      rmSync(dir, { recursive: true, force: true });
    });
    const origin = "http://127.0.0.1:" + server.address().port;
    const owner = readFileSync(join(dir, "owner.key"), "utf8");
    async function api(path, data, key = owner, status = 200) {
      const res = await fetch(origin + "/api/" + path, {
        method: data ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + key,
          "content-type": "application/json",
        },
        body: JSON.stringify(data),
      });
      const result = await res.json();
      assert.equal(res.status, status, path + " " + (result.error || ""));
      return result;
    }
    const { scopes } = await api("agent-grants");
    const grant = (project, scopes) =>
      api("agent-grant", { project, name: host, scopes, hours: 1 });
    const g = await grant("*", scopes);
    const device = await api("pair-device", { name: "device" });
    await api(
      "agent-grant",
      { project: "*", name: "device", scopes, hours: 1 },
      device.secret,
      403,
    );
    await api("vault", undefined, g.secret, 401);
    await api("agent-grants", undefined, g.secret, 403);
    const call = (key, name, args = {}, status = 200) =>
      api("agent/call", { name, arguments: args }, key, status);
    await call(owner, "connection_status", {}, 401);
    const base = resolve("plugins/stanleydapps-community");
    const { command, args } = JSON.parse(
      readFileSync(
        join(
          base,
          host === "codex" ? "mcp.json" : ".claude-plugin/plugin.json",
        ),
        "utf8",
      ),
    ).mcpServers["stanleydapps-community"];
    const child = spawn(
      command,
      args.map((v) => v.replace("$" + "{CLAUDE_PLUGIN_ROOT}", base)),
      {
        cwd: base,
        env: {
          ...process.env,
          DESK_AGENT_KEY: g.secret,
          DESK_URL: origin,
          SDA_COMMUNITY_APP: "",
        },
        windowsHide: true,
      },
    );
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    let seq = 0;
    async function rpc(method, params) {
      const id = ++seq;
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n",
      );
      const res = JSON.parse((await lines.next()).value);
      assert.equal(res.id, id);
      return res;
    }
    await rpc("initialize", {});
    child.stdin.write(
      '{"jsonrpc":"2.0","method":"notifications/initialized"}\n',
    );
    const tools = (await rpc("tools/list")).result.tools;
    assert.deepEqual(
      tools.map((x) => x.name).sort(),
      Object.keys(catalog).sort(),
    );
    const checked = new Set();
    async function run(name, args = {}, blocked = false) {
      const res = await rpc("tools/call", { name, arguments: args });
      if (blocked) {
        assert.ok(res.error || res.result.isError, name);
        return;
      }
      assert.ok(
        !res.error && !res.result.isError,
        name + " " + (res.result?.isError ? res.result.content[0].text : ""),
      );
      checked.add(name);
      return JSON.parse(res.result.content[0].text);
    }
    const write = (name, args, blocked) =>
      run(name, { ...args, confirmed: true }, blocked);
    await run("connection_status");
    await run("create_project", { name: "Missing consent" }, true);
    const { project } = await write("create_project", { name: "Blue" });
    const outside = (await write("create_project", { name: "Green" })).project;
    await write("rename_project", { id: project, name: "Renamed" });
    assert.equal((await run("get_project", { id: project })).name, "Renamed");
    assert.equal((await run("list_projects")).length, 2);
    const limited = await grant(project, scopes);
    const read = await grant(project, ["projects.read"]);
    assert.equal((await call(read.secret, "list_projects")).length, 1);
    await call(read.secret, "get_project", { id: outside }, 404);
    await call(
      read.secret,
      "rename_project",
      { id: project, name: "bad", confirmed: true },
      403,
    );
    await call(
      limited.secret,
      "create_project",
      { name: "x", confirmed: true },
      403,
    );
    await call(
      limited.secret,
      "rename_project",
      { id: project, name: "bad", confirmed: false },
      403,
    );
    const { id } = await write("create_vps_service", {
      project,
      name: "Site",
      host: "node",
    });
    const other = await write("create_vps_service", {
      project: outside,
      name: "Hidden",
      host: "node",
    });
    assert.deepEqual(Object.keys(other), ["id"]);
    await call(limited.secret, "get_monitoring", other, 404);
    await call(
      limited.secret,
      "delete_vps_service",
      { ...other, confirmed: true },
      404,
    );
    await write("assign_project", { ...other, project, previous: outside });
    await write("assign_project", {
      ...other,
      project: outside,
      previous: project,
    });
    await write("update_vps_service", { id, host: "node", name: "Main" });
    await write("set_vps_monitoring", { id, paused: true });
    assert.equal((await run("get_monitoring", { id })).state, "Paused");
    await write("set_vps_monitoring", { id, paused: false });
    assert.equal((await run("list_vps_hosts")).node.length, 2);
    assert.equal(
      (await call(limited.secret, "get_vps_host", { host: "node" })).node
        .length,
      1,
    );
    await run("get_vps_host", { host: "node" });
    const probe = (await api("writer", { id })).secret;
    const job = await write("control_vps_service", {
      id,
      operation: "restart",
    });
    await write("control_vps_service", { id, operation: "stop" }, true);
    await call(
      limited.secret,
      "control_vps_service",
      { id, operation: "shell", confirmed: true },
      400,
    );
    const poll = (body = { allow: ["restart"] }, status) =>
      api("probe-actions", body, probe, status);
    assert.deepEqual(await poll(), { id: job.id, operation: "restart" });
    assert.deepEqual(await poll(), {});
    await poll({ id: job.id, result: "succeeded" });
    await poll({ id: job.id, result: "succeeded" }, 409);
    assert.equal(
      (await run("get_vps_execution", { id: job.id })).status,
      "succeeded",
    );
    assert.equal((await run("get_vps_logs", { id })).jobs.length, 1);
    const blocked = await write("control_vps_service", {
      id,
      operation: "stop",
    });
    assert.deepEqual(await poll(), {});
    assert.equal(
      (await run("get_vps_execution", { id: blocked.id })).status,
      "denied",
    );
    const f = await write("write_project_file", {
      project,
      name: "note.txt",
      data: "Привет",
    });
    const file = await run("read_project_file", f);
    assert.equal(file.data, "Привет");
    await write("rename_project_file", { ...f, at: file.at, name: "readme" });
    await write("delete_project_file", { ...f, at: file.at }, true);
    const [row] = await run("list_project_files", { project });
    const latest = await write("write_project_file", {
      project,
      id: f.id,
      name: "test",
      at: row.at,
      data: "AP8=",
      encoding: "base64",
    });
    assert.equal(
      (await run("read_project_file", { ...latest, encoding: "base64" })).data,
      "AP8=",
    );
    await api("agent-link", { ...latest, project: outside });
    await call(limited.secret, "read_project_file", latest, 404);
    await call(
      limited.secret,
      "write_project_file",
      {
        ...latest,
        project,
        at: file.at,
        name: "x",
        data: "x",
        confirmed: true,
      },
      404,
    );
    await api("agent-link", { ...latest, project: "" });
    await run("read_project_file", latest, true);
    await api("agent-link", { ...latest, project });
    await write("delete_project_file", {
      ...latest,
      at: (await run("list_project_files"))[0].at,
    });
    const data = {
      service: id,
      name: "Deploy",
      steps: ["systemd:restart"],
      ttlMinutes: 2,
    };
    const q = await write("create_vps_sequence", data);
    const get = () => run("get_vps_sequence", q);
    assert.equal((await run("list_vps_sequences")).length, 1);
    await call(
      limited.secret,
      "update_vps_sequence",
      { ...data, ...q, service: other.id, since: null, confirmed: true },
      404,
    );
    await write("update_vps_sequence", {
      ...data,
      ...q,
      since: null,
      name: "Check",
    });
    const move = async (transition, blocked = false) => {
      const { step, since } = await get();
      await write(
        "run_vps_sequence",
        { ...q, step, since, transition },
        blocked,
      );
    };
    await move("start");
    await move("cancel");
    await move("start");
    await move("advance", true);
    const stepRequest = {
      ...q,
      step: 0,
      since: (await get()).since,
      operation: "restart",
    };
    await write(
      "execute_vps_sequence_step",
      { ...stepRequest, operation: "stop" },
      true,
    );
    const execution = await write("execute_vps_sequence_step", stepRequest);
    assert.equal((await poll()).id, execution.id);
    await poll({ id: execution.id, result: "succeeded" });
    await write("execute_vps_sequence_step", stepRequest, true);
    await move("advance");
    await move("finish", true);
    await wait(4);
    await api("observe", { status: "active", ms: 2 }, probe);
    await move("finish");
    await write("delete_vps_service", { id }, true);
    await write("delete_vps_sequence", { ...q, step: -1, since: null });
    const queued = await call(limited.secret, "control_vps_service", {
      id,
      operation: "restart",
      confirmed: true,
    });
    await api("agent-revoke", { id: limited.id });
    assert.deepEqual(await poll(), {});
    assert.equal(
      (await run("get_vps_execution", { id: queued.id })).status,
      "cancelled",
    );
    await write("delete_project", { id: project }, true);
    await write("delete_vps_service", { id });
    await write("delete_project", { id: project });
    const settings = await api("agent-grants");
    assert.ok(settings.audit.some((a) => !a.allowed));
    assert.ok(!JSON.stringify(settings).includes(g.secret));
    await api("agent-revoke", { id: g.id });
    await run("list_projects", {}, true);
    assert.deepEqual([...checked].sort(), Object.keys(catalog).sort());
  });
test("expiry and revoke during staged upload", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "community-race-"));
  const store = openStore(dir);
  t.after(() => {
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const files = fileStore(store.db, dir);
  const agents = agentApi(store, files);
  const { project } = store.change("new-project", { name: "Test" });
  const grant = () =>
    agents.manage("agent-grant", {
      name: "Test",
      hours: 1,
      project,
      scopes: ["files.write"],
    });
  const a = grant();
  store.db.prepare("UPDATE agent_grants SET expires=0").run();
  await assert.rejects(
    agents.call(hash(a.secret), { name: "connection_status", arguments: {} }),
  );
  const b = grant(),
    upload = files.upload;
  files.upload = (req, commit) =>
    upload(req, (...args) => {
      agents.manage("agent-revoke", { id: b.id });
      commit(...args);
    });
  await assert.rejects(
    agents.call(hash(b.secret), {
      name: "write_project_file",
      arguments: { project, name: "note", data: "hi", confirmed: true },
    }),
  );
  assert.deepEqual(files.list().files, []);
});
