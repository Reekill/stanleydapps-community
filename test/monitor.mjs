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
    page.setDefaultTimeout(4000);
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
        if (args.action === "services") {
          const now = Date.now();
          const base = {
            host: "edge-01",
            demo: 0,
            paused: 0,
            state: "Healthy",
            seconds: 60,
          };
          return [
            {
              ...base,
              id: "s",
              name: "Catalog API",
              samples: Array.from({ length: 60 }, (_, i) => ({
                at: now - (60 - i) * 60000,
                status: [14, 40].includes(i) ? "http:503" : "http:200",
                ms: [14, 40].includes(i)
                  ? 250
                  : 50 +
                    Math.round(
                      20 * Math.sin(i / 2) +
                        25 * Math.abs(Math.cos(i * 3.9)) +
                        20 * Math.sin(i / 4),
                    ),
              })),
            },
            { ...base, id: "n", name: "Worker", samples: [] },
            {
              ...base,
              id: "z",
              name: "Zero",
              samples: [{ at: now, ms: 0, status: "active" }],
            },
            {
              ...base,
              id: "g",
              name: "Gap",
              samples: [
                { at: now - 500000, ms: 55, status: "active" },
                { at: now, ms: 20, status: "active" },
              ],
            },
          ];
        }

        return orig(cmd, args);
      };
    }, lang);
    const ui = (s) => page.locator(s);
    await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
    await ui(".lat-plot").waitFor();
    assert.equal(await ui(".lat-error").count(), 2);
    assert.equal(await ui(".lat-dot").count(), 60);

    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: width === 320 ? 620 : 844 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      if (process.env.SHOT_DIR && lang === "ru")
        await page.screenshot({
          path: process.env.SHOT_DIR + "/" + width + ".png",
        });
    }
    await page.setViewportSize({ width: 390, height: 844 });

    await ui(".lat-plot").tap();
    await ui(".lat-plot").press("Home");
    assert.equal(await ui(".lat-plot").getAttribute("aria-valuenow"), "1");
    await ui(".lat-focus button").last().tap();
    assert.equal(await ui(".lat-plot").getAttribute("aria-valuenow"), "2");
    for (const [i, n] of [15, 30, 60].entries()) {
      await ui(".lat-foot button").nth(i).click();
      assert.equal(await ui(".lat-dot").count(), n);
    }
    await ui(".lat-header select").selectOption("n");
    assert.equal(await ui(".lat-dot").count(), 0);
    await ui(".lat-header select").selectOption("z");
    assert.equal(await ui(".lat-dot").count(), 1);
    assert.ok((await ui(".lat-focus b").textContent()).startsWith("0 "));
    await ui(".lat-header select").selectOption("g");
    assert.equal(await ui(".lat-plot svg g").count(), 2);
    await ui("button.service").first().click();
    await ui(".nested-trend .lat-plot").waitFor();
    assert.equal(await ui(".nested-trend .lat-error").count(), 2);

    assert.deepEqual(errors, []);
    await page.close();
    console.log(lang, "monitoring passed");
  }
} finally {
  await browser.close();
  await server.close();
}
