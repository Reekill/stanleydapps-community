import { test, expect } from "@playwright/test";
import { preview } from "vite";
test("Russian and English, mobile files and temporary sequences", async ({
  page,
}) => {
  const server = await preview({
    configFile: false,
    preview: { host: "127.0.0.1", port: 0 },
    build: { outDir: "dist" },
  });
  try {
    await page.addInitScript(() => {
      localStorage.language = localStorage.language || "ru";
      const files = [],
        runs = [],
        agenda = [];
      window.__TAURI_INTERNALS__ = {
        invoke: async (op, { action, body, url, changes }) => {
          if (op === "ui_preferences") return changes;
          if (action === "agenda") return [...agenda];
          if (action === "plan") agenda.push({ ...body, id: "event" });
          if (action === "remove-plan") agenda.splice(0, agenda.length);
          if (action === "snapshot") return { data: "demo" };
          if (action === "check-backup" && body.snapshot.data === "demo")
            window.roundTrip = true;
          if (op === "plugin:dialog|save") return null;
          if (action === "current-origin") return "";
          if (action === "services")
            return [
              {
                id: "s",
                name: "Catalog API",
                host: "edge-01",
                state: "Healthy",
                demo: 0,
                paused: 0,
                url: "https://example.org/",
                samples: Array.from({ length: 60 }, (_, i) => ({
                  at: Date.now() - (60 - i) * 60000,
                  status: "http:200",
                  ms: 56,
                })),
              },
            ];
          if (action === "drive-list") return files;
          if (action === "drive-new") {
            files.push({
              ...body,
              id: "file" + files.length,
              at: Date.now(),
              size: 12,
            });
            return {};
          }
          if (action === "temporary-sequence" && body.ttlMinutes === 15) {
            runs.push({
              ...body,
              id: "temp",
              step: -1,
              expiresAt: Date.now() + 900000,
            });
            return {};
          }
          if (action === "sequences") return runs;
          return [];
        },
      };
    });
    page.setDefaultTimeout(4800);
    const go = async (label) =>
      page.getByRole("button", { name: label, exact: true }).first().click();
    const shot = async (name) => {
      if (process.env.SHOT_DIR)
        await page.screenshot({
          path: process.env.SHOT_DIR + "/Community-" + name + ".png",
        });
    };
    const fits = async () => {
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 844 });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      }
    };
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    await expect(page.getByText("Catalog API", { exact: true })).toBeVisible();
    await fits();
    await shot("Overview");
    await go("Файлы");
    await go("Папка");
    await page.locator("dialog[open] input").fill("Документы");
    await go("Подтвердить изменения");
    await page.getByText("Документы", { exact: false }).first().click();
    await go("Файл");
    await page.locator("dialog[open] input").fill("readme.txt");
    await page.locator("dialog[open] textarea").fill("Text");
    await go("Подтвердить изменения");
    await expect(
      page.getByText("readme.txt", { exact: false }).first(),
    ).toBeVisible();
    await fits();
    await shot("Files");
    await go("S3");
    await expect(page.getByText("Подключить бакет")).toBeVisible();
    await go("Ещё");
    await go("Сценарии");
    await go("Новый сценарий");
    await page.locator("dialog[open] input[name=name]").fill("Проверка релиза");
    await page.locator("select[name=ttlMinutes]").selectOption("15");
    await page.locator("textarea[name=steps]").fill("Проверить доступность");
    await shot("Temporary");
    await go("Сохранить сценарий");
    await expect(page.getByText(/Временный · автоудаление/)).toBeVisible();
    await go("Изменить сценарий");
    await expect(page.locator("textarea[name=steps]")).toHaveValue(
      "Проверить доступность",
    );
    await go("Закрыть");
    await go("Параметры");
    await fits();
    await shot("Settings");
    await go("English");
    await go("More");
    await go("Planner");
    await go("Task");
    await page.locator("[name=title]").fill("Test report");
    await page.locator(".hub form select").first().selectOption("report");
    await page.locator("select[name=repeat]").selectOption("1440");
    await go("Schedule");
    await expect(page.getByText(/7-day report/)).toBeVisible();
    await fits();
    await page.getByText("Test report").first().click();
    page.once("dialog", (dialog) => dialog.accept());
    await go("Delete task");
    await expect(page.getByText("Test report")).toHaveCount(0);
    await go("More");
    await go("Analytics");
    await expect(page.getByText("56 ms")).toBeVisible();
    await fits();
    await go("More");
    await go("Backups");
    await page.locator("input[name=pass]").fill("fixture-only-1");
    await page.locator("input[name=again]").fill("fixture-only-1");
    await go("Encrypt and save");
    await expect.poll(() => page.evaluate(() => window.roundTrip)).toBe(true);
    await go("More");
    await fits();
    await shot("More");
    await go("Русский");
    await fits();
    await shot("Menu");
    await go("English");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  } finally {
    await server.close();
  }
});
