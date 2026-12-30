import { Browse,fileKind } from "./Browse";
import { Drive, FileProgress } from "./Drive";
import { ru, t } from "./i18n";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";
async function chooseFile() {
  const path = await pickFile({ multiple: false, directory: false });
  if (!path) return;
  const data = await readFile(path);
  if (!data.length || data.length > 5242880)
    throw Error(t("Choose a nonempty file up to 5 MiB"));
  return {
    name: decodeURIComponent(path.split(/[\\/]/).pop() || "file")
      .split("/")
      .pop(),
    content: encode(data),
  };
}
import { useEffect, useState } from "react";
import {
  Cloud,
  FileText,
  Upload,
  Download,
  Trash2,
  HardDrive,
  Share2,
  RefreshCw,
} from "lucide-react";
import {
  api,
  share,
  str,
  mobile,
  saveFile,
  encode,
  decode,
  stamp,
  type Document,
} from "./api";
export function Files({ remote }: { remote: boolean }) {
  const [bucket, toggle] = useState(false);
  return (
    <>
      {!remote && (
        <div className="actions file-source">
          <button
            aria-pressed={!bucket}
            className={bucket ? "" : "primary"}
            onClick={() => toggle(false)}
          >
            {t("On device")}
          </button>
          <button
            aria-pressed={bucket}
            className={bucket ? "primary" : ""}
            onClick={() => toggle(true)}
          >
            S3
          </button>
        </div>
      )}
      {remote || bucket ? (
        <StoredFiles remote={remote} />
      ) : (
        <Drive
          ru={ru()}
          request={api}
          pick={chooseFile}
          save={saveFile}
          share={share}
        />
      )}
    </>
  );
}
function StoredFiles({ remote }: { remote: boolean }) {
  const [cfg, config] = useState<Record<string, any> | null>(null),
    [setup, connect] = useState(!remote),
    [list, set] = useState<{ backend: string; files: Document[] }>({
      backend: "",
      files: [],
    }),
    [status, msg] = useState(""),
    [busy, loading] = useState(false),
    [listing, setListing] = useState(remote),
    [failed, setFailed] = useState(false),
    [preview, review] = useState<{ id: string; text: string } | null>(null),
    [remove, del] = useState("");
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    loading(true);
    msg("");
    try {
      await fn();
    } catch (e) {
      msg(e instanceof Error ? e.message : String(e));
    } finally {
      loading(false);
    }
  }
  async function load(c = cfg) {
    setListing(true);
    setFailed(false);
    try {
      const data = await (c ? api("s3-list", { config: c }) : api("files"));
      if (!Array.isArray(data?.files))
        throw Error(
          ru() ? "Список файлов недоступен" : "File list unavailable",
        );
      review(null);
      set(data);
      config(c);
      connect(false);
      del("");
    } catch (e) {
      setFailed(true);
      throw e;
    } finally {
      setListing(false);
    }
  }
  useEffect(() => {
    if (remote) run(() => load());
  }, []);
  const file = (op: string, id: string, data?: object) =>
    cfg
      ? api("s3-" + op, { id, config: cfg, ...data })
      : api(({ get: "file", put: "files", delete: "delete-file" } as any)[op], {
          id,
          ...data,
        });
  return (
    <section className="panel">
      <div className="line">
        <h2>
          {cfg ? <Cloud /> : <HardDrive />}
          {remote ? t(list.backend) || t("Storage") : "S3"}
        </h2>
        {!setup && (remote || cfg) && (
          <button
            disabled={busy}
            aria-label={ru() ? "Обновить файлы" : "Refresh files"}
            onClick={() => run(() => load())}
          >
            <RefreshCw />
          </button>
        )}
        {!remote && (
          <button
            disabled={busy}
            onClick={() => {
              msg("");
              setFailed(false);
              if (cfg) {
                config(null);
                set({ backend: "", files: [] });
                review(null);
                del("");
                connect(true);
              } else connect(!setup);
            }}
          >
            {cfg ? t("Disconnect S3") : setup ? t("Cancel") : t("Connect S3")}
          </button>
        )}
      </div>
      <p>
        {" "}
        {t(
          "Files up to 5 MiB. Review private documents before sharing. Files are separate from your encrypted vault.",
        )}{" "}
      </p>
      {(listing || busy) && <FileProgress ru={ru()} listing={listing} />}
      {!busy && failed && !setup && (
        <button onClick={() => run(() => load())}>
          {ru() ? "Повторить" : "Retry"}
        </button>
      )}
      {!busy &&
        !listing &&
        !failed &&
        !setup &&
        (remote || cfg) &&
        !list.files.length && (
          <p>{ru() ? "В хранилище пока нет файлов" : "Storage is empty"}</p>
        )}
      {setup ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const c = Object.fromEntries(new FormData(e.currentTarget));
            run(() => load(c));
          }}
        >
          <p>
            {" "}
            {t(
              "Use a private bucket with limited credentials. Keys stay in memory until you leave Files. Only the community-device/ prefix is used. Storage and transfer may incur fees.",
            )}{" "}
          </p>
          {["endpoint", "region", "bucket", "access", "secret"].map((k, i) => (
            <label key={k}>
              {t(
                [
                  "HTTPS endpoint",
                  "Region",
                  "Bucket",
                  "Access key ID",
                  "Secret access key",
                ][i],
              )}
              <input
                required
                autoComplete="off"
                name={k}
                defaultValue={
                  ["https://s3.us-east-1.amazonaws.com", "us-east-1"][i]
                }
                type={i >= 3 ? "password" : "text"}
              />
            </label>
          ))}
          <button disabled={busy} className="primary">
            {" "}
            {t("Connect bucket")}{" "}
          </button>
        </form>
      ) : !remote && !cfg ? null : (
        <>
          <button
            className="upload"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const value = await chooseFile();
                if (!value) return;
                await file("put", "", {
                  name: value.name,
                  data: value.content,
                });
                await load();
                msg("Uploaded");
              })
            }
          >
            <Upload />
            {t("Upload file")}
          </button>
          <Browse rows={list.files} ru={ru()} label={f=>f.name} title={ru()?"Поиск файлов":"Find files"} search={f=>f.name} facets={[[ru()?"Тип":"Type",f=>fileKind(f,ru())]]}>{slice=>slice.map((f) => (
            <div key={f.id}>
              <div className="row">
                <FileText />
                <div className="grow">
                  <b>{f.name}</b>
                  <small>
                    {Math.ceil(f.size / 1024)} {t("KiB ·")} {stamp(f.at)}
                  </small>
                </div>
                <button
                  aria-label={t("Review for agent") + " " + f.name}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      review(null);
                      const bytes = decode(await file("get", f.id));
                      let text: string;
                      try {
                        text = new TextDecoder("utf-8", { fatal: true }).decode(
                          bytes,
                        );
                        if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text))
                          throw Error();
                      } catch {
                        throw Error(
                          "Only UTF-8 text can be shared with an agent.",
                        );
                      }
                      review({
                        id: f.id,
                        text: Array.from(text.slice(0, 8000))
                          .slice(0, 2000)
                          .join(""),
                      });
                    })
                  }
                >
                  <Share2 />
                </button>
                <button
                  aria-label={t("Download")}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (
                        await saveFile(f.name, decode(await file("get", f.id)))
                      )
                        msg("Saved");
                    })
                  }
                >
                  <Download />
                </button>
                <button
                  aria-label={t("Delete file")}
                  aria-expanded={remove === f.id}
                  className="danger"
                  disabled={busy}
                  onClick={() => del(remove === f.id ? "" : f.id)}
                >
                  <Trash2 />
                </button>
              </div>
              {remove === f.id && (
                <div className="confirm-row">
                  <strong>
                    {t("Delete file")} · {f.name}?
                  </strong>
                  <button disabled={busy} onClick={() => del("")}>
                    {t("Cancel")}
                  </button>
                  <button
                    disabled={busy}
                    className="danger"
                    onClick={() =>
                      run(async () => {
                        await file("delete", f.id);
                        del("");
                        await load();
                      })
                    }
                  >
                    {t("Confirm")}
                  </button>
                </div>
              )}
              {preview?.id === f.id && (
                <section className="review">
                  <b>
                    {t("Review for")}{" "}
                    {mobile ? "Stanley Assist" : t("your agent")}
                  </b>
                  <p>
                    {" "}
                    {t(
                      "Starts with up to 2,000 characters. Remove secrets and private data. Only the text below will be shared.",
                    )}{" "}
                  </p>
                  <textarea
                    rows={7}
                    aria-label={t("Excerpt")}
                    value={preview.text}
                    onChange={(e) => review({ id: f.id, text: e.target.value })}
                  />
                  <small>
                    {str(preview.text).length} {t("/ 8,000 bytes")}
                  </small>
                  <div className="actions">
                    <button
                      className="primary"
                      disabled={
                        busy ||
                        !preview.text.trim() ||
                        str(preview.text).length > 8000
                      }
                      onClick={() =>
                        run(async () => {
                          await share(preview.text);
                          review(null);
                          msg(
                            mobile ? t("Choose Stanley Assist") : t("Copied"),
                          );
                        })
                      }
                    >
                      {mobile ? t("Share via device") : t("Copy excerpt")}
                    </button>
                    <button onClick={() => review(null)}>{t("Cancel")}</button>
                  </div>
                </section>
              )}
            </div>
          ))}</Browse>
        </>
      )}
      {!busy && status && <p role={failed ? "alert" : "status"}>{t(status)}</p>}
    </section>
  );
}
