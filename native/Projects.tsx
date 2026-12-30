import {Browse,Fold} from "./Browse";
import { t, ru } from "./i18n";
import { useState } from "react";
import { FolderKanban, Plus, ChevronRight, Pencil, Trash2 } from "lucide-react";
import { type Service } from "./api";

export type Project = { id: string; name: string };
export function Projects({
  projects,
  services,
  view,
  action,
  busy,
  add,
}: {
  projects: Project[];
  services: Service[];
  view: (s: Service) => void;
  action: (op: string, data: object, message?: string) => Promise<boolean>;
  busy: boolean;
  add: React.ReactNode;
}) {
  const [editing, edit] = useState<Project | null>(null);
  const [remove, confirm] = useState("");
  const [move, assign] = useState("");
  const groups = [...projects, { id: "", name: "Unassigned" }];
  return (
    <>
      <section className="panel">
        <div className="line">
          <h2>
            <FolderKanban /> {t("Service groups")}{" "}
          </h2>
          <button
            className="primary"
            onClick={() => edit({ id: "", name: "" })}
          >
            <Plus /> {t("New project")}{" "}
          </button>
        </div>
        <p>
          {" "}
          {t(
            "Group services across hosts. Each service belongs to one project at a time.",
          )}{" "}
        </p>
        {editing && (
          <form
            key={editing.id}
            onSubmit={async (e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("name"));
              if (
                await action(
                  editing.id ? "rename-project" : "new-project",
                  { id: editing.id, name },
                  "Project saved",
                )
              )
                edit(null);
            }}
          >
            <label>
              {" "}
              {t("Project name")}{" "}
              <input
                name="name"
                maxLength={48}
                required
                defaultValue={editing.name}
                autoFocus
              />
            </label>
            <div className="actions">
              <button disabled={busy} className="primary">
                {" "}
                {t("Save project")}{" "}
              </button>
              <button type="button" onClick={() => edit(null)}>
                {" "}
                {t("Cancel")}{" "}
              </button>
            </div>
          </form>
        )}
        {!services.length && add}
      </section>
      <Browse rows={groups.filter(p=>p.id||services.some(s=>!s.project))} ru={ru()} label={p=>p.name} title={ru()?"Проект, сервис или VPS":"Project, service or VPS"}
      search={p=>[p.name,...services.filter(s=>(s.project||"")===p.id).map(s=>s.name+" "+s.host)].join(" ")}
      facets={[[ru()?"Состояние":"State",p=>{
        const rows=services.filter(s=>(s.project||"")===p.id)
        return !rows.length?(ru()?"Пустые":"Empty"):rows.some(s=>!["Paused","Healthy"].includes(s.state))?t("Attention"):rows.every(s=>s.paused)?t("Paused"):t("Healthy")
      }]]}>
      {slice=><div className={projects.length>2?"br-stack":""}>{slice.map((p) => {
        const rows = services.filter((s) => (s.project || "") === p.id);
        if (!p.id && !rows.length) return null;
        const body= (
          <section key={p.id} className="panel">
            <div className="line">
              <div className="grow">
                <h2>{p.name}</h2>
                <small>
                  {rows.filter((s) => s.state === "Healthy").length}{" "}
                  {t("healthy ·")} {rows.length} {t("total")}{" "}
                </small>
              </div>
              {p.id && (
                <>
                  <button
                    aria-label={t("Rename") + " " + p.name}
                    onClick={() => {
                      edit(p);
                      window.scrollTo(0, 0);
                    }}
                  >
                    <Pencil />
                  </button>
                  <button
                    className="danger"
                    aria-label={t("Delete") + " " + p.name}
                    onClick={() => confirm(p.id)}
                  >
                    <Trash2 />
                  </button>
                </>
              )}
            </div>
            {remove && remove === p.id && (
              <div>
                <p>
                  {" "}
                  {t(
                    "Remove this project? Its services and history will stay in Unassigned.",
                  )}{" "}
                </p>
                <div className="actions">
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={async () => {
                      if (await action("delete-project", { id: p.id }))
                        confirm("");
                    }}
                  >
                    {" "}
                    {t("Remove project")}{" "}
                  </button>
                  <button onClick={() => confirm("")}>{t("Cancel")}</button>
                </div>
              </div>
            )}
            {!rows.length && (
              <p>
                {t("Choose Move next to a service below to assign it here.")}
              </p>
            )}
            <Browse<Service> rows={rows} title={ru()?"Поиск в проекте":"Find in project"} ru={ru()} search={s=>s.name+" "+s.host} facets={[["VPS",s=>s.host],[ru()?"Статус":"Status",s=>t(s.state)]]}>{subset=>subset.map((s) => (
              <div key={s.id}>
                <div className="row">
                  <button
                    className="quiet grow service-link"
                    onClick={() => view(s)}
                  >
                    <span className="grow">
                      {s.name}
                      <small>
                        {s.host} · {t(s.state)}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                  <button
                    disabled={!projects.length}
                    onClick={() => assign(move === s.id ? "" : s.id)}
                  >
                    {move === s.id ? t("Cancel") : t("Move")}
                  </button>
                </div>
                {move === s.id && (
                  <form
                    className="move"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const project = String(
                        new FormData(e.currentTarget).get("project"),
                      );
                      if (
                        await action(
                          "assign-project",
                          { id: s.id, project, previous: p.id || null },
                          "Service moved",
                        )
                      )
                        assign("");
                    }}
                  >
                    <label>
                      {" "}
                      {t("Destination")}{" "}
                      <select name="project">
                        {groups
                          .filter((g) => g.id !== p.id)
                          .map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <button className="primary" disabled={busy}>
                      {" "}
                      {t("Move service")}{" "}
                    </button>
                  </form>
                )}
              </div>
            ))}</Browse>
          </section>
        );
        return projects.length<=2?body:<Fold key={p.id} summary={<><FolderKanban/><span>{p.id?p.name:t("Unassigned")}<small>{[...new Set(rows.map(s=>s.host))].join(", ")||(ru()?"Нет сервисов":"No services")}</small></span><b className="br-focus">{rows.filter(s=>s.state==="Healthy").length} / {rows.length}</b></>}>{body}</Fold>
      })}</div>}</Browse>
    </>
  );
}

export function HostActions({
  group,
  action,
  busy,
}: {
  group: Service[];
  action: (op: string, data: object, message?: string) => Promise<boolean>;
  busy: boolean;
}) {
  const [pause, choose] = useState<boolean | null>(null);
  const live = group.filter((s) => !s.demo);
  if (!live.length) return null;
  const choices = live.filter((s) => Boolean(s.paused) !== pause);
  if (pause === null)
    return (
      <div className="actions">
        {live.some((s) => !s.paused) && (
          <button onClick={() => choose(true)}>{t("Pause checks")}</button>
        )}
        {live.some((s) => s.paused) && (
          <button onClick={() => choose(false)}>{t("Resume checks")}</button>
        )}
      </div>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const ids = new FormData(e.currentTarget).getAll("ids");
        if (
          await action(
            pause ? "host-pause" : "host-resume",
            { host: group[0].host, ids },
            "Monitoring updated",
          )
        )
          choose(null);
      }}
    >
      <b>
        {pause ? t("Pause") : t("Resume")} {t("monitoring only")}
      </b>
      {choices.map((s) => (
        <label className="tick" key={s.id}>
          <input type="checkbox" name="ids" value={s.id} defaultChecked />
          {s.name}
        </label>
      ))}
      <div className="actions">
        <button disabled={busy || !choices.length} className="primary">
          {" "}
          {t("Apply selection")}{" "}
        </button>
        <button type="button" onClick={() => choose(null)}>
          {" "}
          {t("Cancel")}{" "}
        </button>
      </div>
    </form>
  );
}
