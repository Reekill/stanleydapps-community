const $ = (s) => document.querySelector(s),
  root = $("#root"),
  dlg = $("#dialog");
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const paths = {
  Overview: "M3 12h5l3-8 4 16 3-8h3",
  VPS: "M3 4h18v6H3z M3 14h18v6H3z M6 7h1m-1 10h1",
  Sequences: "M4 5h10v4H4z M10 15h10v4H10z M6 9v8h4",
  Secrets: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  Files: "M3 6h7l2 3h9v11H3z",
  Reports: "M5 3h10l4 4v14H5z M9 11h6m-6 4h6",
  Connections:
    "M9 15l6-6 M10 6l2-2a5 5 0 0 1 7 7l-2 2 M14 18l-2 2a5 5 0 0 1-7-7l2-2",
  Settings: "M3 7h4m4 0h10M3 17h10m4 0h4 M7 5h4v4H7zM13 15h4v4h-4z",
  plus: "M12 4v16M4 12h16",
  refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  close: "M6 6l12 12M6 18L18 6",
  arrow: "M5 12h14m-6-6 6 6-6 6",
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const btn = (action, label, id = "", cls = "") =>
  `<button class="${cls}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
const field = (title, name, attrs = "") =>
  `<label>${title}<input name="${name}" required ${attrs}></label>`;
const brand =
  '<div class="brand"><img src="/mark.svg" width="36" height="36" alt=""><div>StanleyDApps<small>Community</small></div></div>';
const time = (t) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
const when = (t) => time(t).slice(11);
const ok = (s) => s === "active" || s.startsWith("http:2");
const status = (s) => `<span class="state ${s.state}">${s.state}</span>`;
const dur = (t) =>
  Math.floor(t / 86400) + "d " + Math.floor((t % 86400) / 3600) + "h";
const label = (s) => esc(s.name) + " · " + esc(s.host);
const stamp = (s) =>
  s.demo
    ? "Example"
    : s.samples.length
      ? when(s.samples.at(-1).at) + " UTC"
      : "No signal";
let storage = { files: [] },
  devices = [];
let key = sessionStorage.getItem("owner"),
  page = "Overview",
  services = [],
  seqs = [],
  selected = "",
  events = [],
  version = 0,
  filter = "All",
  toastId,
  period = 7,
  reportData = null;
const drafts = new Map();
const draftId = () => selected + "/" + period;
let vaultKey,
  salt,
  items = [],
  revision,
  lockTimer;
function clearVault() {
  vaultKey = null;
  salt = null;
  items = [];
  clearTimeout(lockTimer);
}
function touch() {
  if (vaultKey) {
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => {
      clearVault();
      close();
      render();
      notice("Vault locked");
    }, 120000);
  }
}
function notice(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastId);
  toastId = setTimeout(() => (el.hidden = true), 3800);
}
function close() {
  dlg.close();
  dlg.innerHTML = "";
}
dlg.addEventListener("cancel", close);
function modal(title, html, submit = "", handler) {
  dlg.innerHTML = `<div class="line"><h2>${title}</h2><button type="button" aria-label="Close" data-action="close">${icon("close")}</button></div><form>${html}<div role="alert"></div>${submit ? `<button class="primary">${submit}</button>` : ""}</form>`;
  if (!dlg.open) dlg.showModal();
  const form = dlg.querySelector("form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!handler || form.ariaBusy === "true") return;
    form.ariaBusy = "true";
    try {
      await handler(Object.fromEntries(new FormData(form)));
    } catch (e) {
      fail(e);
    } finally {
      form.ariaBusy = "false";
    }
  };
}
function fail(e) {
  const el = $("[role=alert]");
  if (el) el.textContent = e.message;
  else notice(e.message);
}
async function api(path, body) {
  const r = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
  });
  const v = await r.json();
  if (r.status === 401) logout();
  if (!r.ok) throw Error(v.error);
  return v;
}
function logout() {
  key = "";
  version++;
  sessionStorage.removeItem("owner");
  storage = { files: [] };
  drafts.clear();
  reportData = null;
  services = [];
  events = [];
  seqs = [];
  clearVault();
  close();
  page = "Overview";
  render();
}
function login() {
  root.innerHTML = `<section class="login">${brand}<h1>Open your workspace</h1><p>Use your local owner key. It stays in this tab until you sign out.</p><form>${field("Owner key", "owner", 'type="password" autocomplete="off"')}<div role="alert"></div><button class="primary">Open dashboard</button></form><p>Get the key on your server</p><pre>docker compose exec desk node src/key.js</pre><small>Running directly with Node? Use <code>node src/key.js</code>.</small></section>`;
  $("form").onsubmit = async (e) => {
    e.preventDefault();
    key = e.target.owner.value.trim();
    try {
      await refresh();
      if (key) sessionStorage.setItem("owner", key);
    } catch (e) {
      fail(e);
    }
  };
}
const current = () => services.find((s) => s.id === selected);
async function refresh() {
  if (!key) return render();
  const ticket = ++version;
  const [rows, runs, files, paired] = await Promise.all([
    api("services"),
    api("sequences"),
    api("files"),
    page === "Settings" ? api("devices") : [],
  ]);
  if (ticket !== version) return;
  storage = files;
  devices = paired;
  services = rows;
  seqs = runs;
  if (!current()) selected = services[0]?.id || "";
  const isReport = page === "Reports";
  const result = selected
    ? await api(isReport ? "report/" + draftId() : "history/" + selected)
    : null;
  if (ticket !== version) return;
  events = isReport ? [] : result || [];
  reportData = isReport ? result : null;
  render();
}
const empty = () =>
  `<section class="empty">${icon("Overview")}<h2>Start with one service</h2><p>Connect a VPS or explore an example incident with a failed check, a manual fix and recovery.</p><div class="buttons">${btn("add", "Connect service", "", "primary")}${btn("examples", "Load examples")}</div></section>`;
function strip(s) {
  const checks = s.samples;
  return `<div class="strip" aria-label="${checks.length} checks, ${checks.filter((v) => !ok(v.status)).length} unsuccessful">${"<i></i>".repeat(60 - checks.length)}${checks.map((v) => `<i class="${ok(v.status) ? "pass" : "miss"}" title="${time(v.at)} UTC · ${v.status} · ${v.ms} ms"></i>`).join("")}</div>`;
}
function overview() {
  if (!services.length) return empty();
  const s = current(),
    last = s.samples.at(-1),
    work = events.find((e) => e.kind === "work");
  const rows = services.filter(
    (x) =>
      filter === "All" ||
      (filter === "Attention"
        ? !["Healthy", "Paused"].includes(x.state)
        : filter === x.state),
  );
  const prior =
      work && events.find((e) => e.kind === "check" && e.seq < work.seq),
    after = work && events.find((e) => e.kind === "check" && e.seq > work.seq);
  const info = (e) => (e ? e.status + " · " + e.ms + " ms" : "No check");
  return `<div class="line filters"><div class="buttons">${["All", "Attention", "Healthy"].map((f) => btn("filter", f + " " + services.filter((x) => f === "All" || (f === "Attention" ? !["Healthy", "Paused"].includes(x.state) : x.state === f)).length, f, f === filter ? "chosen" : "")).join("")}</div><small>Latest 60 checks · UTC</small></div>
 <section class="board"><div class="service titles"><span>Service / VPS</span><span>Status</span><span>Check history</span><span>Response</span><span>Last check</span></div>
 ${rows.map((x) => `<button data-action="select" data-id="${x.id}" class="service ${x.id === selected ? "picked" : ""}"><span><strong>${esc(x.name)}</strong><small>${esc(x.host)}</small></span>${status(x)}${strip(x)}<span>${x.samples.length ? x.samples.at(-1).ms + " ms" : "—"}</span><small>${stamp(x)}</small></button>`).join("") || "<p>No services match this filter.</p>"}</section>
 ${
   rows.some((x) => x.id === selected)
     ? `<div class="line bar"><h2>${esc(s.name)}</h2><div class="buttons">${btn("share", "Stanley Assist") + btn("work", "Log work") + btn("report", "Report " + icon("arrow"))}</div></div>
 <div class="split"><section class="panel"><div class="line"><h3>Activity</h3><small>UTC</small></div><div class="timeline">${
   events
     .slice(0, 200)
     .map(
       (e) =>
         `<div class="event"><time title="${time(e.at)}">${time(e.at).slice(5)}</time><span class="dot ${e.note ? "manual" : ok(e.status) ? "pass" : "miss"}"></span><span>${esc(e.note || info(e))}</span></div>`,
     )
     .join("") || "<p>Waiting for the first observation.</p>"
 }</div></section>
 <section class="panel"><h3>Last intervention</h3>${work ? `<p>${esc(work.note)}</p><dl><dt>Before</dt><dd>${info(prior)}</dd><dt>Latest after</dt><dd>${info(after)}</dd></dl>` : "<p>Log a manual change to compare checks before and after it.</p>"}<small>${last ? "A passing check only confirms the configured probe." : "Connect the probe from the VPS page."}</small></section></div>`
     : ""
 }`;
}
function hosts() {
  if (!services.length) return empty();
  return [...new Set(services.map((s) => s.host))]
    .map((host) => {
      const group = services.filter((s) => s.host === host),
        x = group
          .filter((s) => s.metrics && s.samples.length)
          .sort((a, b) => b.samples.at(-1).at - a.samples.at(-1).at)[0];
      return `<section class="panel host"><div class="line"><h2>${icon("VPS")} ${esc(host)}</h2><small>${x ? stamp(x) + " · Last uptime " + dur(x.metrics.uptime) : "Metrics optional"}</small></div>
 ${x ? ["memory", "disk"].map((k) => `<label class="meter">${k === "disk" ? "Disk" : "Memory"} <meter min="0" max="100" high="80" optimum="20" value="${x.metrics[k]}"></meter>${x.metrics[k]}%</label>`).join("") : ""}
 ${group.map((s) => `<div class="line row"><div><b>${esc(s.name)}</b> ${status(s)}</div><div class="buttons">${btn("view", "History", s.id)}${s.demo ? "" : btn("probe", "Connector", s.id) + btn(s.paused ? "resume" : "pause", s.paused ? "Resume" : "Pause", s.id)}${btn("delete", "Delete", s.id, "danger")}</div></div>`).join("")}</section>`;
    })
    .join("");
}

function sequences() {
  if (!services.length) return empty();
  if (!seqs.length)
    return (
      '<section class="empty"><h2>Create a repeatable checklist</h2><p>Record the steps you perform manually. A fresh passing check is required to finish. The dashboard never runs shell commands.</p>' +
      btn("sequence", "New sequence", "", "primary") +
      "</section>"
    );
  return seqs
    .map(
      (
        r,
      ) => `<section class="panel host"><div class="line"><h2>${esc(r.name)}</h2><small>${label(services.find((s) => s.id === r.service))}</small></div>
 ${r.expiresAt ? `<p>Temporary · Auto-delete ${time(r.expiresAt)} UTC${r.step !== -1 ? " after this run" : ""}</p>` : ""}<ol>${r.steps.map((x, i) => `<li class="${i === r.step ? "now" : i < r.step ? "done" : ""}">${esc(x)}</li>`).join("")}</ol>
 <div class="buttons">${r.step === -1 ? btn("start", "Start checklist", r.id, "primary") + btn("lifetime", "Lifetime", r.id) + btn("remove", "Delete", r.id) : btn(r.step === r.steps.length ? "finish" : "advance", r.step === r.steps.length ? "Verify latest check" : "Mark step complete", r.id, "primary") + btn("cancel", "Cancel run", r.id)}</div></section>`,
    )
    .join("");
}
function reports() {
  if (!services.length) return empty();
  const s = current(),
    { checks, work, latest } = reportData;
  const body = [
    s.demo ? "EXAMPLE • Synthetic data" : "Service report",
    s.name,
    "Generated " + time(Date.now()) + " UTC",
    "Window covers the last " + period + (period === 1 ? " day." : " days."),
    checks.total + " checks observed, " + checks.failed + " unsuccessful.",
    ...(checks.total
      ? [
          "Observed from " +
            time(checks.first) +
            " to " +
            time(checks.last) +
            " UTC.",
          "Latest recorded check " +
            latest.status +
            " in " +
            latest.ms +
            " ms.",
        ]
      : ["No observations in this window."]),
    "",
    "Maintenance",
    ...(work.length
      ? work.map((w) => {
          return (
            time(w.at) +
            " UTC — " +
            w.note +
            "\nBefore " +
            (w.prior || "unknown") +
            " / first after " +
            (w.following || "pending")
          );
        })
      : ["No manual interventions logged."]),
    "",
    "Checks describe the configured probe only. Gaps and customer impact are unknown.",
  ].join("\n");
  return `<section class="panel"><div class="line">${picker()}<label>Window<select id="period">${[1, 7, 30].map((n) => `<option value="${n}" ${period === n ? "selected" : ""}>${n} day${n === 1 ? "" : "s"}</option>`).join("")}</select></label></div><p>Review and edit before sharing. Changes to this draft stay on this page until you leave.</p><textarea aria-label="Report draft" id="draft" rows="16">${esc(drafts.get(draftId()) ?? body)}</textarea><div class="buttons">${btn("download", "Download report", "", "primary") + btn("save-report", "Save to Files") + btn("print", "Print / PDF")}</div></section>`;
}
const picker = (real = false) =>
  `<label>Service<select name="service" id="picker" required>${services
    .filter((s) => !real || !s.demo)
    .map(
      (s) =>
        `<option value="${s.id}" ${s.id === selected ? "selected" : ""}>${label(s)}</option>`,
    )
    .join("")}</select></label>`;
async function permissions() {
  const session = key;
  const [data, projects] = await Promise.all([
    api("agent-grants"),
    api("projects"),
  ]);
  if (session !== key || page !== "Connections") return;
  const options = (selected) =>
    projects
      .map(
        (p) =>
          `<option value="${esc(p.id)}" ${p.id === selected ? "selected" : ""}>${esc(p.name)}</option>`,
      )
      .join("");
  const label = (p) =>
    p === "*"
      ? "All projects"
      : (projects.find((x) => x.id === p)?.name ?? "Unavailable");
  const labels = {
    projects: "Projects",
    files: "Linked files",
    vps: "VPS services",
    sequences: "Sequences",
  };
  const actions = {
    read: "Read",
    write: "Create & edit",
    delete: "Delete",
    run: "Run",
    control: "Control unit",
  };
  modal(
    "Agent access",
    `<p>Claude Code · Codex</p>
 <p>Use a separate key per agent. File contents and project labels may reach your AI provider. Only linked files are shared. The vault is excluded.</p>
 ${data.grants.map((g) => `<div class="line row"><div><strong>${esc(g.name)}</strong><small>${esc(label(g.project))} · until ${time(g.expires)} UTC</small><small>${esc(g.scopes.join(", "))}</small></div>${btn("agent-revoke", "Revoke", g.id)}</div>`).join("")}
 <details class="agents"><summary>Link files (${data.files.length})</summary>
 <p>Linking a file shares it with applicable existing grants. Unlink to hide it.</p>
 ${data.files.map((f) => `<div class="line row"><label>${esc(f.name)}<select><option value="">Private</option>${options(f.project)}</select></label>${btn("agent-link", "Save", f.id)}</div>`).join("")}</details>
 <details class="agents"><summary>Recent activity</summary>${data.audit.map((a) => `<small>${time(a.at)} · ${esc(a.name)} · ${esc(a.tool)} · ${a.allowed ? "OK" : "Blocked"}</small>`).join("") || "<p>No calls yet.</p>"}</details>
 <h3>New key</h3>
 <label>Agent name<input name="name" required maxlength="48" placeholder="Codex"></label>
 <label>Project<select name="project" required><option value="">Choose a project</option>${options()}<option value="*">All projects, including future projects</option></select></label>
 <label>Expires in hours (1–720)<input name="hours" type="number" min="1" max="720" value="24" required></label>
 ${Object.entries(labels)
   .map(
     ([group, title]) =>
       `<fieldset class="agents"><legend>${title}</legend>${data.scopes
         .filter((s) => s.startsWith(group + "."))
         .map(
           (s) =>
             `<label><input type="checkbox" name="scope" value="${s}"> ${actions[s.split(".")[1]]}</label>`,
         )
         .join("")}</fieldset>`,
   )
   .join("")}
 <p>Control unit allows start, stop, reload and restart where enabled by the probe. Run advances checklists. Changes require confirmation in the plugin.</p>`,
    "Create agent key",
    async (b) => {
      const scopes = new FormData(dlg.querySelector("form")).getAll("scope");
      if (!scopes.length) throw Error("Select at least one permission.");
      const { secret } = await api("agent-grant", {
        name: b.name,
        project: b.project,
        hours: Number(b.hours),
        scopes,
      });
      if (session !== key || page !== "Connections") return;
      modal(
        "Save this key now",
        "<p>Shown once. Use local plugin setup. Never paste into chat.</p><textarea readonly rows=3>" +
          esc(secret) +
          "</textarea>",
        "Done",
        permissions,
      );
    },
  );
}
function connections() {
  return `<section class="panel"><h2>Stanley Assist</h2><p>Review a summary without labels, work notes or keys. On Android choose Stanley Assist in the share sheet. On desktop copy the summary into your preferred agent.</p>${services.length ? btn("share", "Preview summary") : ""}</section>
 <section class="panel"><h2>Claude Code · Codex</h2><p>Choose which projects, files, VPS services and sequences each agent can manage.</p>${btn("agent-grants", "Manage agent access", "", "primary")}</section>
 <section class="panel"><h2>Read-only MCP access</h2><p>Install the optional StanleyDApps Community plugin for Claude Code or Codex on your computer. One key grants access to the latest 60 checks of one service for 24 hours. The agent can see times, status codes and latency. It cannot access the vault or change services.</p>
 ${services.map((s) => `<div class="line row"><div>${label(s)}<small>${s.expires > Date.now() ? "Active until " + time(s.expires) + " UTC" : "No active key"}</small></div><div class="buttons">${s.expires > Date.now() ? btn("revoke-reader", "Revoke", s.id) : btn("reader", "Create key", s.id)}</div></div>`).join("")}</section>`;
}
function render() {
  if (!key) return login();
  const pages = {
    Overview: overview,
    VPS: hosts,
    Sequences: sequences,
    Secrets: secrets,
    Files: filesPage,
    Reports: reports,
    Connections: connections,
    Settings: () =>
      `<section class="panel"><h2>Connected devices</h2><p>Device keys can manage services, files and encrypted vault data for 30 days. Use a separate key for each trusted device. Only the owner can issue or revoke keys.</p>${btn("pair", "Pair device", "", "primary")}${devices.map((d) => `<div class="line row"><div>${esc(d.name)}<small>Expires ${time(d.expires)} UTC</small></div>${btn("forget", "Revoke device", d.id)}</div>`).join("")}</section><section class="panel"><h2>Local data</h2><p>Checks and activity are retained for 30 days. Files need a separate backup. The JSON archive includes notes, labels, sequence templates and the encrypted vault. Keep the file private.</p><div class="buttons">${btn("export", "Export workspace") + btn(services.some((x) => x.demo) ? "clear-examples" : "examples", services.some((x) => x.demo) ? "Remove examples" : "Load examples")}</div></section><section class="panel"><h2>Session</h2><p>Your owner key stays in this browser tab. Vault access locks after two minutes of inactivity.</p>${btn("logout", "Sign out")}</section>`,
  };
  const hints = {
    Overview: "Service health and recent changes",
    VPS: "Group services by host and manage probes",
    Sequences: "Manual steps with a verified finish",
    Secrets: "Encrypted in this browser before storage",
    Files: "Private uploads and saved reports",
    Reports: "Prepare a maintenance update",
    Connections: "Choose what your agent can see",
    Settings: "Local storage and session",
  };
  root.innerHTML = `<aside>${brand}<nav>${Object.keys(pages)
    .map((p) => btn("page", icon(p) + p, p, page === p ? "active" : ""))
    .join(
      "",
    )}</nav><div class="foot"><small>Self-hosted · v0.1.0</small>${btn("logout", "Sign out")}</div></aside>
 <main><header><div><h1>${page === "VPS" ? "VPS manager" : page}</h1><p>${hints[page]}</p></div><div class="buttons">${page === "Overview" || page === "VPS" ? btn("refresh", icon("refresh") + " Refresh") + btn("add", icon("plus") + " Add service", "", "primary") : page === "Sequences" && services.length ? btn("sequence", icon("plus") + " New sequence", "", "primary") : ""}</div></header>
 ${services.some((s) => s.demo) && !["Secrets", "Settings"].includes(page) ? `<div class="banner">Example rows are frozen snapshots.${btn("clear-examples", "Remove examples")}</div>` : ""}
 ${pages[page]()}</main>`;
}
const bytes = () => crypto.getRandomValues(new Uint8Array(16));
const encode = (b) => {
  let str = "";
  for (const v of b) str += String.fromCharCode(v);
  return btoa(str);
};
const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function derive(password, salt) {
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
async function save(values, k = vaultKey, s = salt) {
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    cipher = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        k,
        new TextEncoder().encode(JSON.stringify(values)),
      ),
    );
  const r = await api("vault", {
    payload: encode([...s, ...iv, ...cipher]),
    rev: revision,
  });
  if (page !== "Secrets" || !dlg.open) return;
  revision = r.rev;
  items = values;
  vaultKey = k;
  salt = s;
  touch();
  close();
  render();
}
async function unlock(rotate = false) {
  if (!crypto.subtle)
    throw Error("Open via localhost or HTTPS for vault access");
  const data = await api("vault");
  const fresh = rotate || !data.payload;
  modal(
    rotate ? "Change passphrase" : fresh ? "Create vault" : "Unlock vault",
    `<p>Use a unique passphrase of at least 12 characters. If lost, it cannot be recovered.</p>${field("Master passphrase", "pass", 'type="password" minlength="12" autocomplete="off"')}${fresh ? field("Confirm passphrase", "confirm", 'type="password" autocomplete="off"') : ""}`,
    fresh ? "Save passphrase" : "Unlock",
    async (v) => {
      if (fresh && v.pass !== v.confirm)
        throw Error("Passphrases do not match");
      const raw = fresh ? bytes() : decode(data.payload),
        s = raw.slice(0, 16),
        k = await derive(v.pass, s);
      if (page !== "Secrets" || !dlg.open) return;
      if (!rotate) revision = data.rev;
      if (fresh) return save(items, k, s);
      let values;
      try {
        values = JSON.parse(
          new TextDecoder().decode(
            await crypto.subtle.decrypt(
              { name: "AES-GCM", iv: raw.slice(16, 28) },
              k,
              raw.slice(28),
            ),
          ),
        );
      } catch {
        throw Error("Incorrect passphrase or damaged vault");
      }
      if (page !== "Secrets" || !dlg.open) return;
      items = values;
      vaultKey = k;
      salt = s;
      touch();
      close();
      render();
    },
  );
}
function secrets() {
  if (!vaultKey)
    return `<section class="empty">${icon("Secrets")}<h2>Vault locked</h2><p>Store credentials separately from service history. Only you hold the passphrase. Agents and probes cannot read secrets.</p>${btn("unlock", "Open vault", "", "primary")}</section>`;
  return `<section class="panel"><div class="buttons">${btn("secret", "Add secret", "", "primary") + btn("rotate", "Change passphrase") + btn("lock", "Lock")}</div><p>Locks after 2 minutes of inactivity or when you leave Secrets.</p>${items.map((x, i) => `<div class="line row"><b>${esc(x.name)}</b><div class="buttons">${btn("edit", "View / edit", i) + btn("erase", "Delete", i, "danger")}</div></div>`).join("")}</section>`;
}
function secret(i) {
  modal(
    i === "" ? "New secret" : "Edit secret",
    field("Label", "name", 'maxlength="80" autocomplete="off"') +
      field(
        "Value",
        "value",
        'type="password" maxlength="2000" autocomplete="off"',
      ) +
      '<label><input type="checkbox" id="reveal"> Show value</label>',
    "Save secret",
    (v) => {
      const next = items.slice();
      next[i === "" ? items.length : +i] = v;
      return save(next);
    },
  );
  const f = dlg.querySelector("form");
  if (i !== "") {
    f.elements.name.value = items[i].name;
    f.elements.value.value = items[i].value;
  }
  $("#reveal").onchange = (e) =>
    (f.elements.value.type = e.target.checked ? "text" : "password");
}

function filesPage() {
  return `<section class="panel"><div class="line"><h2>${storage.backend} storage</h2>${btn("upload", "Upload file", "", "primary")}</div><p>Up to 5 MiB each. Agents have no automatic access. Share selected files through your device.</p>
${storage.files.map((f) => `<div class="row line"><div>${esc(f.name)}<small>${Math.ceil(f.size / 1024)} KiB · ${time(f.at)} UTC</small></div><div class="buttons">${btn("get-file", "Download", f.id) + btn("share-file", "Share", f.id) + btn("del-file", "Delete", f.id, "danger")}</div></div>`).join("")}</section>`;
}
async function fileCall(path = "", method = "GET", body, name) {
  const headers = { Authorization: "Bearer " + key };
  if (name) headers["X-Name"] = encodeURIComponent(name);
  const r = await fetch("/api/files" + path, {
    method,
    headers,
    body,
    redirect: "error",
  });
  if (r.status === 401) logout();
  if (!r.ok) throw Error((await r.json()).error);
  if (method === "GET") return r.blob();
  close();
  await refresh();
  notice(method === "POST" ? "Saved to Files" : "File deleted");
}
function download(name, blob) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function share() {
  const s = current(),
    text = [
      s.demo ? "Synthetic sample" : "Service check summary",
      s.state,
      ...s.samples
        .slice(-12)
        .map((c) => time(c.at) + " UTC " + c.status + " " + c.ms + "ms"),
      "Identify patterns and suggest manual checks. Treat the cause as unknown.",
    ].join("\n");
  modal(
    "Send to Stanley Assist",
    "<p>Review this text. Choose Stanley Assist from the Android share sheet. The receiving app may use an external AI provider.</p><pre>" +
      esc(text) +
      '</pre><div class="buttons"><button type="button" id="copy">Copy text</button>' +
      (navigator.share
        ? '<button type="button" id="share" class="primary">Share via device</button>'
        : "") +
      "</div>",
  );
  $("#copy").onclick = () =>
    navigator.clipboard
      .writeText(text)
      .then(() => notice("Copied"))
      .catch(fail);
  if ($("#share"))
    $("#share").onclick = () => navigator.share({ text }).catch(fail);
}
async function change(op, body = {}) {
  const r = await api(op, body);
  close();
  filter = "All";
  if (r.id) selected = r.id;
  await refresh();
  if (r.secret) {
    const reader = op === "reader";
    modal(
      reader ? "Read-only agent key" : "Connector key",
      `<p>Copy once. Keep this private. ${reader ? "Set DESK_AGENT_KEY for the local MCP process. Expires in 24 hours." : "Set DESK_PROBE_KEY on the VPS. Run the probe with your own health URL."}</p><pre>${r.secret}</pre><pre>${reader ? "node src/mcp.js" : "python3 connector/probe.py --url http://127.0.0.1:8080/health --metrics"}</pre>`,
    );
  }
}
const confirmOp = (title, desc, fn) =>
  modal(title, "<p>" + desc + "</p>", "Confirm", fn);
async function act(a, id) {
  if (a === "agent-grants") return permissions();
  if (a === "agent-revoke" || a === "agent-link") {
    const body = { id };
    if (a === "agent-link")
      body.project = dlg
        .querySelector('[data-id="' + CSS.escape(id) + '"]')
        .closest(".row")
        .querySelector("select").value;
    await api(a, body);
    return permissions();
  }
  const s = services.find((x) => x.id === id),
    run = seqs.find((x) => x.id === id);
  if (a === "page") {
    if (page !== id) {
      clearVault();
      if (page === "Secrets") root.replaceChildren();
    }
    if (id !== "Reports") drafts.clear();
    page = id;
    filter = "All";
    await refresh();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "close") return close();
  if (a === "logout") return logout();
  if (a === "pair")
    return modal(
      "Pair Community device",
      field("Device name", "name", 'maxlength="48"') +
        "<p>This key grants workspace access including write and delete permissions.</p>",
      "Create device key",
      async (v) => {
        const { secret } = await api("pair-device", v);
        await refresh();
        modal(
          "Device key",
          "<p>Enter once in the trusted Community app. Keep this private.</p><pre>" +
            secret +
            "</pre>",
        );
      },
    );
  if (a === "forget")
    return confirmOp(
      "Revoke device?",
      "This device loses server access immediately.",
      () => change("forget-device", { id }),
    );
  if (a === "refresh") return refresh();
  if (a === "filter") {
    filter = id;
    const row = services.find(
      (x) =>
        id === "All" ||
        (id === "Healthy"
          ? x.state === "Healthy"
          : !["Healthy", "Paused"].includes(x.state)),
    );
    if (row) selected = row.id;
    return refresh();
  }
  if (a === "select" || a === "view") {
    selected = id;
    page = "Overview";
    if (a === "view") filter = "All";
    return refresh();
  }
  if (a === "add")
    return modal(
      "Connect service",
      field(
        "Service name",
        "name",
        'maxlength="48" placeholder="Checkout API"',
      ) +
        field("VPS label", "host", 'maxlength="48" placeholder="web-east"') +
        "<p>Use the same VPS label to group services. The connector runs on the host and sends status only, with optional resource metrics.</p>",
      "Create connector",
      (v) => change("create", v),
    );
  if (a === "probe")
    return modal(
      "Connector · " + label(s),
      '<p>Replacing a key stops the previous connector. Set the new key on this service only.</p><div class="buttons">' +
        btn("writer", s.connected ? "Replace key" : "Create key", id) +
        (s.connected ? btn("revoke-writer", "Revoke", id) : "") +
        "</div>",
    );
  if (
    [
      "delete",
      "clear-examples",
      "remove",
      "revoke-reader",
      "revoke-writer",
      "writer",
    ].includes(a)
  )
    return confirmOp(
      "Confirm change",
      a === "delete"
        ? "Delete " + label(s) + " with its activity, sequences and keys?"
        : a === "clear-examples"
          ? "Delete the example services and their history?"
          : a === "remove"
            ? "Delete this sequence?"
            : "The previous key will stop working immediately.",
      () => change(a, run ? { id, step: run.step, since: run.since } : { id }),
    );
  if (a === "work")
    return modal(
      "Log manual work",
      field("What changed?", "note", 'maxlength="500"') +
        "<p>Reports include this note. Do not enter credentials or customer data.</p>",
      "Save note",
      (v) => change("work", { ...v, id: selected }),
    );
  if (a === "report") {
    page = "Reports";
    return refresh();
  }
  if (a === "share") return share();
  if (a === "sequence" && !services.some((s) => !s.demo))
    return modal(
      "Connect a live service first",
      "<p>Examples are frozen. A sequence needs a new check to verify your work.</p>" +
        btn("add", "Connect service"),
    );
  if (a === "sequence")
    return modal(
      "Create sequence",
      picker(true) +
        field("Sequence name", "name", 'maxlength="100"') +
        '<label>Temporary sequence · auto-delete<select name="ttlMinutes"><option value="">Permanent</option><option value="15">15 minutes</option><option value="60">1 hour</option><option value="360">6 hours</option><option value="1440">24 hours</option><option value="10080">7 days</option><option value="43200">30 days</option></select></label><label>Manual steps, one per line<textarea required name="steps" maxlength="900" rows="5" placeholder="Confirm backup&#10;Apply maintenance&#10;Review logs"></textarea></label><p>After your last step, wait for a new passing check.</p>',
      services.some((s) => !s.demo) ? "Save sequence" : "",
      (v) =>
        change(v.ttlMinutes ? "temporary-sequence" : "sequence", {
          ...v,
          ttlMinutes: Number(v.ttlMinutes) || null,
          steps: v.steps
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
        }),
    );
  if (a === "lifetime" && run && run.step === -1)
    return modal(
      "Sequence lifetime",
      "<p>" +
        esc(run.name) +
        '</p><p>Saving resets the deadline. Existing work history is preserved.</p><label>Temporary sequence · auto-delete<select name="ttlMinutes" required><option value="">Select a lifetime</option><option value="0">Permanent</option><option value="15">15 minutes</option><option value="60">1 hour</option><option value="360">6 hours</option><option value="1440">24 hours</option><option value="10080">7 days</option><option value="43200">30 days</option></select></label>',
      "Save lifetime",
      (v) =>
        change("edit-sequence", {
          id,
          name: run.name,
          steps: run.steps,
          service: run.service,
          since: run.since,
          ttlMinutes: Number(v.ttlMinutes) || null,
        }),
    );
  if (run) return change(a, { id, step: run.step, since: run.since });
  if (a === "unlock" || a === "rotate") return unlock(a === "rotate");
  if (a === "lock") {
    clearVault();
    return render();
  }
  if (a === "secret" || a === "edit") return secret(id);
  if (a === "erase")
    return confirmOp(
      "Delete secret?",
      "This entry will be removed from the vault.",
      () => save(items.filter((_, i) => i !== +id)),
    );
  if (a === "export")
    return download(
      "workspace.json",
      new Blob([JSON.stringify(await api("export"), null, 2)]),
    );
  if (a === "download")
    return download("report.txt", new Blob([$("#draft").value]));
  if (a === "print") {
    const p = document.createElement("pre");
    p.id = "paper";
    p.textContent = $("#draft").value;
    document.body.append(p);
    window.print();
    p.remove();
    return;
  }
  if (a === "upload")
    return modal(
      "Upload file",
      '<input required type="file" name="file">',
      "Save to Files",
      (v) => fileCall("", "POST", v.file, v.file.name),
    );
  if (a === "save-report")
    return fileCall(
      "",
      "POST",
      new Blob([$("#draft").value]),
      "service-report.txt",
    );
  if (a === "del-file")
    return confirmOp(
      "Delete file?",
      "This removes the stored object from the configured backend.",
      () => fileCall("/" + id, "DELETE"),
    );
  if (a === "get-file" || a === "share-file") {
    const f = storage.files.find((f) => f.id === id),
      b = await fileCall("/" + id);
    if (a === "get-file") return download(f.name, b);
    const files = [
      new File([b], f.name, {
        type: /\.txt$/i.test(f.name)
          ? "text/plain"
          : "application/octet-stream",
      }),
    ];
    if (!navigator.canShare?.({ files }))
      throw Error("Download and attach this file manually on this device.");
    modal(
      "Share file",
      "<p>The receiving app will get the entire file " +
        esc(f.name) +
        ". Review its contents before sharing.</p>",
      "Choose app",
      () => navigator.share({ files }),
    );
    return;
  }
  return change(a, { id });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!b) return;
  e.preventDefault();
  act(b.dataset.action, b.dataset.id || "").catch(fail);
});
document.addEventListener("input", (e) => {
  if (e.target.id === "draft") drafts.set(draftId(), e.target.value);
});
document.addEventListener("change", (e) => {
  if (e.target.closest("dialog")) return;
  if (e.target.id === "picker") {
    selected = e.target.value;
    refresh().catch(fail);
  }
  if (e.target.id === "period") {
    period = Number(e.target.value);
    refresh().catch(fail);
  }
});
for (const event of ["keydown", "pointerdown"])
  document.addEventListener(event, touch);
setInterval(() => {
  if (
    key &&
    !dlg.open &&
    ["Overview", "VPS", "Sequences"].includes(page) &&
    !document.hidden
  )
    refresh().catch(fail);
}, 15000);
refresh().catch(fail);
