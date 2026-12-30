// Single workspace, one mailbox. Bind locally and terminate TLS at the edge.
import { makeWake } from "./wake.mjs";
import { createServer } from "node:http";
import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";

const email = (s) =>
  typeof s === "string" &&
  /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s) &&
  s.length <= 254;
const sha = (s) => createHash("sha256").update(s).digest();
function check(ok, status = 400) {
  if (!ok) throw Object.assign(Error("Invalid request"), { status });
}
const address = "/api/admin/mail-center/",
  phone = "/api/admin/phone/";
const num = (s) => Math.min(1000000, Math.max(0, parseInt(s, 10) || 0));
const stamp = () => Date.now();
function store(file) {
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS letters(id TEXT PRIMARY KEY, uid TEXT UNIQUE, ts INTEGER,folder TEXT,unread INTEGER,star INTEGER,peer TEXT,subject TEXT,body TEXT,state TEXT,direction TEXT,version INTEGER,parent TEXT,mid TEXT); CREATE TABLE IF NOT EXISTS parts(id TEXT PRIMARY KEY,letter TEXT REFERENCES letters(id) ON DELETE CASCADE,name TEXT,data BLOB); CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,ts INTEGER,src TEXT,dst TEXT,result TEXT);",
  );
  const query = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const write = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const v = fn();
      db.exec("COMMIT");
      return v;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  const attach = (id, name, data) =>
    run(
      "INSERT INTO parts VALUES(?,?,?,?)",
      randomUUID(),
      id,
      String(name || "attachment")
        .replace(/[\x00-\x1f\\/]/g, "_")
        .slice(0, 200),
      data,
    );
  function ingest(uid, m) {
    return write(() => {
      if (query("SELECT id FROM letters WHERE uid=?", uid).length) return false;
      const id = randomUUID(),
        peer = m.from?.value[0]?.address || "";
      run(
        "INSERT INTO letters VALUES(?,?,?,'inbox',1,0,?,?,?,'received','in',1,NULL,?)",
        id,
        uid,
        stamp(),
        peer,
        String(m.subject || "").slice(0, 510),
        String(m.text || "").slice(0, 250000),
        m.messageId || null,
      );
      let total = 0;
      for (const part of (m.attachments || []).slice(0, 15)) {
        total += part.content.length;
        if (total <= 12582912) attach(id, part.filename, part.content);
      }
      return true;
    });
  }
  return { db, query, run, write, attach, ingest };
}

export function gateway({ file = ":memory:", tokens, box, transport, relay, wakeOptions={} }) {
  check(tokens?.length && tokens.every((t) => /^[\w.-]{24,512}$/.test(t)));
  const keys = tokens.map(sha);
  const authorized = (req) => {
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer ")) return false;
    const digest = sha(auth.slice(7));
    return keys.some((k) => timingSafeEqual(k, digest));
  };
  const { db, query, run, write, attach, ingest } = store(file);
  db.exec(
    "CREATE TABLE IF NOT EXISTS identity (slot INTEGER PRIMARY KEY, mailbox TEXT NOT NULL)",
  );
  run("INSERT OR IGNORE INTO identity VALUES(1,?)", box || "");
  if (
    query("SELECT mailbox FROM identity WHERE slot=1")[0].mailbox !==
    (box || "")
  ) {
    db.close();
    throw Error("Mailbox differs. Use a separate database.");
  }
  const get = (id) => {
    const [row] = query("SELECT * FROM letters WHERE id=?", id);
    check(row, 404);
    return { ...row, box };
  };
  const htmlFree = (v) =>
    String(v || "")
      .replace(/[\r\n]/g, " ")
      .trim();
  let lastSync = 0;
  const missing = () => {
    throw Object.assign(Error("Unavailable"), { status: 404 });
  };
  async function mail(route, p, b, post) {
    check(email(box), 404);
    if (!post && route === "list") {
      const folder = p.get("folder") || "inbox",
        s = (p.get("q") || "").slice(0, 150);
      const where =
        folder === "starred" ? "star=1 AND folder!='trash'" : "folder=?";
      const rows = query(
        "SELECT id,ts,unread,star,peer,subject,state,substr(body,1,110) snippet,EXISTS(SELECT 1 FROM parts WHERE letter=letters.id) attached FROM letters WHERE " +
          where +
          " AND instr(lower(subject||peer||body),lower(?))>0 ORDER BY ts DESC,rowid DESC LIMIT 51 OFFSET ?",
        ...(folder === "starred" ? [] : [folder]),
        s,
        num(p.get("offset")),
      );
      return {
        boxes: [{ address: box, enabled: 1 }],
        rows: rows.slice(0, 50).map((v) => ({ ...v, box })),
        more: rows.length > 50,
        counts: query(
          "SELECT folder,count(*) n,sum(unread) unread FROM letters GROUP BY folder",
        ),
        lastSync,
      };
    }
    if (!post && route === "message") {
      const m = get(p.get("id"));
      return {
        ...m,
        files: query(
          "SELECT id,name,length(data) size FROM parts WHERE letter=?",
          m.id,
        ),
        history: query(
          "SELECT id,ts,subject FROM letters WHERE id=? OR parent=? ORDER BY ts DESC LIMIT 30",
          m.parent,
          m.id,
        ),
      };
    }
    if (!post && route === "file") {
      const [part] = query("SELECT data FROM parts WHERE id=?", p.get("id"));
      check(part, 404);
      return Buffer.from(part.data);
    }
    if (post && route === "update") {
      const prev = get(b.id);
      const next =
        b.folder === "restore"
          ? prev.direction === "in"
            ? "inbox"
            : prev.state === "accepted"
              ? "sent"
              : "drafts"
          : b.folder || prev.folder;
      check(
        prev.state !== "sending" &&
          ["archive", "trash", "spam", "inbox", "sent", "drafts"].includes(
            next,
          ),
      );
      run(
        "UPDATE letters SET star=?,unread=?,folder=? WHERE id=?",
        Number(!!(b.star ?? prev.star)),
        Number(!!(b.unread ?? prev.unread)),
        next,
        b.id,
      );
      return { ok: true };
    }
    if (post && ["draft", "send"].includes(route)) {
      const send = route === "send",
        id = b.get("id"),
        peer = b.get("peer"),
        subject = htmlFree(b.get("subject")),
        body = b.get("body"),
        parent = b.get("parent") || null;
      check(
        /^[a-f0-9-]{36}$/.test(id) &&
          b.get("box") === box &&
          typeof peer === "string" &&
          typeof body === "string" &&
          body.length <= 250000 &&
          subject.length <= 510,
      );
      const prior = parent ? get(parent) : null;
      if (send) {
        check(transport && email(peer) && subject && body.trim(), 403);
        check(
          query(
            "SELECT count(*) n FROM letters WHERE direction='out' AND state!='draft' AND ts>?",
            stamp() - 3600000,
          )[0].n < 50,
          429,
        );
      }
      const files = [];
      for (const f of b.getAll("file")) {
        check(typeof f !== "string");
        files.push([f.name, Buffer.from(await f.arrayBuffer())]);
      }
      const mid = "<" + id + "@" + box.split("@")[1] + ">";
      write(() => {
        const [existing] = query(
          "SELECT state,version,folder FROM letters WHERE id=?",
          id,
        );
        check(
          !existing ||
            (existing.folder === "drafts" &&
              existing.state === "draft" &&
              existing.version === Number(b.get("version"))),
          409,
        );
        if (existing) {
          for (const part of query("SELECT id FROM parts WHERE letter=?", id))
            if (!b.getAll("keep").includes(part.id))
              run("DELETE FROM parts WHERE id=?", part.id);
          run(
            "UPDATE letters SET ts=?,peer=?,subject=?,body=?,state=?,version=version+1,parent=? WHERE id=?",
            stamp(),
            peer,
            subject,
            body,
            send ? "sending" : "draft",
            parent,
            id,
          );
        } else
          run(
            "INSERT INTO letters VALUES(?,NULL,?,'drafts',0,0,?,?,?,?, 'out',1,?,?)",
            id,
            stamp(),
            peer,
            subject,
            body,
            send ? "sending" : "draft",
            parent,
            mid,
          );
        for (const [name, buf] of files) attach(id, name, buf);
        const [size] = query(
          "SELECT count(*) n,sum(length(data)) bytes FROM parts WHERE letter=?",
          id,
        );
        check(size.n <= 15 && size.bytes <= 12582912, 413);
      });
      if (send) {
        try {
          await transport.sendMail({
            from: box,
            to: peer,
            subject,
            text: body,
            messageId: mid,
            inReplyTo: /^<[^<>\s]+>$/.test(prior?.mid) ? prior.mid : undefined,
            disableFileAccess: true,
            disableUrlAccess: true,
            attachments: query(
              "SELECT name,data FROM parts WHERE letter=?",
              id,
            ).map((p) => ({ filename: p.name, content: Buffer.from(p.data) })),
          });
          run(
            "UPDATE letters SET state='accepted',folder='sent' WHERE id=?",
            id,
          );
        } catch {
          run("UPDATE letters SET state='unknown' WHERE id=?", id);
          check(false, 502);
        }
      }
      return {
        ...get(id),
        files: query(
          "SELECT id,name,length(data) size FROM parts WHERE letter=?",
          id,
        ),
      };
    }
    missing();
  }
  const peers = new Set(),
    wss = new WebSocketServer({
      noServer: true,
      maxPayload: 16384,
      perMessageDeflate: false,
    });
  const owner=req=>sha(req.headers.authorization.slice(7)).toString("hex");
  const activeRelay=new Set();
  const wake=makeWake(db,{...wakeOptions,
    allowed:scope=>keys.some(k=>k.toString("hex")===scope),
    nativePeers:()=>[...peers].filter(p=>p.native&&p.socket.readyState===1).map(p=>({device:p.wake,owner:p.owner})),
    nativeSend:row=>{
      const p=[...peers].find(x=>x.native&&x.wake===row.device&&x.owner===row.owner&&x.socket.readyState===1)
      if(!p||p.socket.bufferedAmount>64000)return false
      tell(p,{type:"notice",receipt:row.receipt,kind:row.kind,expires:row.until_ms})
      return true
    },
    online:(device,scope)=>[...peers,...activeRelay].some(p=>p.wake===device&&p.owner===scope)
  });
  const held=new Map();
  const tell = (p, v) => {
    if (p.socket?.readyState === 1) p.socket.send(JSON.stringify(v));
  };
  function sync() {
    const sleeping=wake.offline().map(row=>held.get(row.id)||{
      id:row.id,name:row.edition.endsWith("community")?"Community · Push":"StanleyDApps · Push",
      owner:row.owner,wake:row.device,sleeping:true
    });
    const list = [...peers].filter((p) => p.name).concat(sleeping);
    for (const p of list)
      tell(p, {
        type: "peers",nativeNotices:!!p.native,
        peers: list
          .filter((x) => x !== p)
          .map((x) => ({ id: x.id, name: x.name, busy: !!x.call })),
      });
  }
  function end(call, result) {
    if (!call || !db.isOpen) return;
    clearTimeout(call.timeout);
    run("UPDATE calls SET result=? WHERE id=?", result, call.id);
    for (const p of call.members) {
      if(p.sleeping)held.delete(p.id);
      p.call = null;
      tell(p, { type: "ended", id: call.id, result });
      tell(p, { type: "changed" });
    }
    sync();
  }
  function join(socket,scope) {
    const p = { id: randomUUID(), name: "", socket, alive: true,owner:scope };
    peers.add(p);
    socket.on("error", () => socket.terminate());
    socket.on("pong", () => (p.alive = true));
    socket.on("close", () => {
      peers.delete(p);
      end(p.call, "disconnected");
      sync();
    });
    socket.on("message", (data, binary) => {
      const c = p.call;
      if (binary) {
        if (c?.active && data.length % 2 === 0 && data.length <= 8192) {
          const other = c.members.find((t) => t !== p).socket;
          if (other?.readyState === 1 && other.bufferedAmount < 16384)
            other.send(data, { binary: true });
        }
        return;
      }
      try {
        const v = JSON.parse(data);
        if (!p.name) {
          check(v.type === "hello");
          p.name = htmlFree(v.name).slice(0, 32) || "Device";
          p.wake=typeof v.wake==="string"?v.wake:"";
          p.native=wake.active&&v.noticeV===1&&/^[a-zA-Z0-9_-]{16,64}$/.test(p.wake);
          if(p.native)wake.resume(p.owner,p.wake);
          const pending=[...held.values()].find(t=>t.owner===scope&&t.wake===p.wake);
          if(pending){
            held.delete(pending.id);
            const c=p.call=pending.call;
            c.members[1]=p;
            sync();
            tell(p,{type:"incoming",id:c.id,project:"Team",remote:c.members[0].name});
            return;
          }
          sync();
          return;
        }
        if(v.type==="noticeAck"&&p.native){
          wake.confirm(p.owner,p.wake,v.receipt);
          return;
        }
        if (v.type === "dial") {
          let to = [...peers].find((t) => t.id === v.target && t.name);
          if(!to&&!held.has(v.target)){
            const sub=wake.offline().find(t=>t.id===v.target);
            if(sub)to={id:sub.id,name:"Push",owner:sub.owner,wake:sub.device,sleeping:true};
          }
          check(!v.number && !c && to && to !== p && !to.call);
          const id = randomUUID(),
            call = { members: [p, to], id };
          run(
            "INSERT INTO calls VALUES(?,?,?,?,'ringing')",
            id,
            stamp(),
            p.name,
            to.name,
          );
          p.call = to.call = call;
          if(to.sleeping){held.set(to.id,to);wake.notify("call",to.id)}
          call.timeout = setTimeout(() => end(call, "missed"), 30000);
          tell(p, { type: "ringing", id, project: "Team", remote: to.name });
          tell(to, { type: "incoming", id, project: "Team", remote: p.name });
          sync();
          return;
        }
        if (!c || c.id !== v.id) return;
        if (v.type === "answer" && !c.active && p === c.members[1]) {
          clearTimeout(c.timeout);
          c.active = true;
          c.timeout = setTimeout(() => end(c, "timeout"), 7200000);
          for (const m of c.members) tell(m, { type: "active", id: c.id });
        } else if (v.type === "hangup")
          end(c, c.active ? "completed" : "declined");
      } catch {
        tell(p, { type: "error" });
      }
    });
  }
  const tick = setInterval(() => {
    for (const p of peers) {
      if (!p.alive || !p.name) p.socket.terminate();
      else {
        p.alive = false;
        p.socket.ping();
      }
    }
  }, 25000);
  const routes = new Set(["state", "seen", "sms", "voicemail"]);
  const http = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if(wake.handles(req)){
        await wake.handle(req,res,()=>authorized(req)?owner(req):null);
        if(res.statusCode<300 && req.method==="POST" && /\/(subscribe|remove)$/.test(req.url))sync();
        return;
      }
      check(authorized(req), 401);
      const u = new URL(req.url, "https://localhost"),
        p = u.searchParams,
        post = req.method === "POST";
      check(req.method === "GET" || post);
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        check(size <= 14 * 1024 * 1024, 413);
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks),
        type = req.headers["content-type"] || "";
      let output;
      if (u.pathname.startsWith(address)) {
        const route = u.pathname.slice(address.length);
        const body = !post
          ? null
          : route === "update"
            ? JSON.parse(raw)
            : await new Response(raw, {
                headers: { "content-type": type },
              }).formData();
        output = await mail(route, p, body, post);
      } else if (u.pathname.startsWith(phone)) {
        const route = u.pathname.slice(phone.length);
        check(
          routes.has(route) && post === ["seen", "sms"].includes(route),
          404,
        );
        if (relay) {
          const response = await fetch(
            relay.origin + phone + route + u.search,
            {
              headers: {
                authorization: "Bearer " + relay.token,
                "content-type": "application/json",
              },
              method: req.method,
              body: post ? raw : undefined,
              redirect: "error",
              signal: AbortSignal.timeout(30000),
            },
          );
          check(response.ok, response.status);
          check(
            Number(response.headers.get("content-length")) <= 12582912,
            413,
          );
          output =
            route === "voicemail"
              ? Buffer.from(await response.arrayBuffer())
              : await response.json();
        } else if (route === "state") {
          const records = query(
            "SELECT * FROM calls " +
              (p.get("kind") === "missed"
                ? "WHERE result='missed' "
                : p.get("kind") === "voicemail"
                  ? "WHERE 0 "
                  : "") +
              "ORDER BY ts DESC LIMIT 51 OFFSET ?",
            num(p.get("offset")),
          );
          output = {
            projects: ["Team"],
            lines: {},
            messages: [],
            contacts: [],
            history: records.slice(0, 50),
            more: records.length > 50,
            smsEnabled: false,
          };
        } else missing();
      } else missing();
      res.setHeader(
        "Content-Type",
        Buffer.isBuffer(output)
          ? "application/octet-stream"
          : "application/json",
      );
      res.end(Buffer.isBuffer(output) ? output : JSON.stringify(output));
    } catch (e) {
      res.writeHead(e.status || 400);
      res.end();
    }
  });
  http.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (
      !authorized(req) ||
      req.url !== phone + "live" ||
      wss.clients.size >= 16
    )
      return socket.destroy();
    wss.handleUpgrade(req, socket, head, (client) => {
      if (!relay) return join(client,owner(req));
      const slot={owner:owner(req)};
      activeRelay.add(slot);
      client.once("close",()=>activeRelay.delete(slot));
      const upstream = new WebSocket(
        relay.origin.replace(/^https:/, "wss:") + phone + "live",
        {
          headers: { authorization: "Bearer " + relay.token },
          handshakeTimeout: 12000,
          maxPayload: 65536,
        },
      );
      const close = () => {
        client.terminate();
        upstream.terminate();
      };
      for (const s of [client, upstream]) {
        s.on("error", close);
        s.on("close", () => {
          if ([client, upstream].some((x) => x.readyState < 2)) close();
        });
      }
      const keepAlive = setInterval(() => {
        if (client.readyState === 1) client.ping();
      }, 25000);
      client.once("close", () => clearInterval(keepAlive));
      const pending = [];
      client.on("message", (m, binary) => {
        if(!binary&&!slot.wake){try{const v=JSON.parse(m.toString());if(v.type==="hello")slot.wake=v.wake}catch{}}
        if (upstream.readyState === 1) {
          if (upstream.bufferedAmount < 64000) upstream.send(m, { binary });
        } else if (!binary && !pending.length) pending.push(m);
        else close();
      });
      upstream.on("open", () =>
        pending.forEach((m) => upstream.send(m, { binary: false })),
      );
      upstream.on("message", (m, binary) => {
        if (client.readyState === 1 && client.bufferedAmount < 64000)
          client.send(m, { binary });
      });
    });
  });
  return {
    http,
    ingest:(uid,msg)=>{const added=ingest(uid,msg);if(added)wake.notify("mail");return added},
    known: (uid) => query("SELECT id FROM letters WHERE uid=?", uid).length > 0,
    synced: () => (lastSync = stamp()),
    close() {
      clearInterval(tick);
      for(const pending of held.values())clearTimeout(pending.call.timeout);
      for (const s of wss.clients) s.terminate();
      wake.stop();
      wss.close();
      http.close();
      db.close();
    },
  };
}

export async function collect(g, client) {
  const mb = await client.mailboxOpen("INBOX", { readOnly: true });
  if (mb.exists) {
    const unseen = [];
    for await (const item of client.fetch(Math.max(1, mb.exists - 99) + ":*", {
      uid: true,
      size: true,
    })) {
      const uid = String(mb.uidValidity) + ":" + item.uid;
      if (!g.known(uid) && item.size <= 18 * 1024 * 1024)
        unseen.push({ uid, id: item.uid });
    }
    for (const item of unseen) {
      const m = await client.fetchOne(
        String(item.id),
        { source: true },
        { uid: true },
      );
      if (m?.source)
        g.ingest(
          item.uid,
          await simpleParser(m.source, {
            skipImageLinks: true,
            skipTextToHtml: true,
          }),
        );
    }
  }
  g.synced();
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const e = process.env;
  process.umask(0o077);
  const tokens = (e.COMM_TOKENS || "").split(",");
  const box = e.MAIL_ADDRESS;
  const relay = e.PHONE_ORIGIN
    ? { origin: e.PHONE_ORIGIN, token: e.PHONE_DEVICE_TOKEN }
    : null;
  if (relay)
    check(
      /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(relay.origin) &&
        /^[\w-]{43}$/.test(relay.token),
    );
  const auth = { user: e.MAIL_USER || box, pass: e.MAIL_PASSWORD };
  if (box) check(email(box) && auth.pass && e.IMAP_HOST && e.SMTP_HOST);
  const transport = box
    ? nodemailer.createTransport({
        host: e.SMTP_HOST,
        port: Number(e.SMTP_PORT || 465),
        secure: !e.SMTP_PORT || e.SMTP_PORT === "465",
        requireTLS: true,
        auth,
        disableUrlAccess: true,
        disableFileAccess: true,
        connectionTimeout: 15000,
        socketTimeout: 24000,
      })
    : null;
  check(e.COMM_FILE && e.COMM_FILE !== ":memory:");
  const g = gateway({ file: e.COMM_FILE, box, tokens, relay, transport });
  g.http.listen(Number(e.COMM_PORT || 8789), "127.0.0.1");
  if (box) {
    const sync = async () => {
      const c = new ImapFlow({
        host: e.IMAP_HOST,
        port: Number(e.IMAP_PORT || 993),
        secure: true,
        auth,
        logger: false,
        disableAutoIdle: true,
        socketTimeout: 30000,
      });
      c.on("error", () => {});
      try {
        await c.connect();
        await collect(g, c);
        await c.logout();
      } catch {
        console.warn("IMAP sync failed");
        c.close();
      } finally {
        setTimeout(sync, 45000);
      }
    };
    void sync();
  }
}
