import { test, expect } from "@playwright/test";
import { preview } from "vite";

test("native navigation order, persistence, visibility and reset", async ({
  page,
}) => {
  const server = await preview({
    configFile: false,
    preview: { host: "127.0.0.1", port: 0 },
    build: { outDir: "dist" },
  });
  try {
    await page.addInitScript(() => {
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, { action, changes }) =>
          cmd === "ui_preferences"
            ? changes
            : action === "current-origin"
              ? ""
              : [],
      };
    });
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const nav = page.locator("nav button");
    await click("More");
    await click("Settings");
    await page.locator("summary").click();
    await click("Move Projects up");
    await page.getByRole("checkbox", { name: "VPS" }).uncheck();
    await expect(nav).toHaveText([
      "Projects",
      "Overview",
      "Files",
      "Sequences",
      "More",
    ]);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Projects", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 1200, height: 920 });
    await expect(page.locator(".rail button").first()).toHaveText("Projects");
    await click("Settings");
    await page.locator("summary").click();
    const handles = page.locator(".grip");
    await handles.nth(3).dragTo(handles.first());
    await expect(page.locator(".rail button").first()).toHaveText("Files");
    await page.setViewportSize({ width: 320, height: 650 });
    for (const control of await page.locator(".layout input:enabled").all())
      await control.uncheck();
    await expect(nav).toHaveText(["Settings"]);
    await expect(
      page.getByRole("checkbox", { name: "Settings" }),
    ).toBeDisabled();
    await click("Reset navigation");
    await expect(nav).toHaveText([
      "Overview",
      "Projects",
      "VPS",
      "Files",
      "More",
    ]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  } finally {
    await server.close();
  }
});
