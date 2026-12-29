import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { hash, token, requireThat as check } from "./store.js";
import catalog from "../plugins/stanleydapps-community/scripts/tools.json" with { type: "json" };

const permissions = [
  ...new Set(
    Object.values(catalog)
      .flatMap(([scope]) => scope.split(" "))
      .filter(Boolean),
  ),
];
const operations = ["start", "stop", "restart", "reload"];
const allowed = (grant, [scope, , , mode]) =>
  (mode !== "global" || grant.project === null) &&
  (!scope || scope.split(" ").every((s) => grant.scopes.includes(s)));
const match = (g, p) => g.project === null || g.project === p;
function validate(fields = "", args) {
  check(args && typeof args === "object" && !Array.isArray(args));
  const keys = fields.split(" ").filter(Boolean);
  check(
    Object.keys(args).every((k) => keys.includes(k) || keys.includes(k + "?")),
  );
  for (const key of keys) {
    const k = key.replace(/\?$/, "");
    if (k !== key && !Object.hasOwn(args, k)) continue;
    const v = args[k];
    if (k === "confirmed")
      check(v === true, "Explicit confirmation required", 403);
    else if (k === "steps") check(Array.isArray(v));
    else if (k === "paused") check(typeof v === "boolean");
    else if (k === "encoding") check(["utf8", "base64"].includes(v));
    else if (k === "since" || k === "ttlMinutes")
      check(v === null || Number.isSafeInteger(v));
    else if (k === "at" || k === "step") check(Number.isSafeInteger(v));
    else check(typeof v === "string" && (k === "data" || v.length <= 160));
  }
}
export function agentApi(store, files) {
  const { db, atomic, change } = store;
  const all = (q, ...p) => db.prepare(q).all(...p),
    get = (q, ...p) => db.prepare(q).get(...p),
    run = (q, ...p) => db.prepare(q).run(...p);
  db.exec(readFileSync(new URL("./grants.sql", import.meta.url), "utf8"));
  db.exec(
    "CREATE TABLE IF NOT EXISTS agent_jobs(id TEXT PRIMARY KEY, grantId TEXT, service TEXT REFERENCES services(id) ON DELETE CASCADE, project TEXT, writer TEXT, operation TEXT, status TEXT, at INTEGER, untilAt INTEGER);" +
      "CREATE TABLE IF NOT EXISTS agent_steps(job TEXT PRIMARY KEY REFERENCES agent_jobs(id) ON DELETE CASCADE, sequence TEXT, step INTEGER, since INTEGER);" +
      "CREATE TRIGGER IF NOT EXISTS cancel_step AFTER UPDATE OF step,since ON sequences BEGIN UPDATE agent_jobs SET status='cancelled' WHERE status='queued' AND id IN (SELECT job FROM agent_steps WHERE sequence=OLD.id); END;" +
      "CREATE TRIGGER IF NOT EXISTS cancel_revoked AFTER DELETE ON agent_grants BEGIN UPDATE agent_jobs SET status='cancelled' WHERE grantId=OLD.id AND status='queued'; END;" +
      "CREATE TRIGGER IF NOT EXISTS cancel_retarget AFTER UPDATE OF writer,paused ON services BEGIN UPDATE agent_jobs SET status='cancelled' WHERE service=OLD.id AND status='queued'; END;" +
      "CREATE TRIGGER IF NOT EXISTS cancel_moved AFTER DELETE ON membership BEGIN UPDATE agent_jobs SET status='cancelled' WHERE service=OLD.sid AND status='queued'; END;",
  );
  const settings = () => ({
    scopes: permissions,
    grants: all(
      "SELECT id,name,coalesce(project,'*') AS project,scopes,expires,used FROM agent_grants WHERE expires>? ORDER BY rowid DESC",
      Date.now(),
    ).map((g) => ({ ...g, scopes: JSON.parse(g.scopes) })),
    files: linkedFiles(),
    audit: all("SELECT * FROM agent_audit ORDER BY rowid DESC LIMIT 50"),
  });
  function linkedFiles() {
    const map = new Map(
      all("SELECT * FROM agent_files").map((f) => [f.fid, f.project]),
    );
    return files
      .list()
      .files.map((f) => ({ ...f, project: map.get(f.id) ?? null }));
  }
  function project(p) {
    check(
      typeof p === "string" && get("SELECT id FROM projects WHERE id=?", p),
      "Project unavailable",
      404,
    );
  }
  function manage(op, b) {
    return atomic(() => {
      if (op === "agent-grant") {
        const { name, project: p, scopes, hours } = b;
        check(
          typeof name === "string" &&
            name.trim() &&
            name.length <= 48 &&
            !/[\x00-\x1f]/.test(name),
        );
        if (p !== "*") project(p);
        check(
          Array.isArray(scopes) &&
            scopes.length &&
            scopes.every((s) => permissions.includes(s)),
        );
        check(Number.isInteger(hours) && hours >= 1 && hours <= 720);
        const id = randomUUID(),
          secret = token();
        run("DELETE FROM agent_grants WHERE expires<=?", Date.now());
        run(
          "INSERT INTO agent_grants(id,digest,name,project,scopes,expires) VALUES(?,?,?,?,?,?)",
          id,
          hash(secret),
          name.trim(),
          p === "*" ? null : p,
          JSON.stringify([...new Set(scopes)]),
          Date.now() + hours * 3600000,
        );
        return { id, secret };
      }
      if (op === "agent-revoke") {
        check(
          typeof b.id === "string" &&
            run("DELETE FROM agent_grants WHERE id=?", b.id).changes,
        );
        return {};
      }
      if (op === "agent-link") {
        check(files.list().files.some((f) => f.id === b.id));
        if (b.project !== "") project(b.project);
        run("DELETE FROM agent_files WHERE fid=?", b.id);
        if (b.project)
          run("INSERT INTO agent_files VALUES(?,?)", b.id, b.project);
        return {};
      }
      check(false, "Unknown operation", 404);
    });
  }
  function lookup(digest) {
    const g = get(
      "SELECT id,name,project,scopes,expires FROM agent_grants WHERE digest=? AND expires>?",
      digest,
      Date.now(),
    );
    check(g, "Invalid or expired grant", 401);
    g.scopes = JSON.parse(g.scopes);
    return g;
  }
  function audit(g, name, ok) {
    run("UPDATE agent_grants SET used=? WHERE id=?", Date.now(), g.id);
    run(
      "INSERT INTO agent_audit VALUES(?,?,?,?,?)",
      g.id,
      g.name,
      name,
      Date.now(),
      +ok,
    );
  }
  async function call(digest, { name, arguments: b }) {
    const g = lookup(digest);
    check(
      typeof name === "string" && Object.hasOwn(catalog, name),
      "Unknown tool",
      404,
    );
    const spec = catalog[name];
    try {
      check(allowed(g, spec), "Permission denied", 403);
      validate(spec[2], b);
      if (name.includes("project_file")) return await fileCall(digest, name, b);
      return atomic(() => {
        const grant = lookup(digest);
        const result = dispatch(grant, name, b);
        audit(grant, name, true);
        return result;
      });
    } catch (err) {
      audit(g, name, false);
      throw err;
    }
  }
  async function fileCall(digest, name, b) {
    // Never hold a SQLite transaction across storage I/O. Reauthorize before
    // exposing bytes or committing a staged replacement.
    function resolve() {
      const g = lookup(digest);
      const rows = linkedFiles().filter(
        (f) =>
          f.project &&
          match(g, f.project) &&
          (b.project === undefined || b.project === f.project),
      );
      if (name === "list_project_files") return { g, rows };
      if (name === "write_project_file") {
        project(b.project);
        check(match(g, b.project), "Permission denied", 403);
        if (b.id === undefined) {
          check(b.at === undefined);
          return { g };
        }
      }
      const file = rows.find((f) => f.id === b.id);
      check(file, "File unavailable", 404);
      if (name !== "read_project_file")
        check(file.at === b.at, "File changed", 409);
      return { g, file };
    }
    const initial = resolve();
    if (name === "read_project_file") {
      const data = await files.byId(b.id, false);
      const { g, file } = resolve();
      check(
        file.at === initial.file.at && file.project === initial.file.project,
        "File changed",
        409,
      );
      const value =
        b.encoding === "base64"
          ? data.toString("base64")
          : new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(
              data,
            );
      audit(g, name, true);
      return { ...file, data: value };
    }
    const commit = (id, insert) =>
      atomic(() => {
        const { g, rows, file } = resolve();
        if (file)
          check(file.project === initial.file.project, "File changed", 409);
        audit(g, name, true);
        if (rows) return rows;
        if (name === "rename_project_file") {
          check(
            b.name.trim() &&
              b.name.length <= 120 &&
              !/[\\/\x00-\x1f]/.test(b.name),
          );
          run(
            "UPDATE files SET name=?,at=max(at+1,?) WHERE id=?",
            b.name,
            Date.now(),
            b.id,
          );
          return { id: b.id };
        }
        if (file) run("DELETE FROM files WHERE id=?", file.id);
        if (insert) {
          insert();
          run("INSERT INTO agent_files VALUES(?,?)", id, b.project);
        }
        return {};
      });
    let result;
    if (name === "write_project_file") {
      const data = Buffer.from(b.data, b.encoding || "utf8");
      if (b.encoding === "base64") check(data.toString("base64") === b.data);
      result = await files.upload(
        Object.assign([data], {
          headers: { "x-name": encodeURIComponent(b.name) },
        }),
        commit,
      );
    } else result = commit();
    if (
      initial.file &&
      ["delete_project_file", "write_project_file"].includes(name)
    ) {
      try {
        await files.discard(initial.file.id);
      } catch {
        result.cleanupPending = true;
      }
    }
    return result;
  }
  const jobFields = "id,service,operation,status,at,untilAt";
  function expire() {
    run(
      "UPDATE agent_jobs SET status=CASE WHEN status='queued' THEN 'expired' ELSE 'unknown' END WHERE status IN ('queued','running') AND untilAt<=?",
      Date.now(),
    );
    run("DELETE FROM agent_jobs WHERE at<?", Date.now() - 30 * 86400000);
  }
  function probe(digest, b) {
    return atomic(() => {
      const s = get(
        "SELECT id,paused,(SELECT project FROM membership WHERE sid=services.id) AS project FROM services WHERE writer=?",
        digest,
      );
      check(s, "Invalid connector", 401);
      expire();
      if (b.id !== undefined) {
        check(
          typeof b.id === "string" &&
            ["succeeded", "failed", "unknown"].includes(b.result),
        );
        check(
          run(
            "UPDATE agent_jobs SET status=? WHERE id=? AND service=? AND writer=? AND status='running'",
            b.result,
            b.id,
            s.id,
            digest,
          ).changes,
          "Job unavailable",
          409,
        );
        return {};
      }
      check(
        Array.isArray(b.allow) &&
          b.allow.every((op) => operations.includes(op)),
      );
      const job = get(
        "SELECT * FROM agent_jobs WHERE service=? AND status='queued'",
        s.id,
      );
      if (!job) return {};
      const g = get(
        "SELECT project,scopes FROM agent_grants WHERE id=? AND expires>?",
        job.grantId,
        Date.now(),
      );
      const active =
        !s.paused &&
        job.writer === digest &&
        s.project === job.project &&
        g &&
        match(g, s.project) &&
        JSON.parse(g.scopes).includes("vps.control") &&
        b.allow.includes(job.operation);
      run(
        "UPDATE agent_jobs SET status=?,untilAt=? WHERE id=?",
        active ? "running" : "denied",
        Date.now() + 120000,
        job.id,
      );
      return active ? { id: job.id, operation: job.operation } : {};
    });
  }

  function dispatch(g, name, b) {
    const { id } = b;
    const visible = (p) =>
      match(g, p) &&
      (name === "assign_project" || b.project === undefined || b.project === p);
    if (name === "connection_status")
      return {
        project: g.project ?? "*",
        scopes: g.scopes,
        expires: g.expires,
        tools: Object.keys(catalog).filter((n) => allowed(g, catalog[n])),
      };
    if (name === "list_projects")
      return store.projects().filter((p) => visible(p.id));
    if (name === "create_project") return change("new-project", b);
    if (["get_project", "rename_project", "delete_project"].includes(name)) {
      const p = store.projects().find((p) => p.id === id && visible(id));
      check(p, "Project unavailable", 404);
      if (name === "get_project") return p;
      if (name === "rename_project") return change("rename-project", b);
      check(
        !get(
          "SELECT sid FROM membership WHERE project=? UNION SELECT fid FROM agent_files WHERE project=?",
          id,
          id,
        ),
        "Project not empty",
        409,
      );
      return change("delete-project", b);
    }
    const services = store.list().filter((s) => visible(s.project));
    const find = (sid) => services.find((s) => s.id === sid);
    const service = (sid) => {
      const s = find(sid);
      check(s, "Service unavailable", 404);
      return s;
    };
    const view = ({ id, name, host, project, demo, paused, state }) => ({
      id,
      name,
      host,
      project,
      demo,
      paused,
      state,
    });
    if (name === "list_vps_hosts" || name === "get_vps_host")
      return Object.groupBy(
        services
          .filter((s) => name === "list_vps_hosts" || s.host === b.host)
          .map(view),
        (s) => s.host,
      );
    if (name === "create_vps_service") {
      check(visible(b.project), "Permission denied", 403);
      project(b.project);
      const { id } = change("create", b);
      change("assign-project", { id, project: b.project, previous: null });
      return { id };
    }
    if (name.includes("vps_sequence")) {
      const rows = store.sequences().filter((x) => find(x.service));
      if (name === "list_vps_sequences")
        return rows.filter(
          (x) => b.service === undefined || x.service === b.service,
        );
      if (["create_vps_sequence", "update_vps_sequence"].includes(name))
        service(b.service);
      if (name === "create_vps_sequence") {
        change("sequence", b);
        return get("SELECT id FROM sequences ORDER BY rowid DESC LIMIT 1");
      }
      const seq = rows.find((v) => v.id === id);
      check(seq, "Sequence unavailable", 404);
      if (name === "get_vps_sequence") return seq;
      if (
        name === "execute_vps_sequence_step" ||
        (name === "run_vps_sequence" && b.transition === "advance")
      ) {
        const step = seq.steps[seq.step];
        const op = operations.find((v) => step === "systemd:" + v);
        if (op || name === "execute_vps_sequence_step") {
          check(
            op && seq.step === b.step && seq.since === b.since,
            "Step changed",
            409,
          );
          expire();
          const previous = get(
            "SELECT status FROM agent_jobs JOIN agent_steps ON job=id WHERE sequence=? AND step=? AND since=? ORDER BY agent_jobs.rowid DESC LIMIT 1",
            id,
            b.step,
            b.since,
          );
          if (name === "execute_vps_sequence_step") {
            check(
              b.operation === op &&
                (!previous ||
                  ["denied", "cancelled", "expired", "failed"].includes(
                    previous.status,
                  )),
              "Check the previous execution",
              409,
            );
            const job = dispatch(g, "control_vps_service", {
              id: seq.service,
              operation: op,
              confirmed: true,
            });
            run(
              "INSERT INTO agent_steps VALUES(?,?,?,?)",
              job.id,
              id,
              b.step,
              b.since,
            );
            return job;
          }
          check(
            previous?.status === "succeeded",
            "Verify the service operation first",
            409,
          );
        }
      }
      if (name === "update_vps_sequence") return change("edit-sequence", b);
      if (name === "delete_vps_sequence") return change("remove", b);
      check(
        name === "run_vps_sequence" &&
          ["start", "advance", "finish", "cancel"].includes(b.transition),
      );
      return change(b.transition, b);
    }
    if (name === "get_vps_execution") {
      expire();
      const job = get(
        "SELECT " + jobFields + " FROM agent_jobs WHERE id=?",
        id,
      );
      check(job && find(job.service), "Job unavailable", 404);
      return job;
    }
    const s = service(id);
    if (name === "get_monitoring")
      return {
        ...view(s),
        samples: s.samples,
        metrics: s.metrics,
        resources: s.resources,
      };
    if (name === "get_vps_logs") {
      expire();
      return {
        events: store
          .history(id, 100)
          .map(({ at, kind, status, ms }) => ({ at, kind, status, ms })),
        jobs: all(
          "SELECT " +
            jobFields +
            " FROM agent_jobs WHERE service=? ORDER BY at DESC LIMIT 50",
          id,
        ),
      };
    }
    check(!s.demo);
    switch (name) {
      case "assign_project":
        return change("assign-project", { ...b, previous: b.previous || null });
      case "set_vps_monitoring":
        return change(b.paused ? "pause" : "resume", b);
      case "update_vps_service":
        return change("edit-service", b);
      case "delete_vps_service":
        check(
          !get("SELECT id FROM sequences WHERE service=?", id),
          "Remove sequences first",
          409,
        );
        expire();
        check(
          !get(
            "SELECT id FROM agent_jobs WHERE service=? AND status='running'",
            id,
          ),
          "Operation in progress",
          409,
        );
        return change("delete", b);
      case "control_vps_service": {
        check(!s.paused && s.connected && operations.includes(b.operation));
        expire();
        check(
          !get(
            "SELECT id FROM agent_jobs WHERE service=? AND status IN ('queued','running')",
            id,
          ),
          "Operation in progress",
          409,
        );
        const key = randomUUID(),
          at = Date.now();
        run(
          "INSERT INTO agent_jobs SELECT ?,?,id,?,writer,?,'queued',?,? FROM services WHERE id=?",
          key,
          g.id,
          s.project,
          b.operation,
          at,
          Math.min(at + 180000, g.expires),
          id,
        );
        return { id: key, status: "queued" };
      }
      default:
        check(false, "Unknown tool", 404);
    }
  }
  return { settings, manage, call, probe };
}
