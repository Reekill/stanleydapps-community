import { setup } from "./fixture-ui.mjs";
import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
  build: { outDir: "dist" },
});
const url = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch({
  channel:
    process.env.BROWSER_CHANNEL ||
    (process.platform === "win32" ? "msedge" : undefined),
});
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: "en",
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(3200);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (r) =>
    new URL(r.request().url()).hostname === "127.0.0.1"
      ? r.continue()
      : r.abort(),
  );
  await setup(page);
  await page.addInitScript(() => {
    sessionStorage.session = sessionStorage.admin = "yes";
    localStorage.language ??= "en";
    window.traces = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (v) => (window.copy = v) },
    });
    function mock(bridge) {
      const invoke = bridge.invoke;
      bridge.invoke = async (cmd, p = {}) => {
        if (cmd === "ui_preferences") {
          const data = JSON.parse(sessionStorage.prefs || "{}");
          if (window.rejectSave) throw Error("disk");
          if (Object.keys(p.changes).length)
            await new Promise((r) => setTimeout(r, 50));
          Object.assign(data, p.changes);
          sessionStorage.prefs = JSON.stringify(data);
          return data;
        }
        if (cmd.startsWith("plugin:dialog")) return null;
        const op = p.op || p.action || cmd;
        const arg = p.args || p.body || {};
        window.traces.push({ op, arg });
        if (["storage-list", "drive-list", "s3-list"].includes(op)) {
          if (window.hold) await new Promise((r) => (window.release = r));
          if (window.offline) throw Error("Offline");
        }
        if (op === "drive-list")
          return [
            {
              id: "f",
              name: "readme.md",
              at: 1700000000000,
              size: 3,
              parent: "",
            },
            {
              id: "d",
              name: "Design",
              isDir: true,
              size: 0,
              at: 1700000000000,
              parent: "",
            },
          ];
        if (op === "file") return btoa("fixture");
        if (op === "storage-import")
          return { name: "sample.txt", content: btoa("demo") };
        if (op === "reader") return { secret: "demo-only" };
        if (op === "sequences" && window.testStep != null)
          return [
            {
              id: "seq",
              service: "s",
              name: "Temp",
              step: window.testStep,
              steps: ["Start", "Finish"],
              since: Date.now(),
            },
          ];
        if (op === "start") window.testStep = 0;
        if (op === "advance") window.testStep++;
        if (op === "finish" || op === "cancel") window.testStep = -1;
        return invoke(cmd, p);
      };
      return bridge;
    }
    if (window.__TAURI_INTERNALS__) mock(window.__TAURI_INTERNALS__);
    else {
      let value;
      Object.defineProperty(window, "__TAURI_INTERNALS__", {
        configurable: true,
        get: () => value,
        set: (v) => (value = mock(v)),
      });
    }
  });
  const shot = async (n) => {
    if (process.env.SHOT_DIR)
      await page.screenshot({
        path: process.env.SHOT_DIR + "/C9-" + n + ".png",
      });
  };
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true }).first();
  const click = (name, root) => button(name, root).click();
  const text = (s) => page.getByText(s, { exact: false }).first().click();
  const nav = page.locator("nav button"),
    more = page.locator(".directory-list");
  async function go(i) {
    if (typeof i === "number") await nav.nth(i).click();
    else {
      await nav.nth(4).click();
      await more.getByRole("button", { name: i, exact: true }).click();
    }
  }
  const dlg = page.locator("dialog[open]");
  const fill = (k, v) =>
    page
      .locator('[name="' + k + '"]:visible')
      .first()
      .fill(v);
  const select = (k, v) =>
    page
      .locator('select[name="' + k + '"]:visible')
      .first()
      .selectOption(v);
  const get = async (op) => {
    await page.waitForFunction(
      (op) => window.traces.some((t) => t.op === op),
      op,
    );
    const arg = await page.evaluate(
      (op) => window.traces.findLast((t) => t.op === op).arg,
      op,
    );
    console.log("passed", op);
    return arg;
  };
  const submit = async (root = dlg) =>
    root.locator("form button.primary,form button.danger").last().click();
  await page.goto(url);
  await nav.nth(4).waitFor();
  await page.evaluate(() => (window.hold = true));
  await go(3);
  const progress = page.locator(".file-progress");
  await progress.waitFor();
  assert.equal(await page.getByText("This folder is empty").count(), 0);
  await shot("Loading");
  await page.evaluate(() => {
    window.offline = true;
    window.release();
    window.hold = false;
  });
  await page.locator(".file-retry").waitFor();
  await shot("Offline");
  await page.evaluate(() => (window.offline = false));
  await page.locator(".file-retry").click();
  await text("readme.md");
  await click("Close", dlg);
  await shot("Files");
  for (const lang of ["en", "ru"]) {
    for (const width of [320, 360, 390, 412, 600, 760]) {
      await page.setViewportSize({ width, height: 844 });
      const boxes = await page
        .locator(".drive-filters :is(input,select,button)")
        .evaluateAll((elements) =>
          elements.map((el) => {
            const r = el.getBoundingClientRect();
            return [r.top, r.height, r.left, r.right];
          }),
        );
      assert.equal(boxes.length, 3);
      assert.equal(
        new Set(boxes.map((r) => r[0])).size,
        1,
        JSON.stringify(boxes),
      );
      assert.ok(
        boxes.every(([y, h, l, r]) => h === 46 && l >= 0 && r <= width),
        JSON.stringify(boxes),
      );
      assert.ok(boxes[0][3] < boxes[1][2] && boxes[1][3] < boxes[2][2]);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await go(/^(Settings|Настройки)$/);
    await click(lang === "en" ? "Русский" : "English");
    await go(3);
    await progress.waitFor({ state: "hidden" });
    if (lang === "en") await shot("FilesRU");
  }
  await page.locator(".drive-filters input").fill("missing");
  await page.getByText("No matches").waitFor();
  await page.locator(".drive-filters input").fill("");
  await page.evaluate(() => (window.rejectSave = true));
  await page.locator(".drive-filters select").selectOption("size");
  await page.locator(".pref-message[data-state=error]").waitFor();
  await page.evaluate(() => (window.rejectSave = false));
  await click("Retry", page.locator(".pref-message"));
  await page.waitForFunction(
    () => JSON.parse(sessionStorage.prefs).driveSort === "size",
  );
  await page.locator(".drive-filters select").selectOption("date");
  await click("Change view");
  await page.waitForFunction(
    () => JSON.parse(sessionStorage.prefs).driveView === "grid",
  );
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await go(3);
  assert.equal(
    await page.locator(".drive-filters select").inputValue(),
    "date",
  );
  await page.locator(".gridview").waitFor();
  await click("Change view");
  await text("Design");
  await page.locator(".dcrumb").getByText("Design").waitFor();
  await click("Root");
  const action = async (name) => {
    await text("readme.md");
    await click(name, dlg);
  };
  await action("Open text");
  await dlg.locator("textarea").fill("updated fixture");
  await submit();
  await get("drive-edit");
  await action("Rename or move");
  await dlg.locator("input").first().fill("renamed.md");
  await submit();
  await get("drive-edit");
  await click("Folder");
  await dlg.locator("input").first().fill("Testing");
  await submit();
  await get("drive-new");
  await action("Delete");
  await dlg.locator("input").last().fill("wrong");
  assert.ok(await dlg.locator("form button").last().isDisabled());
  await dlg.locator("input").last().fill("readme.md");
  await submit();
  await get("drive-delete");
  await dlg.waitFor({ state: "hidden" });
  await click("S3");
  for (const k of ["bucket", "access", "secret"]) await fill(k, "fixture");
  await page.evaluate(() => (window.hold = true));
  await page.locator("main form .primary").click();
  await progress.waitFor();
  await shot("BucketLoading");
  await page.evaluate(() => {
    window.hold = false;
    window.release();
  });
  await get("s3-list");
  await page.locator(".panel .row button").first().click();
  await page.locator(".review textarea").fill("approved excerpt");
  await click("Copy excerpt");
  await page.waitForFunction(() => window.copy === "approved excerpt");
  await page.locator(".panel .row button").nth(1).click();
  await page.locator(".panel .row .danger").click();
  await page.locator(".confirm-row .danger").click();
  await get("s3-delete");
  await click("Disconnect S3");
  await page.locator("[name=secret]").waitFor();
  assert.equal(await page.locator("[name=secret]").inputValue(), "");
  await go(/^(Settings|Настройки)$/);
  for (const [idx, v] of ["60", "5", "30"].entries())
    await page.locator(".prefs select").nth(idx).selectOption(v);
  await page.waitForFunction(
    () => JSON.parse(sessionStorage.prefs).reportDays === "30",
  );
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await go(/^(Settings|Настройки)$/);
  assert.deepEqual(
    await page
      .locator(".prefs select")
      .evaluateAll((list) => list.map((el) => el.value)),
    ["60", "5", "30"],
  );
  await go(0);
  await page.locator("header .primary").click();
  await fill("name", "Mock");
  await fill("host", "demo");
  await fill("url", "https://example.invalid/health");
  await select("seconds", "300");
  await select("timeout", "3");
  await page.locator("[name=paused]").check();
  await submit();
  const created = await get("create");
  assert.ok(created.paused && created.timeout === 3 && created.seconds === 300);
  await page.locator(".service").first().click();
  const actions = page.locator(".action-grid button");
  await actions.nth(0).click();
  await fill("name", "Mock service");
  await submit();
  await get("edit-service");
  await actions.nth(1).click();
  await get("probe");
  await actions.nth(2).click();
  await fill("note", "Test fixture");
  await submit();
  await get("work");
  await page.locator(".service-controls button").first().click();
  await get("pause");
  await page.locator(".service-controls .danger").click();
  await submit();
  await get("delete");
  await go(1);
  await click("New project");
  await fill("name", "Demo");
  await click("Save project");
  await get("new-project");
  await click("Rename Store");
  await fill("name", "Different");
  await click("Save project");
  await get("rename-project");
  await click("Move");
  await click("Move service");
  await get("assign-project");
  await click("Delete Store");
  await click("Remove project");
  await get("delete-project");
  await go(2);
  await click("Pause checks");
  await page.locator("main form button.primary").click();
  await get("host-pause");
  await go("Sequences");
  await click("Start checklist");
  await get("start");
  await click("Complete step");
  await get("advance");
  await click("Cancel run");
  await get("cancel");
  await click("Start checklist");
  await click("Complete step");
  await page.waitForFunction(() => window.testStep === 1);
  await click("Complete step");
  await click("Verify latest check");
  await get("finish");
  await go("Reports");
  await page.locator(".panel textarea").fill("demo draft");
  await click("Save to Files");
  await get("files");
  await click("Copy");
  await page.waitForFunction(() => window.copy === "demo draft");
  await go("Connections");
  await click("Create key");
  await get("reader");
  await dlg.locator("textarea").waitFor();
  await click("Close", dlg);
  await go("Integrations");
  await click("Phone Center");
  await fill("origin", "https://example.invalid");
  await fill("token", "example-only");
  await page.locator("[name=allow]").check();
  await page.locator("main form button").last().click();
  await click("QA");
  await page.locator(".review .danger").click();
  await page.waitForFunction(() => window.confirmed === "test");

  await go("Backups");
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__,
      prev = bridge.invoke;
    let blob;
    bridge.invoke = async (cmd, p = {}) => {
      if (cmd === "plugin:dialog|save" || cmd === "plugin:dialog|open")
        return "backup.sdab";
      if (cmd === "plugin:fs|write_file") {
        blob = p;
        return;
      }
      if (cmd === "plugin:fs|read_file") return blob;
      if (p.action === "snapshot") return { demo: "local-test" };
      if (p.action === "check-backup" && p.body.snapshot.demo === "local-test")
        return {
          before: 1,
          projects: 0,
          services: 0,
          runs: 0,
          files: 0,
          history: 0,
        };
      return prev(cmd, p);
    };
  });
  const password = "demo-backup-phrase";
  await fill("pass", password);
  await fill("again", password);
  await click("Encrypt and save");
  await page.getByText(/Backup verified and saved/).waitFor();
  await click("Verify");
  await fill("pass", "incorrect-phrase");
  await click("Choose and verify backup");
  await page.getByText(/Check the file/).waitFor();
  await fill("pass", password);
  await click("Choose and verify backup");
  await fill("confirm", "NO");
  await click("Replace local data");
  assert.equal(
    await page.evaluate(() =>
      window.traces.some((t) => t.op === "restore-backup"),
    ),
    false,
  );
  await fill("confirm", "RESTORE");
  await click("Replace local data");
  assert.equal((await get("restore-backup")).snapshot.demo, "local-test");
  console.log("toolbar alignment passed, errors", errors);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
