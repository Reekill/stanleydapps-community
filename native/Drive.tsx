import { Browse,fileKind } from "./Browse";
import { persist } from "./preferences";
import { useDeviceBack } from "./deviceBack";
import { useEffect, useRef, useState } from "react";
import {
  Folder,
  FileText,
  FolderPlus,
  Upload,
  RefreshCw,
  Database,
  LayoutGrid,
  List,
  LockKeyhole,
  ChevronRight,
  ChevronDown,
  X,
} from "lucide-react";
import "./drive.css";
type Action = (op: string, b: any) => Promise<any>;
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const base64 = (s: string) => {
  let a = "";
  for (const x of new TextEncoder().encode(s)) a += String.fromCharCode(x);
  return btoa(a);
};
export function FileProgress({
  ru,
  listing = true,
}: {
  ru: boolean;
  listing?: boolean;
}) {
  return (
    <div className="file-progress" role="status" aria-live="polite">
      <span aria-hidden="true" />
      {listing
        ? ru
          ? "Загружаем файлы…"
          : "Loading files…"
        : ru
          ? "Выполняем операцию…"
          : "Working…"}
    </div>
  );
}
export function Drive({
  ru,
  cloud = false,
  request,
  pick,
  save,
  share,
}: {
  ru: boolean;
  cloud?: boolean;
  request: Action;
  pick: () => Promise<any>;
  save?: (s: string, b: Uint8Array) => Promise<boolean>;
  share?: (s: string) => Promise<void>;
}) {
  const l = (en: string, ruText: string) => (ru ? ruText : en);
  const [region, setRegion] = useState(
      localStorage.driveRegion === "ru" ? "ru" : "eu",
    ),
    [parent, go] = useState(""),
    [rows, set] = useState<any[]>([]),
    [query, search] = useState(""),
    [sort, order] = useState(localStorage.driveSort || "name"),
    [grid, view] = useState(localStorage.driveView === "grid"),
    [busy, wait] = useState(true),
    [listing, setListing] = useState(true),
    [listError, setListError] = useState(false),
    [notice, msg] = useState(""),
    [row, select] = useState<any>({}),
    [mode, show] = useState(""),
    [name, rename] = useState(""),
    [dst, target] = useState(""),
    [content, edit] = useState(""),
    [data, upload] = useState(""),
    [code, key] = useState(""),
    [priv, protect] = useState(true),
    [acl, access] = useState<any>({}),
    [hint, note] = useState(""),
    [ttl, expire] = useState("none"),
    [email, editor] = useState(""),
    [password, pass] = useState(""),
    [confirmation, confirm] = useState("");
  const [discard, askDiscard] = useState(false);
  const initialText = useRef("");
  const lock = useRef(false),
    dialog = useRef<HTMLDialogElement>(null);
  const req = (op: string, b: any = {}) =>
    request((cloud ? "storage-" : "drive-") + op, {
      region,
      path: parent,
      ...b,
    });
  const path = (p: string, n: string) => [p, n].filter(Boolean).join("/");
  const dir = (id: string) => {
    const result: any[] = [];
    let x = id;
    while (x && result.length < rows.length) {
      const f = rows.find((i) => i.id === x);
      if (!f) break;
      result.unshift(f);
      x = f.parent;
    }
    return result;
  };
  const crumbs = cloud
    ? parent
        .split("/")
        .filter(Boolean)
        .map((name, i, a) => ({ name, id: a.slice(0, i + 1).join("/") }))
    : dir(parent);
  const display = (id: string) =>
    "/" +
    dir(id)
      .map((r) => r.name)
      .join("/");
  const when = (r: any) => new Date(r.mtime || r.at || 0).getTime();
  const items = rows
    .filter(
      (r) =>
        (cloud || r.parent === parent) &&
        r.name.toLowerCase().includes(query.toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(b.isDir) - Number(a.isDir) ||
        (sort === "size"
          ? b.size - a.size
          : sort === "date"
            ? when(b) - when(a)
            : a.name.localeCompare(b.name, ru ? "ru" : "en", {
                numeric: true,
              })),
    );
  async function run(f: () => Promise<any>) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    msg("");
    try {
      await f();
    } catch (e) {
      const s = e instanceof Error ? e.message : String(e);
      const errors: Record<string, string> = {
        Offline: "Нет подключения. Проверьте сеть и повторите попытку.",
        "File changed": "Файл изменился. Обновите список.",
        "Invalid destination": "Нельзя перемещать папку внутрь себя",
        "Empty the folder first": "Сначала очистите папку",
        "Name already exists": "Это имя уже занято",
        "Invalid file name": "Проверьте имя файла",
        "Select a nonempty file up to 5 MiB": "Выберите непустой файл до 5 МиБ",
      };
      msg(
        ru
          ? errors[s] || s
          : /[а-я]/i.test(s)
            ? /кодовую/.test(s)
              ? "Check the code phrase"
              : /изменился/.test(s)
                ? "File changed. Refresh the list."
                : /очистите/.test(s)
                  ? "Empty the folder first"
                  : /существует/.test(s)
                    ? "Name already in use"
                    : "Request failed. Refresh and check access, file size and path."
            : s,
      );
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  async function load() {
    setListing(true);
    setListError(false);
    try {
      const a = await req("list");
      if (!Array.isArray(a))
        throw Error(l("File list unavailable", "Список файлов недоступен"));
      set(a);
      if (!cloud && parent && !a.some((r: any) => r.id === parent)) go("");
    } catch (e) {
      setListError(true);
      throw e;
    } finally {
      setListing(false);
    }
  }
  useEffect(() => {
    set([]);
    search("");
    void run(load);
  }, [region, parent]);
  useEffect(() => {
    if (mode) dialog.current?.showModal();
    else dialog.current?.close();
  }, [mode]);
  function open(m = "", r: any = {}) {
    msg("");
    askDiscard(false);
    initialText.current = "";
    select(r);
    rename(r.name || "");
    target(parent);
    edit("");
    upload("");
    protect(r.isPrivate ?? true);
    access({});
    note("");
    key("");
    expire("none");
    pass("");
    editor("");
    confirm("");
    show(m);
  }
  useDeviceBack(() => {
    if (!parent) return false;
    if (!lock.current) go(crumbs.at(-2)?.id || "");
    return true;
  }, true);
  const existing = !!row.name,
    creating = ["new", "upload", "mkdir"].includes(mode),
    visibility = cloud && ["visibility", "upload", "new"].includes(mode),
    typed = mode === "delete" || (visibility && !priv),
    limit = cloud ? 8 : 5;
  const titles: Record<string, string> = {
    mkdir: l("New folder", "Новая папка"),
    new: l("New text file", "Новый текстовый файл"),
    upload: l("Upload", "Загрузить"),
    move: l("Rename or move", "Переименовать или переместить"),
    delete: l("Delete", "Удалить"),
    save: l("Edit text", "Изменить текст"),
    visibility: l("Access", "Доступ"),
    ttl: l("Auto-delete", "Автоудаление"),
    editors: l("Editors", "Редакторы"),
    add: l("Add editor", "Добавить редактора"),
    remove: l("Remove editor", "Удалить редактора"),
    password: l("Change password", "Сменить пароль"),
    revoke: l("Revoke token", "Отозвать токен"),
  };
  async function read(download = false) {
    if (cloud && download) {
      const result = await req("download", { path: row.path, code });
      if (!result?.cancelled)
        msg(l("File saved on device", "Файл сохранён на устройстве"));
      return;
    }
    const data = bytes(
      cloud
        ? await req("read", { path: row.path, code })
        : await request("file", { id: row.id }),
    );
    if (download) {
      if (await save?.(row.name, data))
        msg(l("File saved on device", "Файл сохранён на устройстве"));
      return;
    }
    try {
      if (data.includes(0) || data.length > 524288) throw Error();
      initialText.current = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(data);
      edit(initialText.current);
      show("save");
    } catch {
      throw l(
        "Text only, UTF-8 up to 512 KiB",
        "Только текст UTF-8 до 512 КиБ",
      );
    }
  }
  async function commit() {
    const n = name.trim().normalize("NFC");
    if (!n || n.includes("/") || n.includes("\\") || n === "." || n === "..")
      throw l("Invalid name", "Недопустимое имя");
    const payload =
      mode === "upload"
        ? data
        : ["save", "new"].includes(mode)
          ? base64(content)
          : undefined;
    if (
      payload != null &&
      (!payload.length || atob(payload).length > limit * 1048576)
    )
      throw l("Check size", "Проверьте размер");
    if (typed && confirmation !== n)
      throw l("Confirm the exact name", "Подтвердите точное имя");
    if (cloud)
      await req(mode === "new" ? "upload" : mode, {
        path: creating ? path(parent, n) : row.path,
        mtime: row.mtime,
        size: row.size,
        wasPrivate: row.isPrivate,
        expiresAt: row.expiresAt,
        isDir: !!row.isDir,
        private: priv,
        confirmed: true,
        confirm: confirmation,
        code: visibility && priv ? code : "",
        hint: visibility && priv ? hint : "",
        ttl,
        to: path(dst.replace(/^\/+|\/+$/g, ""), n),
        email,
        password,
        content: mode === "save" ? content : undefined,
        data: mode === "save" ? undefined : payload,
      });
    else
      await req(creating ? "new" : mode === "delete" ? "delete" : "edit", {
        id: row.id,
        at: row.at,
        name: n,
        parent: dst,
        isDir: mode === "mkdir",
        confirmed: true,
        data: payload,
      });
    open();
    await load();
    msg(l("Changes saved", "Изменения сохранены"));
  }
  const menu = (k: string) => (
    <button
      type="button"
      key={k}
      onClick={() => {
        msg("");
        show(k);
      }}
    >
      {titles[k]}
    </button>
  );
  const close = () => {
    if (lock.current) return;
    if (discard) {
      askDiscard(false);
      return;
    }
    if (
      (mode === "save" || mode === "new") &&
      content !== initialText.current
    ) {
      askDiscard(true);
      return;
    }
    open();
  };
  return (
    <div className="drive">
      <fieldset aria-busy={busy} disabled={busy}>
        <div className="dbar drive-head">
          <strong>{l("File manager", "Файловый менеджер")}</strong>
          {cloud && (
            <button
              className="cache"
              aria-label={l("Cache status", "Состояние кеша")}
              title={l("Cache status", "Состояние кеша")}
              onClick={() =>
                run(async () => {
                  const status = await req("cache");
                  msg(
                    status.enabled
                      ? l(
                          "Public cache enabled",
                          "Кеш публичных файлов включён",
                        )
                      : l(
                          "Public cache disabled",
                          "Кеш публичных файлов выключен",
                        ),
                  );
                })
              }
            >
              <Database />
            </button>
          )}
          {cloud &&
            ["eu", "ru"].map((x) => (
              <button
                key={x}
                aria-pressed={region === x}
                onClick={() => {
                  persist("driveRegion", x);
                  setRegion(x);
                  go("");
                }}
              >
                {x.toUpperCase()}
              </button>
            ))}
          <button
            className={listing ? "drive-refresh loading" : "drive-refresh"}
            aria-label={l("Refresh files", "Обновить файлы")}
            onClick={() => run(load)}
          >
            <RefreshCw />
          </button>
        </div>
        <div className="dcrumb">
          <button onClick={() => go("")}>{l("Root", "Корень")}</button>
          {crumbs.map((c) => (
            <button key={c.id} onClick={() => go(c.id)}>
              <ChevronRight />
              {c.name}
            </button>
          ))}
        </div>
        <div className="dbar drive-filters">
          <input
            aria-label={l("Search folder", "Поиск в папке")}
            type="search"
            placeholder={l("Search folder", "Поиск в папке")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <div className="drive-order">
            <select
              aria-label={l("Sort", "Сортировка")}
              value={sort}
              onChange={(e) => {
                persist("driveSort", e.target.value);
                order(e.target.value);
              }}
            >
              <option value="name">{l("Name", "Имя")}</option>
              <option value="size">{l("Size", "Размер")}</option>
              <option value="date">{l("Date", "Дата")}</option>
            </select>
            <ChevronDown aria-hidden="true" />
          </div>
          <button
            aria-pressed={grid}
            aria-label={l("Change view", "Вид")}
            onClick={() => {
              persist("driveView", grid ? "list" : "grid");
              view(!grid);
            }}
          >
            {grid ? <List /> : <LayoutGrid />}
          </button>
        </div>
        <div className="dbar drive-actions">
          <button onClick={() => open("mkdir")}>
            <FolderPlus />
            {l("Folder", "Папка")}
          </button>
          <button onClick={() => open("new")}>
            <FileText />
            {l("File", "Файл")}
          </button>
          <button
            className="primary"
            onClick={() =>
              run(async () => {
                const v = await pick();
                if (v && !v.cancelled) {
                  open("upload");
                  rename(v.name);
                  upload(v.content);
                }
              })
            }
          >
            <Upload />
            {titles.upload}
          </button>
        </div>
        {busy && !mode && <FileProgress ru={ru} listing={listing} />}
        {!listing && !listError && (
          <small>
            {l("Items", "Объектов")} {items.length} · {l("Up to", "До")} {limit}{" "}
            {l("MiB", "МиБ")}
          </small>
        )}
        {!mode && notice && (
          <p role={listError ? "alert" : "status"}>{notice}</p>
        )}
        {!busy && listError && (
          <button className="file-retry" onClick={() => run(load)}>
            <RefreshCw />
            {l("Retry", "Повторить")}
          </button>
        )}
        {!busy && !items.length && !listError && (
          <p>
            {query
              ? l("No matches", "Совпадений нет")
              : l("This folder is empty", "Папка пуста")}
          </p>
        )}
        <Browse<any> key={region+":"+parent} rows={items} ru={ru} size={grid?12:10} title={l("Folder contents","Содержимое папки")} scope={query+sort}
        facets={[[l("Type","Тип"),r=>fileKind(r,ru)],[l("Size","Размер"),r=>r.isDir?l("Folder","Папка"):r.size<1048576?"< 1 MB":r.size<10485760?"1–10 MB":"> 10 MB"]]}>
        {slice=><div className={grid ? "ditems gridview" : "ditems"}>
          {slice.map((r) => (
            <div key={r.path || r.id}>
              <button
                onClick={() =>
                  r.isDir ? go(r.path || r.id) : open("actions", r)
                }
              >
                {r.isDir ? <Folder /> : <FileText />}
                <span>
                  {r.name}
                  {r.isPrivate && <LockKeyhole />}
                  <small>
                    {!r.isDir &&
                      (r.size < 1024
                        ? r.size + l(" B · ", " Б · ")
                        : (r.size / 1024).toFixed(1) + l(" KB · ", " КБ · "))}
                    {when(r) > 0
                      ? new Date(when(r)).toLocaleDateString(ru ? "ru" : "en")
                      : ""}
                    {r.expiresAt > 0
                      ? " · " +
                        l("Until ", "До ") +
                        new Date(r.expiresAt).toLocaleString(ru ? "ru" : "en")
                      : ""}
                  </small>
                </span>
              </button>
              <button
                aria-label={l("Actions for ", "Действия для ") + r.name}
                onClick={() => open("actions", r)}
              >
                •••
              </button>
            </div>
          ))}
        </div>}</Browse>
      </fieldset>
      <dialog
        ref={dialog}
        aria-labelledby="file-dialog-title"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <fieldset disabled={busy}>
          <div className="dbar">
            <strong id="file-dialog-title">{titles[mode] || row.name}</strong>
            <button onClick={close} aria-label={l("Close", "Закрыть")}>
              <X />
            </button>
          </div>
          {existing && mode !== "actions" && <p>{row.path || row.name}</p>}
          {discard ? (
            <div className="confirm-row">
              <strong>
                {l("Discard unsaved text?", "Забыть несохранённый текст?")}
              </strong>
              <button onClick={() => askDiscard(false)}>
                {l("Keep editing", "Продолжить")}
              </button>
              <button className="danger" onClick={() => open()}>
                {l("Discard", "Забыть")}
              </button>
            </div>
          ) : mode === "actions" ? (
            <>
              {cloud && !row.isDir && (
                <>
                  <p>
                    {row.isPrivate
                      ? l("Private", "Закрытый")
                      : l("Public", "Открытый")}
                  </p>
                  {row.isPrivate && (
                    <label>
                      {l("Code phrase for reading", "Кодовая фраза для чтения")}
                      <input
                        type="password"
                        value={code}
                        onChange={(e) => key(e.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
              <div className="dmenu">
                {!row.isDir && (
                  <>
                    <button onClick={() => run(() => read())}>
                      {l("Open text", "Открыть текст")}
                    </button>
                    <button onClick={() => run(() => read(true))}>
                      {l("Download", "Скачать")}
                    </button>
                  </>
                )}
                {menu("move")}
                {cloud && !row.isDir && (
                  <>
                    <button
                      onClick={() =>
                        run(async () => {
                          await navigator.clipboard.writeText(
                            await req("link", { path: row.path }),
                          );
                          msg(
                            l(
                              "Link copied without code",
                              "Ссылка скопирована без кода",
                            ),
                          );
                        })
                      }
                    >
                      {l("Copy link", "Скопировать ссылку")}
                    </button>
                    <button
                      onClick={() =>
                        run(async () => {
                          await navigator.clipboard.writeText(
                            await req("link", {
                              path: row.path,
                              alternate: true,
                            }),
                          );
                          msg(
                            l(
                              "Alternative link copied without code",
                              "Запасная ссылка скопирована без кода",
                            ),
                          );
                        })
                      }
                    >
                      {l(
                        "Copy alternative link",
                        "Скопировать запасную ссылку",
                      )}
                    </button>
                    <button
                      onClick={() => {
                        key("");
                        show("visibility");
                      }}
                    >
                      {titles.visibility}
                    </button>
                    {menu("ttl")}
                    {row.isPrivate && (
                      <button
                        onClick={() =>
                          run(async () => {
                            access(await req("editors", { path: row.path }));
                            show("editors");
                          })
                        }
                      >
                        {titles.editors}
                      </button>
                    )}
                  </>
                )}
                {menu("delete")}
              </div>
            </>
          ) : mode === "editors" ? (
            <>
              <p>{acl.hint}</p>
              {acl.editors?.map((e: string) => (
                <div key={e}>
                  <strong>{e}</strong>
                  <div className="dmenu">
                    {[
                      "password",
                      "remove",
                      ...(acl.tokens?.[e] ? ["revoke"] : []),
                    ].map((k) => (
                      <button
                        key={k}
                        onClick={() => {
                          editor(e);
                          show(k);
                        }}
                      >
                        {titles[k]}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {menu("add")}
            </>
          ) : (
            mode && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(commit);
                }}
              >
                {(creating || mode === "move") && (
                  <label>
                    {l("Name", "Имя")}
                    <input
                      required
                      maxLength={120}
                      value={name}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </label>
                )}
                {mode === "move" && (
                  <label>
                    {l(
                      "Destination folder (root = /)",
                      "Папка назначения (корень = /)",
                    )}
                    {cloud ? (
                      <input
                        placeholder="/"
                        value={dst}
                        onChange={(e) => target(e.target.value)}
                      />
                    ) : (
                      <select
                        value={dst}
                        onChange={(e) => target(e.target.value)}
                      >
                        <option value="">/</option>
                        {rows
                          .filter(
                            (i) =>
                              i.isDir &&
                              i.id !== row.id &&
                              !dir(i.id).some((v) => v.id === row.id),
                          )
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {display(i.id)}
                            </option>
                          ))}
                      </select>
                    )}
                  </label>
                )}
                {["save", "new"].includes(mode) && (
                  <>
                    <textarea
                      required
                      spellCheck={false}
                      rows={10}
                      aria-label={l("File contents", "Содержимое файла")}
                      value={content}
                      onChange={(e) => edit(e.target.value)}
                    />
                    {share && content && (
                      <button
                        type="button"
                        onClick={() => run(() => share(content.slice(0, 2000)))}
                      >
                        {l(
                          "Share first 2000 characters",
                          "Передать первые 2000 знаков",
                        )}
                      </button>
                    )}
                  </>
                )}
                {visibility && (
                  <>
                    <select
                      aria-label={l("Access", "Доступ")}
                      value={priv ? "private" : "public"}
                      onChange={(e) => protect(e.target.value === "private")}
                    >
                      <option value="private">
                        {l("Private", "Закрытый")}
                      </option>
                      <option value="public">{l("Public", "Открытый")}</option>
                    </select>
                    {priv ? (
                      <>
                        <label>
                          {l(
                            "New code phrase (ASCII)",
                            "Новая кодовая фраза (латиница)",
                          )}
                          <input
                            required
                            type="password"
                            autoComplete="new-password"
                            value={code}
                            onChange={(e) => key(e.target.value)}
                          />
                        </label>
                        <input
                          placeholder={l("Public hint", "Публичная подсказка")}
                          value={hint}
                          onChange={(e) => note(e.target.value)}
                        />
                      </>
                    ) : (
                      <p>
                        {l(
                          "Anyone with the link can read it. Access restrictions will be removed.",
                          "Файл станет общедоступным. Ограничения доступа будут сняты.",
                        )}
                      </p>
                    )}
                  </>
                )}
                {cloud &&
                  (mode === "ttl" || mode === "upload" || mode === "new") && (
                    <label>
                      {l(
                        "Automatically delete file",
                        "Автоматически удалить файл",
                      )}
                      <select
                        value={ttl}
                        onChange={(e) => expire(e.target.value)}
                      >
                        <option value="none">{l("Never", "Никогда")}</option>
                        {["12h", "24h", "7d", "30d"].map((t) => (
                          <option key={t} value={t}>
                            {ru ? t.replace("h", " ч").replace("d", " дн.") : t}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                {["add", "password", "revoke", "remove"].includes(mode) && (
                  <input
                    type="email"
                    required
                    placeholder="Email"
                    readOnly={mode !== "add"}
                    value={email}
                    onChange={(e) => editor(e.target.value)}
                  />
                )}
                {["add", "password"].includes(mode) && (
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    placeholder={l("New password", "Новый пароль")}
                    value={password}
                    onChange={(e) => pass(e.target.value)}
                  />
                )}
                {typed && (
                  <label>
                    {l(
                      "Type the name to confirm",
                      "Введите имя для подтверждения",
                    )}
                    <input
                      required
                      value={confirmation}
                      onChange={(e) => confirm(e.target.value)}
                    />
                  </label>
                )}
                <button
                  className={mode === "delete" ? "danger" : "primary"}
                  disabled={
                    typed && confirmation !== name.trim().normalize("NFC")
                  }
                >
                  {mode === "delete"
                    ? titles.delete
                    : l("Confirm changes", "Подтвердить изменения")}
                </button>
              </form>
            )
          )}
          {busy && mode && <FileProgress ru={ru} listing={listing} />}
          {notice && <p role="status">{notice}</p>}
        </fieldset>
      </dialog>
    </div>
  );
}
