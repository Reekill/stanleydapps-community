import { useId, useState, type PointerEvent } from "react";
import { Activity, ChevronLeft, ChevronRight } from "lucide-react";
import { good, type Service } from "./api";
import { ru } from "./i18n";
import "./latency.css";

export function Latency({
  services,
  detail = false,
}: {
  services: Service[];
  detail?: boolean;
}) {
  const [id, select] = useState("");
  const service =
    services.find((s) => s.id === id) ??
    services.find((s) => s.samples.length && !s.paused) ??
    services[0];
  if (!service) return null;
  return (
    <section className={"latency" + (detail ? " nested-trend" : "")}>
      <div className="lat-header">
        <h2>
          <Activity />
          {ru() ? "Время отклика" : "Response time"}
        </h2>
        {!detail && (
          <select
            aria-label={ru() ? "Сервис на графике" : "Chart service"}
            value={service.id}
            onChange={(e) => select(e.target.value)}
          >
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.host}
              </option>
            ))}
          </select>
        )}
      </div>
      <Series key={service.id} service={service} />
    </section>
  );
}

function Series({ service }: { service: Service }) {
  const gradient = useId().replace(/:/g, "");
  const [selection, pin] = useState<number | null>(null);
  const [size, resize] = useState(60);
  const items = service.samples
    .filter(
      (c) =>
        Number.isFinite(c.at) && c.at > 0 && Number.isFinite(c.ms) && c.ms >= 0,
    )
    .sort((a, b) => a.at - b.at)
    .slice(-size);
  const count = items.length;
  if (!count)
    return (
      <small>
        {ru()
          ? "График появится после первой проверки"
          : "The graph will appear after the first check"}
      </small>
    );
  const last = count - 1;
  const start = items[0].at,
    end = items[last].at;
  const ms = ru() ? " мс" : " ms";
  const success = items.filter(good).length;
  const avg = Math.round(items.reduce((sum, c) => sum + c.ms, 0) / count);
  const high = Math.max(...items.map((c) => c.ms));
  const scale = 10 ** Math.floor(Math.log10(Math.max(high, 1)));
  const top = Math.max(2, (Math.ceil((high / scale) * 2) * scale) / 2);
  const x = (i: number) =>
    end === start
      ? count === 1
        ? 50
        : (100 * i) / last
      : (100 * (items[i].at - start)) / (end - start);
  const y = (i: number) => 100 - (100 * items[i].ms) / top;
  const date = (at: number, full = false) =>
    new Date(at).toLocaleString(ru() ? "ru-RU" : "en-GB", {
      ...(full || end - start >= 86400000
        ? { day: "numeric", month: "short" }
        : {}),
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      ...(full || end - start < 60000 ? { second: "2-digit" } : {}),
    });
  const found = items.findIndex((c) => c.at === selection);
  const current = found < 0 ? last : found;
  const sample = items[current];
  const choose = (i: number) => pin(i === last ? null : items[i].at);
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = (100 * (e.clientX - rect.left)) / rect.width;
    let best = 0;
    for (let i = 1; i < count; i++)
      if (Math.abs(pos - x(i)) < Math.abs(pos - x(best))) best = i;
    choose(best);
  };
  // A paused probe leaves a gap. Avoid drawing a continuous trace through missing readings.
  const gaps = items
    .slice(1)
    .map((c, i) => c.at - items[i].at)
    .sort((a, b) => a - b);
  const cadence = service.seconds
    ? service.seconds * 1000
    : gaps[Math.floor(gaps.length / 2)];
  const segments: number[][] = [];
  items.forEach((c, i) => {
    if (!i || (cadence > 0 && c.at - items[i - 1].at > cadence * 3))
      segments.push([]);
    segments[segments.length - 1].push(i);
  });
  return (
    <>
      <div className="lat-stats">
        <div>
          <small>{ru() ? "Среднее" : "Average"}</small>
          <strong>
            {avg}
            {ms}
          </strong>
        </div>
        <div>
          <small>{ru() ? "Максимум" : "Peak"}</small>
          <strong>
            {high}
            {ms}
          </strong>
        </div>
        <div className={success < count ? "lat-failed" : ""}>
          <small>{ru() ? "Ошибки" : "Failed"}</small>
          <strong>
            {count - success}/{count}
          </strong>
        </div>
      </div>
      <div className="lat-grid">
        <div className="lat-scale">
          {[top, top / 2, 0].map((v) => (
            <span key={v}>{v.toLocaleString(ru() ? "ru" : "en")}</span>
          ))}
        </div>
        <div
          role="slider"
          className="lat-plot"
          aria-label={ru() ? "Проверка на графике" : "Check on chart"}
          tabIndex={0}
          aria-valuemin={1}
          aria-valuemax={count}
          aria-valuenow={current + 1}
          aria-valuetext={
            date(sample.at, true) +
            " · " +
            sample.ms +
            ms +
            " · " +
            sample.status
          }
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            scrub(e);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) scrub(e);
          }}
          onKeyDown={(e) => {
            const to: Record<string, number> = {
              ArrowLeft: current - 1,
              ArrowRight: current + 1,
              ArrowUp: current + 1,
              ArrowDown: current - 1,
              Home: 0,
              End: last,
            };
            if (Object.hasOwn(to, e.key)) {
              e.preventDefault();
              choose(Math.max(0, Math.min(last, to[e.key])));
            }
          }}
        >
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="currentColor" stopOpacity=".32" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {segments.map((group) => {
              const path = "M" + group.map((i) => x(i) + "," + y(i)).join(" L");
              return (
                <g key={group[0]}>
                  <path
                    d={path + " V100 H" + x(group[0]) + " Z"}
                    fill={"url(#" + gradient + ")"}
                  />
                  <path
                    d={path}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                  />
                </g>
              );
            })}
          </svg>
          <i className="lat-guide" style={{ left: x(current) + "%" }} />
          {items.map((c, i) => (
            <i
              key={i}
              className={
                "lat-dot" +
                (good(c) ? "" : " lat-error") +
                (i === current ? " lat-current" : "")
              }
              style={{ left: x(i) + "%", top: y(i) + "%" }}
            />
          ))}
        </div>
        <div className="lat-axis">
          <span>{date(start)}</span>
          {end > start && <span>{date(end)}</span>}
        </div>
      </div>
      <div className="lat-focus">
        <button
          aria-label={ru() ? "Предыдущая проверка" : "Previous check"}
          disabled={current === 0}
          onClick={() => choose(current - 1)}
        >
          <ChevronLeft />
        </button>
        <div aria-live="polite">
          <b className={good(sample) ? "" : "lat-failed"}>
            {sample.ms}
            {ms} · {sample.status.replace(/^http:/, "HTTP ")}
          </b>
          <small>{date(sample.at, true)}</small>
        </div>
        <button
          aria-label={ru() ? "Следующая проверка" : "Next check"}
          disabled={current === last}
          onClick={() => choose(current + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="lat-foot">
        <small>
          {ru() ? "Последние проверки" : "Recent checks"} · {count}
        </small>
        {service.samples.length > 15 && (
          <div>
            {[15, 30, 60].map((n) => (
              <button
                key={n}
                aria-pressed={size === n}
                onClick={() => {
                  resize(n);
                  pin(null);
                }}
              >
                {n}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
