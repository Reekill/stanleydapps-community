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
  channel:
    process.env.BROWSER_CHANNEL ||
    (process.platform === "win32" ? "msedge" : undefined),
});
try {
  for (const lang of ["ru", "en"]) {
    const errors = [];
    const page = await browser.newPage({
      locale: lang,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) =>
      new URL(r.request().url()).hostname === "127.0.0.1"
        ? r.continue()
        : r.abort(),
    );
    await setup(page);
    await page.addInitScript((lang) => {
      localStorage.language = lang;
      sessionStorage.session = sessionStorage.admin = "yes";
      const api = window.__TAURI_INTERNALS__;
      const orig = api.invoke;
      api.invoke = async (cmd, args = {}) => {
        const now = Date.now();
        const samples = Array.from({ length: 60 }, (_, i) => ({
          at: now - 1000 - (59 - i) * 60000,
          status: "http:200",
          ms: 45 + i,
        }));
        const rows = [
          {
            id: "a",
            host: "edge-01",
            name: "Catalog",
            state: "Healthy",
            samples,
            resources: samples.map(({ at }, i) => ({
              at,
              cpu: Math.round(
                19 +
                  13 * Math.sin(i / 2) +
                  (i % 12) +
                  (i > 33 && i < 40 ? 40 : 0),
              ),
              memory: Math.round(49 + i / 3 + 3 * Math.sin(i / 5)),
              disk: 41 + Math.floor(i / 20),
              rx:
                15000 + Math.round(8300 * Math.sin(i * 0.42)) + (i % 7) * 3021,
              tx: 5400 + ((i * 7200) % 16000),
              disks: [
                { name: "vda", read: i * 303, write: i * 2048, busy: i },
                { name: "vdb", read: 0, write: i * 101, busy: 0 },
              ],
            })),
          },
          {
            id: "b",
            host: "edge-02",
            name: "Worker",
            state: "Healthy",
            samples,
            metrics: { memory: 0, disk: 80, uptime: 123 },
          },
          {
            id: "c",
            host: "edge-03",
            name: "Empty",
            state: "Healthy",
            samples: [],
          },
        ];
        if (args.action === "services") return rows;

        return orig(cmd, args);
      };
    }, lang);
    const ui = (s) => page.locator(s);
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);

    await ui(".vp-tabs button").nth(1).click();

    await ui(".vp-plots").waitFor();
    assert.equal(await ui(".vp-trace").count(), 6);

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({
        width,
        height: width === 320 ? 620 : width === 1280 ? 1190 : 930,
      });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      if (process.env.SHOT_DIR && lang === "ru")
        await page.screenshot({
          path: process.env.SHOT_DIR + "/vps-" + width + ".png",
        });
    }
    await page.setViewportSize({ width: 390, height: 844 });

    await ui(".vp-disk").selectOption("vdb");
    assert.ok((await ui(".vp-values").nth(4).innerText()).includes("0%"));
    await ui(".vp-trace").first().press("Home");
    assert.deepEqual(
      await ui(".vp-trace").evaluateAll((ns) =>
        ns.map((n) => n.getAttribute("aria-valuenow")),
      ),
      Array(6).fill("1"),
    );
    await ui(".vp-controls button").last().click();
    assert.equal(
      await ui(".vp-trace").last().getAttribute("aria-valuenow"),
      "2",
    );
    await ui(".vp-trace").first().tap();
    assert.ok(
      Number(await ui(".vp-trace").last().getAttribute("aria-valuenow")) > 20,
    );
    await ui(".vp-range button").first().tap();
    assert.equal(
      await ui(".vp-trace").first().getAttribute("aria-valuemax"),
      "15",
    );
    await ui("select[aria-label=VPS]").selectOption("edge-02");
    assert.equal(await ui(".vp-trace").count(), 2);
    assert.ok((await ui(".vp-values").first().innerText()).includes("0%"));
    await ui("select[aria-label=VPS]").selectOption("edge-03");
    await ui(".vp-empty").waitFor();

    assert.deepEqual(errors, []);
    await page.close();
    console.log(lang, "monitoring passed");
  }
} finally {
  await browser.close();
  await server.close();
}
