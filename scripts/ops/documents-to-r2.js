#!/usr/bin/env node
/**
 * Move the documents from this server's disk into the documents bucket
 * (Cloudflare R2), so both servers read the same files (doc/STANDBY.md).
 *
 *   node scripts/ops/documents-to-r2.js --dry-run     what would be copied
 *   node scripts/ops/documents-to-r2.js               copy, then verify
 *   node scripts/ops/documents-to-r2.js --verify-only check, copy nothing
 *
 * Runs in the api container, which mounts the documents and reads the bucket
 * settings from the console (Integrations, Document Storage), BEFORE the switch
 * to STORAGE_DRIVER=s3 and once more right after it (to pick up anything written
 * to the disk in between). Safe to stop and run again: a document already in the
 * bucket with the same bytes is not sent twice.
 *
 * VERIFIED, NOT ASSUMED. Each document keeps its key (its path under
 * STORAGE_LOCAL_PATH, which is what the database stores). After the upload the
 * bucket's ETag must equal the file's MD5 (R2 computes it for a single-part
 * upload, and every document is far below the 5 GB single-part limit); the
 * SHA-256 rides along as metadata for later audits. The final pass lists the
 * whole bucket and checks every file on the disk against it. Exit 1 if any
 * document is missing or different.
 *
 * The 6-hour backups carry documents as "copied once" chunks keyed by path,
 * size and modified time. A document's time in the bucket is its upload time,
 * so for every document that is unchanged since it was chunked, the record is
 * moved to the bucket's time; otherwise the next set would copy all of them
 * again for nothing.
 *
 * The disk copy is NOT deleted. Remove it by hand once the switch has run for a
 * week (doc/STANDBY.md, Documents).
 */
"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { config } = require("../../src/config/env");
const storage = require("../../src/services/storage.service");

const argv = process.argv.slice(2);
const DRY = argv.includes("--dry-run");
const VERIFY_ONLY = argv.includes("--verify-only");
const PARALLEL = 12;

async function walk(root) {
  const out = [];
  async function go(dir) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === "ENOENT") return;
      throw err;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await go(full);
      else if (e.isFile() && !e.name.endsWith(".partial") && !e.name.endsWith(".tmp")) {
        const st = await fsp.stat(full).catch(() => null);
        if (st) out.push({ key: path.relative(root, full).split(path.sep).join("/"), file: full, size: st.size, mtimeMs: Math.floor(st.mtimeMs) });
      }
    }
  }
  await go(root);
  return out;
}

function hashes(file) {
  return new Promise((resolve, reject) => {
    const md5 = crypto.createHash("md5");
    const sha = crypto.createHash("sha256");
    fs.createReadStream(file)
      .on("data", (d) => {
        md5.update(d);
        sha.update(d);
      })
      .on("error", reject)
      .on("end", () => resolve({ md5: md5.digest("hex"), sha256: sha.digest("hex") }));
  });
}

/** Run `fn` over `items`, `n` at a time. */
async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

function fmt(bytes) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

async function main() {
  const root = path.resolve(config.STORAGE_LOCAL_PATH);
  const target = await storage.bucket.config();
  if (!target.bucket) throw new Error("no documents bucket is set (Console, Integrations, Document Storage, or S3_BUCKET)");
  const files = await walk(root);
  const total = files.reduce((a, f) => a + f.size, 0);
  console.warn(`[documents] ${files.length} files, ${fmt(total)} under ${root}; bucket ${target.bucket}`);

  const unsafe = files.filter((f) => {
    try {
      storage.assertSafeKey(f.key);
      return false;
    } catch {
      return true;
    }
  });
  if (unsafe.length) {
    // A file the app could never have written under that name (and so can
    // never read back through the storage service either). Listed, not sent.
    console.warn(`[documents] ${unsafe.length} file(s) with names the storage service refuses, left on the disk: ${unsafe.slice(0, 5).map((f) => f.key).join(", ")}`);
  }
  const todo = files.filter((f) => !unsafe.includes(f));

  let copied = 0;
  let skipped = 0;
  let copiedBytes = 0;
  const failed = [];
  if (!VERIFY_ONLY) {
    let done = 0;
    await pool(todo, PARALLEL, async (f) => {
      try {
        const h = await hashes(f.file);
        const there = await storage.bucket.head(f.key);
        if (there && there.size === f.size && (there.etag === h.md5 || there.metadata.sha256 === h.sha256)) {
          skipped += 1;
        } else if (!DRY) {
          const put = await storage.bucket.putFile(f.key, f.file, { metadata: { sha256: h.sha256, mtime: String(f.mtimeMs) } });
          if (put.etag && put.etag !== h.md5) throw new Error(`bucket ETag ${put.etag} is not the file's MD5 ${h.md5}`);
          copied += 1;
          copiedBytes += f.size;
        } else {
          copied += 1;
          copiedBytes += f.size;
        }
      } catch (err) {
        failed.push({ key: f.key, error: err.message });
      }
      done += 1;
      if (done % 2000 === 0) console.warn(`[documents] ${done} of ${todo.length} checked`);
    });
    console.warn(`[documents] ${DRY ? "would copy" : "copied"} ${copied} (${fmt(copiedBytes)}), already there ${skipped}, failed ${failed.length}`);
  }
  if (DRY) return { failed };

  // The final pass: the whole bucket, against every file on the disk.
  const listed = new Map();
  for await (const o of storage.bucket.list()) listed.set(o.key, o);
  const missing = [];
  const different = [];
  await pool(todo, PARALLEL, async (f) => {
    const o = listed.get(f.key);
    if (!o) return void missing.push(f.key);
    if (o.size !== f.size) return void different.push(`${f.key}: ${f.size} bytes here, ${o.size} there`);
    const h = await hashes(f.file);
    if (o.etag !== h.md5) {
      // A document uploaded in parts has another kind of ETag; its SHA-256
      // was stored as metadata when it was copied.
      const head = await storage.bucket.head(f.key);
      if (!head || head.metadata.sha256 !== h.sha256) different.push(`${f.key}: content differs`);
    }
  });
  console.warn(`[documents] verified: ${todo.length - missing.length - different.length} of ${todo.length} identical in the bucket; missing ${missing.length}, different ${different.length}`);

  // Move the backups' "already copied" records to the bucket's times.
  if (!missing.length && !different.length) {
    const platformDb = require("../../src/services/platform/db");
    const { rows } = await platformDb.query("SELECT storage_path, bytes, mtime_ms FROM platform.backup_document WHERE storage_path NOT LIKE 'legacy:%'");
    const byKey = new Map(files.map((f) => [f.key, f]));
    let moved = 0;
    for (const r of rows) {
      const f = byKey.get(r.storage_path);
      const o = listed.get(r.storage_path);
      if (!f || !o) continue;
      if (Number(r.bytes) !== f.size || Number(r.mtime_ms) !== f.mtimeMs) continue; // changed since chunked: copy it again
      if (Number(r.mtime_ms) === o.lastModified) continue;
      await platformDb.query("UPDATE platform.backup_document SET mtime_ms = $2 WHERE storage_path = $1", [r.storage_path, o.lastModified]);
      moved += 1;
    }
    console.warn(`[documents] backup records moved to the bucket's times: ${moved}`);
  }
  if (failed.length) console.warn(`[documents] failures: ${JSON.stringify(failed.slice(0, 10))}`);
  return { failed, missing, different };
}

main().then(
  (r) => {
    const bad = (r.failed || []).length + (r.missing || []).length + (r.different || []).length;
    if (bad) {
      console.error(`[documents] NOT complete: ${bad} document(s) are not identical in the bucket. Do not switch STORAGE_DRIVER yet.`);
      process.exit(1);
    }
    console.warn("[documents] complete: every document is in the bucket, byte for byte.");
    process.exit(0);
  },
  (err) => {
    console.error(`[documents] stopped: ${err.message}`);
    process.exit(1);
  },
);
