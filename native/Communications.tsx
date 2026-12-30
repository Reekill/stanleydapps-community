import { useState, useRef, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  isPermissionGranted,
  requestPermission,
} from "@tauri-apps/plugin-notification";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import {
  ContactRound,
  MessagesSquare,
  Mail,
  Phone,
  MessageSquare,
  PhoneOff,
  Mic,
  MicOff,
  Settings,
  Menu,
  UserRound,
  Delete,
  PhoneMissed,
  PhoneOutgoing,
  MonitorSmartphone,
  Search,
  Users,
  History,
  Inbox,
  FilePenLine,
  ShieldAlert,
  MailOpen,
  Download,
  Forward,
  Undo2,
  X,
  ChevronLeft,
  ChevronRight,
  Star,
  Reply,
  Archive,
  Trash2,
  Paperclip,
  RefreshCw,
  PenLine,
  Bell,
  PhoneIncoming,
  Send,
  ArrowLeft,
} from "lucide-react";
import { Voice, encode, decode } from "./voice";
import "./comm.css";

type Obj = Record<string, any>;
type Local = (ru: string, en: string) => string;
type Api = (op: string, body?: Obj) => Promise<any>;
const uid = () => crypto.randomUUID();
const date = (stamp: number) =>
  new Date(stamp).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const emptyMail = { rows: [], boxes: [], counts: [] },
  emptyPhone = {
    history: [],
    messages: [],
    contacts: [],
    projects: [],
    lines: {},
  };
const api = (id: string, op: string, body: Obj = {}, events?: Channel<Obj>) =>
  invoke<any>("communications", { id, op, body, events });
function issue(e: any, l: Local) {
  switch (String(e)) {
    case "startup":
      return l(
        "Не удалось сохранить настройки автозапуска.",
        "Could not save startup preferences.",
      );
    case "browser":
      return l("Не удалось открыть браузер.", "Could not open your browser.");
    case "gateway":
      return l(
        "Сервер связи не подтвердил Web Push. Проверьте его версию и настройку VAPID.",
        "Web Push unavailable. Check the gateway version and VAPID configuration.",
      );
    case "remember":
      return l(
        "Для фонового приёма войдите с отметкой «Запомнить меня».",
        "Sign in with Remember me to receive in the background.",
      );
    case "standby":
      return l(
        "Проверьте разрешение на уведомления и повторите подключение.",
        "Allow system notifications and reconnect.",
      );
    case "denied":
      return l(
        "Нет доступа. Проверьте права владельца или токен.",
        "Access denied. Check owner access or token.",
      );
    case "conflict":
      return l(
        "Черновик изменён или письмо уже отправлено. Обновите список.",
        "Draft changed or already sent. Refresh your mailbox.",
      );
    case "forward":
      return l(
        "Не удалось получить вложение. Письмо не передано. Повторите попытку или уберите файл.",
        "Could not load an attachment. Nothing was submitted. Retry or remove the file.",
      );
    case "size":
    case "file":
      return l(
        "До 15 вложений общим размером 12 МБ.",
        "Up to 15 attachments and 12 MB total.",
      );
    case "paircode":
      return l(
        "Код не подошёл или истёк. Запросите новый код подключения.",
        "Invalid or expired code. Request a new pairing code.",
      );
    case "token":
    case "origin":
      return l(
        "Укажите HTTPS-адрес сервера и токен подключения.",
        "Enter an HTTPS server origin and access token.",
      );
    case "limit":
      return l("Исчерпан лимит сервиса.", "Service limit reached.");
    case "missing":
      return l(
        "Раздел или сообщение не найдено.",
        "Service or message unavailable.",
      );
    default:
      return l(
        "Не удалось выполнить действие. Проверьте соединение.",
        "Request failed. Check the connection.",
      );
  }
}
function Pages({
  offset,
  more,
  go,
  l,
}: {
  offset: number;
  more: boolean;
  go: (n: number) => void;
  l: Local;
}) {
  return offset || more ? (
    <div className="cm-row">
      <button
        disabled={!offset}
        onClick={() => go(offset - 50)}
        aria-label={l("Назад", "Previous")}
      >
        <ChevronLeft />
      </button>
      {offset / 50 + 1}
      <button
        disabled={!more}
        onClick={() => go(offset + 50)}
        aria-label={l("Дальше", "Next")}
      >
        <ChevronRight />
      </button>
    </div>
  ) : null;
}
function Dialog({
  children,
  close,
  caption,
}: {
  children: ReactNode;
  close: () => void;
  caption: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return createPortal(
    <dialog
      className="cm"
      aria-label={caption}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {children}
    </dialog>,
    document.body,
  );
}
export function Communications({
  ru,
  account = false,
  owner = "",
}: {
  ru: boolean;
  account?: boolean;
  owner?: string;
}) {
  const l: Local = (r, e) => (ru ? r : e);
  const [open, show] = useState(false),
    [page, tab] = useState(0);
  const [session, setSession] = useState(""),
    sid = useRef(""),
    voice = useRef(new Voice());
  const [connection, setConnection] = useState(false),
    [peers, setPeers] = useState<Obj[]>([]);
  const [alerts, setAlerts] = useState(false),
    [connecting, start] = useState(false);
  const [mail, mailbox] = useState<Obj>(emptyMail),
    [failed, mailError] = useState(""),
    [incoming, bell] = useState(0);
  const [phone, phonebook] = useState<Obj>(emptyPhone),
    [phoneError, noLine] = useState("");
  const [project, choose] = useState(""),
    [offset, move] = useState(0),
    [smsOffset, moveSms] = useState(0),
    [kind, filter] = useState("");
  const [call, display] = useState<Obj | null>(null),
    live = useRef<Obj | null>(null),
    [muted, mute] = useState(false);
  const [fetching, fetchPhone] = useState(false);
  const [busy, wait] = useState(false),
    [notice, say] = useState(""),
    [refresh, revise] = useState(0);
  const [number, digits] = useState(""),
    [sms, reply] = useState<Obj | null>(null),
    [draft, edit] = useState<Obj | null>(null);
  const [compose, writing] = useState(false),
    [timer, time] = useState(0);
  const background = useRef(false);
  const [boot, booting] = useState(false);
  const [paired, pair] = useState<boolean | null>(null);
  const [waiting, waitingForBrowser] = useState(false);
  const [processing, working] = useState(false);
  async function cloud(
    op: "pushPair" | "pushStatus" | "pushRemove",
    quiet = false,
  ) {
    const id = sid.current;
    if (!id || processing) return false;
    working(true);
    try {
      const data = await api(id, op);
      if (id !== sid.current) return false;
      if (op === "pushPair") {
        waitingForBrowser(true);
        return;
      }
      pair(!!data?.paired);
      if (data?.paired || op === "pushRemove") waitingForBrowser(false);
      return true;
    } catch (e) {
      if (!quiet && id === sid.current) say(issue(e, l));
      return false;
    } finally {
      working(false);
    }
  }
  const [standby, receive] = useState(false);
  const [pairedDevice, rememberPair] = useState(false);
  const [pending, recover] = useState(false);
  const [checking, check] = useState(false);
  const [report, result] = useState("");
  async function diagnose() {
    check(true);
    result("");
    try {
      const { mail: m, phone: p } = await api("", "diagnose");
      result(
        [
          l("Ящики", "Mailboxes") + " · " + (m?.ok ? m.enabled : "—"),
          l("Линии", "Lines") + " · " + (p?.ok ? p.distinctLines : "—"),
          l("Проекты", "Projects") +
            " · " +
            (p?.ok ? p.connectedProjects : "—"),
          l("Голос", "Voice") +
            " · " +
            (p?.live ? l("доступен", "available") : l("нет связи", "offline")),
          "SMS · " + (p?.sms ? l("вкл.", "on") : l("выкл.", "off")),
        ].join("  /  "),
      );
    } catch (e) {
      result(issue(e, l));
    } finally {
      check(false);
    }
  }
  const diagnostic = (customServer: boolean) =>
    account &&
    !customServer && (
      <>
        <button
          type="button"
          disabled={checking || connecting}
          onClick={diagnose}
        >
          {checking
            ? l("Проверяем…", "Checking…")
            : l("Проверить подключение", "Check connection")}
        </button>
        {report && <small role="status">{report}</small>}
      </>
    );
  const [own, custom] = useState(!account);
  const [endpoint, setEndpoint] = useState("");
  const read = useRef(0),
    initial = useRef(true),
    dialTimeout = useRef(0),
    lastSMS = useRef("");
  const apiCall: Api = (op, b) => api(sid.current, op, b);
  const name = l("Связь", "Communications");
  const fromMenu = useRef(false);
  useEffect(() => {
    const launch = () => {
      fromMenu.current = true;
      tab(1);
      show(true);
      bell(0);
    };
    window.addEventListener("open-phone", launch);
    return () => window.removeEventListener("open-phone", launch);
  }, []);
  const labels = [
    l("Почта", "Mail"),
    l("Телефон", "Phone"),
    "SMS",
    l("Настройки", "Settings"),
  ];
  useEffect(() => {
    if (!standby || !session || page !== 3 || !open) return;
    const check = () => void cloud("pushStatus", true);
    check();
    window.addEventListener("focus", check);
    const timer = waiting ? window.setInterval(check, 5000) : 0;
    const expire = waiting
      ? window.setTimeout(() => waitingForBrowser(false), 125000)
      : 0;
    return () => {
      window.removeEventListener("focus", check);
      clearTimeout(expire);
      clearInterval(timer);
    };
  }, [standby, session, page, open, waiting]);
  useEffect(() => {
    if (!notice || !open) return;
    const dismiss = window.setTimeout(() => say(""), 8500);
    return () => window.clearTimeout(dismiss);
  }, [notice, open]);
  function updateCall(next: Obj | null) {
    live.current = next;
    display(next);
    if (!next) {
      window.clearTimeout(dialTimeout.current);
      voice.current.stop();
      mute(false);
      wait(false);
    }
  }
  function close() {
    show(false);
  }
  function stop() {
    booting(false);
    pair(null);
    waitingForBrowser(false);
    background.current = false;
    receive(false);
    recover(false);
    result("");
    if (account) localStorage.removeItem("communicationsAuto");
    const old = sid.current;
    sid.current = "";
    if (old) void api(old, "close", { forget: true }).catch(() => {});
    updateCall(null);
    setSession("");
    setPeers([]);
    setConnection(false);
    mailbox(emptyMail);
    phonebook(emptyPhone);
    edit(null);
    reply(null);
    digits("");
    choose("");
    move(0);
    moveSms(0);
    filter("");
    mailError("");
    noLine("");
    say("");
    bell(0);
    lastSMS.current = "";
    initial.current = true;
  }
  useEffect(
    () => () => {
      const id = sid.current;
      sid.current = "";
      if (id && !background.current) void api(id, "close").catch(() => {});
      voice.current.stop();
      window.clearTimeout(dialTimeout.current);
    },
    [],
  );
  useEffect(() => {
    if (call?.type !== "active") return;
    const t = window.setInterval(
      () => time(Math.floor((Date.now() - call.started) / 1000)),
      1000,
    );
    return () => clearInterval(t);
  }, [call]);
  const board = useRef({ project, offset, smsOffset, kind });
  board.current = { project, offset, smsOffset, kind };
  async function reload() {
    const k = ++read.current,
      id = sid.current;
    if (!id) return;
    fetchPhone(true);
    try {
      const v = await api(id, "state", board.current);
      if (k !== read.current || sid.current !== id) return;
      if (
        !Array.isArray(v.projects) ||
        !Array.isArray(v.history) ||
        !Array.isArray(v.messages)
      )
        throw Error();
      phonebook(v);
      noLine("");
      if (!board.current.project && v.projects.length)
        choose(v.projects.find((p: string) => v.lines[p]) || v.projects[0]);
      const recent = v.messages[0];
      if (
        recent &&
        lastSMS.current &&
        lastSMS.current !== recent.id &&
        recent.dir === "in" &&
        !board.current.smsOffset
      )
        bell((n) => n + 1);
      lastSMS.current = recent?.id || "-";
    } catch (e) {
      if (sid.current === id && read.current === k) noLine(issue(e, l));
    } finally {
      if (k === read.current) fetchPhone(false);
    }
  }
  useEffect(() => {
    if (session) void reload();
  }, [session, project, offset, smsOffset, kind]);
  useEffect(() => {
    let valid = true;
    void (async () => {
      const saved = await api("", "standby").catch(() => null);
      if (!valid || sid.current) return;
      if (saved?.running) {
        custom(!saved.account);
        const f = new FormData();
        if (!saved.manual) f.set("standby", "1");
        else if (saved.alerts) f.set("alerts", "1");
        return connect(f, true, saved);
      }
      if (!account || !owner) return;
      const pref = localStorage.getItem("communicationsAuto");
      if (!pref) return;
      void crypto.subtle
        .digest("SHA-256", new TextEncoder().encode(owner))
        .then((buf) => {
          if (valid && !sid.current && pref === encode(new Uint8Array(buf))) {
            const f = new FormData();
            f.set("auto", "1");
            f.set("alerts", "1");
            void connect(f, true);
          }
        })
        .catch(() => {});
    })();
    return () => {
      valid = false;
    };
  }, [account, owner]);
  async function connect(form: FormData, resuming = false, saved?: Obj) {
    if (connecting) return;
    start(true);
    say("");
    const previous = sid.current;
    const wasBackground = background.current;
    const id = uid();
    try {
      const autorun = saved ? !!saved.boot : form.has("boot");
      const bg = autorun || form.has("standby");
      let device = "";
      if (bg) {
        device = localStorage.getItem("wakeDevice") || uid();
        localStorage.setItem("wakeDevice", device);
      }
      const notify = bg || form.has("alerts");
      let ok = false;
      if (notify) {
        try {
          ok =
            (await isPermissionGranted()) ||
            (!resuming && (await requestPermission()) === "granted");
        } catch {}
      }
      if (bg && !ok) throw "standby";
      setAlerts(ok);
      if (notify && !ok)
        say(
          l(
            "Системные уведомления выключены. Подсказки в приложении работают.",
            "System notifications are off. In-app alerts remain available.",
          ),
        );
      if (!resuming) void voice.current.prepare().catch(() => {});
      const event = new Channel<Obj>();
      event.onmessage = (v) => {
        if (sid.current !== id) return;
        const c = live.current;
        switch (v.type) {
          case "stopped":
            stop();
            return;
          case "mailRefresh":
            revise((x) => x + 1);
            bell((x) => x + 1);
            return;
          case "pcm":
            voice.current.play(v.data);
            break;
          case "peers":
            setConnection(true);
            setPeers(v.peers || []);
            if (initial.current) {
              initial.current = false;
              void reload();
            }
            break;
          case "changed":
            void reload();
            break;
          case "offline":
            setConnection(false);
            setPeers([]);
            initial.current = true;
            if (c) updateCall(null);
            break;
          case "mailError":
            mailError(issue(v.reason, l));
            break;
          case "mail":
            mailError("");
            mailbox(v.data);
            revise((x) => x + 1);
            bell((x) => x + v.count);
            break;
          case "incoming":
            voice.current.ringStart();
            show(true);
            say("");
            updateCall(v);
            break;
          case "ringing":
            window.clearTimeout(dialTimeout.current);
            if (c?.type === "canceling") {
              updateCall(null);
              void api(id, "signal", { type: "hangup", id: v.id }).catch(() => {
                if (sid.current === id) stop();
              });
            } else updateCall(v);
            break;
          case "connecting":
            if (c?.id === v.id) updateCall({ ...c, type: v.type });
            break;
          case "active":
            if (c?.id === v.id) {
              voice.current.active = true;
              voice.current.ringStop();
              time(0);
              updateCall({ ...c, type: v.type, started: Date.now() });
            }
            break;
          case "ended":
            if (c?.id === v.id) {
              updateCall(null);
              say(
                v.result === "failed"
                  ? l("Вызов не прошёл", "Call failed")
                  : l("Вызов завершён", "Call ended"),
              );
              void reload();
            }
            break;
          case "error":
            updateCall(null);
            say(
              l(
                "Номер недоступен или вызов запрещён.",
                "Call unavailable or restricted.",
              ),
            );
            break;
        }
      };
      background.current = bg;
      sid.current = id;
      await api(
        id,
        "open",
        {
          account: saved ? !!saved.account : !own,
          standby: bg,
          boot: autorun,
          device,
          restore: !!saved,
          origin: String(form.get("origin") || "").trim(),
          token: String(form.get("token") || "").trim(),
          alerts: ok,
          ru,
        },
        event,
      );
      if (sid.current === id) {
        rememberPair(!!saved?.manual || /^\d{10}$/.test(String(form.get("token") || "").trim()));
        booting(autorun);
        receive(bg);
        recover(false);
        setSession(id);
        tab(fromMenu.current ? 1 : 0);
        fromMenu.current = false;
        if (!resuming && account && !own && owner && ok && form.has("auto")) {
          const hash = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(owner),
          );
          if (sid.current === id)
            localStorage.setItem(
              "communicationsAuto",
              encode(new Uint8Array(hash)),
            );
        }
      } else void api(id, "close").catch(() => {});
    } catch (e) {
      sid.current = previous;
      background.current = wasBackground;
      if (saved && !previous) recover(true);
      if (!previous) voice.current.stop();
      say(issue(e, l));
    } finally {
      start(false);
    }
  }
  async function dial(target = "", outside = "", answer = false) {
    if (busy || !connection || (!answer && live.current)) return;
    if (
      outside &&
      !confirm(
        l("Позвонить на ", "Call ") +
          outside +
          l("? Возможна плата оператора.", "? Carrier charges may apply."),
      )
    )
      return;
    const before = live.current,
      id = sid.current;
    wait(true);
    say("");
    try {
      if (
        !(await voice.current.capture((data) => {
          void api(id, "signal", { type: "pcm", data }).catch(() => {});
        }))
      )
        return;
      if (before !== live.current || id !== sid.current) {
        voice.current.stop();
        return;
      }
      voice.current.ringStop();
      if (!answer) {
        updateCall({
          type: "calling",
          remote: outside || peers.find((p) => p.id === target)?.name,
          project,
        });
        dialTimeout.current = window.setTimeout(() => {
          if (
            live.current?.type === "calling" ||
            live.current?.type === "canceling"
          ) {
            stop();
            say(
              l(
                "Нет ответа сервера. Подключитесь снова.",
                "Server timeout. Reconnect.",
              ),
            );
          }
        }, 15000);
      }
      await apiCall(
        "signal",
        answer
          ? { type: "answer", id: before?.id }
          : {
              type: "dial",
              project,
              target,
              number: outside,
              confirm: !!outside,
            },
      );
    } catch (e) {
      voice.current.stop();
      if (!answer) updateCall(null);
      say(
        l(
          "Проверьте микрофон, разрешение и подключение.",
          "Check microphone permission and connection.",
        ),
      );
    } finally {
      wait(false);
    }
  }
  async function hang() {
    const c = live.current;
    if (!c?.id) {
      if (c?.type === "calling") {
        voice.current.stop();
        updateCall({ ...c, type: "canceling" });
      }
      return;
    }
    updateCall(null);
    try {
      await apiCall("signal", { type: "hangup", id: c.id });
    } catch {
      stop();
    }
  }
  function change(next: number) {
    if (next !== page && !compose) {
      tab(next);
      say("");
    }
  }

  const online = !!session;
  const linePicker = (
    <div className="cm-line">
      <div className="cm-grow">
        <h2>
          {page === 1 ? l("Телефон", "Phone") : l("Сообщения", "Messages")}
        </h2>
        {phone.lines?.[project] && <small>{phone.lines[project]}</small>}
      </div>
      <label>
        <select
          aria-label={l("Проект", "Project")}
          value={project}
          disabled={busy || !!call}
          onChange={(e) => {
            if (
              sms?.body?.trim() &&
              !confirm(l("Удалить набранный ответ?", "Discard this reply?"))
            )
              return;
            read.current++;
            choose(e.target.value);
            move(0);
            moveSms(0);
            reply(null);
            digits("");
            lastSMS.current = "";
            phonebook({ ...phone, history: [], messages: [], more: false });
          }}
        >
          {phone.projects.map((p: string) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </label>
      <button
        className="cm-plain"
        aria-label={l("Обновить", "Refresh")}
        onClick={reload}
      >
        <RefreshCw />
      </button>
    </div>
  );
  const launcher = (
    <button
      type="button"
      className={"cm-launch" + (call ? " talking" : "")}
      aria-label={name}
      title={l("Почта, телефон и SMS", "Mail, phone and SMS")}
      onClick={() => {
        show(true);
        bell(0);
        if (session) void voice.current.prepare().catch(() => {});
      }}
    >
      <Phone />
      <span className="cm-label">{name}</span>
      {!!(incoming || call) && <b>{call ? "•" : incoming}</b>}
    </button>
  );
  if (!open) return launcher;
  const nameOfCall =
    call &&
    (phone.contacts?.find(
      (c: Obj) =>
        c.number === call.remote && (!c.project || c.project === call.project),
    )?.name ||
      call.remote ||
      l("Неизвестный номер", "Unknown caller"));
  const unread =
    mail.counts?.find((x: Obj) => x.folder === "inbox")?.unread || 0;
  const back = () => {
    if (call) {
      close();
      return;
    }
    const btn = Array.from(
      document.querySelectorAll<HTMLButtonElement>("dialog.cm[open] .cm-back"),
    ).find((b) => b.getClientRects().length);
    if (btn) btn.click();
    else close();
  };
  return (
    <>
      {launcher}
      <Dialog caption={name} close={back}>
        <div
          className={
            "cm-shell" + (online ? " linked" : "") + (call ? " on-call" : "")
          }
        >
          <header className="cm-head">
            <div className="cm-brand">
              <MessagesSquare />
              <strong>{name}</strong>
            </div>
            {online && (
              <div role="navigation" className="cm-tabs" aria-label={name}>
                {[Mail, Phone, MessageSquare, Settings].map((Icon, i) => (
                  <button
                    key={i}
                    aria-pressed={page === i}
                    disabled={compose || (busy && !!sms)}
                    onClick={() => change(i)}
                  >
                    <span>
                      <Icon />
                      {((i === 0 && unread > 0) ||
                        (i === 1 && phone.unread > 0)) && (
                        <b>{Math.min(99, i ? phone.unread : unread)}</b>
                      )}
                    </span>
                    {labels[i]}
                  </button>
                ))}
              </div>
            )}
            {online && (
              <small className={connection ? "cm-ok" : "cm-off"}>
                {connection
                  ? l("На связи", "Online")
                  : l("Линия вне сети", "Line offline")}
              </small>
            )}
            <button
              className="cm-icon cm-plain"
              aria-label={l("Свернуть", "Minimize")}
              onClick={close}
            >
              <X />
            </button>
          </header>
          {call && (
            <div className="cm-call" role="alert">
              <div className="cm-call-id">
                <span className="cm-call-kind">
                  {call.type === "incoming" ? <PhoneIncoming /> : <Phone />}
                  {call.type === "incoming"
                    ? l("Входящий звонок", "Incoming call")
                    : call.type === "active"
                      ? l("Разговор", "In call")
                      : call.type === "connecting"
                        ? l("Соединение…", "Connecting…")
                        : call.type === "canceling"
                          ? l("Завершение…", "Ending…")
                          : l("Исходящий вызов", "Calling")}
                </span>
                <Avatar large name={nameOfCall} />
                <h2>{nameOfCall}</h2>
                {call.remote && call.remote !== nameOfCall && (
                  <p>{call.remote}</p>
                )}
                <p>{call.project}</p>
                {call.type === "active" && (
                  <time>
                    {String(Math.floor(timer / 60)).padStart(2, "0")}:
                    {String(timer % 60).padStart(2, "0")}
                  </time>
                )}
              </div>
              <div className="cm-call-controls">
                {call.type === "active" && (
                  <button
                    aria-pressed={muted}
                    aria-label={l("Микрофон", "Microphone")}
                    onClick={() => {
                      voice.current.mute(!muted);
                      mute(!muted);
                    }}
                  >
                    <span>{muted ? <MicOff /> : <Mic />}</span>
                    {muted
                      ? l("Включить звук", "Unmute")
                      : l("Без звука", "Mute")}
                  </button>
                )}
                <button
                  className="cm-hang"
                  disabled={call.type === "canceling"}
                  onClick={hang}
                >
                  <span>
                    <PhoneOff />
                  </span>
                  {call.type === "incoming"
                    ? l("Отклонить", "Decline")
                    : l("Завершить", "Hang up")}
                </button>
                {call.type === "incoming" && (
                  <button
                    className="cm-main"
                    disabled={busy}
                    onClick={() => dial("", "", true)}
                  >
                    <span>
                      <Phone />
                    </span>
                    {l("Ответить", "Answer")}
                  </button>
                )}
              </div>
            </div>
          )}
          {notice && (
            <button className="cm-status" role="status" onClick={() => say("")}>
              {notice}
              <X />
            </button>
          )}
          <section
            hidden={!!call}
            className={
              "cm-body " +
              (!online || page === 3 ? "cm-scroll cm-settings" : "cm-work")
            }
          >
            {!online ? (
              <form
                className="cm-connect"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!pending) void connect(new FormData(e.currentTarget));
                }}
              >
                <div className="cm-mark">
                  <Phone />
                  <Mail />
                  <MessageSquare />
                </div>
                <h2>{l("Почта, телефон и SMS", "Mail, phone and SMS")}</h2>
                <p>
                  {l(
                    "Принимайте вызовы и читайте письма, пока клиент подключён. Микрофон понадобится только при звонке.",
                    "Receive calls and mail while connected. The microphone is used only during calls.",
                  )}
                </p>
                {account && (
                  <select
                    aria-label={l("Источник", "Source")}
                    value={own ? "custom" : "account"}
                    onChange={(e) => {
                      result("");
                      custom(e.target.value === "custom");
                    }}
                  >
                    <option value="account">
                      {l(
                        "Мой аккаунт · доступ владельца",
                        "My account · owner access",
                      )}
                    </option>
                    <option value="custom">
                      {l("Свой сервер", "Custom server")}
                    </option>
                  </select>
                )}
                {own && (
                  <>
                    <label>
                      {l("Адрес сервера связи", "Communications server")}
                      <input
                        type="text"
                        name="origin"
                        value={endpoint}
                        onChange={(e) => setEndpoint(e.currentTarget.value)}
                        autoCapitalize="none"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        maxLength={256}
                        required
                        placeholder="https://…"
                      />
                    </label>
                    <label>
                      {l("Код или токен устройства", "Device code or token")}
                      <input
                        type="password"
                        autoComplete="off"
                        name="token"
                        minLength={10}
                        maxLength={512}
                        required
                      />
                    </label>
                    <small>
                      {l(
                        "Введите одноразовый код за 3 минуты или токен своего сервера. Привязка по коду сохранится до отключения устройства или истечения доступа.",
                        "Enter the 10-digit code within 3 minutes or use your server token. Pairing is remembered until disconnected or expired.",
                      )}
                    </small>
                  </>
                )}
                {diagnostic(own)}
                {pending && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api("", "cancelStandby");
                        stop();
                      } catch (e) {
                        say(issue(e, l));
                      }
                    }}
                  >
                    {l("Отключить фоновый приём", "Stop background reception")}
                  </button>
                )}
                {!pending && /Android|Windows/i.test(navigator.userAgent) && (
                  <>
                    <label className="cm-check">
                      <input name="standby" type="checkbox" />
                      {l(
                        "Принимать при закрытом окне",
                        "Receive when the window is closed",
                      )}
                    </label>
                    <label className="cm-check">
                      <input
                        name="boot"
                        type="checkbox"
                        onChange={(e) => {
                          const f = e.target.form?.elements.namedItem(
                            "standby",
                          ) as HTMLInputElement;
                          if (f) {
                            if (e.target.checked) f.checked = true;
                            f.disabled = e.target.checked;
                          }
                        }}
                      />
                      {/Android/i.test(navigator.userAgent)
                        ? l(
                            "Возобновлять после перезагрузки",
                            "Resume after reboot",
                          )
                        : l(
                            "Возобновлять при входе в Windows",
                            "Resume at Windows sign-in",
                          )}
                    </label>
                    <small>
                      {/Android/i.test(navigator.userAgent)
                        ? l(
                            "Включает уведомления. Служба хранит ключ подключения в зашифрованном виде до отключения. Остановить её можно из уведомления.",
                            "Enables alerts. The service stores encrypted credentials until disconnected. Stop it from the notification.",
                          )
                        : l(
                            "Автозапуск включает фоновый приём и сохраняет подключение в диспетчере учётных данных Windows.",
                            "Auto-start enables background alerts and saves the connection in Windows Credential Manager.",
                          )}
                    </small>
                  </>
                )}
                <label className="cm-check">
                  <input name="alerts" type="checkbox" defaultChecked />
                  <Bell />
                  {l("Уведомлять о письмах и звонках", "Mail and call alerts")}
                </label>
                {account && !own && owner && (
                  <label className="cm-check">
                    <input name="auto" type="checkbox" />
                    {l(
                      "Включать связь и уведомления после входа",
                      "Connect and notify after sign-in",
                    )}
                  </label>
                )}
                <button className="cm-main" disabled={connecting}>
                  {connecting
                    ? l("Подключение…", "Connecting…")
                    : l("Подключить", "Connect")}
                </button>
              </form>
            ) : page === 3 ? (
              <div className="cm-stack cm-profile">
                <h2>
                  {own
                    ? l("Свой сервер", "Custom server")
                    : l("Мой аккаунт", "My account")}
                </h2>
                <p>
                  {l("Уведомления", "Notifications")} ·{" "}
                  {alerts ? l("включены", "on") : l("выключены", "off")}
                </p>
                <p>
                  {standby
                    ? l(
                        "Фоновый приём включён. Почта проверяется каждые 45 секунд.",
                        "Background reception is on. Mail is checked every 45 seconds.",
                      )
                    : l(
                        "Проверка почты каждые 45 секунд. Оставьте приложение запущенным для приёма вызовов.",
                        "Mail is checked every 45 seconds. Keep the app running to receive calls.",
                      )}
                </p>
                {diagnostic(own)}
                {!standby && pairedDevice && own && /Android|Windows/i.test(navigator.userAgent) && (
                  <button type="button" disabled={connecting} onClick={() => {
                    const form = new FormData();
                    form.set("standby","1");
                    void connect(form, false, { account:false, boot:true, manual:true });
                  }}>
                    <Bell /> {l("Принимать в фоне и после перезагрузки", "Receive in background and after restart")}
                  </button>
                )}
                {standby && (
                  <section className="cm-wake">
                    <strong>
                      <Bell size={17} />{" "}
                      {l("Облачные уведомления", "Cloud notifications")}
                    </strong>
                    <small>
                      {boot
                        ? l("Автозапуск включён.", "Auto-start is on.")
                        : l("Автозапуск выключен.", "Auto-start is off.")}{" "}
                      {l(
                        "При закрытом клиенте оповещения доставит браузер. Текст писем и номера не передаются.",
                        "Your browser can receive alerts when disconnected. No message text or phone numbers are shared.",
                      )}
                    </small>
                    <small role="status">
                      {paired
                        ? l("Браузер подключён", "Browser connected")
                        : waiting
                          ? l(
                              "Разрешите уведомления в браузере в течение двух минут.",
                              "Allow notifications in your browser within two minutes.",
                            )
                          : paired === false
                            ? l("Не подключено", "Not linked")
                            : l(
                                "Подключение через Web Push",
                                "Connect via Web Push",
                              )}
                    </small>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() =>
                        void cloud(paired ? "pushRemove" : "pushPair")
                      }
                    >
                      {paired
                        ? l("Отвязать браузер", "Unlink browser")
                        : l("Подключить браузер", "Link browser")}
                    </button>
                    {waiting && (
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => void cloud("pushStatus")}
                      >
                        {l("Проверить статус", "Refresh status")}
                      </button>
                    )}
                  </section>
                )}
                <button
                  disabled={!!call || processing}
                  onClick={async () => {
                    if (
                      (paired || waiting) &&
                      !(await cloud("pushRemove")) &&
                      !confirm(
                        l(
                          "Сервер не подтвердил отключение. Остановить локально? Если уведомления останутся, отключите их в браузере.",
                          "Unable to unlink. Stop locally? You may need to disable notifications in the browser.",
                        ),
                      )
                    )
                      return;
                    stop();
                  }}
                >
                  {l("Отключиться", "Disconnect")}
                </button>
              </div>
            ) : page === 0 ? (
              <Mailbox
                {...{
                  mail,
                  mailbox,
                  failed,
                  refresh,
                  l,
                  draft,
                  edit,
                  apiCall,
                  say,
                  compose,
                  writing,
                }}
              />
            ) : (
              <section
                className={
                  "cm-track cm-service " +
                  (page === 2 && sms ? "cm-thread-open" : "")
                }
              >
                {linePicker}
                <div className="cm-pulse">
                  {fetching && (
                    <progress aria-label={l("Загрузка", "Loading")} />
                  )}
                </div>
                {phoneError && (
                  <p className="cm-explain" role="alert">
                    {phoneError}
                  </p>
                )}
                {page === 1 ? (
                  <PhoneView
                    {...{
                      phone,
                      l,
                      peers,
                      number,
                      digits,
                      project,
                      connection,
                      dial,
                      kind,
                      filter,
                      offset,
                      move,
                      apiCall,
                      say,
                    }}
                    locked={busy || !!call}
                  />
                ) : (
                  <Conversations
                    key={project}
                    {...{
                      l,
                      phone,
                      project,
                      sms,
                      reply,
                      busy,
                      wait,
                      say,
                      apiCall,
                      reload,
                    }}
                    chooseNumber={(n) => {
                      digits(n);
                      change(1);
                    }}
                  />
                )}
              </section>
            )}
          </section>
        </div>
      </Dialog>
    </>
  );
}

const cleanNumber = (v: string) =>
  v
    .replace(/[^\d+]/g, "")
    .replace(/(?!^)\+/g, "")
    .slice(0, 16);
const validNumber = (v: string) => /^\+[1-9]\d{6,14}$/.test(v);
const hour = (t: number) =>
  new Date(t).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const day = (t: number, l: Local, brief = false) => {
  const d = new Date(t),
    today = new Date(),
    y = new Date();
  y.setDate(today.getDate() - 1);
  return d.toDateString() === today.toDateString()
    ? brief
      ? hour(t)
      : l("Сегодня", "Today")
    : d.toDateString() === y.toDateString()
      ? l("Вчера", "Yesterday")
      : d.toLocaleDateString(l("ru-RU", "en-GB"), {
          day: "numeric",
          month: "short",
          ...(d.getFullYear() !== today.getFullYear()
            ? { year: "numeric" }
            : {}),
        });
};
function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const chars = String(name || "?")
    .split("@")[0]
    .split(/[ ._-]+/)
    .filter(Boolean);
  const palette = [
    "#69d9cb",
    "#acb2ff",
    "#ffb787",
    "#79c7ff",
    "#e4a2e7",
    "#a2d48e",
  ];
  const color =
    palette[
      Array.from(name || "?").reduce((n, c) => n + c.charCodeAt(0), 0) %
        palette.length
    ];
  const initials = (
    chars.length > 1 ? chars[0][0] + chars[1][0] : chars[0]?.slice(0, 1) || "?"
  ).toUpperCase();
  return (
    <span
      className={"cm-avatar" + (large ? " big" : "")}
      style={{ color }}
      aria-hidden="true"
    >
      {/^\+?[\d (]/.test(name) ? <UserRound /> : initials}
    </span>
  );
}
function Blank({
  icon,
  title,
  hint,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
}) {
  return (
    <div className="cm-blank">
      <span>{icon}</span>
      <strong>{title}</strong>
      {hint && <p>{hint}</p>}
    </div>
  );
}
function Finder({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (s: string) => void;
}) {
  return (
    <div className="cm-find">
      <Search />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        maxLength={150}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  );
}
function reason(result: string, l: Local) {
  const translations: Record<string, string> = {
    missed: l("Пропущен", "Missed"),
    completed: l("Завершён", "Completed"),
    declined: l("Отклонён", "Declined"),
    ringing: l("Вызов", "Ringing"),
    active: l("Разговор", "In progress"),
    busy: l("Занято", "Busy"),
    cancelled: l("Отменён", "Cancelled"),
    canceled: l("Отменён", "Cancelled"),
    disconnected: l("Соединение прервано", "Disconnected"),
    failed: l("Ошибка вызова", "Failed"),
    "no-answer": l("Без ответа", "No answer"),
    "no answer": l("Без ответа", "No answer"),
    timeout: l("Время истекло", "Timed out"),
    voicemail: l("Голосовая почта", "Voicemail"),
    "answered elsewhere": l(
      "Принят на другом устройстве",
      "Answered elsewhere",
    ),
    received: l("Получено", "Received"),
    sent: l("Отправлено", "Sent"),
    delivered: l("Доставлено", "Delivered"),
    submitting: l("Отправка", "Sending"),
    sending: l("Отправка", "Sending"),
    queued: l("В очереди", "Queued"),
    accepted: l("Принято", "Accepted"),
    undelivered: l("Не доставлено", "Not delivered"),
  };
  return translations[result] || l("Нет данных", "Unknown");
}
function DeviceContact({l, select, say}: {l: Local; select: (number: string) => void; say: (message: string) => void}) {
  const [busy, wait] = useState(false);
  if (!/Android/i.test(navigator.userAgent)) return null;
  return <button type="button" className="cm-person" disabled={busy}
    onClick={async () => {
      wait(true);
      try {
        const result = await api("", "pickPhone");
        if (!result?.number) return;
        select(result.number);
        if (!validNumber(result.number)) say(l("Проверьте номер и добавьте код страны с +.", "Check the number and add + and the country code."));
      } catch {
        say(l("Не удалось выбрать номер. Откройте системные контакты или введите номер вручную.", "Could not select a number. Open Contacts or enter it manually."));
      } finally { wait(false); }
    }}>
    <ContactRound /><span>{l("Выбрать из контактов телефона", "Choose from phone contacts")}</span>
  </button>;
}
function PhoneView({
  phone,
  l,
  peers,
  number,
  digits,
  project,
  connection,
  locked,
  dial,
  kind,
  filter,
  offset,
  move,
  apiCall,
  say,
}: {
  phone: Obj;
  l: Local;
  peers: Obj[];
  number: string;
  digits: (v: string) => void;
  project: string;
  connection: boolean;
  locked: boolean;
  dial: (target?: string, outside?: string) => Promise<void>;
  kind: string;
  filter: (k: string) => void;
  offset: number;
  move: (n: number) => void;
  apiCall: Api;
  say: (s: string) => void;
}) {
  const [view, pick] = useState("pad"),
    [query, find] = useState("");
  const [desk, wide] = useState(
    () => window.matchMedia("(min-width: 800px)").matches,
  );
  useEffect(() => {
    const m = matchMedia("(min-width: 800px)"),
      resize = () => wide(m.matches);
    m.addEventListener("change", resize);
    return () => m.removeEventListener("change", resize);
  }, []);
  const labels: Record<string, string> = {
    pad: l("Набор", "Keypad"),
    history: l("Журнал", "Recent"),
    people: l("Контакты", "Contacts"),
  };
  const active = desk && view === "pad" ? "history" : view;
  const line = phone.lines?.[project],
    contacts = (phone.contacts || []).filter(
      (c: Obj) => !c.project || c.project === project,
    );
  const contact = (n: string) =>
    contacts.find((c: Obj) => cleanNumber(c.number) === n)?.name;
  const choose = (v: string) => {
    digits(cleanNumber(v));
    if (!desk) pick("pad");
  };
  const list = contacts.filter((c: Obj) =>
    (c.name + " " + c.number)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const valid = validNumber(number);
  const devices = peers.map((p) => (
    <button
      key={p.id}
      className="cm-person"
      disabled={!project || locked || p.busy || !connection}
      onClick={() => dial(p.id)}
    >
      <span className="cm-device">
        <MonitorSmartphone />
      </span>
      <span className="cm-grow">
        <strong>{p.name}</strong>
        <small>
          {p.busy
            ? l("Занято", "Busy")
            : l("Звонок в приложении", "In-app call")}
        </small>
      </span>
      <Phone />
    </button>
  ));
  const pad = (
    <div className="cm-pad-wrap">
      <form
        className="cm-pad"
        onSubmit={(e) => {
          e.preventDefault();
          if (line && valid && connection && !locked) void dial("", number);
        }}
      >
        <div className="cm-readout">
          <input
            aria-label={l("Номер телефона", "Phone number")}
            value={number}
            onChange={(e) => digits(cleanNumber(e.target.value))}
            placeholder={l("Введите номер", "Enter number")}
            type="tel"
            inputMode="none"
            autoComplete="off"
          />
          <small>
            {!line
              ? l(
                  "Без линии · устройства в «Контактах»",
                  "No line · see Contacts for devices",
                )
              : contact(number) ||
                (!number
                  ? l(
                      "Начните с + и кода страны",
                      "Start with + and the country code",
                    )
                  : !valid
                    ? l(
                        "Нужен номер в формате +1234567890",
                        "Use the format +1234567890",
                      )
                    : line
                      ? l("С номера ", "From ") + line
                      : "")}
          </small>
        </div>
        <div className="cm-keys">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "0"].map(
            (key, i) => (
              <button
                type="button"
                key={key}
                aria-label={key}
                onClick={() =>
                  digits(cleanNumber(key === "+" ? "+" + number : number + key))
                }
              >
                {key}
                <small>
                  {
                    [
                      "",
                      "ABC",
                      "DEF",
                      "GHI",
                      "JKL",
                      "MNO",
                      "PQRS",
                      "TUV",
                      "WXYZ",
                    ][i]
                  }
                </small>
              </button>
            ),
          )}
          <button
            type="button"
            disabled={!number}
            aria-label={l("Стереть цифру", "Delete digit")}
            onClick={() => digits(number.slice(0, -1))}
          >
            <Delete />
          </button>
        </div>
        <div className="cm-pad-actions">
          <button
            className="cm-dial"
            disabled={!line || !connection || locked || !valid}
          >
            <Phone />
            {l("Позвонить", "Call")}
          </button>
          <button
            type="button"
            className="cm-clear"
            disabled={!number}
            onClick={() => digits("")}
            style={{ visibility: number ? "visible" : "hidden" }}
          >
            {l("Очистить", "Clear")}
          </button>
        </div>
      </form>
    </div>
  );
  const views = (
    <div className="cm-segment">
      {Object.entries(labels)
        .filter(([key]) => !desk || key !== "pad")
        .map(([key, label]) => (
          <button
            key={key}
            aria-pressed={active === key}
            onClick={() => pick(key)}
          >
            {label}
          </button>
        ))}
    </div>
  );
  return (
    <div className="cm-phone">
      {desk && pad}
      <div className="cm-track">
        {views}
        {active === "pad" ? (
          pad
        ) : active === "people" ? (
          <div className="cm-scroll cm-people">
            <DeviceContact l={l} select={choose} say={say} />
            {peers.length > 0 && (
              <>
                <h3>{l("Устройства", "Devices")}</h3>
                {devices}
              </>
            )}
            <h3>{l("Контакты проекта", "Project contacts")}</h3>
            {contacts.length > 0 && (
              <Finder
                label={l("Имя или номер", "Name or number")}
                value={query}
                set={find}
              />
            )}
            {list.map((c: Obj) => (
              <button
                key={c.id || c.number}
                className="cm-person"
                onClick={() => choose(c.number)}
              >
                <Avatar name={c.name || c.number} />
                <span className="cm-grow">
                  <strong>{c.name}</strong>
                  <small>{c.number}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
            {!list.length && (
              <Blank
                icon={<Users />}
                title={
                  query
                    ? l("Контакт не найден", "No contacts found")
                    : l("Контактов пока нет", "No contacts yet")
                }
                hint={
                  query
                    ? undefined
                    : l(
                        "Здесь появятся контакты выбранного проекта.",
                        "Contacts from this project will appear here.",
                      )
                }
              />
            )}
          </div>
        ) : (
          <div className="cm-scroll cm-history">
            <div className="cm-filters">
              {[
                ["", l("Все", "All")],
                ["missed", l("Пропущенные", "Missed")],
                ["voicemail", l("Голосовые", "Voicemail")],
              ].map(([k, f]) => (
                <button
                  key={k}
                  aria-pressed={kind === k}
                  onClick={() => {
                    filter(k);
                    move(0);
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
            {!phone.history.length && (
              <Blank
                icon={<History />}
                title={
                  kind === "missed"
                    ? l("Нет пропущенных", "No missed calls")
                    : kind
                      ? l("Нет голосовых сообщений", "No voicemail")
                      : l("Звонков пока нет", "No recent calls")
                }
                hint={l(
                  "Здесь появятся звонки по выбранному проекту.",
                  "Calls for the selected project will appear here.",
                )}
              />
            )}
            {phone.history.map((v: Obj, i: number) => {
              const inbound =
                v.caller === "outside" ||
                (!v.caller && v.dst && v.dst === line);
              const peer = String(inbound ? v.src : v.dst),
                label = contact(peer) || peer;
              const missed = ["missed", "declined", "no-answer"].includes(
                v.result,
              );
              const Dir = missed
                ? PhoneMissed
                : inbound
                  ? PhoneIncoming
                  : PhoneOutgoing;
              return (
                <div key={v.id}>
                  {(!i || day(v.ts, l) !== day(phone.history[i - 1].ts, l)) && (
                    <h3>{day(v.ts, l)}</h3>
                  )}
                  <div className={"cm-log" + (missed ? " missed" : "")}>
                    <Dir />
                    <span className="cm-grow">
                      <strong>{label}</strong>
                      <small>
                        {!v.caller && !validNumber(peer)
                          ? v.src + " → " + v.dst + " · "
                          : inbound
                            ? l("Входящий · ", "Incoming · ")
                            : l("Исходящий · ", "Outgoing · ")}
                        {reason(v.result, l)}
                      </small>
                    </span>
                    <time>{hour(v.ts)}</time>
                    {validNumber(peer) && (
                      <button
                        className="cm-plain"
                        title={l("Набрать номер", "Use number")}
                        aria-label={l("Набрать номер ", "Use number ") + peer}
                        onClick={() => choose(peer)}
                      >
                        <Phone />
                      </button>
                    )}
                  </div>
                  {!!v.duration && <VoiceNote {...{ v, l, apiCall, say }} />}
                </div>
              );
            })}
            <Pages offset={offset} more={phone.more} go={move} l={l} />
          </div>
        )}
      </div>
    </div>
  );
}

function Conversations({
  l,
  phone,
  project,
  sms,
  reply,
  busy,
  wait,
  say,
  apiCall,
  reload,
  chooseNumber,
}: {
  l: Local;
  phone: Obj;
  project: string;
  sms: Obj | null;
  reply: (m: Obj | null) => void;
  busy: boolean;
  wait: (v: boolean) => void;
  say: (v: string) => void;
  apiCall: Api;
  reload: () => Promise<void>;
  chooseNumber: (n: string) => void;
}) {
  const [search, find] = useState(""),
    [tail, more] = useState<Obj[]>([]),
    [done, end] = useState(false),
    [loading, load] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  const messages: Obj[] = Array.from(
    new Map<string, Obj>(
      [...phone.messages, ...tail].map((m) => [String(m.id), m]),
    ).values(),
  ).sort((a, b) => b.ts - a.ts);
  const groups = new Map<string, Obj[]>();
  for (const m of messages) {
    if (!groups.has(m.peer)) groups.set(m.peer, []);
    groups.get(m.peer)!.push(m);
  }
  const contact = (n: string) =>
    phone.contacts?.find(
      (c: Obj) =>
        (!c.project || c.project === project) && cleanNumber(c.number) === n,
    )?.name;
  const shown = [...groups.entries()].filter(([n, rows]) =>
    [n, contact(n), ...rows.map((m) => m.body)]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const thread = sms ? groups.get(sms.to) || [] : [];
  const [recipient, setRecipient] = useState("");
  const destination = recipient.trim().replace(/[\s().-]/g, "");
  const own = phone.lines?.[project];
  const options = (phone.contacts || []).filter(
    (c: Obj) =>
      (!c.project || c.project === project) &&
      validNumber(cleanNumber(c.number)) &&
      (!recipient.trim() ||
        c.name?.toLowerCase().includes(recipient.trim().toLowerCase()) ||
        cleanNumber(c.number).includes(destination)),
  );
  const picking = !!sms && !sms.to;
  const permitted = (n: string) => validNumber(n) && n !== own;

  const canLoad = phone.messages.length === 50 && !done;
  const moreButton = canLoad ? (
    <button
      className="cm-more"
      disabled={loading}
      onClick={async () => {
        load(true);
        try {
          const v = await apiCall("state", {
            project,
            smsOffset: messages.length,
          });
          if (!Array.isArray(v.messages)) throw Error();
          more([...tail, ...v.messages]);
          end(v.messages.length < 50);
        } catch (e) {
          say(issue(e, l));
        } finally {
          load(false);
        }
      }}
    >
      {loading
        ? l("Загрузка…", "Loading…")
        : l("Загрузить более ранние SMS", "Load earlier texts")}
    </button>
  ) : null;
  const openThread = (n: string | null) => {
    if (n === sms?.to || busy) return;
    if (
      sms?.body.trim() &&
      !confirm(l("Удалить набранный ответ?", "Discard this reply?"))
    )
      return;
    setRecipient("");
    say("");
    reply(n !== null ? { to: n, body: "", requestId: uid() } : null);
  };
  useEffect(() => {
    const el = history.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [sms?.to, thread[0]?.id]);
  const blocked = !phone.smsEnabled
    ? l(
        "Отправка SMS на этой линии отключена.",
        "SMS sending is off for this line.",
      )
    : thread[0]?.blocked
      ? l("Получатель отказался от SMS.", "This recipient opted out of SMS.")
      : sms && !permitted(sms.to)
        ? l(
            "Для отправки выберите другой номер с кодом страны.",
            "Choose another number with country code.",
          )
        : "";
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !sms ||
      busy ||
      blocked ||
      !sms.body.trim() ||
      sms.body.length > 320 ||
      !permitted(sms.to) ||
      !confirm(
        l(
          "Отправить платное SMS на ",
          "Send SMS (carrier charges may apply) to ",
        ) +
          sms.to +
          "?",
      )
    )
      return;
    wait(true);
    try {
      await apiCall("sms", {
        to: sms.to,
        requestId: sms.requestId,
        body: sms.body.trim(),
        project,
        confirm: true,
      });
      reply({ to: sms.to, body: "", requestId: uid() });
      await reload();
    } catch (e) {
      const code = String(e);
      if (code === "conflict" || code === "server" || code === "network") {
        await reload();
        say(
          l(
            "Проверьте статус SMS в истории перед повторной отправкой.",
            "Check the conversation and delivery status before retrying.",
          ),
        );
      } else if (code === "denied")
        say(
          l(
            "Сервер отклонил SMS. Проверьте разрешения линии и доступность номера.",
            "SMS declined. Check line permissions and recipient eligibility.",
          ),
        );
      else say(issue(e, l));
    } finally {
      wait(false);
    }
  };
  return (
    <div className={"cm-sms" + (sms ? " has-detail" : "")}>
      <div className="cm-conversations cm-track">
        {phone.smsEnabled && own ? (
          <button
            className="cm-main cm-start-sms"
            disabled={busy}
            onClick={() => openThread("")}
          >
            <PenLine />
            {l("Новое SMS", "New SMS")}
          </button>
        ) : (
          <p className="cm-explain">
            {own
              ? l(
                  "На этой линии отправка SMS отключена.",
                  "SMS sending is disabled on this line.",
                )
              : l(
                  "Выберите проект с линией SMS.",
                  "Select a project with an SMS line.",
                )}
          </p>
        )}
        <div className="cm-inset">
          <Finder
            label={l("Поиск по сообщениям", "Search messages")}
            value={search}
            set={find}
          />
        </div>
        <div className="cm-scroll">
          {shown.map(([n, rows]) => {
            const m = rows[0],
              name = contact(n) || n;
            return (
              <button
                key={n}
                aria-pressed={sms?.to === n}
                className="cm-thread"
                onClick={() => openThread(n)}
              >
                <Avatar name={name} />
                <span className="cm-grow">
                  <strong>{name}</strong>
                  <span>
                    {m.dir === "out" ? l("Вы: ", "You: ") : ""}
                    {m.body}
                  </span>
                </span>
                <time>{day(m.ts, l, true)}</time>
              </button>
            );
          })}
          {!shown.length && (
            <Blank
              icon={<MessageSquare />}
              title={
                search
                  ? l("Ничего не найдено", "No results")
                  : l("Пока нет переписки", "No conversations yet")
              }
              hint={
                search
                  ? l(
                      "Попробуйте другой номер или текст.",
                      "Try a different number or phrase.",
                    )
                  : phone.lines[project]
                    ? l(
                        "Здесь появятся входящие и отправленные SMS.",
                        "Incoming and outgoing messages will appear here.",
                      )
                    : l(
                        "Выберите проект с подключённой линией.",
                        "Select a project with a phone line.",
                      )
              }
            />
          )}
          {moreButton}
        </div>
      </div>
      {picking ? (
        <div className="cm-chat cm-track cm-select-peer">
          <div className="cm-chat-head">
            <button
              className="cm-back cm-plain"
              aria-label={l("К диалогам", "Conversations")}
              onClick={() => openThread(null)}
            >
              <ArrowLeft />
            </button>
            <div className="cm-grow">
              <strong>{l("Новое SMS", "New SMS")}</strong>
              <small>
                {l("С номера ", "From ")}
                {own}
              </small>
            </div>
          </div>
          <form
            className="cm-recipient"
            onSubmit={(e) => {
              e.preventDefault();
              if (permitted(destination)) openThread(destination);
            }}
          >
            <label>
              {l("Кому", "To")}
              <input
                type="text"
                autoComplete="off"
                value={recipient}
                placeholder={l("Имя или номер с +", "Name or number with +")}
                onChange={(e) => setRecipient(e.target.value)}
                maxLength={100}
              />
            </label>
            <DeviceContact l={l} select={setRecipient} say={say} />
            {permitted(destination) ? (
              <button type="submit" className="cm-main">
                <MessageSquare />
                {l("Написать на ", "Message ")}
                {destination}
              </button>
            ) : recipient.trim() && !options.length ? (
              <small>
                {destination === own
                  ? l("Это номер выбранной линии.", "This is your own line.")
                  : l(
                      "Введите + и номер с кодом страны, от 7 до 15 цифр.",
                      "Enter + and 7 to 15 digits including the country code.",
                    )}
              </small>
            ) : null}
          </form>
          <div className="cm-scroll cm-people">
            <h3>{l("Контакты проекта", "Project contacts")}</h3>
            {options.map((c: Obj, i: number) => (
              <button
                key={c.id || i}
                type="button"
                className="cm-person"
                disabled={!permitted(cleanNumber(c.number))}
                onClick={() => openThread(cleanNumber(c.number))}
              >
                <Avatar name={c.name || c.number} />
                <span className="cm-grow">
                  <strong>{c.name || c.number}</strong>
                  <small>{c.number}</small>
                </span>
                <MessageSquare />
              </button>
            ))}
            {!options.length && (
              <p className="cm-explain">
                {l("Нет подходящих контактов", "No matching contacts")}
              </p>
            )}
          </div>
        </div>
      ) : sms ? (
        <div className="cm-chat cm-track">
          <div className="cm-chat-head">
            <button
              className="cm-back cm-plain"
              aria-label={l("К диалогам", "Conversations")}
              onClick={() => openThread(null)}
            >
              <ArrowLeft />
            </button>
            <Avatar name={contact(sms.to) || sms.to} />
            <span className="cm-grow">
              <strong>{contact(sms.to) || sms.to}</strong>
              {contact(sms.to) && <small>{sms.to}</small>}
            </span>
            {validNumber(sms.to) && (
              <button
                aria-label={l("Набрать номер", "Use number")}
                className="cm-plain"
                onClick={() => chooseNumber(sms.to)}
              >
                <Phone />
              </button>
            )}
          </div>
          <div className="cm-scroll cm-bubbles" ref={history} role="log">
            {moreButton}
            {!thread.length && !blocked && (
              <p className="cm-start-info">
                {l("Новое сообщение с номера ", "New message from ")}
                {own}
              </p>
            )}
            {thread
              .slice()
              .reverse()
              .map((m, i, rows) => (
                <div className="cm-bubble-row" key={m.id}>
                  {(!i || day(rows[i - 1].ts, l) !== day(m.ts, l)) && (
                    <h3>{day(m.ts, l)}</h3>
                  )}
                  <div
                    className={"cm-bubble " + (m.dir === "out" ? "out" : "in")}
                  >
                    <p>{m.body}</p>
                    <small>
                      {hour(m.ts)}
                      {m.dir === "out" && <> · {reason(m.status, l)}</>}
                    </small>
                  </div>
                </div>
              ))}
          </div>
          {blocked ? (
            <p className="cm-limit">{blocked}</p>
          ) : (
            <form className="cm-reply" onSubmit={send}>
              <textarea
                rows={1}
                required
                disabled={busy}
                key={sms.requestId}
                maxLength={320}
                value={sms.body}
                aria-label={l("Ответить", "Reply")}
                placeholder={l("Сообщение", "Message")}
                onChange={(e) => {
                  const t = e.target;
                  t.style.height = "auto";
                  t.style.height = Math.min(t.scrollHeight + 2, 118) + "px";
                  reply({ ...sms, body: t.value });
                }}
              />
              <button
                type="submit"
                className="cm-main"
                aria-label={l("Отправить SMS", "Send SMS")}
                disabled={busy || !sms.body.trim()}
              >
                <Send />
              </button>
              {sms.body.length > 200 && <small>{sms.body.length}/320</small>}
            </form>
          )}
        </div>
      ) : (
        <div className="cm-placeholder">
          <Blank
            icon={<MessagesSquare />}
            title={l("Выберите диалог", "Select a conversation")}
            hint={l(
              "Откройте переписку или выберите «Новое SMS».",
              "Open a conversation or select New SMS.",
            )}
          />
        </div>
      )}
    </div>
  );
}
function VoiceNote({
  apiCall,
  l,
  say,
  v,
}: {
  apiCall: Api;
  l: Local;
  say: (s: string) => void;
  v: Obj;
}) {
  const [url, set] = useState("");
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return url ? (
    <audio controls src={url} />
  ) : (
    <button
      onClick={async () => {
        try {
          const f = await apiCall("voicemail", { id: v.id });
          set(
            URL.createObjectURL(
              new Blob([decode(f.data)], { type: "audio/wav" }),
            ),
          );
          void apiCall("seen", { id: v.id, ts: v.ts }).catch(() => {});
        } catch (e) {
          say(issue(e, l));
        }
      }}
    >
      {l("Голосовое", "Voicemail")} · {v.duration}s
    </button>
  );
}
function Mailbox({
  mail,
  mailbox,
  failed,
  l,
  apiCall,
  say,
  draft,
  edit,
  refresh,
  compose,
  writing,
}: {
  mail: Obj;
  mailbox: (v: Obj) => void;
  failed: string;
  l: Local;
  apiCall: Api;
  say: (s: string) => void;
  draft: Obj | null;
  edit: (v: Obj | null) => void;
  refresh: number;
  compose: boolean;
  writing: (v: boolean) => void;
}) {
  const [box, setBox] = useState(""),
    [folder, select] = useState("inbox"),
    [q, search] = useState(""),
    [offset, go] = useState(0);
  const [res, set] = useState<Obj>(mail),
    [version, update] = useState(0),
    [loading, load] = useState(false);
  const [msg, read] = useState<Obj | null>(null),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  const [progress, report] = useState("");
  const seq = useRef(0);
  const boxes = res.boxes.filter((b: Obj) => b.enabled !== 0);
  const folders: Record<string, string> = {
    inbox: l("Входящие", "Inbox"),
    starred: l("Избранное", "Starred"),
    sent: l("Отправленные", "Sent"),
    drafts: l("Черновики", "Drafts"),
    archive: l("Архив", "Archive"),
    spam: l("Спам", "Spam"),
    trash: l("Корзина", "Trash"),
  };
  useEffect(() => {
    let active = true;
    load(true);
    const t = window.setTimeout(
      async () => {
        try {
          const v = await apiCall("list", { box, folder, offset, q });
          if (!Array.isArray(v.rows) || !Array.isArray(v.boxes)) throw Error();
          if (active) {
            set(v);
            if (!box && folder === "inbox" && !offset && !q) mailbox(v);
            warn("");
          }
        } catch (e) {
          if (active) warn(issue(e, l));
        } finally {
          if (active) load(false);
        }
      },
      q ? 320 : 10,
    );
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [box, folder, q, offset, version, refresh]);
  function composeMail(parent?: Obj) {
    const saved = parent?.state === "draft";
    edit(
      saved
        ? { ...parent, keep: parent.files || [], files: [] }
        : {
            id: uid(),
            box: parent?.box || box || boxes[0]?.address,
            peer: parent
              ? parent.direction === "out"
                ? parent.peer
                : parent.reply || parent.peer
              : "",
            subject: parent
              ? "Re: " + parent.subject.replace(/^re:\s*/i, "")
              : "",
            body: "",
            parent: parent?.id,
            keep: [],
            files: [],
          },
    );
  }
  async function show(id: string) {
    const key = ++seq.current;
    lock(true);
    say("");
    try {
      const m = await apiCall("message", { id });
      if (seq.current !== key) return;
      if (m.state === "draft" && m.folder === "drafts") {
        composeMail(m);
        return;
      }
      read(m);
      if (m.unread) {
        await apiCall("update", { id, unread: false });
        if (key !== seq.current) return;
        read({ ...m, unread: 0 });
        update((x) => x + 1);
      }
    } catch (e) {
      say(issue(e, l));
    } finally {
      lock(false);
    }
  }
  async function change(delta: Obj) {
    if (!msg || busy) return;
    lock(true);
    try {
      await apiCall("update", { id: msg.id, ...delta });
      read((current) =>
        current?.id !== msg.id
          ? current
          : delta.folder || delta.unread
            ? null
            : { ...current, ...delta },
      );
      update((x) => x + 1);
    } catch (e) {
      say(issue(e, l));
    } finally {
      lock(false);
    }
  }
  async function submit(send: boolean) {
    if (!draft || compose) return;
    if (draft.body.length > 250000) {
      say(
        l(
          "Сократите текст письма до 250 000 символов.",
          "Shorten the message to 250,000 characters.",
        ),
      );
      return;
    }
    if (
      send &&
      !confirm(l("Отправить письмо на ", "Send email to ") + draft.peer + "?")
    )
      return;
    writing(true);
    say("");
    try {
      const payload = {
        box: draft.box,
        peer: draft.peer,
        subject: draft.subject,
        body: draft.body,
        parent: draft.parent,
        id: draft.id,
        version: draft.version,
        keep: draft.keep.map((f: Obj) => f.id),
        files: [] as Obj[],
        confirm: send,
      };
      const originals: Obj[] = draft.forward || [];
      const total = [...draft.keep, ...originals, ...draft.files];
      if (
        total.length > 15 ||
        total.some((f) => !Number.isSafeInteger(f.size) || f.size < 0) ||
        total.reduce((n, f) => n + f.size, 0) > 12582912
      )
        throw "file";
      for (const [i, f] of originals.entries()) {
        report(
          l("Загрузка вложений ", "Loading attachments ") +
            (i + 1) +
            "/" +
            originals.length,
        );
        try {
          const result = await apiCall("file", { id: f.id });
          if (
            typeof result.data !== "string" ||
            decode(result.data).length !== f.size
          )
            throw "forward";
          payload.files.push({
            name: String(f.name || "attachment").replace(
              /[\\/:*?"<>|\x00-\x1f]/g,
              "_",
            ),
            data: result.data,
          });
        } catch {
          throw "forward";
        }
      }
      report(send ? l("Отправка…", "Sending…") : l("Сохранение…", "Saving…"));
      for (const f of draft.files)
        payload.files.push({
          name: f.name,
          data: encode(new Uint8Array(await f.arrayBuffer())),
        });
      await apiCall(send ? "send" : "draft", payload);
      edit(null);
      read(null);
      search("");
      go(0);
      setBox(draft.box);
      select(send ? "sent" : "drafts");
      update((x) => x + 1);
      say(
        send
          ? l("Письмо принято к отправке", "Message accepted")
          : l("Черновик сохранён", "Draft saved"),
      );
    } catch (e) {
      say(
        send && ["network", "server"].includes(String(e))
          ? l(
              "Статус неизвестен. Проверьте отправленные перед повтором.",
              "Delivery uncertain. Check Sent before retrying.",
            )
          : issue(e, l),
      );
    } finally {
      report("");
      writing(false);
    }
  }
  async function download(f: Obj) {
    try {
      const path = await save({
        defaultPath: String(f.name)
          .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
          .replace(/^\.+/, "_"),
      });
      if (path) {
        const data = await apiCall("file", { id: f.id });
        await writeFile(path, decode(data.data));
        say(l("Файл сохранён", "Attachment saved"));
      }
    } catch (e) {
      say(issue(e, l));
    }
  }

  const [drawer, toggle] = useState(false);
  const icons: Record<string, typeof Mail> = {
    inbox: Inbox,
    starred: Star,
    sent: Send,
    drafts: FilePenLine,
    archive: Archive,
    spam: ShieldAlert,
    trash: Trash2,
  };
  const reset = () => {
    seq.current++;
    read(null);
    go(0);
    toggle(false);
  };
  const unread = (k: string) =>
    res.counts?.find((v: Obj) => v.folder === k)?.unread || 0;
  const sidebar = (
    <aside className="cm-folders cm-scroll">
      <div className="cm-bar">
        <h2>{l("Почта", "Mail")}</h2>
        {drawer && (
          <button
            className="cm-back cm-plain"
            aria-label={l("Закрыть папки", "Close folders")}
            onClick={() => toggle(false)}
          >
            <X />
          </button>
        )}
      </div>
      <button
        className="cm-main cm-new"
        disabled={!boxes.length || busy}
        onClick={() => {
          toggle(false);
          composeMail();
        }}
      >
        <PenLine />
        {l("Написать", "Compose")}
      </button>
      <label>
        {l("Ящик", "Mailbox")}
        <select
          value={box}
          onChange={(e) => {
            reset();
            setBox(e.target.value);
          }}
        >
          <option value="">{l("Все ящики", "All mailboxes")}</option>
          {boxes.map((b: Obj) => (
            <option key={b.address}>{b.address}</option>
          ))}
        </select>
      </label>
      {Object.entries(folders).map(([k, label]) => {
        const Icon = icons[k],
          count = unread(k);
        return (
          <button
            key={k}
            aria-pressed={folder === k}
            onClick={() => {
              reset();
              select(k);
              search("");
            }}
          >
            <Icon />
            {label}
            {!!count && <b>{count}</b>}
          </button>
        );
      })}
    </aside>
  );
  const list = (
    <section className="cm-inbox cm-track">
      <div className="cm-bar">
        <button
          className="cm-plain cm-folder-toggle"
          aria-label={l("Папки и ящики", "Folders and mailboxes")}
          onClick={() => toggle(true)}
        >
          <Menu />
        </button>
        <div className="cm-grow">
          <h2>{folders[folder]}</h2>
          {box && <small>{box}</small>}
        </div>
        <button
          className="cm-plain"
          aria-label={l("Обновить", "Refresh")}
          disabled={loading}
          onClick={() => update((x) => x + 1)}
        >
          <RefreshCw />
        </button>
        <button
          className="cm-main cm-quick"
          title={l("Написать", "Compose")}
          aria-label={l("Написать", "Compose")}
          disabled={!boxes.length || busy}
          onClick={() => composeMail()}
        >
          <PenLine />
          <span>{l("Написать", "Compose")}</span>
        </button>
      </div>
      <div className="cm-inset">
        <Finder
          label={l("Поиск по письмам", "Search mail")}
          value={q}
          set={(v) => {
            reset();
            search(v);
          }}
        />
      </div>
      <div className="cm-pulse">
        {(loading || busy) && (
          <progress aria-label={l("Загрузка", "Loading")} />
        )}
      </div>
      <div className="cm-scroll" key={box + folder + offset}>
        {(error || failed) && (
          <p className="cm-explain" role="alert">
            {error || failed}
          </p>
        )}
        {!loading && !error && !failed && !res.rows.length && (
          <Blank
            icon={<Inbox />}
            title={
              q
                ? l("Ничего не найдено", "No results")
                : l("Здесь пока нет писем", "No mail here yet")
            }
            hint={
              q
                ? l(
                    "Проверьте запрос или выберите другую папку.",
                    "Check your search or select another folder.",
                  )
                : !boxes.length
                  ? l(
                      "Подключите почтовый ящик на сервере.",
                      "Connect a mailbox on the server.",
                    )
                  : undefined
            }
          />
        )}
        {!error &&
          res.rows.map((m: Obj) => {
            const person =
              m.direction === "out" || ["sent", "drafts"].includes(m.folder)
                ? m.peer
                : m.name || m.peer;
            return (
              <button
                key={m.id}
                className={"cm-envelope" + (m.unread ? " unread" : "")}
                disabled={busy}
                aria-pressed={msg?.id === m.id}
                onClick={() => show(m.id)}
              >
                <Avatar name={person || "?"} />
                <span className="cm-grow">
                  <strong>{person || l("Без адресата", "No recipient")}</strong>
                  <span>{m.subject || l("Без темы", "No subject")}</span>
                  <small>{m.snippet || l("Нет текста", "No text")}</small>
                </span>
                <span className="cm-markers">
                  <time>{day(m.ts, l, true)}</time>
                  <span>
                    {!!m.attached && (
                      <Paperclip aria-label={l("Вложение", "Attachment")} />
                    )}
                    {!!m.star && (
                      <Star fill="currentColor" aria-label={folders.starred} />
                    )}
                    {!!m.unread && (
                      <i aria-label={l("Не прочитано", "Unread")} />
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        <Pages offset={offset} more={res.more} go={go} l={l} />
      </div>
    </section>
  );
  const back = () => {
    seq.current++;
    read(null);
  };
  const buttons = (
    name: string,
    icon: ReactNode,
    fn: () => void,
    pressed?: boolean,
  ) => (
    <button
      className="cm-plain"
      disabled={busy}
      title={name}
      aria-label={name}
      aria-pressed={pressed}
      onClick={fn}
    >
      {icon}
    </button>
  );
  const reader = msg ? (
    <article className="cm-reader cm-track">
      <div className="cm-tools">
        <button
          className="cm-plain cm-back"
          aria-label={l("К письмам", "Back to messages")}
          onClick={back}
        >
          <ArrowLeft />
        </button>
        <span className="cm-grow" />
        {buttons(
          folders.starred,
          <Star fill={msg.star ? "currentColor" : "none"} />,
          () => change({ star: !msg.star }),
          !!msg.star,
        )}
        {buttons(l("Пометить непрочитанным", "Mark unread"), <Mail />, () =>
          change({ unread: true }),
        )}
        {msg.folder !== "archive" &&
          msg.state !== "draft" &&
          buttons(folders.archive, <Archive />, () =>
            change({ folder: "archive" }),
          )}
        {["archive", "spam", "trash"].includes(msg.folder) &&
          buttons(l("Вернуть", "Restore"), <Undo2 />, () =>
            change({ folder: "restore" }),
          )}
        {msg.folder !== "trash" &&
          buttons(folders.trash, <Trash2 />, () => change({ folder: "trash" }))}
      </div>
      <div className="cm-scroll cm-reading" key={msg.id}>
        <h2>{msg.subject || l("Без темы", "No subject")}</h2>
        <div className="cm-sender">
          <Avatar name={msg.name || msg.peer} />
          <div>
            <strong>
              {msg.direction === "out" ? msg.box : msg.name || msg.peer}
            </strong>
            {msg.name && msg.direction !== "out" && <small>{msg.peer}</small>}
            <small>
              {l("Кому", "To")} · {msg.direction === "out" ? msg.peer : msg.box}
            </small>
            <small>{date(msg.ts)}</small>
          </div>
        </div>
        <p className="cm-letter">{msg.body}</p>
        {msg.files?.map((f: Obj) => (
          <button className="cm-file" key={f.id} onClick={() => download(f)}>
            <Paperclip />
            <span className="cm-grow">
              {f.name}
              <small>
                {Math.ceil(f.size / 1024)} {l("КБ", "KB")}
              </small>
            </span>
            <Download />
          </button>
        ))}
        {!!msg.history?.length && <h3>{l("Переписка", "Conversation")}</h3>}
        {msg.history?.map((m: Obj) => (
          <button
            className="cm-file"
            key={m.id}
            disabled={busy}
            onClick={() => show(m.id)}
          >
            <Mail />
            <span className="cm-grow">
              {m.subject || l("Без темы", "No subject")}
              <small>{date(m.ts)}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
      <div className="cm-reader-actions">
        <button
          className="cm-main"
          disabled={busy}
          onClick={() => composeMail(msg)}
        >
          <Reply />
          {l("Ответить", "Reply")}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            edit({
              id: uid(),
              box: msg.box,
              peer: "",
              subject: ("Fwd: " + (msg.subject || "")).slice(0, 510),
              forward: [...(msg.files || [])],
              body:
                "\n\n— " +
                (msg.direction === "out" ? msg.box : msg.peer || "") +
                " · " +
                date(msg.ts) +
                " —\n" +
                (msg.body || ""),
              keep: [],
              files: [],
            });
            say("");
          }}
        >
          <Forward />
          {l("Переслать", "Forward")}
        </button>
      </div>
    </article>
  ) : (
    <div className="cm-placeholder">
      <Blank
        icon={<MailOpen />}
        title={l("Выберите письмо", "Select a message")}
        hint={l(
          "Нажмите на письмо слева, чтобы прочитать его.",
          "Select an email on the left to read it here.",
        )}
      />
    </div>
  );

  if (draft)
    return (
      <form
        className="cm-stack cm-editor cm-scroll"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(true);
        }}
      >
        <div className="cm-row">
          <button
            type="button"
            disabled={compose}
            className="cm-back cm-plain"
            aria-label={l("Назад", "Back")}
            onClick={() => {
              if (confirm(l("Закрыть без сохранения?", "Discard changes?")))
                edit(null);
            }}
          >
            <ArrowLeft />
          </button>
          <h2>
            {draft.forward
              ? l("Пересылка", "Forward")
              : draft.parent
                ? l("Ответ на письмо", "Reply")
                : draft.state === "draft"
                  ? l("Черновик", "Draft")
                  : l("Новое письмо", "Compose")}
          </h2>
        </div>
        <fieldset disabled={compose}>
          <label>
            {l("От кого", "From")}
            <select
              required
              disabled={!!draft.parent}
              value={draft.box}
              onChange={(e) => edit({ ...draft, box: e.target.value })}
            >
              {boxes.map((b: Obj) => (
                <option key={b.address}>{b.address}</option>
              ))}
            </select>
          </label>
          <label>
            {l("Кому", "To")}
            <input
              type="email"
              required
              maxLength={254}
              value={draft.peer}
              onChange={(e) => edit({ ...draft, peer: e.target.value })}
            />
          </label>
          <input
            required
            aria-label={l("Тема", "Subject")}
            placeholder={l("Тема", "Subject")}
            maxLength={510}
            value={draft.subject}
            onChange={(e) => edit({ ...draft, subject: e.target.value })}
          />
          <textarea
            required
            aria-label={l("Текст", "Message")}
            placeholder={l("Текст письма", "Write a message")}
            rows={8}
            maxLength={250000}
            value={draft.body}
            onChange={(e) => edit({ ...draft, body: e.target.value })}
          />
          <label className="cm-attach">
            <Paperclip />
            {l("Прикрепить файлы", "Attach files")}
            <input
              type="file"
              multiple
              onChange={(e) => {
                const files = [
                    ...draft.files,
                    ...Array.from(e.target.files || []),
                  ],
                  all = [...draft.keep, ...(draft.forward || []), ...files];
                if (
                  all.length > 15 ||
                  all.reduce((s, f) => s + f.size, 0) > 12582912
                )
                  say(issue("file", l));
                else edit({ ...draft, files });
                e.target.value = "";
              }}
            />
          </label>
          {draft.forward?.length > 0 && (
            <small>
              {l("Исходные вложения", "Original attachments")} ·{" "}
              {draft.forward.length}
            </small>
          )}
          {["forward", "keep", "files"].map((k) =>
            (draft[k] || []).map((f: Obj, i: number) => (
              <button
                type="button"
                key={k + i}
                className="cm-part"
                aria-label={
                  l("Убрать вложение ", "Remove attachment ") + f.name
                }
                onClick={() =>
                  edit({
                    ...draft,
                    [k]: draft[k].filter((_: Obj, j: number) => j !== i),
                  })
                }
              >
                <Paperclip />
                <span>{f.name}</span>
                <small>
                  {Math.ceil(f.size / 1024)} {l("КБ", "KB")}
                </small>
                <X />
              </button>
            )),
          )}
          {compose && <small role="status">{progress}</small>}
          <div className="cm-row cm-send-actions">
            <button type="button" onClick={() => submit(false)}>
              {l("В черновики", "Save draft")}
            </button>
            <button className="cm-main">
              <Send />
              {l("Отправить", "Send")}
            </button>
          </div>
        </fieldset>
      </form>
    );

  return (
    <div
      className={
        "cm-mail" + (msg ? " has-detail" : "") + (drawer ? " folders-open" : "")
      }
    >
      {drawer && (
        <button
          className="cm-scrim"
          aria-label={l("Скрыть папки", "Hide folders")}
          onClick={() => toggle(false)}
        />
      )}
      {sidebar}
      {list}
      {reader}
    </div>
  );
}
