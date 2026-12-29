import {useDeviceBack} from "./deviceBack";
import { t, ru } from "./i18n";
import { useState, useEffect, useRef } from "react";
import {
  LockKeyhole,
  Plus,
  Eye,
  EyeOff,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api, encode, decode, str } from "./api";
type Entry = { name: string; value: string; group?:string;profile?:string;rev?:number;updated?:number;archived?:boolean; changes?:number[] };
type Session = {
  key: CryptoKey;
  salt: Uint8Array<ArrayBuffer>;
  rev: number;
  items: Entry[];
};
export async function derive(pass: string, salt: Uint8Array<ArrayBuffer>) {
  const root = await crypto.subtle.importKey(
    "raw",
    str(pass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export function Vault() {
  const [data, setData] = useState<{ rev: number; payload: string | null }>(),
    [session, set] = useState<Session>(),
    [error, fail] = useState(""),
    [edit, setEdit] = useState(-1),
    [reveal, show] = useState(false),
    [rotate, change] = useState(false),
    [busy, wait] = useState(false);
  const [query,filter]=useState(""),[archived,archive]=useState(false)
  const l=(r:string,e:string)=>ru()?r:e
  const generation = useRef(0);
  const lock = () => {
    generation.current++;
    set(undefined);filter("");archive(false);
    show(false);
    setEdit(-1);
    change(false);
    fail("");
    api("vault")
      .then(setData)
      .catch((e) => fail(String(e)));
  };
  useEffect(() => {
    lock();
    return () => {
      generation.current++;
    };
  }, []);
  useEffect(() => {
    let timer: number;
    const touch = () => {
      clearTimeout(timer);
      if (session)
        timer = window.setTimeout(
          lock,
          (Number(localStorage.lockMinutes) || 2) * 60000,
        );
    };
    const hidden = () => {
      if (document.hidden) lock();
    };
    touch();
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [session]);
  async function saveVault(s: Session, g: number) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        s.key,
        str(JSON.stringify(s.items)),
      ),
    );
    const payload = encode(Uint8Array.from([...s.salt, ...iv, ...ciphertext]));
    if (g !== generation.current || document.hidden) return;
    if (payload.length > 180000) throw Error("Vault is full.");
    const r = await api("vault", { rev: s.rev, payload });
    if (g !== generation.current || document.hidden) return;
    set({ ...s, rev: r.rev });
    setData({ payload, rev: r.rev });
    setEdit(-1);
    show(false);
    change(false);
  }
  async function attempt(f: (g: number) => Promise<void>) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await f(generation.current);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  useDeviceBack(()=>{
    if(!rotate&&edit<0)return false;
    if(!busy){setEdit(-1);show(false);change(false);fail("")}
    return true;
  },true);
  const fresh = rotate || !data?.payload;
  return (
    <section className="panel vault" key={generation.current}>
      <div className="line">
        <h2>
          <LockKeyhole /> {session ? t("Private vault") : t("Vault locked")}
        </h2>
        {session && <button onClick={lock}>{t("Lock")}</button>}
      </div>
      {error && <p role="alert">{t(error)}</p>}
      {!session || rotate ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            let f = new FormData(e.currentTarget);
            attempt(async (g) => {
              if (!data || !crypto.subtle)
                throw Error("Secure storage unavailable.");
              const pass = String(f.get("password"));
              if (fresh && pass !== f.get("again"))
                throw Error("Passphrases do not match.");
              const bytes = fresh
                ? crypto.getRandomValues(new Uint8Array(16))
                : decode(data.payload!);
              const salt = bytes.slice(0, 16),
                key = await derive(pass, salt);
              if (g !== generation.current || document.hidden) return;
              if (fresh)
                return saveVault(
                  { salt, key, rev: data.rev, items: session?.items || [] },
                  g,
                );
              let items;
              try {
                items = JSON.parse(
                  new TextDecoder().decode(
                    await crypto.subtle.decrypt(
                      { name: "AES-GCM", iv: bytes.slice(16, 28) },
                      key,
                      bytes.slice(28),
                    ),
                  ),
                );
                if(!Array.isArray(items)||items.some(x=>typeof x?.name!=="string"||typeof x?.value!=="string"||["group","profile"].some(k=>x[k]!=null&&typeof x[k]!=="string")||(x.changes!=null&&!Array.isArray(x.changes))))throw Error()
              } catch {
                throw Error("Incorrect passphrase or damaged vault.");
              }
              if (g === generation.current)
                set({ key, salt, items, rev: data.rev });
            });
          }}
        >
          <p>
            {" "}
            {t(
              "Encrypted before storage. Keep a separate backup. A lost passphrase cannot be recovered. Preview feature for test credentials.",
            )}{" "}
          </p>
          <label>
            {rotate ? t("New passphrase") : t("Master passphrase")}
            <input
              type="password"
              name="password"
              minLength={12}
              autoComplete="off"
              required
              placeholder={t("At least 12 characters")}
            />
          </label>
          {fresh && (
            <label>
              {" "}
              {t("Confirm passphrase")}{" "}
              <input name="again" type="password" autoComplete="off" required />
            </label>
          )}
          <button className="primary" disabled={!data || busy}>
            {rotate
              ? t("Save passphrase")
              : fresh
                ? t("Create vault")
                : t("Unlock")}
          </button>
          {rotate && <button type="button" disabled={busy} onClick={()=>{change(false);fail("")}}>{t("Cancel")}</button>}
        </form>
      ) : (
        <>
          {edit<0&&<>
          <p>
            <ShieldCheck />{" "}
            {t("Locks after inactivity or when you leave this view.")}{" "}
          </p>
          <div className="actions">
            <button
              className="primary" disabled={busy || edit>=0}
              onClick={() => {
                show(false);archive(false);filter("");
                setEdit(session.items.length);
              }}
            >
              <Plus /> {t("Add secret")}{" "}
            </button>
            <button disabled={busy || edit>=0} onClick={() => {fail("");change(true)}}>
              {t("Change passphrase")}
            </button>
          </div>
          <div className="actions"><input type="search" placeholder={l("Поиск по группе, профилю или имени","Group, profile or name")} value={query} onChange={e=>filter(e.target.value)}/><button disabled={busy || edit>=0} onClick={()=>{setEdit(-1);archive(!archived)}}>{archived?l("Активные","Active"):l("Архив","Archive")}</button></div>
          </>}
          {edit >= 0 && (
            <form
              key={edit}
              onSubmit={(e) => {
                e.preventDefault();
                const v = new FormData(e.currentTarget),
                  items = session.items.slice();
                const old=items[edit],changed=old?.value!==v.get("value"),time=Date.now()
                items[edit] = {
                  group:String(v.get("group")).trim(),profile:String(v.get("profile")).trim(),
                  rev:(old?.rev||(old?1:0))+(changed?1:0),updated:time,archived:old?.archived||false,
                  changes:changed?[time,...(old?.changes||[])].slice(0,12):old.changes,
                  name: String(v.get("name")),
                  value: String(v.get("value")),
                };
                attempt((g) => saveVault({ ...session, items }, g));
              }}
            >
              <strong>{session.items[edit]?l("Изменить секрет","Edit secret"):t("Add secret")}</strong>
              <label>
                {" "}
                {t("Label")}{" "}
                <input
                  name="name"
                  required
                  defaultValue={session.items[edit]?.name}
                  maxLength={80}
                />
              </label>
              <label>
                {" "}
                {l("Группа","Group")}<input name="group" maxLength={80} defaultValue={session.items[edit]?.group}/>
              </label>
              <label>{l("Профиль или окружение","Profile or environment")}<input name="profile" maxLength={80} defaultValue={session.items[edit]?.profile}/></label>
              {session.items[edit]&&<div className="actions"><button type="button" onClick={()=>attempt(g=>saveVault({...session,items:session.items.map((x,i)=>i===edit?{...x,archived:!x.archived}:x)},g))}>{archived?l("Восстановить","Restore"):l("В архив","Archive entry")}</button>
              <small>{l("История смены значения","Rotation history")} · {(session.items[edit]?.changes||[]).map(d=>new Date(d).toLocaleDateString(ru()?"ru":"en")).join(" · ")||"—"}</small></div>}
              <label>{t("Value")}{" "}
                <input
                  type={reveal ? "text" : "password"}
                  autoComplete="off"
                  name="value"
                  required
                  defaultValue={session.items[edit]?.value}
                  maxLength={2000}
                />
              </label>
              <div className="actions">
                <button type="button" aria-pressed={reveal} onClick={() => show(!reveal)}>
                  {reveal ? <EyeOff /> : <Eye />} {reveal?l("Скрыть","Hide"):t("Reveal")}{" "}
                </button>
                <button className="primary" disabled={busy}>
                  {" "}
                  {t("Save secret")}{" "}
                </button>
                <button type="button" onClick={() => {show(false);fail("");setEdit(-1)}}>
                  {" "}
                  {t("Cancel")}{" "}
                </button>
              </div>
              {session.items[edit] && (
                <button
                  className="danger"
                  type="button"
                  onClick={() => {
                    if (window.confirm(t("Remove this secret?")))
                      attempt((g) =>
                        saveVault(
                          {
                            ...session,
                            items: session.items.filter((_, i) => i !== edit),
                          },
                          g,
                        ),
                      );
                  }}
                >
                  <Trash2 /> {t("Delete secret")}{" "}
                </button>
              )}
            </form>
          )}
          {edit<0&&!session.items.some(x=>!!x.archived===archived&&[x.name,x.group,x.profile].join(" ").toLowerCase().includes(query.toLowerCase()))&&<p>{query?l("Ничего не найдено","No matches"):archived?l("Архив пуст","Archive is empty"):l("Секретов пока нет","No secrets yet")}</p>}
          {edit<0&&session.items.map((x, i) => !!x.archived===archived&&[x.name,x.group,x.profile].join(" ").toLowerCase().includes(query.toLowerCase())&&(
            <button
              className="row" disabled={busy || edit>=0}
              key={i}
              onClick={() => {
                show(false);
                setEdit(i);
              }}
            >
              <LockKeyhole />
              <span>{x.name}<small>{[x.group,x.profile,"v"+(x.rev||1)].filter(Boolean).join(" · ")}</small></span>
            </button>
          ))}
        </>
      )}
    </section>
  );
}
