import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { setup } from "./fixture-ui.mjs";
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
  build: { outDir: "dist" },
});
const browser = await chromium.launch({
  ...(process.env.CI ? {} : { channel: "msedge" }),
});
try {
  for (const [width, lang] of [
    [390, "en"],
    [1280, "ru"],
    [320, "ru"],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height: 820 },
      locale: lang,
    });
    p.setDefaultTimeout(20000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));

    let init;
    await setup({
      addInitScript: (f) => {
        init = f;
      },
    });
    await p.addInitScript({
      content:
        "(" +
        init.toString() +
        ")();(" +
        function setupLarge(lang) {
          localStorage.language = lang;
          const real = window.__TAURI_INTERNALS__.invoke;
          window.__TAURI_INTERNALS__.invoke = async (cmd, params = {}) => {
            const op = params.op || params.action;
            const all = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
            if (op === "sequences")
              return all(1020, (i) => ({
                id: "run" + i,
                title:
                  [
                    "Sync assets",
                    "Snapshot",
                    "Build preview",
                    "Service check",
                    "Clean artifacts",
                  ][i % 5] +
                  " " +
                  i,
                category: [
                  "Deploy",
                  "Database",
                  "Health",
                  "Cleanup",
                  "Backup",
                  "Shared",
                ][i % 6],
                name: "Release check " + i,
                hostId: "v",
                service: "s" + (i % 19),
                steps: ["Review", "Verify"],
                since: 0,
                step: i % 7 === 0 ? 1 : -1,
                autoEnabled: i % 3 === 0,
              }));
            if (op === "projects")
              return all(45, (i) => ({
                id: "g" + i,
                name:
                  ["Aurora", "Storefront", "Dispatch", "Station", "Ledger"][
                    i % 5
                  ] +
                  " " +
                  i,
                detectedType: ["React", "Android", "API", "Rust", "SQL"][i % 5],
                sessionCount: i % 8,
              }));
            if (op === "services")
              return all(19, (i) => ({
                id: "s" + i,
                host: "edge-" + (i % 7),
                name: "Catalog API " + i,
                project: "g" + (i % 8),
                demo: 0,
                state: i % 4 ? "Healthy" : "Failing",
                samples: [],
                paused: 0,
              }));
            return real(cmd, params);
          };
        }.toString() +
        ")(" +
        JSON.stringify(lang) +
        ")",
    });
    await p.goto("http://127.0.0.1:" + server.httpServer.address().port);
    const click = (name) => p.getByRole("button", { name }).first().click();
    try {
      await p.waitForSelector("nav:visible, .rail:visible");
      if (width < 600) await click(/^(Ещё|More)$/);
      await click(/^(Сценарии|Sequences|Checklists)$/);
      const filters = p.locator(".br-settings").first();
      await filters.waitFor();

      const box = p.locator("main input[placeholder]:visible").first();
      await box.fill("1019");
      const items = p.locator(".br .br-fold,.br .sheet>details");
      await items.first().waitFor();
      assert.equal(await items.count(), 1);
      assert.match(await items.first().innerText(), /1019/);
      await box.fill("");
      await filters.waitFor();
      await filters.click();
      const dlg = p.locator(".br-dialog[open]");
      await dlg.waitFor();

      await dlg.locator("select").first().selectOption({ index: 1 });
      await dlg.locator("button.primary").click();
      assert.equal(await p.locator(".br-settings b").first().innerText(), "1");
      await p.locator(".br-pager button:last-child").first().click();
      assert.ok(
        (await p.locator(".br-pager span").first().innerText()).startsWith(
          "2 /",
        ),
      );
      await filters.click();
      await p.keyboard.press("Escape");
      await p.locator(".br-dialog[open]").waitFor({ state: "hidden" });
      await p.locator(".br-line > button").last().click();
      const bad = await p.evaluate(() =>
        Array.from(document.querySelectorAll("body,main,.br,.br-tools,.br-top"))
          .filter((el) => el.scrollWidth > el.clientWidth + 3)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
      );
      assert.deepEqual(bad, []);
      assert.deepEqual(errors, []);
      assert.equal(
        await p.locator(".br .br-fold,.br .sheet>details").count(),
        8,
      );
      await p.locator(".br summary").first().click();

      console.log(width, lang, "OK");
    } finally {
      await p.close();
    }
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
