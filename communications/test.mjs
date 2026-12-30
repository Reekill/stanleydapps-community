import { gateway, collect } from "./server.mjs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { WebSocket } from "ws";
import { test } from "node:test";
import assert from "node:assert/strict";
const token = randomUUID(),
  box = "inbox@example.invalid";
async function start(t, transport) {
  const g = gateway({ tokens: [token], box, transport });
  g.http.listen(0, "127.0.0.1");
  await once(g.http, "listening");
  const root = "http://127.0.0.1:" + g.http.address().port + "/api/admin/";
  const headers = { authorization: "Bearer " + token };
  t.after(() => g.close());
  return {
    g,
    root,
    headers,
    call: (path, body) =>
      fetch(root + path, {
        headers,
        ...(body ? { method: "POST", body } : {}),
      }),
  };
}
test(
  "mailbox sync, file, draft version, SMTP and deduplication",
  { timeout: 10000 },
  async (t) => {
    const sent = [];
    const { root, call, g } = await start(t, { sendMail: (m) => sent.push(m) });
    assert.equal((await fetch(root + "mail-center/list")).status, 401);
    const imap = {
      mailboxOpen: () => ({ exists: 1, uidValidity: 42 }),
      fetch: () => [{ uid: 4, size: 500 }],
      fetchOne: () => ({
        source: Buffer.from(
          "From: sender@example.invalid\r\nSubject: Check\r\n\r\nTest",
        ),
      }),
    };
    await collect(g, imap);
    await collect(g, imap);
    const { rows } = await (await call("mail-center/list")).json();
    assert.equal(rows.length, 1);
    const { body } = await (
      await call("mail-center/message?id=" + rows[0].id)
    ).json();
    assert.match(body, /Test/);
    const id = randomUUID();
    const f = new FormData();
    for (const [key, val] of Object.entries({
      box,
      id,
      peer: "test@example.invalid",
      parent: rows[0].id,
      subject: "Reply",
      body: "Test",
    }))
      f.set(key, val);
    f.set("file", new Blob(["local"]), "local.txt");
    const draft = await (await call("mail-center/draft", f)).json();
    assert.equal(draft.version, 1);
    assert.equal((await call("mail-center/send", f)).status, 409);
    const file = draft.files[0];
    assert.equal(
      await (await call("mail-center/file?id=" + file.id)).text(),
      "local",
    );
    f.set("version", 1);
    f.delete("file");
    f.set("keep", file.id);
    assert.equal((await call("mail-center/send", f)).status, 200);
    assert.equal((await call("mail-center/send", f)).status, 409);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].attachments[0].content.toString(), "local");
    assert.equal(
      (
        await call(
          "mail-center/update",
          JSON.stringify({ id, folder: "trash" }),
        )
      ).status,
      200,
    );
    assert.equal(
      (await (await call("mail-center/list?folder=trash")).json()).rows[0].id,
      id,
    );
  },
);
test(
  "live call between two local clients, audio both directions, history and no PSTN",
  { timeout: 10000 },
  async (t) => {
    const { root, headers, call } = await start(t);
    const send = (s, v) => s.send(JSON.stringify(v));
    const clients = await Promise.all(
      ["Desktop", "Phone"].map(async (name) => {
        const s = new WebSocket(root.replace(/^http/, "ws") + "phone/live", {
          headers,
        });
        await once(s, "open");
        s.label = name;
        return s;
      }),
    );
    const [a, b] = clients;
    const next = (s, kind) =>
      new Promise((resolve) => {
        const fn = (buf, binary) => {
          const v = binary ? { type: "pcm", data: buf } : JSON.parse(buf);
          if (v.type === kind) {
            s.off("message", fn);
            resolve(v);
          }
        };
        s.on("message", fn);
      });
    const initial = next(a, "peers");
    send(a, { type: "hello", name: a.label });
    await initial;
    const waiting = next(a, "peers");
    send(b, { type: "hello", name: b.label });
    const { peers } = await waiting;
    const ring = next(b, "incoming");
    send(a, { type: "dial", target: peers[0].id });
    const { id } = await ring;
    const active = next(a, "active");
    send(b, { type: "answer", id });
    await active;
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      const bytes = Buffer.from([1, 2, 3, 4]),
        heard = next(to, "pcm");
      from.send(bytes);
      assert.deepEqual((await heard).data, bytes);
    }
    const end = next(b, "ended");
    send(a, { type: "hangup", id });
    await end;
    assert.equal(
      (await (await call("phone/state")).json()).history[0].result,
      "completed",
    );
    const declined = next(a, "error");
    send(a, { type: "dial", number: "+10000000000" });
    await declined;
    a.close();
    b.close();
  },
);
