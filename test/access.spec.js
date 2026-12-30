import { test, expect } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesk } from "../src/server.js";
import { preview } from "vite";

test("Owner links a file, issues and revokes a scoped key", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-ui-")),
    server = createDesk(dir);
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = "http://127.0.0.1:" + server.address().port;
    const key = readFileSync(join(dir, "owner.key"), "utf8");
    const post = (path, body, secret = key) =>
      fetch(origin + "/api/" + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + secret,
          "content-type": "application/json",
          "x-name": "sample.txt",
        },
        body: JSON.stringify(body),
      });
    const { project } = await (
      await post("new-project", { name: "Demo" })
    ).json();
    await post("files", { demo: true });
    await page.goto(origin);
    await page.locator("[name=owner]").fill(key);
    const click = (label) =>
      page
        .getByRole("button", { name: label, exact: true })
        .first()
        .click({ timeout: 4500 });
    await click("Open dashboard");
    await click("Connections");
    await click("Manage agent access");
    const modal = page.locator("dialog");
    await modal.getByText("Link files (1)").click();
    await modal.locator(".row select").selectOption(project);
    await click("Save");
    // Wait for the server-backed form to replace the edited select before entering a grant.
    await expect(modal.locator(".row select option[selected]")).toHaveAttribute("value", project);
    await expect(modal.locator(".row select")).toHaveValue(project);
    await page.setViewportSize({ width: 390, height: 820 });
    await modal.locator("[name=name]").fill("Claude");
    await modal.locator("[name=project]").selectOption(project);
    await modal.locator('[value="files.read"]').check();
    expect(
      await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await click("Create agent key");
    const secret = await modal
      .locator("textarea")
      .inputValue({ timeout: 4000 });
    const check = () =>
      post("agent/call", { name: "list_project_files", arguments: {} }, secret);
    expect((await (await check()).json())[0].name).toBe("sample.txt");
    await click("Done");
    await click("Revoke");
    await expect(modal.getByText("Revoke")).toHaveCount(0);
    expect((await check()).status).toBe(401);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
test("Desktop grants in Russian and English", async ({ page }) => {
  const site = await preview({
    configFile: false,
    preview: { host: "127.0.0.1", port: 0 },
    build: { outDir: "dist" },
  });
  try {
    await page.addInitScript(() => {
      localStorage.language = location.search.slice(1);
      const grants = [];
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, { action, body, changes }) => {
          if (cmd === "ui_preferences") return changes;
          if (action === "current-origin") return "";
          if (action === "agent-grants")
            return {
              files: [],
              grants,
              scopes: [
                "projects.read",
                "projects.write",
                "files.read",
                "files.delete",
                "sequences.run",
              ],
              audit: [],
            };
          if (action === "agent-grant") {
            grants.push({ ...body, id: "test", expires: Date.now() });
            return { secret: "sample" };
          }
          if (action === "agent-revoke") {
            grants.pop();
            return {};
          }
          return [];
        },
      };
    });
    for (const ru of [false, true]) {
      await page.goto(
        "http://127.0.0.1:" +
          site.httpServer.address().port +
          "?" +
          (ru ? "ru" : "en"),
      );
      const click = (name) =>
        page
          .getByRole("button", { name, exact: true })
          .first()
          .click({ timeout: 4000 });
      await click(ru ? "Подключения" : "Connections");
      await click(ru ? "Настроить права агентов" : "Manage agent access");
      const panel = page.locator(".permissions");
      await panel.locator("input[name=name]").fill("Codex");
      await panel.locator("select[name=project]").selectOption("*");
      await panel.locator('input[value="projects.read"]').check();
      await click(ru ? "Создать ключ агента" : "Create agent key");
      await expect(panel.locator("textarea")).toHaveValue("sample");
      await click(ru ? "Скрыть ключ" : "Hide key");
      await expect(panel).toContainText(
        ru ? "Проекты · Чтение" : "Projects · Read",
      );
      await click(ru ? "Отозвать" : "Revoke");
      await expect(panel.locator(".row")).toHaveCount(0);
    }
  } finally {
    site.httpServer.close();
  }
});
