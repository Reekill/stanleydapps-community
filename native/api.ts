import { t, ru } from "./i18n";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
let epoch = 0;
let expired = false;
export const api = async (action: string, body: unknown = null) => {
  const revision = epoch;
  if (expired && action !== "disconnect") throw Error("Session ended");
  try {
    const result = await invoke<any>("desk", { action, body });
    if (action === "connect" || action === "disconnect") {
      epoch++;
      expired = false;
    }
    return result;
  } catch (err) {
    if (
      revision === epoch &&
      action !== "connect" &&
      String(err).startsWith("Access revoked or invalid key")
    ) {
      epoch++;
      expired = true;
      window.dispatchEvent(new Event("community-session-ended"));
    }
    throw err;
  }
};
export const mobile = /Android/i.test(navigator.userAgent);
export const stamp = (at: number | string) =>
  new Date(at).toISOString().replace("T", " ").slice(5, 19) + " UTC";
export const encode = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192)
    s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
};
export const decode = (b: string) =>
  Uint8Array.from(atob(b), (v) => v.charCodeAt(0));
export const str = (s: string) => new TextEncoder().encode(s);
export async function saveFile(name: string, data: Uint8Array) {
  const path = await save({ defaultPath: name.replace(/[\\/:*?"<>|]/g, "_") });
  if (!path) return false;
  await writeFile(path, data);
  return true;
}
export async function share(summary: string) {
  if (mobile) await invoke("share_text", { summary });
  else await navigator.clipboard.writeText(summary);
}
export async function enableAlerts() {
  if (
    !(await isPermissionGranted()) &&
    (await requestPermission()) !== "granted"
  )
    throw Error(t("Enable notifications in system settings."));
  sendNotification({
    title: "StanleyDApps",
    body: t("Service notifications enabled."),
  });
}
export function notify(state: string) {
  sendNotification({
    title: "StanleyDApps Community",
    body:
      t("A monitored service is now") +
      " " +
      state.toLowerCase() +
      t(". Open Community for details."),
  });
}
export type Check = { status: string; at: number; ms: number };
export type Service = {
  id: string;
  name: string;
  host: string;
  project?: string | null;
  url?: string;
  seconds?: number;
  timeout?: number;
  expires?: number;
  metrics?: { memory: number; disk: number; uptime: number };
  demo: number;
  paused: number;
  state: string;
  samples: Check[];
};
export type Run = {
  id: string;
  service: string;
  name: string;
  steps: string[];
  step: number;
  since: number;
  expiresAt?: number;
};
export type Document = { id: string; name: string; size: number; at: number };
export function report(s: Service, r: any, period: number) {
  return [
    s.demo ? t("Example service report") : t("Service report"),
    s.name,
    t("Generated") + " " + new Date().toISOString(),
    ru()
      ? "Период, дн. " + period
      : "Last " + period + " day" + (period > 1 ? "s" : ""),
    "",
    ru()
      ? "Проверок " + r.checks.total + ", ошибок " + r.checks.failed
      : r.checks.total +
        " checks observed, " +
        r.checks.failed +
        " unsuccessful.",
    ...(r.latest
      ? [
          t("Latest check") +
            " " +
            r.latest.status +
            " · " +
            r.latest.ms +
            (ru() ? " мс · " : " ms at ") +
            stamp(r.checks.last),
        ]
      : []),
    "",
    t("Work performed"),
    ...r.work.map(
      (v: any) =>
        stamp(v.at) +
        " — " +
        v.note +
        (ru() ? "\nДо " : "\nBefore ") +
        (v.prior || t("Unknown")) +
        (ru() ? " / после " : " / next ") +
        (v.following || t("Pending")),
    ),
    r.work.length ? "" : t("No changes logged."),
    "",
    t(
      "The checks cover the configured endpoint only. Customer impact is unknown.",
    ),
  ].join("\n");
}
export const good = (c: Check) =>
  c.status === "active" || c.status.startsWith("http:2");
export const summary = (s: Service) =>
  [
    s.demo ? t("Example checks") : t("Service checks"),
    t(s.state),
    ...s.samples
      .slice(-12)
      .map((c) => stamp(c.at) + " " + c.status + " " + c.ms + " ms"),
    t("Suggest manual checks based on this evidence. The cause is unknown."),
  ].join("\n");
