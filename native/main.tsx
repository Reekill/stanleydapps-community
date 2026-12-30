import { Communications } from "./Communications";
import { Browse, Fold } from "./Browse";
import {VpsCharts} from "./VpsCharts";
import { Latency } from "./Latency";
import {Updates,UpdateNotice} from "./Updates";
import {persist} from "./preferences";
import { useDeviceBack } from "./deviceBack";
import { t, useLanguage, Languages, ru, embedded } from "./i18n";
import {Planner,Backup,Analytics,tick} from "./LocalTools"
import {CalendarDays,Database,ChartNoAxesCombined} from "lucide-react"
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  Server,
  Blocks,
  LockKeyhole,
  FileText,
  Folder,
  Settings2,
  Plus,
  RefreshCw,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ListOrdered,
  RotateCcw,
  ChevronRight,
  GripVertical,
  Play,
  Pause,
  Check,
  ClipboardList,
  Trash2,
  Share2,
  Radio,
  Bell,
  Ellipsis,
  X,
  FolderKanban,
  Cable,
  Unplug,
  KeyRound,
  Cloud,
  Monitor,
  Smartphone,
} from "lucide-react";
import {
  api,
  stamp,
  good,
  mobile,
  enableAlerts,
  notify,
  share,
  summary,
  saveFile,
  str,
  type Service,
  type Run,
} from "./api";
import { Vault } from "./Vault";
import { Files } from "./Files";
import { Reports } from "./Reports";
import mark from "./mark.svg";
import defaultHelmet from "./astronaut.svg";
const astronaut=document.documentElement.dataset.helmet || defaultHelmet;
import { AgentGrants } from "./AgentGrants";
import { Projects, HostActions, type Project } from "./Projects";
import { Gateway, type Kind } from "./Gateway";
import "./style.css";
import "./workspace.css";
import "./hub.css";
import "./controls.css";
import {Directory} from "./Directory";
localStorage.removeItem("panelProfiles");
const nav = {
  Overview: Activity,
  Projects: FolderKanban,
  VPS: Server,
  Files: Folder,
  Sequences: Blocks,
  Planner:CalendarDays, Analytics:ChartNoAxesCombined, Backups:Database,
  Secrets: LockKeyhole,
  Integrations: Cable,
  Reports: FileText,
  Connections: Radio,
  Settings: Settings2,
  More: Ellipsis,
};
type Page = keyof typeof nav;
const defaults: Page[] = (Object.keys(nav) as Page[]).filter(
  (p) => p !== "More",
);
type Layout = { order: Page[]; hidden: Page[] };
const layoutKey = "community.navigation.v1";
function readLayout(): Layout {
  try {
    const raw = JSON.parse(localStorage.getItem(layoutKey) || "null");
    if (Array.isArray(raw?.order) && Array.isArray(raw?.hidden)) {
      return {
        order: [
          ...new Set<Page>([
            ...raw.order.filter((p: Page) => defaults.includes(p)),
            ...defaults,
          ]),
        ],
        hidden: defaults.filter(
          (p) => p !== "Settings" && raw.hidden.includes(p),
        ),
      };
    }
  } catch {}
  return { order: defaults, hidden: [] };
}
function NavigationSettings({
  layout,
  update,
}: {
  layout: Layout;
  update: (next: Layout) => void;
}) {
  const { order, hidden } = layout;
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  function position(e: React.PointerEvent<HTMLSpanElement>) {
    const row = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>("[data-position]");
    return row ? Number(row.dataset.position) : -1;
  }
  const visible = order.filter((p) => !hidden.includes(p));
  function shift(index: number, by: number) {
    const next = [...order];
    next.splice(index + by, 0, ...next.splice(index, 1));
    update({ order: next, hidden });
  }
  return (
    <details className="panel layout">
      <summary>
        <ListOrdered /> {t("Navigation")}{" "}
      </summary>
      <p>
        {" "}
        {t(
          "Drag the handles or use the arrows. The first visible section opens at launch. On phones the first four stay in the bottom bar, with the rest under More. Hiding a shortcut keeps its data and permissions unchanged.",
        )}{" "}
      </p>
      <div className="nav-preview">
        {visible.slice(0, 4).map((p) => {
          const I = nav[p];
          return (
            <span key={p}>
              <I />
              {t(p)}
            </span>
          );
        })}
        {visible.length > 4 && (
          <span>
            <Ellipsis /> {t("More")}{" "}
          </span>
        )}
      </div>
      {order.map((p, i) => {
        const Icon = nav[p];
        return (
          <div
            data-position={i}
            className={
              "row" +
              (drag?.to === i ? " landing" : "") +
              (drag?.from === i ? " moving" : "")
            }
            key={p}
          >
            <span
              className="grip"
              aria-hidden="true"
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ from: i, to: i });
              }}
              onPointerMove={(e) => {
                if (drag?.from !== i || !e.isPrimary) return;
                const to = position(e);
                if (to !== drag.to) setDrag({ from: i, to });
              }}
              onPointerUp={(e) => {
                if (drag?.from !== i || !e.isPrimary) return;
                const to = position(e);
                setDrag(null);
                if (to >= 0 && to !== i) shift(i, to - i);
              }}
              onLostPointerCapture={() => setDrag(null)}
            >
              <GripVertical />
            </span>
            <label className="tick grow">
              <input
                type="checkbox"
                checked={!hidden.includes(p)}
                disabled={p === "Settings"}
                onChange={(e) =>
                  update({
                    order,
                    hidden: e.target.checked
                      ? hidden.filter((v) => v !== p)
                      : [...hidden, p],
                  })
                }
              />
              <Icon />
              {t(p)}
            </label>
            <button
              aria-label={t("Move") + " " + t(p) + (ru() ? " вверх" : " up")}
              disabled={!i}
              onClick={() => shift(i, -1)}
            >
              <ArrowUp />
            </button>
            <button
              aria-label={t("Move") + " " + t(p) + (ru() ? " вниз" : " down")}
              disabled={i === order.length - 1}
              onClick={() => shift(i, 1)}
            >
              <ArrowDown />
            </button>
          </div>
        );
      })}
      <button onClick={() => update({ order: defaults, hidden: [] })}>
        <RotateCcw /> {t("Reset navigation")}{" "}
      </button>
    </details>
  );
}
const status = (s: Service) => (
  <span className={"status " + s.state}>{t(s.state)}</span>
);
function Strip({ s }: { s: Service }) {
  return (
    <div className="strip" role="img" aria-label={(ru()?"Успешных проверок ":"Checks passed ")+s.samples.filter(good).length+(ru()?" из ":" of ")+s.samples.length}>
      {Array.from({ length: 60 - s.samples.length }, (_, i) => (
        <i key={"empty" + i} />
      ))}
      {s.samples.map((c, i) => (
        <i
          key={i} aria-hidden="true"
          className={good(c) ? "pass" : "fail"}
          title={stamp(c.at) + " · " + c.status}
        />
      ))}
    </div>
  );
}
function Workspace() {
  useLanguage();
  const [interval, intervalSet] = useState(
    Number(localStorage.refreshSeconds) || 15,
  );
  const [lifetime, chooseLife] = useState("all");
  const [searchText, findText] = useState("");
  const pref = (
    title: string,
    key: string,
    values: number[],
    fallback: number,
    unit: string,
  ) => (
    <label>
      {t(title)}
      <select
        defaultValue={localStorage.getItem(key) || String(fallback)}
        onChange={(e) => {
          persist(key, e.target.value);
          if (key === "refreshSeconds") intervalSet(Number(e.target.value));
        }}
      >
        {values.map((n) => (
          <option key={n} value={n}>
            {n} {t(n===1&&unit==="days"?"day":unit)}
          </option>
        ))}
      </select>
    </label>
  );
  const [showResources, toggleResources]=useState(false);
  const [layout, setLayout] = useState(readLayout);
  const tabs = layout.order.filter((p) => !layout.hidden.includes(p));
  const home = tabs[0];
  const [page, show] = useState<Page>(
      embedded && defaults.includes(location.hash.split("=")[1] as Page)
        ? (location.hash.split("=")[1] as Page)
        : home,
    ),
    [remote, setRemote] = useState(""),
    [services, setServices] = useState<Service[]>([]),
    [projects, setProjects] = useState<Project[] | null>([]),
    [kind, setKind] = useState<Kind>("mail"),
    [runs, setRuns] = useState<Run[]>([]),
    [history, events] = useState<any[]>([]),
    [id, choose] = useState(""),
    [filter, select] = useState("All"),
    [details, expand] = useState(false),
    [modal, open] = useState(""),
    [error, fail] = useState(""),
    [notice, say] = useState(""),
    [key, displayKey] = useState(""),
    [busy, wait] = useState(false),
    [alerts, setAlerts] = useState(localStorage.alerts === "yes"),
    [ready, loaded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    counter = useRef(0),
    last = useRef(new Map<string, string>()),
    ref = useRef(""),
    mode = useRef(0);
  const projectName=(v:Service)=>projects?.find(p=>p.id===v.project)?.name||(ru()?"Без проекта":"Unassigned");
  const byService=new Map(services.map(s=>[s.id,s]));
  const hostGroups=new Map<string,Service[]>();
  for(const v of services){if(!hostGroups.has(v.host))hostGroups.set(v.host,[]);hostGroups.get(v.host)!.push(v)}
  const selected = services.find((s) => s.id === id) || services[0];
  const demo = services.some((s) => s.demo);
  const active = services.filter((s) => !s.demo);
  const attention = services.filter(
    (s) => !["Paused", "Healthy"].includes(s.state),
  );
  const filtered =
    filter === "All"
      ? services
      : filter === "Healthy"
        ? services.filter((s) => s.state === "Healthy")
        : attention;
  const manual = history.find((e) => e.kind === "work");
  const before = history.find((e) => e.kind === "check" && e.seq < manual?.seq);
  const after = history.find((e) => e.kind === "check" && e.seq > manual?.seq);
  function close() {
    open("");
    fail("");
    displayKey("");
  }
  function go(p: Page) {
    say("");
    close();
    expand(false);
    select("All");
    findText("");chooseLife("all");
    show(p);
    window.scrollTo(0, 0);
  }
  async function refresh(pick?: string) {
    const token = ++counter.current;
    const [rows, runs, groups] = (await Promise.all([
      api("services"),
      api("sequences"),
      api("projects"),
    ])) as [Service[], Run[], Project[] | null];
    if (token !== counter.current) return;
    for (const row of rows) {
      const prev = last.current.get(row.id);
      if (
        localStorage.alerts === "yes" &&
        prev &&
        prev !== row.state &&
        !row.demo &&
        ["Healthy", "Failing", "Stale"].includes(row.state)
      )
        notify(row.state);
      last.current.set(row.id, row.state);
    }
    const found = rows.find((s) => s.id === (pick || ref.current)) || rows[0];
    const list = found ? await api("history/" + found.id) : [];
    if (token !== counter.current) return;
    setProjects(groups);
    setRuns(runs);
    setServices(rows);
    ref.current = found?.id || "";
    choose(ref.current);
    events(list);
    loaded(true);
  }
  async function task(fn: () => Promise<unknown>) {
    if (busy) return false;
    wait(true);
    fail("");
    try {
      await fn();
      return true;
    } catch (e) {
      fail(String(e));
      return false;
    } finally {
      wait(false);
    }
  }
  function action(op: string, body: any = {}, message = "") {
    return task(async () => {
      const r = await api(op, body);
      close();
      if (r.secret) {
        displayKey(r.secret);
        open(op === "reader" ? "Read-only key" : "Connector key");
      }
      if (op === "delete" || op === "clear-examples") {
        go("Overview");
      }
      await refresh(r.id);
      if (message) say(message);
    });
  }
  function target(s: Service) {
    ref.current = s.id;
    choose(s.id);
    events([]);
    refresh(s.id).catch((e) => fail(String(e)));
  }
  const originPage=useRef<Page>("Overview");
  function leaveDetails(){
    go(tabs.includes(originPage.current)?originPage.current:home);
  }
  function view(s: Service) {
    originPage.current=page;
    target(s);
    go("Overview");
    expand(true);
  }
  function prompt(name: string, s?: Service) {
    if (s) target(s);
    fail("");
    open(name);
  }
  async function switchMode(o = "", k = "") {
    await task(async () => {
      if (o) await api("connect", { origin: o, key: k });
      else await api("disconnect");
      mode.current++;
      counter.current++;
      last.current.clear();
      ref.current = "";
      events([]);
      setServices([]);
      setProjects([]);
      setRuns([]);
      choose("");
      loaded(false);
      setRemote(o);
      go("Overview");
      await refresh();
    });
  }
  useEffect(() => {
    const reload = () => {
      const revision = mode.current;
      refresh().catch((e) => {
        if (mode.current === revision) fail(String(e));
      });
    };
    api("current-origin")
      .then((o) => {
        if (mode.current === 0) setRemote(o || "");
        reload();
      })
      .catch((e) => fail(String(e)));
    const timer = setInterval(reload, interval * 1000);
    return () => clearInterval(timer);
  }, [interval]);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => say(""), 3500);
      return () => clearTimeout(t);
    }
  }, [notice]);
  useEffect(() => {
    if (details) window.scrollTo(0, 0);
  }, [details]);
  function returnToAccount(){
    window.history.replaceState(null,"",location.pathname+location.search);
    location.reload();
  }
  useDeviceBack(()=>{
    if(details)leaveDetails();
    else if(page!==home)go(tabs.indexOf(page)>=4?"More":home);
    else if(embedded)returnToAccount();
    else return false;
    return true;
  });
  useEffect(()=>{
 if(!ready||remote)return
 const run=()=>{if(!document.hidden)void tick().catch(e=>fail(String(e)))}
 run();const h=window.setInterval(run,15000);document.addEventListener("visibilitychange",run)
 return()=>{clearInterval(h);document.removeEventListener("visibilitychange",run)}
 },[ready,remote])
  const button = (p: Page) => {
    const Icon = nav[p];
    return (
      <button
        aria-current={page === p ? "page" : undefined}
        key={p}
        onClick={() => go(p)}
        className={
          p === page || (p === "More" && tabs.indexOf(page) >= 4)
            ? "chosen"
            : ""
        }
      >
        <Icon />
        {t(p)}
      </button>
    );
  };
  const add = (
    <button className="primary" onClick={() => prompt("Add service")}>
      <Plus /> {t("Add service")}{" "}
    </button>
  );
  const input = (
    title: string,
    name: string,
    placeholder = "",
    type = "text",
    max = 48,
    initial = "",
  ) => (
    <label>
      {t(title)}
      <input
        name={name}
        defaultValue={initial}
        required
        placeholder={t(placeholder)}
        type={type}
        maxLength={max}
        autoComplete="off"
      />
    </label>
  );
  const panel = (s: Service) => (
    <button className="service" key={s.id} onClick={() => view(s)}>
      <div className="line">
        <div>
          <strong>{s.name}</strong>
          <small>
            {s.host}
            {s.project &&
              " · " + (projects?.find((p) => p.id === s.project)?.name || "")}
            {s.demo ? " " + t("· Example") : ""}
          </small>
        </div>
        {status(s)}
      </div>
      <Strip s={s} />
      <div className="line foot">
        <span>
          {s.samples.length
            ? s.samples.at(-1)!.ms + (ru() ? " мс" : " ms")
            : t("Awaiting signal")}
        </span>
        <span>
          {s.samples.length
            ? s.samples.filter(good).length +
              "/" +
              s.samples.length +
              (ru() ? " успешных" : " passed")
            : t("No checks")}{" "}
          <ChevronRight />
        </span>
      </div>
    </button>
  );
  const empty = (
    <section className="panel empty">
      <img src={astronaut} alt="" />
      <h2>{t("Monitor your first service")}</h2>
      <p>
        {remote
          ? t("Pair a Linux connector with this workspace.")
          : t(
              "Start on this device with a health URL or connect a Community server.",
            )}
      </p>
      <div className="actions">
        {add}
        {!remote && (
          <button onClick={() => prompt("Connect server")}>
            {" "}
            {t("Connect server")}{" "}
          </button>
        )}
        <button className="quiet" onClick={() => action("examples")}>{t("Load examples")}</button>
      </div>
    </section>
  );
  const openDetails = (s: Service) => (
    <>
      <button className="quiet" onClick={leaveDetails}>
        <ArrowLeft /> {t(originPage.current==="Overview"?"All services":originPage.current)}{" "}
      </button>
      <div className="panel">
        <div className="line">
          <div>
            <h2>{s.name}</h2>
            <small>
              {s.host}
              {s.demo ? " " + t("· Example") : ""}
            </small>
          </div>
          {status(s)}
        </div>
        <Latency services={[s]} detail />
        <div className="actions action-grid">
          {!s.demo && (
            <button onClick={() => prompt("Edit service", s)}>
              <Settings2 />
              {t("Edit service")}
            </button>
          )}
          {!s.demo && !s.paused && !remote && (
            <button
              onClick={() => action("probe", { id: s.id }, "Check complete")}
            >
              <RefreshCw /> {t("Check now")}{" "}
            </button>
          )}
          <button className="primary" onClick={() => prompt("Log work")}>
            <Plus /> {t("Log work")}{" "}
          </button>
          <button onClick={() => go("Reports")}>
            <FileText /> {t("Report")}{" "}
          </button>
          <button onClick={() => prompt("Stanley Assist")}>
            <Share2 />
            Stanley Assist
          </button>
        </div>
      </div>
          {!s.demo && (
            <div className="actions service-controls">
              <button
                onClick={() =>
                  action(s.paused ? "resume" : "pause", { id: s.id })
                }
              >
                {s.paused ? <Play /> : <Pause />}
                {s.paused ? t("Resume") : t("Pause")}
              </button>
              {remote && (
                <button onClick={() => prompt("Connector settings")}>
                  {" "}
                  {t("Connector")}{" "}
                </button>
              )}
              <button
                className="danger"
                onClick={() => prompt("Delete service")}
              >
                <Trash2 /> {t("Delete")}{" "}
              </button>
            </div>
          )}
      <div className="columns">
        <section className="panel">
          <h2>{t("Recent activity")}</h2>
          <div className="events">
            {!history.length&&<p>{ru()?"История пока пуста":"No activity yet"}</p>}
            <Browse<any> key={s.id} ru={ru()} rows={history} title={ru()?"Поиск по истории":"Search history"} search={e=>[e.status,e.kind,e.note].join(" ")} facets={[[ru()?"Событие":"Event",e=>e.kind==="check"?(good(e)?t("Healthy"):t("Attention")):e.kind==="work"?t("Work log"):t("Sequences")]]}>{rows=>rows.map((e) => (
              <div className="event" key={e.seq}>
                <i className={e.note ? "manual" : good(e) ? "pass" : "fail"} />
                <span>
                  {e.note || e.status + " · " + e.ms + (ru() ? " мс" : " ms")}
                </span>
                <small>{stamp(e.at)}</small>
              </div>
            ))}</Browse>
          </div>
        </section>
        <section className="panel">
          <h2>{t("Last intervention")}</h2>
          <p>{manual?.note || t("Log work to compare observations.")}</p>
          {manual && (
            <>
              <div className="line">
                <small>{t("Before")}</small>
                <b>{before?.status || t("Unknown")}</b>
              </div>
              <div className="line">
                <small>{t("Latest after")}</small>
                <b>{after?.status || t("Pending")}</b>
              </div>
            </>
          )}
          <p>{t("A passing check only confirms the configured target.")}</p>
        </section>
      </div>
    </>
  );
  function sequence(r: Run) {
    const s = services.find((s) => s.id === r.service);
    const step = (op: string) =>
      action(op, { id: r.id, step: r.step, since: r.since });
    return (
      <section className="panel checklist" key={r.id}>
        <h2>{r.name}</h2>
        <small>
          {s?.name} · {s?.host}
        </small>
        {r.expiresAt && (
          <small>
            {ru() ? "Временный · автоудаление " : "Temporary · auto-delete "}
            {new Date(r.expiresAt).toLocaleString(ru() ? "ru" : "en")}
            {r.step !== -1 &&
              (ru() ? " после завершения" : " after completion")}
          </small>
        )}
        {r.steps.map((x, i) => (
          <div className={"step " + (i === r.step ? "current" : "")} key={i}>
            <span>{r.step > i ? <Check /> : i + 1}</span>
            {x}
          </div>
        ))}
        <div className="actions action-grid">
          {r.step === -1 ? (
            <>
              <button onClick={() => step("start")} className="primary">
                <Play /> {t("Start checklist")}{" "}
              </button>
              <button onClick={() => prompt("Edit sequence " + r.id)}>
                {t("Edit sequence")}
              </button>
              <button className="danger" onClick={() => prompt("Remove checklist " + r.id)}>
                {" "}
                {t("Remove")}{" "}
              </button>
            </>
          ) : (
            <>
              {r.step === r.steps.length && !remote && s && (
                <button
                  onClick={() =>
                    action("probe", { id: s.id }, "Check complete")
                  }
                >
                  {" "}
                  {t("Check now")}{" "}
                </button>
              )}
              <button
                className="primary"
                onClick={() =>
                  step(r.step === r.steps.length ? "finish" : "advance")
                }
              >
                {r.step === r.steps.length
                  ? t("Verify latest check")
                  : t("Complete step")}
              </button>
              <button onClick={() => step("cancel")}>{t("Cancel run")}</button>
            </>
          )}
        </div>
      </section>
    );
  }
  const editing = runs.find((r) => "Edit sequence " + r.id === modal);
  const serviceEdit = modal === "Edit service" ? selected : undefined;
  function formSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    if (modal === "Connect server")
      return switchMode(f.origin.trim(), f.key.trim());
    if (modal === "Add service" || serviceEdit)
      return action(
        serviceEdit ? "edit-service" : "create",
        {
          ...f,
          id: serviceEdit?.id,
          before: serviceEdit?.url,
          seconds: Number(f.seconds) || 60,
          timeout: Number(f.timeout) || 8,
          paused: f.paused === "on",
        },
        serviceEdit ? t("Changes saved") : t("Service added"),
      );
    if (modal === "Log work")
      return action("work", { id, ...f }, "Work recorded");
    if (modal === "New sequence" || editing)
      return action(
        editing
          ? "edit-sequence"
          : Number(f.ttlMinutes)
            ? "temporary-sequence"
            : "sequence",
        {
          ...f,
          id: editing?.id,
          since: editing?.since,
          ttlMinutes:
            f.ttlMinutes === "" ? undefined : Number(f.ttlMinutes) || null,
          steps: f.steps
            .split("\n")
            .map((t) => t.trim())
            .filter(Boolean),
        },
        "Sequence saved",
      );
    if (modal === "Delete service") return action("delete", { id });
    if (modal === "Remove examples") return action("clear-examples");
    if (modal.startsWith("Remove checklist")) {
      const run = runs.find((r) => r.id === modal.split(" ")[2]);
      if (run)
        return action("remove", {
          id: run.id,
          step: run.step,
          since: run.since,
        });
    }
  }
  const body = () => {
    if (page === "More")
      return <Directory phone={!embedded} ru={ru()} custom={layout.order.some((k,i)=>defaults[i]!==k)}
       items={tabs.slice(4).map(k=>({key:k==="Sequences"?"checklists":k.toLowerCase(),label:t(k),icon:nav[k],run:()=>go(k)}))}/>;
    if(page==="Analytics")return <Analytics services={services}/>
    if((page==="Planner"||page==="Backups")&&remote)return <section className="panel"><p>{ru()?"Перейдите в локальный режим для работы с данными устройства.":"Switch to local mode to manage device data."}</p><button onClick={()=>go("Settings")}>{t("Settings")}</button></section>
    if(page==="Planner")return <Planner services={services}/>
    if(page==="Backups")return <Backup refresh={()=>refresh()}/>
    if (page === "Projects" && projects === null)
      return (
        <section className="panel">
          <h2>{t("Server update needed")}</h2>
          <p>
            {" "}
            {t(
              "Update the Community server to 0.3 or later to use projects and group controls. Other sections remain available.",
            )}{" "}
          </p>
        </section>
      );
    if (page === "Projects")
      return (
        <Projects
          projects={projects || []}
          services={services}
          action={action}
          view={view}
          busy={busy}
          add={add}
        />
      );
    if (page === "Integrations") return <Gateway initial={kind} />;
    if (page === "Secrets") return <Vault />;
    if (page === "Files") return <Files remote={!!remote} />;
    if (page === "Settings")
      return (
        <>
          <section className="panel prefs">
            <h2>{t("Preferences")}</h2>

            {pref(
              "Screen refresh",
              "refreshSeconds",
              [15, 30, 60, 300],
              15,
              "sec",
            )}
            {pref("Lock vault after", "lockMinutes", [1, 2, 5, 10], 2, "min")}
            {pref("Default report range", "reportDays", [1, 7, 30], 7, "days")}
          </section>
          <NavigationSettings
            layout={layout}
            update={(next) => {
              try {
                persist(layoutKey, JSON.stringify(next));
                setLayout(next);
              } catch {
                fail("Could not save navigation on this device.");
              }
            }}
          />
          <section className="panel">
            <h2>
              {remote ? <Cloud /> : <Monitor />}{" "}
              {remote ? t("Connected server") : t("On this device")}
            </h2>
            <p>
              {remote ||
                t("Your services, files and encrypted vault are stored in a local SQLite database. Monitoring runs while the app is active.")}
            </p>
            <div className="actions">
              {remote ? (
                <button onClick={() => switchMode()}>
                  <Unplug /> {t("Disconnect")}{" "}
                </button>
              ) : (
                <button onClick={() => prompt("Connect server")}>
                  {" "}
                  {t("Connect server")}{" "}
                </button>
              )}
              <button
                onClick={() =>
                  task(async () => {
                    if (
                      await saveFile(
                        "community.json",
                        str(JSON.stringify(await api("export"), null, 2)),
                      )
                    )
                      say("Workspace exported");
                  })
                }
              >
                {" "}
                {t("Export data")}{" "}
              </button>
              {demo ? (
                <button onClick={() => prompt("Remove examples")}>
                  {" "}
                  {t("Remove examples")}{" "}
                </button>
              ) : (
                <button onClick={() => action("examples")}>
                  {" "}
                  {t("Load examples")}{" "}
                </button>
              )}
            </div>
            <small>
              {" "}
              {t(
                "Exports contain private notes and encrypted secrets. Back up files separately.",
              )}{" "}
            </small>
          </section>
          <section className="panel">
            <h2>
              <Bell /> {t("Notifications")}{" "}
            </h2>
            <p>
              {" "}
              {t("Show status changes without service names.")}{" "}
              {mobile
                ? t(
                    "Background delivery depends on Android. Use a server for continuous checks.",
                  )
                : t(
                    "Close the window to keep checking in the tray. Use Quit to stop.",
                  )}
            </p>
            <button
              onClick={() =>
                task(async () => {
                  if (!alerts) await enableAlerts();
                  persist("alerts",alerts ? "no" : "yes");
                  setAlerts(!alerts);
                })
              }
            >
              {alerts ? t("Disable notifications") : t("Enable notifications")}
            </button>
          </section>
          {!embedded&&<section className="panel">
            <h2>Community 0.7.7</h2>
            <p>
              {" "}
              {t(
                "Free and open source under Apache-2.0. No subscription required. Hosts, S3 and third-party AI services may charge you directly.",
              )}{" "}
            </p>
            <Updates ru={ru()} />
          </section>}
        </>
      );
    if (page === "Connections")
      return (
        <>
          <section className="panel">
            <h2>
              <Radio /> {remote ? t("Server connected") : t("Community server")}
            </h2>
            <p>
              {remote ||
                t("Connect with an individual device key. Local data stays separate. The connection ends when you disconnect or quit.")}
            </p>
            {remote ? (
              <button onClick={() => switchMode()}>{t("Disconnect")}</button>
            ) : (
              <button onClick={() => prompt("Connect server")}>
                {" "}
                {t("Connect server")}{" "}
              </button>
            )}
          </section>
          <section className="panel">
            <h2>
              <Smartphone /> Stanley Assist
            </h2>
            <p>
              {" "}
              {t(
                "Choose a service in Overview and review the summary before sharing. No files, names or notes are included.",
              )}{" "}
            </p>
            {selected && (
              <button onClick={() => prompt("Stanley Assist")}>
                {" "}
                {t("Review")} {selected.name}
              </button>
            )}
          </section>
          <AgentGrants projects={projects || []} server={Boolean(remote || mobile)} />
          <section className="panel">
            <h2>
              <KeyRound /> {t("Agent access")}{" "}
            </h2>
            <p>
              {remote
                ? t("Use the server MCP bridge.")
                : mobile
                  ? t(
                      "Use a Community server for MCP, or share a summary directly from your phone.",
                    )
                  : t(
                      "Use the local command-line MCP bridge with a key below.",
                    )}{" "}
              {t("Each read-only key expires in 24 hours.")}{" "}
            </p>
            <details className="agent-plugins">
              <summary>Claude Code · Codex</summary>
              <p>{t("Install the Community plugin on your computer. It can read up to 60 checks for one service and summarize failures and response times.")}</p>
              <p>{mobile && !remote
                ? t("Use server mode for plugins. For local phone data, share a summary with Stanley Assist.")
                : t("Create a key below. Use the plugin setup on your computer. Never send the key in chat. Revoke it here to stop access.")}</p>
              <small>{t("Setup guide in the Community repository")}</small>
              <code>plugins/stanleydapps-community/{t("README.md")}</code>
            </details>
            {(!mobile || remote) &&
              <Browse rows={services} ru={ru()} title={ru()?"Сервис или VPS":"Service or host"} search={s=>s.name+" "+s.host} facets={[["VPS",s=>s.host],[ru()?"Ключ":"Key",s=>(s.expires||0)>Date.now()?(ru()?"Активен":"Active"):(ru()?"Не выдан":"No key")]]}>{rows=>rows.map((s) => (
                <div className="row" key={s.id}>
                  <div className="grow">
                    {s.name}
                    <small>{s.host}</small>
                  </div>
                  {(s.expires || 0) > Date.now() ? (
                    <button
                      onClick={() => action("revoke-reader", { id: s.id })}
                    >
                      {" "}
                      {t("Revoke")}{" "}
                    </button>
                  ) : (
                    <button onClick={() => action("reader", { id: s.id })}>
                      {" "}
                      {t("Create key")}{" "}
                    </button>
                  )}
                </div>
              ))}</Browse>}
          </section>
        </>
      );
    if (!ready && !error) return <p>{t("Opening workspace…")}</p>;
    if (!services.length && page !== "VPS") return empty;
    if (page === "Reports") return <Reports services={services} first={id} />;
    if (page === "Sequences"){
      const matches=runs.filter(r=>(lifetime==="all" || (lifetime==="temporary")===!!r.expiresAt) && [r.name,byService.get(r.service)?.name,byService.get(r.service)?.host,...r.steps].join(" ").toLowerCase().includes(searchText.trim().toLowerCase()));
      return (
        <>
          <section className="panel">
            <h2>
              <ClipboardList /> {t("Maintenance checklists")}{" "}
            </h2>
            <p>
              {" "}
              {t(
                "Perform each step manually. Finish with a fresh passing check. No shell commands are run.",
              )}{" "}
            </p>
            {active.length ? (
              <button
                className="primary"
                onClick={() => prompt("New sequence")}
              >
                <Plus /> {t("New sequence")}{" "}
              </button>
            ) : (
              <>
                <p>{t("Connect a live service first.")}</p>
                {add}
              </>
            )}
          </section>
          <div className="list-tools">
          <input
            type="search"
            placeholder={t("Search sequences")}
            value={searchText}
            onChange={(e) => findText(e.target.value)}
          />
          <select
            aria-label={ru() ? "Срок сценария" : "Lifetime"}
            value={lifetime}
            onChange={(e) => chooseLife(e.target.value)}
          >
            <option value="all">{ru() ? "Все сроки" : "All lifetimes"}</option>
            <option value="temporary">
              {ru() ? "Временные" : "Temporary"}
            </option>
            <option value="permanent">
              {ru() ? "Постоянные" : "Permanent"}
            </option>
          </select>
          </div>
          <Browse<Run> key="runs" rows={matches} title={t("Sequences")} scope={searchText+lifetime} ru={ru()} label={r=>r.name}
          facets={[[ru()?"Состояние":"State",r=>r.step<0?(ru()?"Готовы":"Ready"):r.step===r.steps.length?(ru()?"Проверка":"Verify"):(ru()?"В работе":"Running")],
          [t("Service"),r=>byService.get(r.service)?.name||"—"],["VPS",r=>byService.get(r.service)?.host||"—"]]}>
          {rows=>runs.length<3?rows.map(sequence):<div className="br-stack">{rows.map(r=><Fold key={r.id} summary={<><ClipboardList/><span>{r.name}<small>{byService.get(r.service)?.name} · {byService.get(r.service)?.host}{r.expiresAt?(ru()?" · Временный":" · Temporary"):""}</small></span><b className="br-focus">{r.step<0?(ru()?"Шагов: ":"Steps: ")+r.steps.length:Math.min(r.step+1,r.steps.length)+" / "+r.steps.length}</b></>}>{sequence(r)}</Fold>)}</div>}
          </Browse>
          {!matches.length && <section className="panel no-results">
           <p>{runs.length?(ru()?"По этим условиям ничего не найдено":"No matching sequences"):(ru()?"Сценариев пока нет":"No sequences yet")}</p>
           {(searchText || lifetime!=="all")&&<button onClick={()=>{findText("");chooseLife("all")}}>{ru()?"Сбросить фильтры":"Clear filters"}</button>}
          </section>}
        </>
      );
    }
    const charts=<VpsCharts services={services} ru={ru()} empty={<>
      <span>{ru()?"Для графиков нужен Linux-сборщик с параметром --metrics. Проверка адреса измеряет только отклик.":"Run the Linux probe with --metrics for resource graphs. URL checks measure response time only."}</span>
      {!remote&&<button onClick={()=>prompt("Connect server")}>{t("Connect server")}</button>}
    </>}/>;
    if (page === "VPS")
      return (
        <>
          <section className="panel">
            <h2>{t("Host monitoring")}</h2>
            <p>
              {" "}
              {t(
                "Pause or resume selected checks here. Connect a gateway for system service controls.",
              )}{" "}
            </p>
            <button
              onClick={() => {
                setKind("vps");
                go("Integrations");
              }}
            >
              <Server /> {t("VPS controls")}{" "}
            </button>
          </section>
          {services.length>0&&charts}
          {!services.length && empty}
          <Browse key="vps" rows={[...hostGroups]} ru={ru()} title={ru()?"Сервер или сервис":"Host or service"} label={([host])=>host} search={([host,group])=>[host,...group.map(s=>s.name)].join(" ")}
          facets={[[ru()?"Состояние":"State",([_,group])=>group.some(s=>attention.includes(s))?t("Attention"):group.every(s=>s.paused)?t("Paused"):t("Healthy")],[ru()?"Метрики":"Metrics",([_,group])=>group.some(s=>s.metrics)?(ru()?"С метриками":"With metrics"):(ru()?"Без метрик":"No metrics")]]}>
          {subset=><div className={hostGroups.size>2?"br-stack":""}>{subset.map(([host,group]) => {
            const x=group.find(s=>s.metrics);
            const body= (
              <section key={host} className="panel">
                <h2>
                  <Server />
                  {host}
                </h2>
                {x?.metrics ? (
                  <>
                    <p>
                      {" "}
                      {t("Memory")} {x.metrics.memory}
                      {t("% · Disk")} {x.metrics.disk}
                      {t("% · Uptime")} {Math.floor(x.metrics.uptime / 3600)}
                      {t("h")}{" "}
                    </p>
                    <meter min="0" max="100" value={x.metrics.memory} />
                  </>
                ) : (
                  <p>
                    {group.length} {t("monitored ·")}{" "}
                    {remote
                      ? t("Optional metrics from Linux probe")
                      : t("Endpoint checks on this device")}
                  </p>
                )}
                {projects && (
                  <HostActions group={group} action={action} busy={busy} />
                )}
                <Browse key={host} size={8} rows={group} ru={ru()} title={ru()?"Искать на сервере":"Find on host"} search={s=>s.name} facets={[[t("Projects"),projectName]]}>{items=>items.map((s) => (
                  <button className="row" key={s.id} onClick={() => view(s)}>
                    <span className="grow">{s.name}</span>
                    {status(s)}
                    <ChevronRight />
                  </button>
                ))}</Browse>
              </section>
            );
            const issues=group.filter(s=>attention.includes(s)).length;
            return hostGroups.size<=2?body:<Fold key={host} summary={<><Server/><span>{host}<small>{group.length} {ru()?"серв.":"services"} · {issues?issues+" "+t("Attention"):group.every(s=>s.paused)?t("Paused"):t("Healthy")}</small></span>{x?.metrics&&<b className="br-focus">RAM {x.metrics.memory}%</b>}</>}>{body}</Fold>
          })}</div>}</Browse>
        </>
      );
    if (details && selected) return openDetails(selected);
    const ok = services.filter((s) => s.state === "Healthy").length;
    return (
      <>
        <section className="hero">
          <div>
            <small>
              {remote ? t("Server monitoring") : t("Device monitoring")}
            </small>
            <h2>
              {attention.length
                ? attention.length +
                  (ru()
                    ? attention.length === 1
                      ? " требует внимания"
                      : " требуют внимания"
                    : attention.length === 1
                      ? " needs attention"
                      : " need attention")
                : ok
                  ? t("Services responding")
                  : t("No active checks")}
            </h2>
            <span>
              {ru() ? (
                <>
                  В норме {ok} из {services.length} · VPS{" "}
                  {new Set(services.map((s) => s.host)).size}
                </>
              ) : (
                <>
                  {ok} of {services.length} healthy · VPS{" "}
                  {new Set(services.map((s) => s.host)).size}
                </>
              )}
            </span>
          </div>
          <img src={astronaut} alt="" />
        </section>
        {demo && (
          <div className="hint">
            {" "}
            {t("Example services show a frozen snapshot.")}{" "}
            <button className="quiet" onClick={() => prompt("Remove examples")}>
              {" "}
              {t("Remove")}{" "}
            </button>
          </div>
        )}
        <div className="vp-tabs" style={{marginTop:12}}>
          <button aria-pressed={!showResources} onClick={()=>toggleResources(false)}>{ru()?"Сервисы":"Services"}</button>
          <button aria-pressed={showResources} onClick={()=>toggleResources(true)}>{ru()?"Нагрузка VPS":"VPS resources"}</button>
        </div>
        {showResources?charts:<>
        <div className="line filters">
          <div className="actions">
            {["All", "Attention", "Healthy"].map((f) => (
              <button
                key={f}
                className={filter === f ? "on" : "quiet"}
                onClick={() => select(f)}
              >
                {t(f)}
              </button>
            ))}
          </div>
          <small>{t("Last 60 checks")}</small>
        </div>
        <Browse<Service> key="overview" title={ru()?"Сервис, проект или VPS":"Service, project or VPS"} ru={ru()} rows={filtered} scope={filter} size={6}
        search={s=>[s.name,s.host,projectName(s)].join(" ")} label={s=>s.name}
        facets={[[t("Projects"),projectName],["VPS",s=>s.host],[ru()?"Статус":"Status",s=>t(s.state)]]}>
        {rows=><><Latency services={rows} /><div className="cards">{rows.map(panel)}</div></>}</Browse>
        {!filtered.length && <p>{t("No matching services.")}</p>}</>}
      </>
    );
  };
  return (
    <>
      <aside>
        <div className="brand">
          <img src={mark} alt="" />
          <span>
            StanleyDApps<small>{embedded?(ru()?"На устройстве":"On device"):"Community"}</small>
          </span>
        </div>
        <div className="rail">{tabs.map(button)}</div>
        <div className="bottom">
          {remote ? <Cloud /> : <Monitor />}
          {remote ? t("Server mode") : t("Local workspace")}
        </div>
      </aside>
      <main className="workspace-shell">
        <div className="mast">
          <span className="desktop-mode">
            {remote ? <Cloud /> : <Monitor />}
            {remote ? t("Server mode") : t("Local workspace")}
          </span>
          <img src={astronaut} alt="" />
          <strong>
            StanleyDApps<small>{embedded?(ru()?"На устройстве":"On device"):"Community"}</small>
          </strong>
          <Languages />
          {!embedded&&<Communications ru={ru()}/>}
          {embedded ? (
            <button
              onClick={returnToAccount}
            >
              {t("Account")}
            </button>
          ) : (
            <button
              aria-label={t("Preferences")}
              onClick={() => go("Settings")}
            >
              <Settings2 />
            </button>
          )}
        </div>
        <header>
          <div>
            {remote&&<small className="mode-caption"><Cloud/>{t("Connected server")}</small>}
            <h1>
              {t(
                page === "VPS"
                  ? t("VPS manager")
                  : details
                    ? t("Service")
                    : page,
              )}
            </h1>
          </div>
          <div className="actions">
            {["Overview", "VPS"].includes(page) && !details && services.length>0 && (
              <>
                <button
                  disabled={busy}
                  aria-label={t("Refresh")}
                  onClick={() => task(() => refresh())}
                >
                  <RefreshCw />
                </button>
                {add}
              </>
            )}
          </div>
        </header>
        {error && !modal && (
          <div role="alert">
            {t(error)}
            <button aria-label={t("Close")} onClick={() => fail("")}>
              <X />
            </button>
          </div>
        )}
        {body()}
      </main>
      <nav
        style={{
          gridTemplateColumns:
            "repeat(" + Math.min(tabs.length, 5) + ", minmax(0,1fr))",
        }}
      >
        {tabs.slice(0, 4).map(button)}
        {tabs.length > 4 && button("More")}
      </nav>
      {notice && !modal && (
        <div className="toast" role="status">
          {t(notice)}
        </div>
      )}
      <dialog aria-labelledby="task-title" ref={dialog} onCancel={close}>
        <div className="line">
          <h2 id="task-title">
            {t(
              editing
                ? t("Edit sequence")
                : modal.startsWith("Remove checklist")
                  ? t("Remove checklist")
                  : modal,
            )}
          </h2>
          <button type="button" aria-label={t("Close")} onClick={close}>
            <X />
          </button>
        </div>
        {error && <div role="alert">{t(error)}</div>}
        {modal && (
          <form key={modal} onSubmit={formSubmit}>
            {modal === "Connect server" && (
              <>
                {input(
                  "Community server",
                  "origin",
                  "https://desk.example.org",
                  "url",
                  256,
                )}
                {input(
                  "Device key",
                  "key",
                  "From Settings on the server",
                  "password",
                  64,
                )}
                <p>
                  {" "}
                  {t(
                    "Connect only to a trusted instance. You can revoke a device key in its web dashboard. The key stays in memory for this session.",
                  )}{" "}
                </p>
              </>
            )}
            {(modal === "Add service" || serviceEdit) && (
              <>
                {input(
                  "Service name",
                  "name",
                  "Checkout API",
                  "text",
                  48,
                  serviceEdit?.name,
                )}
                {input(
                  "VPS label",
                  "host",
                  "edge-west",
                  "text",
                  48,
                  serviceEdit?.host,
                )}
                {!remote
                  ? input(
                      "Health endpoint",
                      "url",
                      "https://example.org/health",
                      "url",
                      1024,
                      serviceEdit?.url,
                    )
                  : null}
                {!remote && (
                  <>
                    <label>
                      {t("Probe interval")}
                      <select
                        name="seconds"
                        defaultValue={serviceEdit?.seconds || 60}
                      >
                        {[30, 60, 300, 900, 3600].map((n) => (
                          <option key={n} value={n}>
                            {n} {t("sec")}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t("Timeout")}
                      <select
                        name="timeout"
                        defaultValue={serviceEdit?.timeout || 8}
                      >
                        {[3, 8, 15].map((n) => (
                          <option key={n} value={n}>
                            {n} {t("sec")}
                          </option>
                        ))}
                      </select>
                    </label>
                    {serviceEdit ? (
                      <p>{t("Changing the URL revokes the read key.")}</p>
                    ) : (
                      <label className="tick">
                        <input type="checkbox" name="paused" />
                        {t("Start paused")}
                      </label>
                    )}
                  </>
                )}
                <p>
                  {remote
                    ? t("Use the generated connector key on your Linux server.")
                    : t("Use a dedicated HTTPS endpoint without credentials.")}
                </p>
              </>
            )}
            {(modal === "New sequence" || editing) && (
              <>
                <label>
                  {" "}
                  {t("Service")}{" "}
                  <select name="service" defaultValue={editing?.service}>
                    {active.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} · {s.host}
                      </option>
                    ))}
                  </select>
                </label>
                {input(
                  "Sequence name",
                  "name",
                  "Verify release",
                  "text",
                  100,
                  editing?.name,
                )}
                <label>
                  {ru()
                    ? "Временный сценарий · автоудаление"
                    : "Temporary sequence · auto-delete"}
                  <select name="ttlMinutes" defaultValue="">
                    <option value="">
                      {editing?.expiresAt
                        ? (ru() ? "Сохранить срок" : "Keep deadline") +
                          " · " +
                          new Date(editing.expiresAt).toLocaleString(
                            ru() ? "ru" : "en",
                          )
                        : ru()
                          ? "Постоянный"
                          : "Permanent"}
                    </option>
                    {editing?.expiresAt && (
                      <option value="0">
                        {ru() ? "Сделать постоянным" : "Make permanent"}
                      </option>
                    )}
                    {[15, 60, 360, 1440, 10080, 43200].map((n, i) => (
                      <option key={n} value={n}>
                        {
                          (ru()
                            ? [
                                "15 минут",
                                "1 час",
                                "6 часов",
                                "24 часа",
                                "7 дней",
                                "30 дней",
                              ]
                            : [
                                "15 minutes",
                                "1 hour",
                                "6 hours",
                                "24 hours",
                                "7 days",
                                "30 days",
                              ])[i]
                        }
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  {ru()
                    ? "Новый срок отсчитывается с сохранения. Начатый сценарий удалится после завершения."
                    : "Lifetime starts when saved. A running sequence is deleted after completion."}
                </small>
                <label>
                  {" "}
                  {t("Manual steps, one per line")}{" "}
                  <textarea
                    defaultValue={editing?.steps.join("\n")}
                    name="steps"
                    required
                    rows={5}
                    maxLength={900}
                  />
                </label>
              </>
            )}
            {modal === "Log work" &&
              input(
                "What did you change?",
                "note",
                "Do not include credentials",
                "text",
                500,
              )}
            {modal === "Delete service" && (
              <p>
                {" "}
                {t("Remove")} {selected?.name}
                {t(", including its history, keys and sequences?")}{" "}
              </p>
            )}
            {modal === "Remove examples" && (
              <p>
                {" "}
                {t(
                  "Delete example rows and their notes? Your live services will stay.",
                )}{" "}
              </p>
            )}
            {modal.startsWith("Remove checklist") && (
              <p>{t("Delete this checklist?")}</p>
            )}
            {modal === "Connector settings" ? (
              <>
                <p>
                  {" "}
                  {t(
                    "Replacing or revoking the key immediately disconnects the previous probe for",
                  )}{" "}
                  {selected?.name}.
                </p>
                <button type="button" onClick={() => action("writer", { id })}>
                  {" "}
                  {t("Replace key")}{" "}
                </button>
                <button
                  type="button"
                  onClick={() => action("revoke-writer", { id })}
                >
                  {" "}
                  {t("Revoke")}{" "}
                </button>
              </>
            ) : modal === "Stanley Assist" && selected ? (
              <>
                <pre>{summary(selected)}</pre>
                <small>
                  {" "}
                  {t(
                    "Check this summary first. Your receiving app may use a hosted AI provider.",
                  )}{" "}
                </small>
                <button
                  className="primary"
                  type="button"
                  onClick={() =>
                    task(async () => {
                      await share(summary(selected));
                      close();
                      say(
                        mobile
                          ? t("Choose Stanley Assist")
                          : t("Summary copied"),
                      );
                    })
                  }
                >
                  {mobile ? t("Share via device") : t("Copy summary")}
                </button>
              </>
            ) : key ? (
              <>
                <p>{t("Shown once. Keep this key private.")}</p>
                <textarea
                  rows={4}
                  value={key}
                  aria-label={ru()?"Ключ доступа":"Access key"}
                  readOnly
                  onFocus={(e) => e.target.select()}
                />
              </>
            ) : (
              <button className="primary" disabled={busy}>
                {modal === "Connect server"
                  ? t("Connect")
                  : modal === "Add service"
                    ? t("Create service")
                    : modal === "New sequence"
                      ? t("Save sequence")
                      : modal === "Log work"
                        ? t("Save note")
                        : t("Confirm")}
              </button>
            )}
          </form>
        )}
      </dialog>
    </>
  );
}
function App() {
  useLanguage();
  const [ended, setEnded] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    function expire() {
      setEnded(true);
    }
    window.addEventListener("community-session-ended", expire);
    return () => window.removeEventListener("community-session-ended", expire);
  }, []);
  if (!ended) return <><Workspace /><UpdateNotice ru={ru()} /></>;
  return (
    <main style={{ marginInline: "auto", maxWidth: 560 }}>
      <section className="panel">
        <LockKeyhole />
        <h1>{t("Session ended")}</h1>
        <p>
          {" "}
          {t(
            "The server no longer accepts this device key. Create a new key in web Settings to reconnect.",
          )}{" "}
        </p>
        <button
          className="primary"
          onClick={async () => {
            try {
              await api("disconnect");
              setProblem("");
              setEnded(false);
            } catch {
              setProblem("Close and reopen Community to disconnect.");
            }
          }}
        >
          {" "}
          {t("Return to local workspace")}{" "}
        </button>
        {problem && <p role="alert">{problem}</p>}
      </section>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
