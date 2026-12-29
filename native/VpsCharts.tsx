// SPDX-License-Identifier: Apache-2.0
import { useState, useId, type PointerEvent, type ReactNode } from "react";
import {
  Cpu,
  MemoryStick,
  HardDrive,
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Timer,
  Server,
} from "lucide-react";
import "./vps-charts.css";

type Disk = { name: string; busy: number; read: number; write: number };
export type Resource = {
  at: number;
  memory?: number;
  cpu?: number;
  disk?: number;
  rx?: number;
  tx?: number;
  uptime?: number;
  disks?: Disk[];
};
export type Reading = { at: number; ms: number; status: string };
export type Source = {
  id: string;
  name: string;
  host: string;
  demo?: number;
  paused?: number;
  state?: string;
  seconds?: number;
  metrics?: Omit<Resource, "at">;
  resources?: Resource[];
  samples: Reading[];
};
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
function stamp(at: number, ru: boolean, full = true) {
  return new Date(at).toLocaleString(ru ? "ru-RU" : "en-GB", {
    ...(full ? { day: "numeric", month: "short", second: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
function number(v: number, ru: boolean) {
  return v.toLocaleString(ru ? "ru" : "en", { maximumFractionDigits: 1 });
}
function rate(v: number, ru: boolean) {
  const u = ru
    ? ["Б/с", "КиБ/с", "МиБ/с", "ГиБ/с", "ТиБ/с"]
    : ["B/s", "KiB/s", "MiB/s", "GiB/s", "TiB/s"];
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return number(v, ru) + " " + u[i];
}
type Trace = { name: string; values: (number | undefined)[]; color: string };
const main = "var(--blue)",
  alt = "#ffc17d";
function Graph({
  title,
  icon,
  lines,
  times,
  point,
  choose,
  ru,
  unit = "%",
  cadence,
}: {
  title: string;
  icon: ReactNode;
  lines: Trace[];
  times: number[];
  point: number;
  choose: (i: number) => void;
  ru: boolean;
  unit?: string;
  cadence: number;
}) {
  const key = useId().replace(/[^a-zA-Z0-9]/g, "");
  const max = Math.max(0, ...lines.flatMap((l) => l.values.filter(finite)));
  const top = unit === "%" ? 100 : Math.max(1, max);
  const display = (v?: number) =>
    finite(v) ? (unit === "bytes" ? rate(v, ru) : number(v, ru) + unit) : "—";
  const x = (i: number) =>
    times.length === 1
      ? 50
      : (100 * (times[i] - times[0])) / (times.at(-1)! - times[0]);
  const y = (v: number) => 100 - (100 * Math.min(v, top)) / top;
  const select = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect(),
      pos = ((e.clientX - box.left) * 100) / box.width;
    let best = 0;
    for (let i = 1; i < times.length; i++)
      if (Math.abs(x(i) - pos) < Math.abs(x(best) - pos)) best = i;
    choose(best);
  };
  const present = lines.some((l) => l.values.some(finite));
  return (
    <div className="vp-graph">
      <div className="vp-name">
        {icon}
        {title}
      </div>
      {present ? (
        <>
          <div className="vp-values">
            {lines.map((l) => (
              <span style={{ color: l.color }} key={l.name}>
                {l.name && <small>{l.name} </small>}
                <b>{display(l.values[point])}</b>
              </span>
            ))}
          </div>
          <div
            className="vp-trace"
            role="slider"
            aria-label={title}
            aria-valuemin={1}
            aria-valuemax={times.length}
            aria-valuenow={point + 1}
            aria-valuetext={
              stamp(times[point], ru) +
              " " +
              lines
                .map((l) => l.name + " " + display(l.values[point]))
                .join(" · ")
            }
            tabIndex={0}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              select(e);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) select(e);
            }}
            onKeyDown={(e) => {
              const keys: Record<string, number> = {
                ArrowLeft: point - 1,
                ArrowRight: point + 1,
                ArrowDown: point - 1,
                ArrowUp: point + 1,
                Home: 0,
                End: times.length - 1,
              };
              if (Object.hasOwn(keys, e.key)) {
                e.preventDefault();
                choose(Math.max(0, Math.min(times.length - 1, keys[e.key])));
              }
            }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {lines.map((l, j) => {
                const groups: number[][] = [];
                l.values.forEach((v, i) => {
                  if (!finite(v)) return;
                  if (
                    !i ||
                    !finite(l.values[i - 1]) ||
                    times[i] - times[i - 1] > cadence * 3
                  )
                    groups.push([]);
                  groups.at(-1)!.push(i);
                });
                return (
                  <g key={j} style={{ color: l.color }}>
                    <defs>
                      <linearGradient id={key + j} x1="0" y1="0" x2="0" y2="1">
                        <stop stopColor="currentColor" stopOpacity=".28" />
                        <stop
                          offset="1"
                          stopColor="currentColor"
                          stopOpacity=".02"
                        />
                      </linearGradient>
                    </defs>
                    {groups.map((g) => {
                      const path =
                        "M" +
                        g.map((i) => x(i) + "," + y(l.values[i]!)).join(" L");
                      if (g.length === 1)
                        return (
                          <path
                            key={g[0]}
                            d={path + " l0.01,0"}
                            stroke="currentColor"
                            strokeWidth={5}
                            strokeLinecap="round"
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      return (
                        <g key={g[0]}>
                          <path
                            fill={"url(#" + key + j + ")"}
                            d={path + " V100 H" + x(g[0]) + " Z"}
                          />
                          <path
                            d={path}
                            stroke="currentColor"
                            strokeWidth="2"
                            fill="none"
                            vectorEffect="non-scaling-stroke"
                            strokeLinejoin="round"
                          />
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </svg>
            <i style={{ left: x(point) + "%" }} />
            {lines.map(
              (l, i) =>
                finite(l.values[point]) && (
                  <b
                    key={i}
                    style={{
                      background: l.color,
                      top: y(l.values[point]!) + "%",
                      left: x(point) + "%",
                    }}
                  />
                ),
            )}
          </div>
          <div className="vp-axis">
            <span>{stamp(times[0], ru, false)}</span>
            <span>
              {ru ? "Пик" : "Peak"} {display(max)}
            </span>
            {times.length > 1 && <span>{stamp(times.at(-1)!, ru, false)}</span>}
          </div>
        </>
      ) : (
        <small className="vp-missing">
          {ru ? "Нет замеров" : "No readings"}
        </small>
      )}
    </div>
  );
}
function Timeline<T extends { at: number }>({
  items,
  ru,
  seconds,
  render,
}: {
  items: T[];
  ru: boolean;
  seconds?: number;
  render: (
    samples: T[],
    point: number,
    props: Pick<
      Parameters<typeof Graph>[0],
      "times" | "point" | "choose" | "ru" | "cadence"
    >,
  ) => ReactNode;
}) {
  const [limit, resize] = useState(60),
    [at, pin] = useState<number>();
  const samples = [
    ...new Map(
      items.filter((v) => v && finite(v.at) && v.at > 0).map((o) => [o.at, o]),
    ).values(),
  ]
    .sort((a, b) => a.at - b.at)
    .slice(-limit);
  if (!samples.length) return null;
  const times = samples.map((v) => v.at),
    last = times.length - 1;
  const point = at && times.includes(at) ? times.indexOf(at) : last;
  const choose = (i: number) => pin(i === last ? undefined : times[i]);
  const cadence = seconds
    ? seconds * 1000
    : Math.min(
        120000,
        Math.max(
          10000,
          times
            .slice(1)
            .map((t, i) => t - times[i])
            .sort((a, b) => a - b)[Math.floor((last - 1) / 2)] || 60000,
        ),
      );
  return (
    <>
      <div className="vp-controls">
        <button
          aria-label={ru ? "Раньше" : "Earlier"}
          disabled={point === 0}
          onClick={() => choose(point - 1)}
        >
          <ChevronLeft />
        </button>
        <div aria-live="polite">
          <strong>{stamp(times[point], ru)}</strong>
          <small>
            {point + 1} / {times.length}
          </small>
        </div>
        <button
          aria-label={ru ? "Позже" : "Later"}
          disabled={point === last}
          onClick={() => choose(point + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      {items.length > 15 && (
        <div className="vp-range">
          {[15, 30, 60].map((n) => (
            <button
              key={n}
              aria-pressed={limit === n}
              onClick={() => {
                resize(n);
                pin(undefined);
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      {render(samples, point, { times, point, choose, ru, cadence })}
    </>
  );
}
function history(s: Source): Resource[] {
  if (s.resources?.length) return s.resources;
  if (s.demo === 1)
    return s.samples.map(({ at }, i) => ({
      at,
      cpu: Math.round(
        35 + 14 * Math.sin(i * 0.7) + (i % 8) + (i > 38 && i < 46 ? 35 : 0),
      ),
      memory: Math.round(57 + i / 5 + 3 * Math.sin(i / 4)),
      disk: 42 + Math.floor(i / 22),
      rx: 10000 + ((i * 21457) % 85000),
      tx: 5000 + ((i * 4571) % 20000),
      disks: [
        {
          name: "vda",
          read: (i * 257457) % 2e6,
          write: (i * 74571) % 8e5,
          busy: 10 + ((i * 11) % 39),
        },
      ],
    }));
  const last = s.samples.at(-1);
  return s.metrics && last ? [{ ...s.metrics, at: last.at }] : [];
}
function HostSeries({
  s,
  ru,
  empty,
}: {
  s: Source;
  ru: boolean;
  empty: ReactNode;
}) {
  const rows = history(s);
  const devices = [
    ...new Set(
      rows.flatMap((r) =>
        Array.isArray(r.disks) ? r.disks.map((d) => d.name) : [],
      ),
    ),
  ].sort();
  const [device, pick] = useState("");
  const disk = devices.includes(device) ? device : devices[0];
  if (!rows.length) return <div className="vp-empty">{empty}</div>;
  const stale =
    !s.demo &&
    (s.paused ||
      s.state === "Stale" ||
      Date.now() - Math.max(...rows.map((r) => r.at)) > 360000);
  return (
    <>
      {s.demo === 1 ? (
        <small>
          {ru ? "Пример · синтетические данные" : "Example · simulated data"}
        </small>
      ) : stale ? (
        <small className="vp-warn">
          {ru
            ? "Последние данные устарели или сбор приостановлен"
            : "Readings are stale or collection is paused"}
        </small>
      ) : null}
      {rows.length === 1 && (
        <small>
          {ru
            ? "Один замер. Линия появится после следующего."
            : "One sample. The next reading will start the line."}
        </small>
      )}
      <Timeline
        items={rows}
        ru={ru}
        render={(items, _, opts) => {
          const drives = items.map((r) =>
            Array.isArray(r.disks)
              ? r.disks.find((d) => d.name === disk)
              : undefined,
          );
          const trace = (
            values: (number | undefined)[],
            name = "",
            color = main,
          ) => ({ values, name, color });
          return (
            <div className="vp-plots">
              <Graph
                {...opts}
                title={ru ? "Процессор" : "CPU"}
                icon={<Cpu />}
                lines={[trace(items.map((v) => v.cpu))]}
              />
              <Graph
                {...opts}
                title={ru ? "Память" : "Memory"}
                icon={<MemoryStick />}
                lines={[trace(items.map((v) => v.memory))]}
              />
              <Graph
                {...opts}
                title={ru ? "Занято на диске /" : "Root filesystem usage"}
                icon={<HardDrive />}
                lines={[trace(items.map((v) => v.disk))]}
              />
              <Graph
                {...opts}
                title={ru ? "Сеть" : "Network"}
                icon={<ArrowDownUp />}
                unit="bytes"
                lines={[
                  trace(
                    items.map((v) => v.rx),
                    ru ? "Приём" : "In",
                  ),
                  trace(
                    items.map((v) => v.tx),
                    ru ? "Отдача" : "Out",
                    alt,
                  ),
                ]}
              />
              {disk && (
                <>
                  <select
                    className="vp-disk"
                    aria-label={ru ? "Диск" : "Disk"}
                    value={disk}
                    onChange={(e) => pick(e.target.value)}
                  >
                    {devices.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <Graph
                    {...opts}
                    title={ru ? "Занятость диска" : "Disk busy time"}
                    icon={<HardDrive />}
                    lines={[trace(drives.map((d) => d?.busy))]}
                  />
                  <Graph
                    {...opts}
                    title={ru ? "Дисковые операции" : "Disk I/O"}
                    icon={<ArrowDownUp />}
                    unit="bytes"
                    lines={[
                      trace(
                        drives.map((d) => d?.read),
                        ru ? "Чтение" : "Read",
                      ),
                      trace(
                        drives.map((d) => d?.write),
                        ru ? "Запись" : "Write",
                        alt,
                      ),
                    ]}
                  />
                </>
              )}
            </div>
          );
        }}
      />
    </>
  );
}
export function VpsCharts({
  services,
  ru,
  empty,
}: {
  services: Source[];
  ru: boolean;
  empty: ReactNode;
}) {
  const [host, pick] = useState("");
  const [channel, select] = useState("");
  const hosts = [...new Set(services.map((s) => s.host))];
  const active = hosts.includes(host)
    ? host
    : (services.find((s) => s.resources?.length || s.metrics)?.host ??
      hosts[0]);
  const sources = services.filter((s) => s.host === active);
  const s =
    sources.find((x) => x.id === channel) ??
    sources.find((x) => x.resources?.length || x.metrics) ??
    sources[0];
  return (
    <section className="vp-charts">
      <h2>
        <Server /> {ru ? "Нагрузка VPS" : "VPS resources"}
      </h2>
      {s ? (
        <>
          <select
            aria-label="VPS"
            value={active}
            onChange={(e) => {
              pick(e.target.value);
              select("");
            }}
          >
            {hosts.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          {sources.length > 1 && (
            <select
              aria-label={ru ? "Источник" : "Source"}
              value={s.id}
              onChange={(e) => select(e.target.value)}
            >
              {sources.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
          <HostSeries key={s.id} s={s} ru={ru} empty={empty} />
        </>
      ) : (
        empty
      )}
    </section>
  );
}
export function ResponseCharts({
  services,
  ru,
  empty,
}: {
  services: Source[];
  ru: boolean;
  empty: ReactNode;
}) {
  const [id, pick] = useState("");
  const s = services.find((v) => v.id === id) ?? services[0];
  return (
    <section className="vp-charts">
      <h2>
        <Timer /> {ru ? "Время отклика" : "Response time"}
      </h2>
      {s ? (
        <>
          <select
            aria-label={ru ? "Проверка" : "Check"}
            value={s.id}
            onChange={(e) => pick(e.target.value)}
          >
            {services.map((v) => (
              <option key={v.id} value={v.id}>
                {v.host} · {v.name}
              </option>
            ))}
          </select>
          <Timeline
            key={s.id}
            items={s.samples.filter((v) => finite(v.ms))}
            ru={ru}
            seconds={s.seconds}
            render={(items, index, opts) => (
              <>
                <Graph
                  {...opts}
                  icon={<Timer />}
                  title={ru ? "Длительность" : "Duration"}
                  unit={ru ? " мс" : " ms"}
                  lines={[
                    {
                      name: items[index].status,
                      values: items.map((c) => c.ms),
                      color: main,
                    },
                  ]}
                />
                <small>
                  {ru ? "Среднее" : "Average"}{" "}
                  {number(
                    items.reduce((a, b) => a + b.ms, 0) / items.length,
                    ru,
                  )}{" "}
                  {ru ? "мс" : "ms"}
                </small>
              </>
            )}
          />
        </>
      ) : (
        empty
      )}
    </section>
  );
}
