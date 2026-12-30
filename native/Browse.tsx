import { useId, useRef, useState, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Search,
  SlidersHorizontal,
  X,
  ChevronDown,
} from "lucide-react";
import "./browse.css";

export type Facet<T> = [string, (item: T) => string];
type Props<T> = {
  rows: T[];
  title: string;
  ru: boolean;
  facets?: Facet<T>[];
  label?: (item: T) => string;
  search?: (item: T) => string;
  children: (subset: T[]) => ReactNode;
  scope?: string;
  size?: number;
  showAlways?: boolean;
};
type Selection = { by: string[]; order: string };
const defaults: Selection = { by: [], order: "" };
const norm = (s: string) => s.trim().toLocaleLowerCase().replaceAll("ё", "е");
export function fileKind(
  file: { name: string; isDir?: boolean | number },
  ru: boolean,
) {
  if (file.isDir) return ru ? "Папки" : "Folders";
  const name = file.name.toLowerCase();
  if (/\.(jpg|jpeg|gif|png|webp|bmp|svg|heic|avif)$/.test(name))
    return ru ? "Изображения" : "Images";
  if (/\.(mp4|mov|wav|mp3|ogg|webm|avi|m4a)$/.test(name))
    return ru ? "Медиа" : "Media";
  if (/\.(gz|zip|7z|rar|tar|sdab|xz)$/.test(name))
    return ru ? "Архивы" : "Archives";
  if (/\.(pdf|docx?|pptx?|rtf|md|txt|csv|xlsx?|odt)$/.test(name))
    return ru ? "Документы" : "Documents";
  if (
    /\.(js|ts|tsx|rs|css|sql|jsx|json|toml|yaml|yml|xml|kt|py|html|sh|go|java)$/.test(
      name,
    )
  )
    return ru ? "Код" : "Code";
  return ru ? "Другие" : "Other";
}
export function Fold({
  summary,
  children,
  open = false,
}: {
  summary: ReactNode;
  children: ReactNode;
  open?: boolean;
}) {
  const [expanded, toggle] = useState(open);
  return (
    <details
      className="br-fold"
      open={expanded}
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>
        {summary}
        <ChevronDown className="br-down" />
      </summary>
      {expanded && <div className="br-content">{children}</div>}
    </details>
  );
}
export function Browse<T>({
  rows,
  title,
  facets = [],
  ru,
  search,
  label,
  children,
  scope = "",
  size = 8,
  showAlways,
}: Props<T>) {
  const l = (en: string, r: string) => (ru ? r : en);
  const [value, setValue] = useState(defaults),
    [draft, setDraft] = useState<Selection | null>(null);
  const [query, setQuery] = useState(""),
    [cursor, setCursor] = useState({ page: 0, scope: "" });
  const ref = useRef<HTMLDialogElement>(null),
    top = useRef<HTMLDivElement>(null);
  const uid = useId(),
    opened = draft !== null;
  useEffect(() => {
    if (!opened) return;
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, [opened]);
  const parts = norm(query).split(/\s+/).filter(Boolean);
  const found =
    parts.length && search
      ? rows.filter((row) => {
          const s = norm(search(row));
          return parts.every((p) => s.includes(p));
        })
      : rows;
  const match = (row: T, s: Selection, skip = -1) =>
    facets.every(
      ([, read], i) => i === skip || !s.by[i] || s.by[i] === read(row),
    );
  const filtered = found.filter((v) => match(v, value));
  if (label && value.order)
    filtered.sort(
      (a, b) =>
        (value.order === "az" ? 1 : -1) *
        label(a).localeCompare(label(b), ru ? "ru" : "en", {
          numeric: true,
          sensitivity: "base",
        }),
    );
  const token = JSON.stringify([scope, query, value, size]);
  const max = Math.max(0, Math.ceil(filtered.length / size) - 1);
  const page = cursor.scope === token ? Math.min(cursor.page, max) : 0;
  const first = page * size;
  const go = (next: number) => {
    setCursor({ page: next, scope: token });
    if (top.current && top.current.getBoundingClientRect().top < 64)
      top.current.scrollIntoView({ block: "start" });
  };
  const reset = () => {
    setQuery("");
    setValue(defaults);
    setCursor({ page: 0, scope: "" });
  };
  const applied = value.by.filter(Boolean).length + Number(!!value.order);
  const choose = (s: Selection, index: number, key: string) => {
    const by = s.by.slice();
    by[index] = key;
    return { ...s, by };
  };
  const counts = (index: number, s: Selection) => {
    const map = new Map<string, number>();
    for (const v of found) {
      const key = facets[index][1](v);
      if (key) map.set(key, (map.get(key) || 0) + Number(match(v, s, index)));
    }
    if (s.by[index] && !map.has(s.by[index])) map.set(s.by[index], 0);
    return [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const groups = facets.length ? counts(0, value) : [];
  const selected = value.by[0];
  const visibleGroups = groups.slice(0, 4);
  if (selected && !visibleGroups.some(([v]) => v === selected))
    visibleGroups.splice(
      3,
      1,
      groups.find(([v]) => v === selected)!,
    );
  const show =
    showAlways ||
    opened ||
    rows.length > size ||
    query ||
    applied ||
    rows.length >= 4;
  const full = !!(facets.length || label);
  const ranged = filtered.length > size;
  const range = filtered.length
    ? (ranged
        ? first + 1 + "–" + Math.min(first + size, filtered.length) + " / "
        : "") + filtered.length
    : "0";
  const clear = l("Clear filters", "Сбросить фильтры");
  const filters = l("Filters", "Фильтры");
  const arrows = (
    <>
      <button
        type="button"
        disabled={page === 0}
        aria-label={l("Previous page", "Назад на страницу")}
        onClick={() => go(page - 1)}
      >
        <ChevronLeft />
      </button>
      <span>
        {page + 1} / {max + 1}
      </span>
      <button
        type="button"
        disabled={page === max}
        aria-label={l("Next page", "Следующая страница")}
        onClick={() => go(page + 1)}
      >
        <ChevronRight />
      </button>
    </>
  );
  return (
    <div className="br" ref={top}>
      {show && (
        <div className="br-tools">
          <div className="br-top">
            {search ? (
              <label className="br-search">
                <Search />
                <input
                  type="search"
                  placeholder={title}
                  aria-label={title}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            ) : (
              <strong>{title}</strong>
            )}
            {full && (
              <button
                type="button"
                className="br-settings"
                aria-label={filters + " · " + title}
                aria-haspopup="dialog"
                onClick={() => setDraft(value)}
              >
                <SlidersHorizontal />
                {filters}
                {!!applied && <b>{applied}</b>}
              </button>
            )}
          </div>
          {(groups.length > 1 || selected) && (
            <div className="br-chips" role="group" aria-label={facets[0][0]}>
              <button
                type="button"
                aria-pressed={!selected}
                onClick={() => setValue(choose(value, 0, ""))}
              >
                {l("All", "Все")}{" "}
                <span>{found.filter((v) => match(v, value, 0)).length}</span>
              </button>
              {visibleGroups.map(([key, count]) => (
                <button
                  type="button"
                  key={key}
                  title={key}
                  aria-pressed={selected === key}
                  onClick={() =>
                    setValue(choose(value, 0, selected === key ? "" : key))
                  }
                >
                  <i>{key}</i>
                  <span>{count}</span>
                </button>
              ))}
              {groups.length > 4 && (
                <button
                  type="button"
                  aria-label={l("All categories", "Все категории")}
                  onClick={() => setDraft(value)}
                >
                  +{groups.length - 4}
                </button>
              )}
            </div>
          )}
          {(applied > 0 || query || ranged) && (
            <div className="br-line">
              <span role="status">
                {range}
                {!!(query || applied) &&
                  " " + l("of", "из") + " " + rows.length}
              </span>
              {value.by.slice(1).map(
                (s, i) =>
                  s && (
                    <button
                      type="button"
                      key={i}
                      onClick={() => setValue(choose(value, i + 1, ""))}
                    >
                      {s}
                      <X />
                    </button>
                  ),
              )}
              {value.order && (
                <span>{value.order === "az" ? "A–Z" : "Z–A"}</span>
              )}
              {!!(query || applied) && (
                <button type="button" onClick={reset}>
                  {clear}
                </button>
              )}
              {ranged && <div className="br-pager">{arrows}</div>}
            </div>
          )}
        </div>
      )}
      {filtered.length || (!rows.length && !applied && !query) ? (
        children(filtered.slice(first, first + size))
      ) : (
        <p className="br-none">
          {l(
            "Nothing matches. Change the search or filters.",
            "Совпадений нет. Измените запрос или фильтры.",
          )}
        </p>
      )}
      {ranged && (
        <div className="br-footer">
          <span>{range}</span>
          <div className="br-pager">{arrows}</div>
        </div>
      )}
      {draft &&
        createPortal(
          <dialog
            className="br-dialog"
            ref={ref}
            aria-labelledby={uid}
            onCancel={(e) => {
              e.preventDefault();
              setDraft(null);
            }}
            onClick={(e) => {
              if (e.target === ref.current) setDraft(null);
            }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setValue(draft);
                setDraft(null);
              }}
            >
              <header>
                <h2 id={uid}>{filters}</h2>
                <button
                  type="button"
                  aria-label={l("Close", "Закрыть")}
                  onClick={() => setDraft(null)}
                >
                  <X />
                </button>
              </header>
              <div className="br-body">
                {facets.map(([name], i) => (
                  <label key={i}>
                    {name}
                    <select
                      value={draft.by[i] || ""}
                      onChange={(e) =>
                        setDraft(choose(draft, i, e.target.value))
                      }
                    >
                      <option value="">{l("All", "Все")}</option>
                      {counts(i, draft).map(([v, n]) => (
                        <option key={v} value={v}>
                          {v} ({n})
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                {label && (
                  <label>
                    <span>
                      <ChevronsUpDown />
                      {l("Sort", "Сортировка")}
                    </span>
                    <select
                      value={draft.order}
                      onChange={(e) =>
                        setDraft({ ...draft, order: e.target.value })
                      }
                    >
                      <option value="">
                        {l("Default order", "Исходный порядок")}
                      </option>
                      <option value="az">
                        {l("Name, A to Z", "По имени, А–Я")}
                      </option>
                      <option value="za">
                        {l("Name, Z to A", "По имени, Я–А")}
                      </option>
                    </select>
                  </label>
                )}
              </div>
              <footer>
                <button type="button" onClick={() => setDraft(defaults)}>
                  {l("Reset", "Сбросить")}
                </button>
                <button className="primary" type="submit">
                  {l("Show", "Показать")} ·{" "}
                  {found.filter((v) => match(v, draft)).length}
                </button>
              </footer>
            </form>
          </dialog>,
          document.body,
        )}
    </div>
  );
}
