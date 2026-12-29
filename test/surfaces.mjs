import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import {setup} from "./fixture-ui.mjs";
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
  build: { outDir: "dist" },
});
const browser = await chromium.launch({
  channel:
    process.env.BROWSER_CHANNEL ||
    (process.platform === "win32" ? "msedge" : undefined),
});
const issues = [];
let count = 0;
try {
  for (const lang of ["ru", "en"]) {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      locale: lang,
      isMobile: true,
      hasTouch: true,
    });
    page.setDefaultTimeout(3600);
    page.on("pageerror", (e) => issues.push(e.message));
    await page.route("**/*", (r) =>
      new URL(r.request().url()).hostname === "127.0.0.1"
        ? r.continue()
        : r.abort(),
    );
    await page.addInitScript((lang) => {
      localStorage.language = lang;
      sessionStorage.session = sessionStorage.admin = "yes";
    }, lang);
    await setup(page);
    const url = "http://127.0.0.1:" + server.httpServer.address().port;
    const nav = page.locator("nav button"),
      more = page.locator(".directory-list button");
    const names = (x) =>
      x.evaluateAll((els) =>
        els.map(
          (e) => e.getAttribute("aria-label") || e.innerText.split("\n")[0],
        ),
      );
    const enter = async (i) => {
      await page.goto(url);
      await nav.nth(4).waitFor();
      if (i < 4) await nav.nth(i).click();
      else {
        await nav.nth(4).click();
        await more.nth(i - 4).click();
      }
    };
    const back = async () => {
      assert.ok(
        await page.evaluate(
          () =>
            !window.dispatchEvent(new Event("sda-back", { cancelable: true })),
        ),
      );
      await page.waitForTimeout(90);
    };
    const check = async (name) => {
      await page.waitForTimeout(name === "7" ? 650 : 125);
      if (process.env.SHOT_DIR && lang === "ru")
        await page.screenshot({
          path: process.env.SHOT_DIR + "/C8-" + name + ".png",
        });
      const buttons = await names(
        page.locator("button:visible,summary:visible"),
      );
      if (process.env.TRACE_UI && buttons.length)
        console.log(
          name,
          lang,
          buttons.join("|"),
          (await page.locator("body").innerText())
            .replaceAll("\n", " ")
            .slice(0, 350),
        );
      for (const width of [320, 360, 412, 760, 390]) {
        await page.setViewportSize({
          width,
          height: width === 320 ? 568 : 844,
        });
        const bad = await page.evaluate(() => {
          const result = [];
          if (document.documentElement.scrollWidth > innerWidth + 1)
            result.push("overflow " + document.documentElement.scrollWidth);
          for (const el of document.querySelectorAll(
            "button,input,textarea,select,summary",
          )) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || !el.checkVisibility()) continue;
            const label =
              el.getAttribute("aria-label") ||
              el.title ||
              el.textContent?.trim() ||
              el.placeholder ||
              el.labels?.[0]?.textContent?.trim();
            if (!label)
              result.push("unnamed " + (el.name || el.outerHTML.slice(0, 60)));
            if (r.right > innerWidth + 2 || r.left < -2)
              result.push("outside " + label);
            if (el.matches("button") && el.scrollWidth > el.clientWidth + 2)
              result.push("clipped " + label);
          }
          return result;
        });
        if (bad.length) issues.push([lang, name, width, ...bad].join(" "));
        if (bad.length) console.log("ISSUE", name, width, ...bad);
        count++;
      }
    };
    await page.goto(url);
    await nav.nth(4).click();
    const labels = [...(await names(nav)).slice(0, 4), ...(await names(more))];
    assert.equal(labels.length, 13);
    await check("Menu");
    for (let i = 0; i < labels.length; i++) {
      await enter(i);
      await check(String(i));
    }
    const button = (ru, en) =>
      page
        .getByRole("button", { name: lang === "ru" ? ru : en, exact: true })
        .first();
    const tap = async (ru, en) => button(ru, en).click();
    const field = (name) =>
      page.locator('[name="' + name + '"]:visible').first();
    const type = async (name, v) => field(name).fill(v);
    const open = async (ru, en) =>
      page
        .getByText(lang === "ru" ? ru : en, { exact: true })
        .first()
        .click();
    const cancel = () => tap("Отмена", "Cancel");
    const dialog = page.locator("dialog[open]");
    const close = async () => {
      await dialog.locator("button:visible").first().click();
      await dialog.waitFor({ state: "hidden" });
    };
    const submit = (selector) =>
      page
        .locator(selector + " form:visible")
        .first()
        .evaluate((f) => f.requestSubmit());
    await enter(0);
    await page.locator("header .primary").click();
    await check("AddService");
    await back();
    await dialog.waitFor({ state: "hidden" });
    await enter(1);
    await page.locator("section .primary").first().click();
    await check("AddProject");
    await cancel();
    await page
      .locator("button")
      .filter({ hasText: "Catalog API" })
      .first()
      .click();
    await check("Service");
    const actions = page.locator(".action-grid button");
    for (const [i, n] of [
      [0, "EditService"],
      [2, "Work"],
      [4, "Assist"],
    ]) {
      await actions.nth(i).click();
      await check(n);
      await close();
    }
    await page.locator(".service-controls .danger").click();
    await check("DeleteService");
    await close();
    await back();
    await page.locator("section .primary").first().waitFor();
    await enter(3);
    await page.locator(".drive select").first().selectOption("size");
    assert.equal(await page.evaluate(() => localStorage.driveSort), "size");
    await page.locator(".drive select").first().selectOption("date");
    await page.locator(".drive select").first().selectOption("name");
    await tap("Вид", "Change view");
    await page.locator(".gridview").waitFor({ state: "attached" });
    await tap("Вид", "Change view");
    await tap("Папка", "Folder");
    await check("NewFolder");
    await close();
    await tap("Файл", "File");
    await check("NewFile");
    await dialog.locator("textarea").fill("local draft");
    await dialog.locator("button").first().click();
    await check("Discard");
    await tap("Продолжить", "Keep editing");
    assert.equal(await dialog.locator("textarea").inputValue(), "local draft");
    await dialog.locator("button").first().click();
    await tap("Забыть", "Discard");
    await tap("S3", "S3");
    await check("S3");
    for (const k of ["bucket", "access", "secret"]) await type(k, "fixture");
    await submit("main");
    await page.locator("button.danger").click();
    await check("S3Delete");
    await cancel();
    assert.ok(!(await page.evaluate(() => window.deleted)));
    await page.locator(".row button").first().click();
    await check("S3Review");
    await cancel();
    await enter(4);
    await page.locator(".list-tools select").selectOption("permanent");
    await tap("Сбросить фильтры", "Clear filters");
    await page.locator(".checklist .action-grid button").nth(1).click();
    await check("SequenceEdit");
    await close();
    await page.locator(".checklist .danger").click();
    await check("SequenceRemove");
    await close();
    await enter(5);
    await tap("Задача", "Task");
    await page.locator(".hub form select").first().selectOption("report");
    await check("Task");
    await back();
    assert.equal(await page.locator(".hub form").count(), 0);
    await enter(7);
    const draft = page.locator("textarea:visible").first();
    await draft.fill("keep my draft");
    await page.waitForTimeout(650);
    assert.equal(await draft.inputValue(), "keep my draft");
    await page.locator(".pair select").last().selectOption("30");
    await page.locator(".pair select").last().selectOption("7");
    assert.equal(await draft.inputValue(), "keep my draft");
    await enter(8);
    await page.locator(".hubbar button").last().click();
    await check("Verify");
    await enter(9);
    const pass = "example-qa-setup-42";
    await type("password", pass);
    await type("again", "mismatch");
    await submit(".vault");
    await page.locator(".vault [role=alert]").waitFor();
    await type("again", pass);
    await submit(".vault");
    await tap("Сменить пароль", "Change passphrase");
    await check("ChangePassword");
    await back();
    await tap("Добавить секрет", "Add secret");
    await type("name", "Example");
    await type("value", "demo");
    await type("group", "Group");
    await type("profile", "QA");
    await check("AddSecret");
    await tap("Показать", "Reveal");
    assert.equal(await field("value").getAttribute("type"), "text");
    await tap("Скрыть", "Hide");
    await submit(".vault");
    await page.locator(".vault .row").click();
    await check("EditSecret");
    await tap("В архив", "Archive entry");
    await tap("Архив", "Archive");
    await page.locator(".vault .row").click();
    await tap("Восстановить", "Restore");
    await tap("Активные", "Active");
    await page.locator(".vault .row").waitFor();
    await tap("Заблокировать", "Lock");
    await type("password", pass);
    await submit(".vault");
    await page.locator(".vault .row").waitFor();
    await enter(10);
    for (const [idx, k] of ["Mail", "Phone", "VPS", "Custom"].entries()) {
      await page.locator(".gateway-tabs button").nth(idx).click();
      await check(k);
      await type("origin", "https://example.invalid");
      await type("token", "test");
      if (idx === 1 || idx === 2) await field("allow").check();
      await submit("main");
      await page.getByText("Inbox", { exact: true }).waitFor();
      if (idx === 0) await page.locator("summary").click();
      if (idx === 1 || idx === 2) {
        await tap("QA", "QA");
        await check(k + "Confirm");
        await cancel();
        assert.ok(!(await page.evaluate(() => window.confirmed)));
      }
      await check(k + "Connected");
      await page.locator("main .actions button").last().click();
    }
    await enter(11);
    await page.locator("main .panel button").first().click();
    await check("Connect");
    await close();
    await enter(12);
    await page.locator("summary").click();
    await check("Layout");
    for (const [idx, k] of [
      "refreshSeconds",
      "lockMinutes",
      "reportDays",
    ].entries()) {
      const select = page.locator(".prefs select").nth(idx);
      for (const val of await select
        .locator("option")
        .evaluateAll((opts) => opts.map((o) => o.value))) {
        await select.selectOption(val);
        assert.equal(await page.evaluate((k) => localStorage[k], k), val);
      }
    }
    await enter(12);
    assert.deepEqual(
      await page
        .locator(".prefs select")
        .evaluateAll((a) => a.map((o) => o.value)),
      ["300", "10", "30"],
    );

    await page.close();
  }
  console.log(count, "screen sizes checked", issues.length, "issues");
  for (const i of new Set(issues)) console.log(i);
  assert.equal(issues.length, 0);
} finally {
  await browser.close();
  await server.close();
}
