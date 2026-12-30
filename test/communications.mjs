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
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});
try {
  for (const [width, language] of [
    [390, "ru"],
    [1280, "en"],
    [320, "ru"],
    [820, "ru"],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height: 812 },
      locale: language,
      // Match the enabled Tauri notification fixture even in headless Chromium.
      permissions: ["notifications"],
      ...(width === 1280
        ? {
            userAgent:
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
          }
        : { userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36" }),
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(12500);
    let init;
    await setup({ addInitScript: (f) => (init = f) });
    await p.addInitScript({
      content:
        "(" +
        init.toString() +
        ")();(" +
        function commTest(lang) {
          localStorage.language = lang;
          sessionStorage.session = "yes";
          sessionStorage.admin = "yes";
          const client = window.__TAURI_INTERNALS__,
            prev = client.invoke;
          client.transformCallback = () => 42;
          const row = {
            id: "m1",
            box: "user@example.invalid",
            peer: "reader@example.invalid",
            subject: "Build review",
            ts: Date.now(),
            unread: 1,
            name: "Мария Орлова",
            snippet: "Версия готова к проверке. Посмотрите изменения",
            star: 1,
            direction: "in",
            body: "Hello <script>unsafe</script>",
            files: [
              { id: "doc", name: "Report.pdf", size: 4 },
              { id: "optional", name: "notes.txt", size: 3 },
            ],
            folder: "inbox",
          };
          const list = {
            boxes: [{ address: row.box, enabled: 1 }],
            rows: [
              row,
              ...[
                "Александр Волков",
                "Studio North",
                "Анна Лебедева",
                "GitHub",
                "Вера Попова",
                "Илья Морозов",
              ].map((name, i) => ({
                ...row,
                id: "m" + (2 + i),
                name,
                subject: [
                  "Новые экраны приложения",
                  "Счёт за декабрь",
                  "Созвон по проекту",
                  "Release notes",
                  "План на январь",
                  "Согласование макетов",
                ][i],
                snippet: [
                  "Отправляю обновлённые макеты для проверки",
                  "Во вложении счёт и закрывающие документы",
                  "Сможем перенести на 15:00?",
                  "Your checks completed successfully.",
                  "Посмотри, пожалуйста, календарь",
                  "Можно запускать",
                ][i],
                ts: Date.now() - (i + 1) * 3600000,
                star: i === 2,
                attached: i === 1,
                unread: i === 0,
              })),
            ],
            counts: [{ folder: "inbox", unread: 1 }],
          };
          window.ops = [];
          client.invoke = async (cmd, args) => {
            if (cmd === "plugin:notification|is_permission_granted")
              return true;
            if (cmd !== "communications") return prev(cmd, args);
            const { op, body, events } = args;
            window.ops.push([op, body?.type || ""]);
            if (op === "pushStatus") return { paired: !!window.cloudPaired };
            if (op === "pushPair") {
              window.cloudPaired = true;
              return { opened: true };
            }
            if (op === "pushRemove") {
              window.cloudPaired = false;
              return { paired: false };
            }
            if (op === "pickPhone") return window.qaPicker || {};
            if (op === "standby") return { running: false };
            if (op === "diagnose")
              return {
                mail: { ok: true, enabled: 1 },
                phone: {
                  ok: true,
                  connectedProjects: 2,
                  distinctLines: 1,
                  live: true,
                  sms: true,
                },
              };
            if (op === "open") {
              window.bootEnabled = !!body.boot;
              window.bgEnabled = !!(body.standby && body.alerts);
              window.emit = (v) => events.onmessage(v);
              window.emit({
                type: "peers",
                peers: [{ id: "one", name: "Desktop" }],
              });
              window.emit({ type: "mail", data: list, count: 0 });
              return true;
            }
            if (op === "list") return list;
            if (op === "message") return row;
            if (op === "state")
              return {
                projects: ["Workspace"],
                lines: { Workspace: "+10000000000" },
                contacts: [
                  { id: "1", name: "Андрей Соколов", number: "+12025550127" },
                  { id: "2", name: "Мария Орлова", number: "+12025550148" },
                ],
                messages: [
                  {
                    id: 1,
                    peer: "+12025550127",
                    ts: Date.now(),
                    body: "Test SMS",
                    dir: "in",
                  },
                  {
                    id: 2,
                    dir: "out",
                    peer: "+12025550127",
                    body: "Да, отправлю сегодня до пяти.",
                    ts: Date.now() - 126000,
                    status: "delivered",
                  },
                  {
                    id: 3,
                    dir: "in",
                    peer: "+12025550148",
                    body: "Перенесём встречу на четверг?",
                    ts: Date.now() - 132000,
                  },
                  {
                    id: 4,
                    dir: "in",
                    peer: "+12025550127",
                    body: "Привет! Получится прислать макеты?",
                    ts: Date.now() - 540000,
                  },
                  {
                    id: 5,
                    dir: "in",
                    peer: "+12025550189",
                    body: "Отправил документы на почту",
                    ts: Date.now() - 987000,
                    blocked: true,
                  },
                  {
                    id: 6,
                    dir: "in",
                    peer: "+12025550127",
                    body: "Спасибо за встречу!",
                    ts: Date.now() - 87500000,
                  },
                ],
                smsEnabled: true,
                history: ["completed", "missed", "completed", "declined"].map(
                  (result, i) => ({
                    id: "h" + i,
                    result,
                    ts: Date.now() - i * 3200000,
                    caller: i ? "outside" : "web",
                    src: i === 1 ? "+12025550148" : "+12025550127",
                    dst: "+12025550127",
                  }),
                ),
              };
            if (op === "signal") {
              if (body.type === "dial") {
                if (window.delayRing) return true;
                window.emit({ type: "ringing", id: "2", remote: "Desktop" });
                window.emit({ type: "active", id: "2" });
              }
              if (body.type === "answer")
                window.emit({ type: "active", id: "1" });
              if (body.type === "pcm") window.emit(body);
            }
            if (op === "file") {
              if (window.missingPart) return { data: "" };
              return { data: body.id === "doc" ? "AAH+/w==" : "YWJj" };
            }
            if (op === "send") {
              window.mockSent = body;
              return true;
            }
            if (op === "sms") {
              window.mockReply = body;
              return { ok: true };
            }
            if (op === "draft") window.draft = body;
            return true;
          };
        }.toString() +
        ")(" +
        JSON.stringify(language) +
        ")",
    });
    const shot = async (key) => {
      if (process.argv[2])
        await p.screenshot({
          path: process.argv[2] + "/" + width + key + ".png",
        });
    };
    try {
      await p.goto("http://127.0.0.1:" + server.httpServer.address().port);
      const btn = (reg) => p.getByRole("button", { name: reg }).first();
      const dlg = p.locator("dialog.cm[open]");
      const fit = async () =>
        assert.deepEqual(
          await p.evaluate(() =>
            [
              ...document.querySelectorAll(
                ".cm-body,.cm-row,.cm-tabs,body,.mast,.brand",
              ),
            ]
              .filter((x) => x.clientWidth && x.scrollWidth > x.clientWidth + 3)
              .map((x) => x.className),
          ),
          [],
        );
      await p.locator(".cm-launch:visible").first().click();
      await shot("entry");
      await fit();
      if (await dlg.locator("[name=origin]").count()) {
        await dlg.locator("[name=origin]").fill("https://example.invalid");
        await dlg
          .locator("[name=token]")
          .fill("test-device-token-not-for-a-server");
      }
      await dlg.locator("[name=alerts]").uncheck();
      if (width === 1280) {
        const test = dlg.getByRole("button", { name: "Check connection" });
        if (await test.count()) {
          await test.click();
          await dlg.getByText(/Lines · 1/).waitFor();
        }
        await dlg.locator("[name=boot]").check();
        assert.equal(await dlg.locator("[name=standby]").isChecked(), true);
        assert.equal(await dlg.locator("[name=standby]").isDisabled(), true);
      }
      await dlg.locator("form button.cm-main").click();
      await dlg.getByText("Build review").first().waitFor();
      await fit();
      assert.equal(await p.evaluate(() => window.bgEnabled), width === 1280);
      assert.equal(await p.evaluate(() => window.bootEnabled), width === 1280);
      if (width === 1280) {
        const tabs = dlg.locator(".cm-tabs button");
        await tabs.nth(3).click();
        await dlg.getByText("Not linked", { exact: true }).waitFor();
        await dlg
          .getByRole("button", { name: "Link browser", exact: true })
          .click();
        await dlg.getByText("Browser connected", { exact: true }).waitFor();
        await fit();
        await dlg
          .getByRole("button", { name: "Unlink browser", exact: true })
          .click();
        await dlg.getByText("Not linked", { exact: true }).waitFor();
        await tabs.nth(0).click();
      }
      await shot("mail");
      assert.ok(
        await dlg
          .locator(".cm-inbox .cm-bar h2")
          .evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth &&
              el.scrollHeight <= el.clientHeight,
          ),
      );
      for (const b of await dlg.locator(".cm-tabs button").all()) {
        const rect = await b.boundingBox();
        assert.ok(
          rect &&
            rect.x >= 0 &&
            rect.x + rect.width <= width &&
            rect.y >= 0 &&
            rect.y + rect.height <= 812,
        );
      }
      if (width <= 1040) {
        await dlg.locator(".cm-folder-toggle").click();
        await dlg.locator(".cm-folders").waitFor();
        await shot("folders");
        await dlg.locator(".cm-folders .cm-back").click();
      }
      await dlg.getByText("Build review").first().click();
      await dlg.locator(".cm-letter").waitFor();
      assert.equal(
        await dlg.locator(".cm-letter").textContent(),
        "Hello <script>unsafe</script>",
      );
      await fit();
      await shot("read");
      await btn(/Переслать|Forward/).click();
      const editor = dlg.locator(".cm-editor");
      assert.equal(await editor.locator("input[type=email]").inputValue(), "");
      assert.match(
        await editor.locator("textarea").inputValue(),
        /Hello <script>unsafe/,
      );
      assert.equal(await editor.locator(".cm-part").count(), 2);
      await editor.locator("input[type=email]").fill("forward@example.invalid");
      await shot("forward");
      await editor.locator(".cm-part").last().click();
      await editor
        .locator("input[type=file]")
        .setInputFiles({
          name: "readme.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("abc"),
        });
      await p.evaluate(() => (window.missingPart = true));
      p.once("dialog", (dialog) => dialog.accept());
      await editor.locator(".cm-send-actions .cm-main").click();
      await dlg.locator(".cm-status").waitFor();
      assert.equal(await p.evaluate(() => !!window.mockSent), false);
      await dlg.locator(".cm-status").click();
      await p.evaluate(() => (window.missingPart = false));
      p.once("dialog", (dialog) => dialog.accept());
      await editor.locator(".cm-send-actions .cm-main").click();
      await p.waitForFunction(() => window.mockSent?.confirm === true);
      const forwarded = await p.evaluate(() => window.mockSent);
      assert.equal(forwarded.peer, "forward@example.invalid");
      assert.deepEqual(forwarded.files, [
        { name: "Report.pdf", data: "AAH+/w==" },
        { name: "readme.txt", data: "YWJj" },
      ]);
      assert.equal(forwarded.parent, undefined);
      await dlg.locator(".cm-status").click();
      await dlg.getByText("Build review").first().click();
      await btn(/Переслать|Forward/).click();
      await btn(/черновики|Save draft/i).click();
      await p.waitForFunction(() => window.draft?.files?.length === 2);
      assert.deepEqual(
        await p.evaluate(() => window.draft.files.map((f) => f.data)),
        ["AAH+/w==", "YWJj"],
      );
      await p.evaluate(() => (window.draft = null));
      await dlg.locator(".cm-status").click();
      await dlg.getByText("Build review").first().click();
      await btn(/Ответить|Reply/).click();
      await dlg.locator("textarea").fill("Test response");
      await dlg.locator("input[type=file]").setInputFiles({
        name: "note.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("test"),
      });
      await fit();
      await shot("draft");
      await btn(/черновики|Save draft/i).click();
      await p.waitForFunction(() => window.draft);
      assert.equal(
        await p.evaluate(() => window.draft.files[0].data),
        "dGVzdA==",
      );
      await dlg.locator(".cm-icon").click();
      await p.evaluate(() =>
        window.emit({
          type: "incoming",
          id: "1",
          remote: "Test phone",
          project: "Workspace",
        }),
      );
      await dlg.locator(".cm-call").waitFor();
      await fit();
      await shot("ring");
      await dlg.locator(".cm-call .cm-main").click();
      await p.waitForFunction(() => window.ops.some((x) => x[1] === "pcm"));
      await btn(/Микрофон|Microphone/).click();
      await dlg.locator(".cm-hang").click();
      await dlg.locator(".cm-tabs button").nth(1).click();
      for (const key of [
        "+",
        "1",
        "2",
        "0",
        "2",
        "5",
        "5",
        "5",
        "0",
        "1",
        "2",
        "7",
      ])
        await dlg.locator('.cm-keys [aria-label="' + key + '"]').click();
      assert.equal(
        await dlg.locator(".cm-readout input").inputValue(),
        "+12025550127",
      );
      await fit();
      await shot("phone");
      const keypad = dlg.locator(".cm-pad-wrap");
      assert.equal(await keypad.getByText("Desktop").count(), 0);
      for (const [w, h] of width === 390
        ? [
            [320, 568],
            [360, 640],
            [390, 844],
            [412, 915],
            [640, 360],
            [812, 375],
            [1280, 610],
            [390, 812],
          ]
        : [[width, 812]]) {
        await p.setViewportSize({ width: w, height: h });
        await p.waitForTimeout(80);
        const state = await keypad.evaluate((el) => {
          const box = el.getBoundingClientRect();
          el.scrollTop = 999;
          const keys = [...el.querySelectorAll("button,input")];
          return [
            el.scrollTop,
            el.scrollHeight - el.clientHeight,
            ...keys
              .filter((e) => {
                const r = e.getBoundingClientRect();
                return (
                  r.top < box.top - 1 ||
                  r.bottom > box.bottom + 1 ||
                  r.right > box.right + 1 ||
                  r.left < box.left - 1 ||
                  r.height < 15
                );
              })
              .map((e) => e.outerHTML.slice(0, 62)),
          ];
        });
        if (w === 320 || h === 360 || h === 375) await shot("dial" + h);
        assert.deepEqual(state, [0, 0], JSON.stringify([w, h, state]));
      }
      await dlg.locator(".cm-dial").click();
      assert.equal(await dlg.locator(".cm-call").count(), 0);
      if (width < 800) await dlg.locator(".cm-segment button").nth(1).click();
      await shot("history");
      await dlg.locator(".cm-segment button").last().click();
      await shot("people");
      if(width < 800){
        const choose=dlg.getByText(/Выбрать из контактов телефона|Choose from phone contacts/);
        await choose.click();
        await choose.waitFor();
        await p.evaluate(()=>window.qaPicker={number:"+12025550198"});
        await choose.click();
        assert.equal(await dlg.locator(".cm-readout input").inputValue(),"+12025550198");
        assert.equal(await dlg.locator(".cm-call").count(),0);
        await dlg.locator(".cm-segment button").last().click();
      }
      await dlg.getByText("Desktop", { exact: true }).first().click();
      await dlg.locator(".cm-hang").waitFor();
      await fit();
      await shot("call");
      await dlg.locator(".cm-hang").click();
      await p.evaluate(() => (window.delayRing = true));
      await dlg.getByText("Desktop", { exact: true }).first().click();
      await dlg.locator(".cm-hang").click();
      await p.evaluate(() =>
        window.emit({ type: "ringing", id: "slow", remote: "Desktop" }),
      );
      await p.waitForFunction(
        () => window.ops.filter((x) => x[1] === "hangup").length === 3,
      );
      await dlg.locator(".cm-tabs button").nth(2).click();
      await dlg.getByText("Test SMS").waitFor();
      assert.equal(await dlg.locator(".cm-thread").count(), 3);
      await shot("threads");
      const filter = dlg.locator(".cm-conversations input[type=search]");
      await filter.fill("макеты");
      assert.equal(await dlg.locator(".cm-thread").count(), 1);
      await filter.fill("Орлова");
      assert.equal(await dlg.locator(".cm-thread").count(), 1);
      await filter.fill("");
      await dlg.locator(".cm-thread").last().click();
      await dlg.locator(".cm-limit").waitFor();
      assert.equal(await dlg.locator(".cm-reply").count(), 0);
      await dlg.locator(".cm-chat-head .cm-back").click();
      await dlg.locator(".cm-thread").first().click();
      await dlg.locator(".cm-chat").waitFor();
      await fit();
      await shot("chat");
      await dlg.locator("textarea").fill("local test");
      if (width <= 390) {
        await p.setViewportSize({ width, height: 440 });
        await fit();
        const send = await dlg.locator(".cm-reply .cm-main").boundingBox();
        assert.ok(send && send.y + send.height <= 440);
        await p.setViewportSize({ width, height: 812 });
      }
      await dlg.locator("form button.cm-main").click();
      assert.equal(
        await p.evaluate(() => window.ops.some((x) => x[0] === "sms")),
        false,
      );
      const reply = dlg.locator(".cm-reply textarea");
      const initialHeight = (await reply.boundingBox()).height;
      await reply.fill("test\n".repeat(50));
      assert.ok((await reply.boundingBox()).height > initialHeight);
      p.once("dialog", (dialog) => dialog.accept());
      await dlg.locator(".cm-reply button").click();
      await p.waitForFunction(
        () =>
          window.mockReply?.confirm &&
          window.mockReply?.to === "+12025550127" &&
          document.querySelector(".cm-reply textarea")?.value === "",
      );
      assert.ok((await reply.boundingBox()).height <= initialHeight);
      assert.equal(
        await p.evaluate(() => window.ops.filter((x) => x[0] === "sms").length),
        1,
      );
      await dlg.locator(".cm-chat-head .cm-back").click();
      await dlg.locator(".cm-start-sms").click();
      const target = dlg.locator(".cm-recipient input");
      if(width<800){
        const sent=await p.evaluate(()=>window.ops.filter(x=>x[0]==="sms").length);
        await dlg.getByText(/Выбрать из контактов телефона|Choose from phone contacts/).click();
        assert.equal(await target.inputValue(),"+12025550198");
        assert.equal(await p.evaluate(()=>window.ops.filter(x=>x[0]==="sms").length),sent);
      }
      await target.fill("Орлова");
      await dlg.locator(".cm-select-peer .cm-people .cm-person").first().click();
      assert.ok(
        (await dlg.locator(".cm-chat-head").innerText()).includes(
          "+12025550148",
        ),
      );
      await dlg.locator(".cm-chat-head .cm-back").click();
      await dlg.locator(".cm-start-sms").click();
      for (const n of [
        "+123",
        "+10000000000",
        "1-800",
        "+441234;591",
        "+1234567890123456",
      ]) {
        await target.fill(n);
        assert.equal(await dlg.locator(".cm-recipient button[type=submit]").count(), 0);
      }
      await target.fill("+44 7700 900200");
      await shot("recipient");
      await dlg.locator(".cm-recipient button[type=submit]").click();
      await dlg.locator(".cm-reply textarea").fill("First outgoing message");
      await shot("newtext");
      await dlg.locator(".cm-reply button").click();
      assert.equal(
        await p.evaluate(() => window.ops.filter((x) => x[0] === "sms").length),
        1,
      );
      p.once("dialog", (dialog) => dialog.accept());
      await dlg.locator(".cm-reply button").click();
      await p.waitForFunction(
        () =>
          window.mockReply?.to === "+447700900200" && window.mockReply.confirm,
      );
      assert.equal(
        await p.evaluate(() => window.ops.filter((x) => x[0] === "sms").length),
        2,
      );
      if (width === 1280) {
        await p.evaluate(() => window.emit({ type: "stopped" }));
        await dlg.locator(".cm-connect").waitFor();
        assert.equal(
          await p.evaluate(() => window.ops.some((x) => x[0] === "close")),
          true,
        );
      }
      assert.equal(
        await p.evaluate(
          () => window.ops.filter((x) => x[0] === "send").length,
        ),
        1,
      );
      assert.deepEqual(errors, []);
      console.log(
        width,
        "forward bytes, draft, missing file, fixed keypad, PCM, delayed hangup, contacts, new international SMS and cancellation OK",
      );
    } catch (e) {
      console.log(errors, width, await p.evaluate(() => ({permission: Notification.permission, operations: window.ops?.map(([op]) => op), invalid: Array.from(document.querySelectorAll('dialog :invalid'), x => x.name)})));
      await shot("error");
      throw e;
    } finally {
      await p.close();
    }
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
