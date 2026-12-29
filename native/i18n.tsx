import {persist} from "./preferences";
import { useSyncExternalStore } from "react";
import { words } from "./i18n-words";
export const embedded = location.hash.startsWith("#workspace");
document.documentElement.classList.toggle("device-mode", embedded);
let current =
  localStorage.language || (navigator.language.startsWith("ru") ? "ru" : "en");
document.documentElement.lang = current;
const listeners = new Set<() => void>();
export const ru = () => current === "ru";
export const t = (s: string) =>
  ru() && Object.hasOwn(words, s) ? words[s] : s;
export const useLanguage = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => current,
  );
export function Languages() {
  useLanguage();
  return (
    <div className="languages">
      {["ru", "en"].map((lang) => (
        <button
          key={lang}
          type="button"
          aria-label={lang === "ru" ? "Русский" : "English"}
          aria-pressed={lang === current}
          onClick={() => {
            current = lang;
            persist("language",lang);
            document.documentElement.lang = lang;
            listeners.forEach((fn) => fn());
            window.dispatchEvent(new Event("workspace-language"));
          }}
        >
          {lang.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
