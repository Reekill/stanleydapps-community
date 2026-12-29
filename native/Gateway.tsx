import { t, ru } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { Mail, Phone, ServerCog, Cable, RefreshCw, Unplug } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { api } from "./api";

const channels = {
  mail: {
    name: "Mail Center",
    icon: Mail,
    info: "Read recent inbox headers. Messages stay on your IMAP server.",
  },
  phone: {
    name: "Phone Center",
    icon: Phone,
    info: "Monitor your extension every 5 seconds while open. Answer incoming calls and callbacks on your SIP phone.",
  },
  vps: {
    name: "VPS controls",
    icon: ServerCog,
    info: "Check user services and request a restart of a unit allowed by your administrator.",
  },
  custom: {
    name: "Custom feed",
    icon: Cable,
    info: "Show a read-only feed from your own integration.",
  },
};
export type Kind = keyof typeof channels;
type Operation = { label: string; key: string };
type Panel = {
  title: string;
  items: { label: string; detail: string; preview?:string }[];
  actions: Operation[];
  sandbox: boolean;
};
type Connection = { kind: Kind; origin: string; token: string; allow: boolean };

export function Gateway({ initial }: { initial: Kind }) {
  const [kind, pick] = useState<Kind>(initial),
    [connection, set] = useState<Connection>(),
    [panel, show] = useState<Panel>(),
    [pending, confirm] = useState<Operation>(),
    [message, say] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const working = useRef(false);
  const { name, icon: Icon, info } = channels[kind];
  async function update(c: Connection, op?: Operation) {
    if (working.current) return;
    working.current = true;
    wait(true);
    fail("");
    try {
      if (op) {
        if (!c.allow) return;
        confirm(undefined);
        say("");
        await api("gateway", { ...c, action: op.key, confirmed: true });
        say("Request accepted. Check the result on your system.");
      }
      const result = await api("gateway", c);
      set(c);
      show(result);
    } catch (e) {
      fail(String(e));
    } finally {
      working.current = false;
      wait(false);
    }
  }
  useEffect(() => {
    if (!connection || kind !== "phone" || pending || error) return;
    const t = setInterval(() => {
      if (!document.hidden) void update(connection);
    }, 5000);
    return () => clearInterval(t);
  }, [connection, kind, pending, error]);
  return (
    <section className="panel gateway">
      {!connection && (
        <div className="gateway-tabs">
          {(Object.keys(channels) as Kind[]).map((k) => {
            const I = channels[k].icon;
            return (
              <button
                key={k}
                disabled={busy}
                aria-pressed={kind === k}
                className={kind === k ? "on" : "quiet"}
                onClick={() => {
                  pick(k);
                  fail("");
                }}
              >
                <I />
                {t(channels[k].name)}
              </button>
            );
          })}
        </div>
      )}
      <h2>
        <Icon />
        {t(name)}
      </h2>
      <p>{t(info)}</p>
      {/Android/i.test(navigator.userAgent)&&(kind==="phone"||kind==="mail")&&<button type="button" className="quiet" onClick={()=>invoke("compose",{kind}).catch(()=>fail(ru()?"Не найдено приложение Android":"No compatible Android app"))}>
        {kind==="mail"?(ru()?"Создать письмо в почтовом приложении":"Compose in mail app"):(ru()?"Открыть номеронабиратель":"Open dialer")}
      </button>}
      {!connection ? (
        <form
          key={kind}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            void update({
              kind,
              origin: String(data.get("origin")).trim(),
              token: String(data.get("token")).trim(),
              allow: data.has("allow"),
            });
          }}
        >
          <label>
            {" "}
            {t("Gateway origin")}{" "}
            <input
              required
              type="url"
              name="origin"
              autoComplete="off"
              maxLength={256}
              placeholder="https://gateway.example.org"
            />
          </label>
          <label>
            {" "}
            {t("Gateway token")}{" "}
            <input
              required
              name="token"
              type="password"
              maxLength={512}
              autoComplete="off"
            />
          </label>
          {(kind === "phone" || kind === "vps") && (
            <label className="tick">
              <input type="checkbox" name="allow" /> {t("Enable")}{" "}
              {kind === "phone" ? (ru()?"обратные звонки":"outgoing callbacks") : (ru()?"перезапуск служб":"restart requests")}{" "}
              {t("with confirmation")}{" "}
            </label>
          )}
          <small>
            {" "}
            {t(
              "Use a separate token from your own Community gateway. It stays in memory until you leave this page. Never enter a mailbox or server password.",
            )}{" "}
          </small>
          <button className="primary" disabled={busy}>
            {busy ? t("Connecting…") : t("Connect")}
          </button>
        </form>
      ) : (
        panel && (
          <>
            <div className="line">
              <h2>{panel.title}</h2>
              <button
                aria-label={t("Refresh gateway")}
                disabled={busy || !!pending}
                onClick={() => update(connection)}
              >
                <RefreshCw />
              </button>
            </div>
            <small>
              {connection.origin} ·{" "}
              {connection.allow ? t("Confirm each operation") : t("Read only")}
            </small>
            {panel.sandbox && (
              <p className="on">{t("Simulation · No external actions")}</p>
            )}
            {panel.items.map((r, i) => (
              <div className="row" key={i}>
                <div className="grow">
                  <b>{r.label}</b>
                  <small>{r.detail}</small>
                  {kind==="mail"&&r.preview&&<details><summary>{ru()?"Прочитать фрагмент":"Message preview"}</summary><p style={{overflowWrap:"anywhere",whiteSpace:"pre-wrap"}}>{r.preview}</p></details>}
                </div>
              </div>
            ))}
            {!panel.items.length && (
              <p>{kind === "phone" ? t("No active calls") : t("No entries")}</p>
            )}
            {connection.allow && !pending && (
              <div className="actions">
                {panel.actions.map((a) => (
                  <button
                    key={a.key}
                    disabled={busy || !!error}
                    onClick={() => {
                      confirm(a);
                      say("");
                    }}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
            {pending && (
              <div className="review">
                <b>{pending.label}</b>
                <small>
                  {pending.key} · {connection.origin}
                </small>
                <p>
                  {kind === "phone"
                    ? t(
                        "Your provider may charge for this call. Answer on your SIP phone.",
                      )
                    : t("Restarting can interrupt service.")}
                </p>
                <div className="actions">
                  <button
                    disabled={busy}
                    className="danger"
                    onClick={() => update(connection, pending)}
                  >
                    {" "}
                    {t("Confirm")} {kind === "phone" ? (ru()?"обратный звонок":"callback") : (ru()?"перезапуск":"restart")}
                  </button>
                  <button onClick={() => confirm(undefined)}>
                    {t("Cancel")}
                  </button>
                </div>
              </div>
            )}
            {message && <p role="status">{message}</p>}
            <div className="actions">
              <button
                disabled={busy}
                onClick={() => {
                  set(undefined);
                  show(undefined);
                  confirm(undefined);
                  say("");
                  fail("");
                }}
              >
                <Unplug /> {t("Disconnect")}{" "}
              </button>
            </div>
          </>
        )
      )}
      {error && <p role="alert">{t(error)}</p>}
    </section>
  );
}
