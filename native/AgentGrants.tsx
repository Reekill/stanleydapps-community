import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { api, stamp } from "./api";
import { ru } from "./i18n";
import type { Project } from "./Projects";

type Access = {
  scopes: string[];
  grants: {
    id: string;
    name: string;
    expires: number;
    project: string;
    scopes: string[];
  }[];
  files: { id: string; name: string; project: string | null }[];
  audit: { name: string; at: number; tool: string; allowed: number }[];
};
export function AgentGrants({
  projects,
  server,
}: {
  projects: Project[];
  server: boolean;
}) {
  const L = (en: string, r: string) => (ru() ? r : en);
  const [data, setData] = useState<Access>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [secret, setSecret] = useState("");
  const groups: Record<string, string> = {
    projects: L("Projects", "Проекты"),
    files: L("Linked files", "Файлы проекта"),
    vps: L("VPS services", "Сервисы VPS"),
    sequences: L("Sequences", "Сценарии"),
  };
  const verbs: Record<string, string> = {
    read: L("Read", "Чтение"),
    write: L("Create & edit", "Создание и правка"),
    delete: L("Delete", "Удаление"),
    run: L("Run", "Выполнение"),
  };
  const title = (s: string) => {
    const [group, verb] = s.split(".");
    return groups[group] + " · " + verbs[verb];
  };
  const options = projects.map((p) => (
    <option key={p.id} value={p.id}>
      {p.name}
    </option>
  ));
  async function run(op?: string, body?: unknown) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      if (op) {
        const result = await api(op, body);
        setSecret(result.secret || "");
      }
      setData(await api("agent-grants"));
    } catch {
      setError(
        L(
          "Check the project and permissions, then refresh access.",
          "Проверьте проект и права, затем обновите список.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel permissions">
      <h2>
        <ShieldCheck />
        Claude Code · Codex
      </h2>
      {server ? (
        <p>
          {L(
            "Manage agent permissions in Connections on your Community server as the owner.",
            "Выдавайте права агентам в разделе «Подключения» веб-панели сервера под ключом владельца.",
          )}
        </p>
      ) : (
        <>
          <p>
            {L(
              "Use one key per agent. Project labels and linked files can reach your AI provider. The vault stays private.",
              "Выдайте каждому агенту отдельный ключ. Названия проектов и привязанные файлы могут попасть к провайдеру ИИ. Секреты из хранилища недоступны.",
            )}
          </p>
          {error && <p role="alert">{error}</p>}
          {secret ? (
            <div role="status">
              <strong>
                {L(
                  "Save the key now. Never paste it into chat.",
                  "Сохраните ключ сейчас. Не отправляйте его в чат.",
                )}
              </strong>
              <textarea
                readOnly
                value={secret}
                onFocus={(e) => e.target.select()}
              />
              <button onClick={() => setSecret("")}>
                {L("Hide key", "Скрыть ключ")}
              </button>
            </div>
          ) : (
            <>
              <button disabled={busy} onClick={() => run()}>
                {busy
                  ? L("Loading…", "Загрузка…")
                  : data
                    ? L("Refresh access", "Обновить список")
                    : L("Manage agent access", "Настроить права агентов")}
              </button>
              {data && (
                <>
                  {data.grants.map((g) => (
                    <div key={g.id} className="row">
                      <div className="grow">
                        <strong>{g.name}</strong>
                        <small>
                          {g.project === "*"
                            ? L("All projects", "Все проекты")
                            : projects.find((p) => p.id === g.project)
                                ?.name}{" "}
                          · {stamp(g.expires)}
                        </small>
                        <small>{g.scopes.map(title).join(", ")}</small>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => run("agent-revoke", { id: g.id })}
                      >
                        {L("Revoke", "Отозвать")}
                      </button>
                    </div>
                  ))}
                  <details>
                    <summary>
                      {L("Link files", "Привязать файлы")} ({data.files.length})
                    </summary>
                    <p>
                      {L(
                        "Linking makes a file available to existing keys with file access.",
                        "После привязки файл доступен действующим ключам с правами на файлы проекта.",
                      )}
                    </p>
                    {data.files.map((f) => (
                      <form
                        className="row"
                        key={f.id + f.project}
                        onSubmit={(e) => {
                          e.preventDefault();
                          run("agent-link", {
                            id: f.id,
                            project: new FormData(e.currentTarget).get(
                              "project",
                            ),
                          });
                        }}
                      >
                        <label className="grow">
                          {f.name}
                          <select name="project" defaultValue={f.project || ""}>
                            <option value="">
                              {L("Private", "Не делиться")}
                            </option>
                            {options}
                          </select>
                        </label>
                        <button disabled={busy}>
                          {L("Save", "Сохранить")}
                        </button>
                      </form>
                    ))}
                  </details>
                  <details>
                    <summary>{L("Recent activity", "Журнал действий")}</summary>
                    {data.audit.map((a, i) => (
                      <small key={i}>
                        {stamp(a.at)} · {a.name} · {a.tool} ·{" "}
                        {a.allowed ? "OK" : L("Blocked", "Отказ")}
                      </small>
                    ))}
                  </details>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      const scopes = f.getAll("scope");
                      if (!scopes.length)
                        return setError(
                          L(
                            "Choose a permission.",
                            "Выберите хотя бы одно право.",
                          ),
                        );
                      run("agent-grant", {
                        name: f.get("name"),
                        hours: Number(f.get("hours")),
                        project: f.get("project"),
                        scopes,
                      });
                    }}
                  >
                    <h3>{L("New key", "Новый ключ")}</h3>
                    <div className="grant-fields">
                      <label>
                        {L("Agent name", "Название агента")}
                        <input
                          name="name"
                          maxLength={48}
                          required
                          placeholder="Codex"
                        />
                      </label>
                      <label>
                        {L("Project", "Проект")}
                        <select required name="project">
                          <option value="">{L("Choose…", "Выберите…")}</option>
                          {options}
                          <option value="*">
                            {L(
                              "All current and future projects",
                              "Все текущие и будущие проекты",
                            )}
                          </option>
                        </select>
                      </label>
                      <label>
                        {L("Hours", "Срок в часах")}
                        <input
                          type="number"
                          name="hours"
                          required
                          min={1}
                          max={720}
                          defaultValue={24}
                        />
                      </label>
                    </div>
                    {Object.keys(groups).map((group) => (
                      <fieldset key={group}>
                        <legend>{groups[group]}</legend>
                        {data.scopes
                          .filter((s) => s.startsWith(group + "."))
                          .map((s) => (
                            <label key={s}>
                              <input type="checkbox" name="scope" value={s} />
                              {verbs[s.split(".")[1]]}
                            </label>
                          ))}
                      </fieldset>
                    ))}
                    <button disabled={busy} className="primary">
                      {L("Create agent key", "Создать ключ агента")}
                    </button>
                  </form>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
