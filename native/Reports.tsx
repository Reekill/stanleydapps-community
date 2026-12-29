import { t, ru } from "./i18n";
import { useEffect, useState, useRef } from "react";
import { FileText, FolderDown, Download, Share2 } from "lucide-react";
import {
  api,
  saveFile,
  encode,
  str,
  share,
  report,
  mobile,
  type Service,
} from "./api";
export function Reports({
  services,
  first,
}: {
  services: Service[];
  first: string;
}) {
  const [id, select] = useState(first),
    [period, windowSize] = useState(Number(localStorage.reportDays) || 7),
    [draft, edit] = useState(""),
    [status, msg] = useState(""),
    [loading,load]=useState(false);
  const drafts = useRef(new Map<string, string>());
  const service = services.find((s) => s.id === id) || services[0],
    key = service?.id + "/" + period;
  useEffect(() => {
    let alive = true;
    msg("");
    edit("");
    const saved = drafts.current.get(key);
    load(saved===undefined&&!!service);
    if (saved !== undefined) edit(saved);
    else if (service)
      api("report/" + key)
        .then((r) => {
          if (alive && !drafts.current.has(key)) edit(report(service, r, period));
        })
        .catch((e) => {
          if (alive) msg(String(e));
        }).finally(()=>{if(alive)load(false)});
    return () => {
      alive = false;
    };
  }, [key]);
  const [saving, setSaving] = useState(false);
  const name = "maintenance-" + period + "d-" + new Date().toISOString().replace(/[:.]/g, "-") + ".txt";
  return (
    <section className="panel">
      <div className="line">
        <h2>
          <FileText /> {t("Maintenance summary")}{" "}
        </h2>
      </div>
      <div className="pair">
        <label>
          {" "}
          {t("Service")}{" "}
          <select value={service?.id} onChange={(e) => select(e.target.value)}>
            {services.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name} · {s.host}
              </option>
            ))}
          </select>
        </label>
        <label>
          {" "}
          {t("Window")}{" "}
          <select
            value={period}
            onChange={(e) => windowSize(Number(e.target.value))}
          >
            {[1, 7, 30].map((i) => (
              <option value={i} key={i}>
                {i} {t(i === 1 ? "day" : "days")}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        {" "}
        {t(
          "Review the draft before sharing. Save edits before leaving this view.",
        )}{" "}
      </p>
      <textarea
        rows={10}
        aria-busy={loading}
        placeholder={loading?(ru()?"Загружаем отчёт…":"Loading report…"):""}
        aria-label={t("Report")}
        value={draft}
        onChange={(e) => {
          edit(e.target.value);
          drafts.current.set(key, e.target.value);
        }}
      />
      <div className="actions">
        <button
          className="primary"
          disabled={!draft || saving}
          onClick={() => {
            setSaving(true);
            api("files", { data: encode(str(draft)), name })
              .then(() => msg("Saved to Files"))
              .catch((e) => msg(String(e)))
              .finally(()=>setSaving(false));
          }}
        >
          <FolderDown /> {t("Save to Files")}{" "}
        </button>
        <button
          disabled={!draft}
          onClick={() =>
            saveFile(name, str(draft))
              .then((ok) => ok && msg("Exported"))
              .catch((e) => msg(String(e)))
          }
        >
          <Download /> {t("Export")}{" "}
        </button>
        <button
          disabled={!draft}
          onClick={() =>
            share(draft)
              .then(() => msg(mobile ? t("Share menu opened") : t("Copied")))
              .catch((e) => msg(String(e)))
          }
        >
          <Share2 />
          {mobile ? t("Share") : t("Copy")}
        </button>
      </div>
      <p role="status">{t(status)}</p>
    </section>
  );
}
