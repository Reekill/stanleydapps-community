import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createDesk } from "../src/server.js";
import { openStore } from "../src/store.js";
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "community-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "community-api-"));
  const server = createDesk(dir);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const owner = readFileSync(join(dir, "owner.key"), "utf8");
  async function api(action, data, key = owner, status = 200) {
    const res = await fetch(origin + "/api/" + action, {
      method: data ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      body: data && JSON.stringify(data),
    });
    assert.equal(res.status, status, action);
    return res.json();
  }
  const { id, secret } = await api("create", {
    name: "Private service",
    host: "Private host",
  });
  return { api, id, secret, origin, owner };
}
test("isolate probe, agent, vault and operator credentials", async (t) => {
  const { id, api, secret } = await fixture(t);
  await api("services", null, "wrong", 401);
  await api(
    "observe",
    { ms: 90, status: "http:503", extra: "raw" },
    secret,
    400,
  );
  await api("observe", { ms: 90, status: "http:503" }, secret);
  await api("observe", { ms: 90, status: "http:200" }, secret, 429);
  await api("work", { id, note: "internal" });
  const k = (await api("reader", { id })).secret;
  for (const token of [k, secret]) {
    for (const path of ["services", "vault", "export", "files", "sequences"])
      await api(path, null, token, 401);
    await api("delete", { id }, token, 401);
  }
  await api("agent", null, secret, 401);
  await api("observe", { ms: 90, status: "http:200" }, k, 401);
  const snapshot = await api("agent", null, k);
  assert.equal(snapshot.state, "Failing");
  assert.doesNotMatch(JSON.stringify(snapshot), /Private|internal/);
  await api("revoke-reader", { id });
  await api("agent", null, k, 401);
  await api("pause", { id });
  await api("observe", { ms: 1, status: "active" }, secret, 409);
  await api("resume", { id });
  await api("writer", { id });
  await api("observe", { ms: 1, status: "active" }, secret, 401);
});
test("SQLite persistence, expiry, stale data, retention and deletion", (t) => {
  const dir = temp(t),
    a = openStore(dir);
  const { id } = a.change("create", { name: "sample", host: "node" });
  a.db
    .prepare(
      "INSERT INTO events(service,at,kind,status) VALUES (?,?,'check','active')",
    )
    .run(id, Date.now() - 200000);
  a.db.close();
  const b = openStore(dir);
  assert.equal(b.owner, a.owner);
  assert.equal(b.list()[0].state, "Stale");
  b.db.exec("UPDATE events SET at=0");
  b.prune();
  assert.equal(b.list()[0].state, "Waiting");
  b.change("delete", { id });
  assert.equal(b.list().length, 0);
  b.db.close();
});
test("encrypted vault optimistic updates and malformed input", async (t) => {
  const { api } = await fixture(t);
  await api("vault", { payload: "plaintext", rev: 0 }, undefined, 400);
  const v = { payload: "a".repeat(90), rev: 0 };
  await api("vault", v);
  await api("vault", v, undefined, 409);
  assert.equal((await api("vault")).rev, 1);
});
test("manual workflow only finishes after a newer passing check", async (t) => {
  const { api, id, secret } = await fixture(t);
  await api("sequence", {
    name: "maintenance",
    steps: ["Verify logs"],
    service: id,
  });
  const run = (await api("sequences"))[0];
  await api("start", run);
  await api("start", run, undefined, 409);
  await api("advance", (await api("sequences"))[0]);
  const end = (await api("sequences"))[0];
  await api("finish", end, undefined, 409);
  await api("observe", { ms: 22, status: "active" }, secret);
  await api("finish", end);
  assert.equal((await api("sequences"))[0].step, -1);
  await api("delete", { id });
  assert.deepEqual(await api("sequences"), []);
});
test("report counts all retained checks including work outside activity list", (t) => {
  const db = openStore(temp(t));
  try {
    const { id } = db.change("create", { name: "One", host: "Node" });
    const { id: other } = db.change("create", { name: "Two", host: "Node" });
    const insert = db.db.prepare(
      "INSERT INTO events(service,at,kind,status,ms,note) VALUES(?,?,?,?,?,?)",
    );
    const ago = (days) => Date.now() - days * 86400000;
    db.db.exec("BEGIN");
    insert.run(other, ago(1), "check", "failed", 4, null);
    insert.run(id, ago(31), "check", "failed", 4, null);
    insert.run(id, ago(12), "check", "http:503", 4, null);
    insert.run(id, ago(11), "work", null, null, "Restart");
    insert.run(id, ago(10), "check", "active", 3, null);
    insert.run(id, ago(4), "check", "failed", 1, null);
    for (let i = 0; i < 1000; i++)
      insert.run(id, ago(0.8) + i * 60000, "check", "http:204", 1, null);
    db.db.exec("COMMIT");
    assert.equal(db.history(id).length, 200);
    const r = db.report(id, 30);
    assert.equal(r.checks.total, 1003);
    assert.equal(r.checks.failed, 2);
    assert.equal(r.work[0].prior, "http:503");
    assert.equal(r.work[0].following, "active");
    assert.equal(db.report(id, 7).checks.total, 1001);
    assert.equal(db.report(id, 1).checks.failed, 0);
    assert.throws(() => db.report(id, 365));
  } finally {
    db.db.close();
  }
});
test("expired keys lose access and old VPS measurements expire", (t) => {
  const db = openStore(temp(t));
  try {
    const { id } = db.change("create", { name: "Web", host: "A" });
    db.change("reader", { id });
    const { reader, writer } = db.db
      .prepare("SELECT reader,writer FROM services")
      .get();
    db.observe(writer, {
      ms: 12,
      status: "http:200",
      metrics: { memory: 72, uptime: 4, disk: 5 },
    });
    assert.equal(db.agent(reader).state, "Healthy");
    assert.ok(db.list()[0].metrics);
    db.db.exec("UPDATE services SET expires=0; UPDATE events SET at=0");
    db.prune();
    assert.throws(() => db.agent(reader), { status: 401 });
    assert.equal(db.list()[0].metrics, null);
  } finally {
    db.db.close();
  }
});
test("examples do not replace real services", async (t) => {
  const { api } = await fixture(t);
  await api("examples", {});
  const example = (await api("services")).find((s) => s.demo);
  await api(
    "sequence",
    { name: "demo", steps: ["review"], service: example.id },
    undefined,
    400,
  );
  const r = await api("report/" + example.id + "/30");
  assert.equal(r.checks.total, 60);
  assert.equal(r.work.length, 1);
  assert.equal((await api("services")).length, 5);
  await api("clear-examples", {});
  assert.equal((await api("services")).length, 1);
});
test("device enrollment, separation and revocation", async (t) => {
  const { api, owner } = await fixture(t);
  const { secret } = await api("pair-device", { name: "QA device" });
  assert.equal((await api("device-session", null, secret)).paired, true);
  await api("device-session", null, owner, 403);
  assert.equal((await api("services", null, secret)).length, 1);
  const [device] = await api("devices");
  assert.equal(device.digest, undefined);
  await api("devices", null, secret, 403);
  await api("pair-device", { name: "second" }, secret, 403);
  await api("forget-device", { id: device.id }, secret, 403);
  await api("forget-device", { id: device.id });
  await api("services", null, secret, 401);
});
test("local or S3 file upload, retrieve and delete", async (t) => {
  const { origin, owner, api } = await fixture(t);
  const url = origin + "/api/files",
    headers = { authorization: "Bearer " + owner, "X-Name": "test.txt" };
  const r = await fetch(url, { headers, method: "POST", body: "sample file" });
  assert.equal(r.status, 200);
  const { id } = await r.json();
  assert.equal((await api("files")).files.length, 1);
  const path = url + "/" + id;
  assert.equal(await (await fetch(path, { headers })).text(), "sample file");
  assert.equal((await fetch(path, { headers, method: "DELETE" })).status, 200);
  assert.equal((await fetch(path, { headers })).status, 404);
});
test("stdio MCP handshake, tool call and unsupported method", async (t) => {
  const { origin, api, id } = await fixture(t);
  const agent = await api("reader", { id });
  const child = spawn(process.execPath, ["src/mcp.js"], {
    env: { ...process.env, DESK_URL: origin, DESK_AGENT_KEY: agent.secret },
  });
  let out = "";
  child.stdout.on("data", (s) => (out += s));
  const done = new Promise((r) => child.on("exit", r));
  for (const [id, method, params] of [
    [1, "initialize"],
    [undefined, "notifications/initialized"],
    [2, "tools/list"],
    [3, "tools/call", { name: "service_checks" }],
    [4, "unknown"],
  ]) {
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
    );
  }
  child.stdin.end();
  assert.equal(await done, 0);
  const rows = out
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  assert.equal(rows[1].result.tools.length, 1);
  assert.match(rows[2].result.content[0].text, /Waiting/);
  assert.equal(rows[3].error.code, -32601);
});
test("device project assignment and atomic host monitoring", async (t) => {
  const { api, id } = await fixture(t);
  const key = (await api("pair-device", { name: "mobile" })).secret;
  const { project } = await api("new-project", { name: "Example" }, key);
  await api("assign-project", { id, project }, key);
  await api("assign-project", { id, project: "" }, key, 409);
  await api("rename-project", { id: project, name: "Shop" }, key);
  assert.equal((await api("projects", null, key))[0].name, "Shop");
  const host = "Private host";
  await api("host-pause", { host, ids: [id, id] }, key, 409);
  const data = await api("export", null, key);
  assert.equal(data.projects[0].id, project);
  assert.equal(data.services[0].project, project);
  assert.equal(data.services[0].paused, 0);
  await api("host-pause", { host, ids: [id] }, key);
  assert.equal((await api("services"))[0].paused, 1);
  await api("host-resume", { host, ids: [id] }, key);
  const agent = (await api("reader", { id })).secret;
  await api("projects", null, agent, 401);
  assert.doesNotMatch(
    JSON.stringify(await api("agent", null, agent)),
    /Shop|project/,
  );
  await api("delete-project", { id: project }, key);
  assert.equal((await api("services"))[0].project, null);
});

test("temporary sequences expire without interrupting active checklists", (t) => {
  let store;
  t.after(() => store?.db.close());
  store = openStore(temp(t));
  const svc = store.change("create", { name: "Test", host: "local" });
  const b = {
    name: "Temp",
    service: svc.id,
    steps: ["Review"],
    ttlMinutes: 15,
  };
  assert.throws(() => store.change("sequence", { ...b, ttlMinutes: -1 }));
  store.change("temporary-sequence", b);
  const a = store.sequences()[0];
  assert.ok(a.expiresAt > Date.now());
  store.change("start", a);
  store.db.exec("UPDATE sequences SET expiresAt=1");
  store.purgeExpired();
  store.change("cancel", store.sequences()[0]);
  assert.equal(store.sequences().length, 0);
  store.change("sequence", { ...b, ttlMinutes: null });
  store.purgeExpired();
  assert.equal(store.sequences().length, 1);
});

test("per-service resource history remains bounded, private and backwards compatible", async t=>{
 const {api,id,secret}=await fixture(t);
 const metric={memory:0, disk:77, uptime:830, cpu:3.2, rx:1000, tx:0, disks:[{name:"vda",read:512,write:0,busy:100}]};
 for(const diff of [{cpu:101},{cpu:-1},{disk:null},{tx:-1},{rx:0.1},{extra:"private"},{disks:[{name:"vda",extra:2}]},{disks:[...metric.disks,...metric.disks]}]){
   await api("observe",{status:"http:200",ms:0,metrics:{...metric,...diff}},secret,400);
 }
 await api("observe",{status:"http:200",ms:0,metrics:metric},secret);
 const list=await api("services");
 assert.deepEqual(list[0].resources,[{at:list[0].samples[0].at,...metric}]);
 const key=(await api("reader",{id})).secret;
 const agent=await api("agent",null,key);
 assert.ok(!("resources" in agent) && !("metrics" in agent));
 await api("services",null,secret,401);
 await api("services",null,key,401);
 const db=openStore(temp(t));
 try {
  const s=db.change("create",{name:"test",host:"vps"});
  const digest=db.db.prepare("SELECT writer FROM services WHERE id=?").get(s.id).writer;
  const original=Date.now;
  let time=original();
  try {
   Date.now=()=>time;
   for(let i=0;i<65;i++){
     db.observe(digest,{ms:i,status:"active",metrics:i===64?{memory:1,disk:2,uptime:3}:{...metric,cpu:i}});
     time+=6000;
   }
   const rows=db.list()[0].resources;
   assert.equal(rows.length,60);
   assert.equal(rows[0].cpu,5);
   assert.equal(rows.at(-1).cpu,undefined);
   assert.equal(db.db.prepare("SELECT count(*) n FROM resource_samples").get().n,60);
   time+=31*86400000;
   db.prune();
   assert.deepEqual(db.list()[0].resources,[]);
  } finally {Date.now=original;}
 } finally { db.db.close() }
});
