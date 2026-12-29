import { test, expect } from "@playwright/test";
import { preview } from "vite";

test("Connections explains plugin access on phone and desktop", async ({
  page,
}) => {
  const site = await preview({
    configFile: false,
    preview: { host: "127.0.0.1", port: 0 },
    build: { outDir: "dist" },
  });
  try {
    await page.addInitScript(() => {
      localStorage.language = location.search.slice(1);
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, { action, changes }) =>
          cmd === "ui_preferences"
            ? changes
            : action === "current-origin"
              ? ""
              : [],
      };
    });
    for (const [language, width] of [
      ["ru", 320],
      ["en", 1250],
    ]) {
      const ru = language === "ru";
      await page.setViewportSize({ width, height: 760 });
      await page.goto(
        "http://127.0.0.1:" + site.httpServer.address().port + "?" + language,
      );
      const go = (name) =>
        page
          .getByRole("button", { name, exact: true })
          .first()
          .click({ timeout: 4000 });
      if (width < 600) await go("Ещё");
      await go(ru ? "Подключения" : "Connections");
      const panel = page.locator(".agent-plugins");
      await panel.locator("summary").click();
      await expect(panel).toContainText(
        ru ? "проверок одного сервиса" : "checks for one service",
      );
      await expect(panel.locator("code")).toHaveText(
        "plugins/stanleydapps-community/" + (ru ? "README.ru.md" : "README.md"),
      );
      expect(
        await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
  } finally {
    site.httpServer.close();
  }
});
