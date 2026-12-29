import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { requireThat } from "./store.js";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
const max = 5 * 1024 * 1024;
export function fileStore(db, dir) {
  const bucket = process.env.DESK_BUCKET;
  const endpoint = process.env.DESK_ENDPOINT || undefined;
  const prefix = process.env.DESK_PREFIX || "community";
  if (bucket && !/^[A-Za-z0-9_-]{1,80}$/.test(prefix))
    throw Error("Invalid DESK_PREFIX");
  const client = bucket
    ? new S3Client({
        region: process.env.AWS_REGION || "us-east-1",
        endpoint,
        forcePathStyle: !!endpoint,
        maxAttempts: 2,
      })
    : null;
  const folder = join(dir, "files"),
    backend = bucket ? "S3" : "Local";
  const target = (id) => ({ Bucket: bucket, Key: prefix + "/" + id });
  const scope = JSON.stringify([
    backend,
    bucket,
    endpoint,
    prefix,
    process.env.AWS_REGION,
  ]);
  db.exec(
    "CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,name TEXT,size INTEGER,at INTEGER,scope TEXT)",
  );
  const list = () => ({
    backend,
    files: db
      .prepare(
        "SELECT id,name,size,at FROM files WHERE scope=? ORDER BY at DESC",
      )
      .all(scope),
  });
  async function upload(req, commit) {
    const id = randomUUID();
    let name;
    try {
      name = decodeURIComponent(req.headers["x-name"] || "");
    } catch {}
    requireThat(
      name?.trim() && name.length <= 120 && !/[\\/\x00-\x1f]/.test(name),
      "Invalid file name",
    );
    let size = 0,
      parts = [];
    for await (const chunk of req) {
      size += chunk.length;
      requireThat(size <= max, "Limit is 5 MiB", 413);
      parts.push(chunk);
    }
    requireThat(size, "Empty file");
    const body = Buffer.concat(parts);
    if (client)
      await client.send(
        new PutObjectCommand({
          ...target(id),
          Body: body,
          ContentType: "application/octet-stream",
        }),
      );
    else {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(join(folder, id), body, { flag: "wx", mode: 0o600 });
    }
    const insert = () =>
      db
        .prepare("INSERT INTO files VALUES (?,?,?,?,?)")
        .run(id, name, size, Date.now(), scope);
    try {
      if (commit) commit(id, insert);
      else insert();
    } catch (error) {
      await discard(id).catch(() => {});
      throw error;
    }
    return { id };
  }
  async function discard(id) {
    if (client) await client.send(new DeleteObjectCommand(target(id)));
    else await rm(join(folder, id), { force: true });
  }
  async function byId(id, remove) {
    const f = db
      .prepare("SELECT * FROM files WHERE id=? AND scope=?")
      .get(id, scope);
    requireThat(f, "File not found", 404);
    if (remove) {
      await discard(id);
      db.prepare("DELETE FROM files WHERE id=?").run(id);
      return {};
    }
    if (!client) return readFile(join(folder, id));
    const r = await client.send(new GetObjectCommand(target(id)));
    if (r.ContentLength !== f.size) {
      r.Body.destroy();
      throw Error("Unexpected object size");
    }
    return Buffer.from(await r.Body.transformToByteArray());
  }
  return { list, upload, byId, discard };
}
