import { invoke } from "@tauri-apps/api/core";
import "./preferences.css";

const known = [
  "language",
  "community.navigation.v1",
  "menu",
  "refreshSeconds",
  "monitorSeconds",
  "reportDays",
  "lockMinutes",
  "alerts",
  "driveRegion",
  "driveView",
  "driveSort",
  "sortProjects",
];
type Prefs = Record<string, string>;
const pending: Prefs = {};
let writing = false,
  failedRead = false,
  native = false;
let timer = 0;
let banner: HTMLDivElement | undefined;

function feedback(mode: "saving" | "saved" | "error" | "read") {
  window.clearTimeout(timer);
  const ru = document.documentElement.lang.startsWith("ru");
  if (!banner) {
    banner = document.createElement("div");
    banner.className = "pref-message";
    document.body.append(banner);
  }
  const error = mode === "error" || mode === "read";
  banner.dataset.state = mode;
  banner.setAttribute("role", error ? "alert" : "status");
  banner.textContent =
    mode === "saving"
      ? ru
        ? "Сохраняем…"
        : "Saving…"
      : mode === "saved"
        ? ru
          ? "Настройки сохранены"
          : "Settings saved"
        : mode === "read"
          ? ru
            ? "Не удалось прочитать настройки"
            : "Unable to read settings"
          : ru
            ? "Настройки не сохранены"
            : "Settings not saved";
  if (error) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = ru ? "Повторить" : "Retry";
    retry.onclick = () => {
      if (failedRead) location.reload();
      else void flush();
    };
    banner.append(retry);
  } else if (mode === "saved") {
    timer = window.setTimeout(() => {
      banner?.remove();
      banner = undefined;
    }, 1100);
  }
}
async function write(changes: Prefs) {
  return invoke<Prefs>("ui_preferences", { changes });
}
async function flush() {
  if (writing || !native || !Object.keys(pending).length) return;
  writing = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => feedback("saving"), 180);
  try {
    while (Object.keys(pending).length) {
      const batch = { ...pending };
      const saved = await write(batch);
      for (const [key, value] of Object.entries(batch)) {
        if (saved[key] !== value) throw Error("write");
        if (pending[key] === value) delete pending[key];
      }
    }
    feedback("saved");
  } catch {
    feedback("error");
  } finally {
    writing = false;
  }
}
export function persist(key: string, value: string) {
  if (!known.includes(key)) throw Error("Unknown preference");
  localStorage.setItem(key, value);
  if (native) {
    pending[key] = value;
    void flush();
  }
}
export async function restorePreferences() {
  if (!("__TAURI_INTERNALS__" in window)) return;
  try {
    const stored = await write({});
    if (!stored || Array.isArray(stored))
      throw Error("Missing preference store");
    native = true;
    const migrate: Prefs = {};
    for (const key of known) {
      if (typeof stored[key] === "string")
        localStorage.setItem(key, stored[key]);
      else {
        const value = localStorage.getItem(key);
        if (value !== null) migrate[key] = value;
      }
    }
    for (const [key, value] of Object.entries(migrate)) {
      try {
        await write({ [key]: value });
      } catch {
        pending[key] = value;
      }
    }
    if (Object.keys(pending).length) feedback("error");
  } catch {
    failedRead = true;
    feedback("read");
  }
}
