import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const token = () => randomBytes(32).toString("hex");
export const hash = (v) => createHash("sha256").update(v).digest("hex");
export function requireThat(ok, message = "Invalid request", status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const minute = 60000;
export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "owner.key");
  if (!existsSync(path))
    writeFileSync(path, token(), { flag: "wx", mode: 0o600 });
  const key = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(key)) throw Error("Invalid owner.key");
  const db = new DatabaseSync(join(dir, "desk.sqlite"));
  db.exec(`PRAGMA foreign_keys=ON;
 PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,name TEXT NOT NULL,digest TEXT UNIQUE,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS services(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, host TEXT NOT NULL, demo INTEGER DEFAULT 0,
 metrics TEXT, paused INTEGER DEFAULT 0, writer TEXT UNIQUE, reader TEXT UNIQUE, expires INTEGER);
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE);
 CREATE TABLE IF NOT EXISTS membership(sid TEXT PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS events(
 seq INTEGER PRIMARY KEY, service TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
 at INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT, ms INTEGER, note TEXT);
 CREATE TABLE IF NOT EXISTS resource_samples(
 service TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
 at INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(service,at));
 CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY,rev INTEGER,payload TEXT);
 CREATE TABLE IF NOT EXISTS sequences(id TEXT PRIMARY KEY, service TEXT NOT NULL REFERENCES services(id) ON DELETE CASCADE, name TEXT, steps TEXT, step INTEGER DEFAULT -1, since INTEGER);
 CREATE INDEX IF NOT EXISTS timeline ON events(service,seq DESC);`);
  if (
    !db
      .prepare("PRAGMA table_info(sequences)")
      .all()
      .some((c) => c.name === "expiresAt")
  )
    db.exec("ALTER TABLE sequences ADD COLUMN expiresAt INTEGER");
  const purgeExpired = () =>
    db
      .prepare("DELETE FROM sequences WHERE step=-1 AND expiresAt<=?")
      .run(Date.now());
  const run = (q, ...v) => db.prepare(q).run(...v);
  const all = (q, ...v) => db.prepare(q).all(...v);
  const get = (q, ...v) => db.prepare(q).get(...v);
  function atomic(fn) {
    if (db.isTransaction) return fn();
    db.exec("BEGIN IMMEDIATE");
    try {
      let result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function event(
    id,
    kind,
    status = null,
    ms = null,
    note = null,
    at = Date.now(),
  ) {
    run(
      "INSERT INTO events(service,at,kind,status,ms,note) VALUES (?,?,?,?,?,?)",
      id,
      at,
      kind,
      status,
      ms,
      note,
    );
  }
  function create(name, host, demo = false) {
    const id = randomUUID(),
      secret = token();
    run(
      "INSERT INTO services(id,name,host,demo,writer) VALUES (?,?,?,?,?)",
      id,
      name,
      host,
      +demo,
      demo ? null : hash(secret),
    );
    return { id, secret };
  }
  function seed() {
    requireThat(
      !get("SELECT id FROM services WHERE demo=1"),
      "Examples already loaded",
      409,
    );
    const end = Date.now();
    const samples = [
      ["Checkout API", "store-east", 84],
      ["Storefront", "web-edge", 32],
      ["Invoice worker", "jobs-01", 128],
      ["Account service", "auth-02", 58],
    ];
    for (const [i, [name, host, base]] of samples.entries()) {
      const { id } = create(name, host, true);
      run(
        "UPDATE services SET metrics=? WHERE id=?",
        JSON.stringify({
          memory: [64, 42, 85, 35][i],
          disk: [48, 31, 70, 22][i],
          uptime: 160001 + i * 202545,
        }),
        id,
      );
      for (let j = 0; j < 60; j++) {
        const failed = (i === 0 && j >= 39 && j < 46) || (i === 2 && j >= 55);
        const at = end - (59 - j) * minute;
        event(
          id,
          "check",
          failed ? "http:503" : "http:200",
          base + ((j * 23) % 53),
          null,
          at,
        );
        if (i === 0 && j === 45)
          event(
            id,
            "work",
            null,
            null,
            "Restarted the checkout process after checking the recent deployment.",
            at + 10000,
          );
      }
    }
    return {};
  }
  // Explicit projections keep credentials and notes out of agent responses.
  function timeline(id, limit = 60) {
    return all(
      "SELECT at,status,ms FROM events WHERE service=? AND kind='check' ORDER BY seq DESC LIMIT ?",
      id,
      limit,
    ).reverse();
  }
  function summary(row) {
    row.metrics = JSON.parse(row.metrics || "null");
    const samples = timeline(row.id);
    const last = samples.at(-1);
    const state = row.paused
      ? "Paused"
      : !last
        ? "Waiting"
        : !row.demo && Date.now() - last.at > 3 * minute
          ? "Stale"
          : /^(active|http:2\d\d)$/.test(last.status)
            ? "Healthy"
            : "Failing";
    return { ...row, state, samples };
  }
  function project(id) {
    const row = get(
      "SELECT id,name,host,demo,metrics,paused,expires,(SELECT project FROM membership WHERE sid=services.id) AS project,writer IS NOT NULL AS connected FROM services WHERE id=?",
      id,
    );
    requireThat(row, "Service not found", 404);
    return row;
  }
  function snapshot(id) {
    const { state, samples, demo } = summary(project(id));
    return { demo: !!demo, state, samples };
  }
  function resources(id) {
    return all(
      "SELECT at,payload FROM resource_samples WHERE service=? ORDER BY at DESC LIMIT 60",
      id,
    )
      .reverse()
      .map((r) => ({ at: r.at, ...JSON.parse(r.payload) }));
  }
  function list() {
    return all("SELECT id FROM services ORDER BY demo,rowid").map(({ id }) => ({
      ...summary(project(id)),
      resources: resources(id),
    }));
  }
  function history(id, limit = 200) {
    project(id);
    return all(
      "SELECT seq,at,kind,status,ms,note FROM events WHERE service=? ORDER BY seq DESC LIMIT ?",
      id,
      limit,
    );
  }
  function report(id, days) {
    project(id);
    requireThat([1, 7, 30].includes(days));
    const since = Date.now() - days * 86400000;
    const checks = get(
      `SELECT count(*) AS total,
 count(CASE WHEN status <> 'active' AND status NOT GLOB 'http:2[0-9][0-9]' THEN 1 END) AS failed,
 min(at) AS first, max(at) AS last
 FROM events WHERE service=? AND at>=? AND kind='check'`,
      id,
      since,
    );
    const latest = get(
      "SELECT status,ms FROM events WHERE service=? AND kind='check' AND at>=? ORDER BY seq DESC LIMIT 1",
      id,
      since,
    );
    const work = all(
      `SELECT e.at,e.note,
 (SELECT status FROM events WHERE service=e.service AND kind='check' AND at>=? AND seq<e.seq ORDER BY seq DESC LIMIT 1) AS prior,
 (SELECT status FROM events WHERE service=e.service AND kind='check' AND at>=? AND seq>e.seq ORDER BY seq ASC LIMIT 1) AS following
 FROM events e WHERE service=? AND kind='work' AND at>=? ORDER BY seq DESC`,
      since,
      since,
      id,
      since,
    );
    return { checks, latest, work };
  }
  function observe(digest, body) {
    const svc = get("SELECT id,paused FROM services WHERE writer=?", digest);
    requireThat(svc, "Invalid connector key", 401);
    requireThat(!svc.paused, "Service paused", 409);
    const { status, ms, metrics } = body;
    if (metrics !== undefined) {
      const percent = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
      const rate = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 1e14;
      const allowed = ["cpu", "memory", "disk", "uptime", "rx", "tx", "disks"];
      const validDisk = (d) =>
        d &&
        typeof d.name === "string" &&
        /^[A-Za-z0-9_.-]{1,32}$/.test(d.name) &&
        Object.keys(d).length === 4 &&
        percent(d.busy) &&
        rate(d.read) &&
        rate(d.write);
      requireThat(
        metrics &&
          !Array.isArray(metrics) &&
          Object.keys(metrics).every((k) => allowed.includes(k)) &&
          percent(metrics.memory) &&
          percent(metrics.disk) &&
          Number.isInteger(metrics.uptime) &&
          metrics.uptime >= 0 &&
          metrics.uptime <= 1e10 &&
          (metrics.cpu === undefined || percent(metrics.cpu)) &&
          ((metrics.rx === undefined && metrics.tx === undefined) ||
            (rate(metrics.rx) && rate(metrics.tx))) &&
          (metrics.disks === undefined ||
            (Array.isArray(metrics.disks) &&
              metrics.disks.length <= 16 &&
              metrics.disks.every(validDisk) &&
              new Set(metrics.disks.map((d) => d.name)).size ===
                metrics.disks.length)),
        "Invalid metrics",
      );
    }
    requireThat(
      Object.keys(body).length === (metrics ? 3 : 2) &&
        typeof status === "string" &&
        /^(http:[1-5]\d\d|active|inactive|failed|unknown|unreachable)$/.test(
          status,
        ) &&
        Number.isInteger(ms) &&
        ms >= 0 &&
        ms <= 60000,
      "Expected a status and elapsed milliseconds",
    );
    const prev = get(
      "SELECT at FROM events WHERE service=? AND kind='check' ORDER BY seq DESC LIMIT 1",
      svc.id,
    );
    requireThat(
      !prev || Date.now() - prev.at >= 5000,
      "Check interval too short",
      429,
    );
    atomic(() => {
      const at = Date.now();
      const payload = metrics ? JSON.stringify(metrics) : null;
      run("UPDATE services SET metrics=? WHERE id=?", payload, svc.id);
      if (payload) {
        run(
          "INSERT INTO resource_samples(service,at,payload) VALUES (?,?,?)",
          svc.id,
          at,
          payload,
        );
        run(
          "DELETE FROM resource_samples WHERE service=? AND at < (SELECT at FROM resource_samples WHERE service=? ORDER BY at DESC LIMIT 1 OFFSET 59)",
          svc.id,
          svc.id,
        );
      }
      event(svc.id, "check", status, ms, null, at);
    });
    return { accepted: true };
  }
  function agent(digest) {
    const svc = get(
      "SELECT id FROM services WHERE reader=? AND expires>?",
      digest,
      Date.now(),
    );
    requireThat(svc, "Invalid or expired agent key", 401);
    return snapshot(svc.id);
  }
  const vault = () =>
    get("SELECT rev,payload FROM vault WHERE id=1") || {
      rev: 0,
      payload: null,
    };
  const sequences = () =>
    all(
      "SELECT * FROM sequences WHERE step<>-1 OR expiresAt IS NULL OR expiresAt>? ORDER BY rowid",
      Date.now(),
    ).map((row) => ({
      ...row,
      steps: JSON.parse(row.steps),
    }));
  const devices = () =>
    all(
      "SELECT id,name,expires FROM devices WHERE expires>? ORDER BY rowid",
      Date.now(),
    );
  const paired = (digest) =>
    Boolean(
      get(
        "SELECT id FROM devices WHERE digest=? AND expires>?",
        digest,
        Date.now(),
      ),
    );
  const projects = () =>
    all("SELECT id,name FROM projects ORDER BY name COLLATE NOCASE");
  function change(op, body) {
    if (op === "new-project" || op === "rename-project") {
      const name = body.name?.trim?.();
      requireThat(
        name && name.length <= 48 && !/[\u0000-\u001f\u007f]/.test(name),
        "Use 1 to 48 characters",
      );
      const key = op === "new-project" ? randomUUID() : body.id;
      requireThat(typeof key === "string");
      requireThat(
        !get("SELECT id FROM projects WHERE name=? AND id<>?", name, key),
        "Choose a different project name",
        409,
      );
      if (op === "new-project")
        run("INSERT INTO projects VALUES(?,?)", key, name);
      else
        requireThat(
          run("UPDATE projects SET name=? WHERE id=?", name, key).changes,
          "Project unavailable",
          404,
        );
      return { project: key };
    }
    if (op === "delete-project") {
      requireThat(typeof body.id === "string");
      run("DELETE FROM projects WHERE id=?", body.id);
      return {};
    }
    if (op === "assign-project")
      return atomic(() => {
        requireThat(
          typeof body.id === "string" && typeof body.project === "string",
        );
        requireThat(
          project(body.id).project === (body.previous ?? null),
          "Project assignment changed. Refresh and try again.",
          409,
        );
        run("DELETE FROM membership WHERE sid=?", body.id);
        if (body.project) {
          requireThat(
            get("SELECT id FROM projects WHERE id=?", body.project),
            "Project unavailable",
            404,
          );
          run("INSERT INTO membership VALUES(?,?)", body.id, body.project);
        }
        return {};
      });
    if (op === "host-pause" || op === "host-resume")
      return atomic(() => {
        const paused = +(op === "host-pause");
        const { host, ids } = body;
        requireThat(
          typeof host === "string" &&
            Array.isArray(ids) &&
            ids.length > 0 &&
            ids.length <= 80,
          "Choose 1 to 80 services",
        );
        for (const service of ids) {
          requireThat(
            typeof service === "string" &&
              run(
                "UPDATE services SET paused=? WHERE host=? AND id=? AND demo=0 AND paused<>?",
                paused,
                host,
                service,
                paused,
              ).changes,
            "Host selection changed. Refresh and try again.",
            409,
          );
          event(
            service,
            "monitoring",
            null,
            null,
            paused ? "Monitoring paused" : "Monitoring resumed",
          );
        }
        return {};
      });
    if (op === "pair-device") {
      requireThat(
        typeof body.name === "string" &&
          body.name.trim() &&
          body.name.length <= 48,
        "Enter a device label",
      );
      const secret = token();
      run(
        "INSERT INTO devices VALUES(?,?,?,?)",
        randomUUID(),
        body.name.trim(),
        hash(secret),
        Date.now() + 30 * 86400000,
      );
      return { secret };
    }
    if (op === "forget-device") {
      requireThat(typeof body.id === "string");
      run("DELETE FROM devices WHERE id=?", body.id);
      return {};
    }
    if (op === "vault") {
      const { rev, payload } = body;
      requireThat(
        typeof payload === "string" &&
          /^[A-Za-z0-9+/=]{60,180000}$/.test(payload),
        "Invalid or oversized encrypted vault",
      );
      requireThat(
        vault().rev === rev,
        "Vault changed. Lock and open it again.",
        409,
      );
      run("INSERT OR REPLACE INTO vault VALUES (1,?,?)", rev + 1, payload);
      return { rev: rev + 1 };
    }
    if (
      op === "sequence" ||
      op === "temporary-sequence" ||
      op === "edit-sequence"
    ) {
      purgeExpired();
      const minutes = body.ttlMinutes;
      requireThat(
        (minutes == null && op !== "temporary-sequence") ||
          (Number.isInteger(minutes) && minutes >= 1 && minutes <= 525600),
        "Invalid lifetime",
      );
      const expiry = minutes == null ? null : Date.now() + minutes * 60000;
      const { service, name, steps } = body;
      requireThat(typeof service === "string");
      requireThat(
        !project(service).demo,
        "Choose a monitored service for sequences",
      );
      const clean = (v) =>
        typeof v === "string" &&
        v.trim() &&
        v.length <= 140 &&
        !/[\x00-\x1f]/.test(v);
      requireThat(
        clean(name) &&
          Array.isArray(steps) &&
          steps.length &&
          steps.length <= 20 &&
          steps.every(clean),
        "Provide 1 to 20 steps of up to 140 characters",
      );
      if (op === "edit-sequence") {
        const prev = get(
          "SELECT step,since FROM sequences WHERE id=?",
          body.id,
        );
        requireThat(
          prev && prev.step === -1 && prev.since === body.since,
          "Sequence has changed",
          409,
        );
        run(
          "UPDATE sequences SET service=?,name=?,steps=?,expiresAt=CASE WHEN ? THEN ? ELSE expiresAt END,since=? WHERE id=?",
          service,
          name,
          JSON.stringify(steps),
          Number(minutes !== undefined),
          expiry,
          Math.max(Date.now(), Number(prev.since) + 1),
          body.id,
        );
        return {};
      }
      run(
        "INSERT INTO sequences(id,service,name,steps,expiresAt) VALUES (?,?,?,?,?)",
        randomUUID(),
        service,
        name,
        JSON.stringify(steps),
        expiry,
      );
      return {};
    }
    if (["start", "advance", "finish", "cancel", "remove"].includes(op))
      return atomic(() => {
        requireThat(typeof body.id === "string");
        const seq = get("SELECT * FROM sequences WHERE id=?", body.id);
        requireThat(
          seq &&
            (seq.step !== -1 || !seq.expiresAt || seq.expiresAt > Date.now()),
          "Sequence not found",
          404,
        );
        requireThat(
          seq.step === body.step && seq.since === body.since,
          "Sequence changed. Refresh the page.",
          409,
        );
        const count = JSON.parse(seq.steps).length;
        if (op === "remove") {
          requireThat(seq.step === -1);
          run("DELETE FROM sequences WHERE id=?", seq.id);
          return {};
        }
        if (op === "start") {
          requireThat(seq.step === -1);
          run(
            "UPDATE sequences SET step=0,since=? WHERE id=?",
            Date.now(),
            seq.id,
          );
        } else {
          requireThat(seq.step >= 0);
          if (op === "advance") {
            requireThat(seq.step < count);
            run(
              "UPDATE sequences SET step=step+1,since=? WHERE id=?",
              Date.now(),
              seq.id,
            );
          } else {
            if (op === "finish") {
              const svc = summary(project(seq.service));
              requireThat(
                seq.step === count &&
                  svc.state === "Healthy" &&
                  svc.samples.at(-1).at > seq.since,
                "Wait for a new successful check after the final step.",
                409,
              );
            }
            run("UPDATE sequences SET step=-1,since=NULL WHERE id=?", seq.id);
          }
        }
        const labels = {
          start: "Started",
          advance: "Completed step " + (seq.step + 1) + " of " + count + " in",
          finish: "Verified",
          cancel: "Cancelled",
        };
        purgeExpired();
        event(seq.service, "sequence", null, null, labels[op] + " " + seq.name);
        return {};
      });

    const { id } = body;
    if (op === "examples") return atomic(seed);
    if (op === "clear-examples") {
      run("DELETE FROM services WHERE demo=1");
      return {};
    }
    if (op === "create" || op === "edit-service") {
      const valid = (s) =>
        typeof s === "string" &&
        s.trim().length > 0 &&
        s.length <= 48 &&
        !/[\u0000-\u001f\u007f]/.test(s);
      requireThat(
        valid(body.name) && valid(body.host),
        "Use 1 to 48 characters for both labels",
      );
      requireThat(
        !get(
          "SELECT id FROM services WHERE id<>? AND name=? AND host=?",
          op === "create" ? "" : body.id,
          body.name.trim(),
          body.host.trim(),
        ),
        "Service already exists on this host",
        409,
      );
      if (op === "edit-service") {
        requireThat(!project(body.id).demo);
        run(
          "UPDATE services SET name=?,host=? WHERE id=?",
          body.name.trim(),
          body.host.trim(),
          body.id,
        );
        return { id: body.id };
      }
      return create(body.name.trim(), body.host.trim());
    }
    requireThat(typeof id === "string");
    const row = project(id);
    if (op === "delete") {
      run("DELETE FROM services WHERE id=?", id);
      return {};
    }
    if (op === "work") {
      const note = body.note;
      requireThat(
        typeof note === "string" &&
          note.trim() &&
          note.length <= 500 &&
          !/[\u0000-\u001f\u007f]/.test(note),
        "Use a single line of 1 to 500 characters",
      );
      event(id, "work", null, null, note.trim());
      return {};
    }
    if (op === "reader" || op === "revoke-reader") {
      const secret = op === "reader" ? token() : null;
      run(
        "UPDATE services SET reader=?, expires=? WHERE id=?",
        secret ? hash(secret) : null,
        secret ? Date.now() + 1440 * minute : null,
        id,
      );
      return { secret };
    }
    requireThat(!row.demo, "This operation requires a real service");
    if (op === "writer" || op === "revoke-writer") {
      const secret = op === "writer" ? token() : null;
      run(
        "UPDATE services SET writer=? WHERE id=?",
        secret ? hash(secret) : null,
        id,
      );
      return { secret };
    }
    if (op === "pause" || op === "resume") {
      run("UPDATE services SET paused=? WHERE id=?", +(op === "pause"), id);
      return {};
    }
    requireThat(false, "Unknown operation", 404);
  }
  function prune() {
    purgeExpired();
    run(
      "DELETE FROM resource_samples WHERE at<?",
      Date.now() - 30 * 1440 * minute,
    );
    run("DELETE FROM events WHERE at<?", Date.now() - 30 * 1440 * minute);
    run(
      "UPDATE services SET metrics=NULL WHERE metrics IS NOT NULL AND NOT EXISTS (SELECT 1 FROM events WHERE service=services.id AND kind='check')",
    );
  }
  prune();
  return {
    db,
    atomic,
    vault,
    sequences,
    purgeExpired,
    projects,
    owner: hash(key),
    devices,
    paired,
    list,
    history,
    report,
    change,
    agent,
    observe,
    prune,
    project,
  };
}
