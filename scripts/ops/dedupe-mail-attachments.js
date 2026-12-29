#!/usr/bin/env node
/**
 * Keep ONE stored copy of each mail attachment (owner decision 10/12/2026,
 * Configure review rows DOC-01 and DOC-02).
 *
 * Before 10/12/2026 every inbound email stored its own copy of every file it
 * carried. On the first tenant 25,136 inline pictures (signature logos)
 * held only 1,306 distinct pictures, 3.3 GB stored for 109 MB of content, and
 * 6,032 real attachments held 3,189 distinct files. New mail already points
 * at the copy stored first (mail.service.js `existingCopy`). This script folds
 * the copies stored before that.
 *
 * ── WHAT IT DOES, PER TENANT (LIVE schema) ──────────────────────────────────
 *
 *   1. Groups the inbound `email_attachment` rows by the SHA-256 of the bytes
 *      the sender sent AND by kind (a picture inside an email, or a file;
 *      decorative.js). The kinds are never mixed: the Library hides a copy that
 *      pictures point at, and a real document must not vanish because the same
 *      bytes once arrived as a signature.
 *   2. Points every row of a group at the OLDEST stored copy of the group, the
 *      same copy new mail picks.
 *   3. Deletes a copy only when nothing points at it any more: no attachment
 *      row (inbound, outbound or draft), no foreign key from any table, and no
 *      other column in the schema that holds a document id. A copy anything
 *      else still names (a signature, a filed compliance document, a newer
 *      version) is left where it is. Only mail-owned copies are candidates
 *      (`email_message:` and `mail_inline:` references); orphans that were
 *      already unreferenced before this run are not touched.
 *   4. Deletes the stored file (and its image derivatives) only AFTER its row
 *      is gone and the batch has committed.
 *
 * Old emails keep showing every picture and opening every file: each
 * attachment row still points at a stored copy of the very same bytes. Who may
 * open it is decided by the email (visible.js, document_vault.library.js), so
 * sharing a copy gives nobody a way into another mailbox.
 *
 * ── SAFE TO RUN, AND TO RUN AGAIN ───────────────────────────────────────────
 *
 *   - DRY RUN by default: runs the same statements and reports the same
 *     counts, then rolls every batch back. Nothing is written or deleted.
 *   - Each batch (a few hundred groups) is one statement, so it lands whole or
 *     not at all. A stop part-way leaves finished batches done; running again
 *     finds nothing left to do in them.
 *   - The archive chain (§9.6) hashes `email_attachment.checksum_sha256`, the
 *     sender's bytes, which this never changes, so /mail/archive/verify still
 *     holds.
 *
 * ── USE ─────────────────────────────────────────────────────────────────────
 *
 *   node scripts/ops/dedupe-mail-attachments.js --slug=<tenant>             # dry run
 *   node scripts/ops/dedupe-mail-attachments.js --slug=<tenant> --apply     # do it
 *   node scripts/ops/dedupe-mail-attachments.js --all [--apply]             # every LIVE tenant
 *   options: --batch=300 (groups per batch)
 */

"use strict";

const path = require("path");
const { SYSTEM } = require("../../src/shared/db/viewer");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const { decorativeSql } = require("../../src/modules/mail/mail/decorative");

const arg = (name, fallback = null) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);

/** Mail-owned copies: the only ones this script may delete. */
const MAIL_OWNED = ["email_message", "mail_inline"];

/** Column names that hold a document id, whether or not a foreign key says so. */
const DOC_ID_COLUMN = /(^|_)(vault_id|vault_doc_id|doc_id|document_vault_id|filed_document_id)$/;

const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;

/**
 * Every column in this schema that may name a document_vault row, except the
 * two this script handles itself (`email_attachment.vault_id`, moved; and
 * `document_activity.doc_id`, the file's own log, deleted with it).
 */
async function referencingColumns(client) {
  const { rows: fks } = await client.query(
    `SELECT cl.relname AS tbl, a.attname AS col
       FROM pg_constraint c
       JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = 'document_vault'::regclass`,
  );
  const { rows: named } = await client.query(
    `SELECT table_name AS tbl, column_name AS col
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND data_type = 'uuid'`,
  );
  const found = new Map();
  for (const r of [...fks, ...named.filter((n) => DOC_ID_COLUMN.test(n.col))]) {
    if (r.tbl === "document_vault" && r.col === "doc_id") continue;
    if (r.tbl === "email_attachment" && r.col === "vault_id") continue;
    if (r.tbl === "document_activity" && r.col === "doc_id") continue;
    found.set(`${r.tbl}.${r.col}`, r);
  }
  return [...found.values()];
}

/**
 * One batch as ONE statement: the groups after the cursor, their keepers, the
 * rows to move, and the copies left with no reference. With `apply` the same
 * statement moves the rows and deletes the copies; without, it only counts.
 */
function batchSql(refs, apply) {
  const others = refs
    .map((r) => `AND NOT EXISTS (SELECT 1 FROM ${ident(r.tbl)} z WHERE z.${ident(r.col)} = o.old_id)`)
    .join("\n         ");
  const plan = `
  WITH refs AS (
    SELECT ea.email_attachment_id, ea.vault_id, ea.checksum_sha256 AS sha,
           COALESCE(${decorativeSql("ea")}, false) AS deco, ea.size_bytes, dv.created_at
      FROM email_attachment ea
      JOIN document_vault dv ON dv.doc_id = ea.vault_id
     WHERE ea.direction = 'IN' AND ea.checksum_sha256 IS NOT NULL AND dv.status <> 'ARCHIVED'
  ), groups AS (
    SELECT sha, deco FROM refs
     WHERE (sha, deco) > ($1::text, $2::boolean)
     GROUP BY sha, deco
    HAVING count(DISTINCT vault_id) > 1
     ORDER BY sha, deco
     LIMIT $3
  ), keep AS (
    SELECT DISTINCT ON (r.sha, r.deco) r.sha, r.deco, r.vault_id AS keeper
      FROM refs r JOIN groups g USING (sha, deco)
     ORDER BY r.sha, r.deco, r.created_at, r.vault_id
  ), move AS (
    SELECT r.email_attachment_id, r.vault_id AS old_id, k.keeper, r.size_bytes
      FROM refs r JOIN keep k USING (sha, deco)
     WHERE r.vault_id <> k.keeper
  ), olds AS (
    SELECT old_id, max(size_bytes) AS bytes FROM move GROUP BY old_id
  ), freeable AS (
    SELECT o.old_id, o.bytes
      FROM olds o
      JOIN document_vault dv ON dv.doc_id = o.old_id
     WHERE split_part(COALESCE(dv.entity_ref, ''), ':', 1) = ANY ($4::text[])
       AND NOT EXISTS (SELECT 1 FROM email_attachment x
                        WHERE x.vault_id = o.old_id
                          AND x.email_attachment_id NOT IN (SELECT email_attachment_id FROM move))
         ${others}
  )`;
  const tail = `
    (SELECT count(*) FROM groups)::int AS groups,
    (SELECT count(*) FROM move)::int AS moved,
    (SELECT count(*) FROM freeable)::int AS freed,
    COALESCE((SELECT sum(bytes) FROM freeable), 0)::bigint AS bytes,
    (SELECT sha FROM groups ORDER BY sha DESC, deco DESC LIMIT 1) AS last_sha,
    (SELECT deco FROM groups ORDER BY sha DESC, deco DESC LIMIT 1) AS last_deco`;
  if (!apply) return `${plan} SELECT ${tail}, '[]'::json AS paths`;
  return `${plan}, moved_rows AS (
    UPDATE email_attachment ea SET vault_id = m.keeper
      FROM move m WHERE ea.email_attachment_id = m.email_attachment_id
    RETURNING 1
  ), activity AS (
    DELETE FROM document_activity a USING freeable f WHERE a.doc_id = f.old_id RETURNING 1
  ), gone AS (
    DELETE FROM document_vault dv USING freeable f WHERE dv.doc_id = f.old_id
    RETURNING dv.storage_path
  )
  SELECT ${tail},
    (SELECT count(*) FROM moved_rows)::int AS moved_done,
    (SELECT count(*) FROM activity)::int AS activity_done,
    COALESCE((SELECT json_agg(storage_path) FROM gone), '[]'::json) AS paths`;
}

/** The stored file and the image derivatives the pipeline may have put beside it. */
async function deleteStored(storage, pipeline, key) {
  const keys = [key];
  for (const size of Object.keys(pipeline.SIZES || {})) {
    for (const format of ["avif", "webp"]) keys.push(pipeline.derivativeKey(key, size, format));
  }
  let failed = 0;
  for (const k of keys) {
    try {
      await storage.delete(k);
    } catch (err) {
      // A derivative that was never made is not there to delete.
      if (k === key) {
        failed += 1;
        console.warn(`  could not delete stored file ${k}: ${err && err.message}`);
      }
    }
  }
  return failed;
}

// The operator reads these lines; stdout, not console.log (no-console).
const out = (s) => process.stdout.write(`${s}\n`);
const mb = (n) => `${(Number(n) / (1024 * 1024)).toFixed(1)} MB`;

async function runTenant(registry, meta, { apply, batch }) {
  const storage = require("../../src/services/storage.service");
  const pipeline = require("../../src/services/image-pipeline.service");
  const totals = { groups: 0, moved: 0, freed: 0, bytes: 0, storageFailures: 0 };
  let cursor = ["", false];
  for (;;) {
    const row = await registry.withTenantConnection(meta, "live", async (client) => {
      const refs = await referencingColumns(client);
      const sql = batchSql(refs, apply);
      const params = [cursor[0], cursor[1], batch, MAIL_OWNED];
      if (apply) return (await client.query(sql, params)).rows[0];
      // Dry run: a SELECT, inside a transaction rolled back for good measure.
      await client.query("BEGIN READ ONLY").catch(() => { /* @silent:expected already inside a pinned transaction */ });
      try {
        return (await client.query(sql, params)).rows[0];
      } finally {
        await client.query("ROLLBACK").catch(() => { /* @silent:expected the pinned wrapper ends its own transaction */ });
      }
    }, { viewer: SYSTEM });
    if (!row || !row.groups) break;
    totals.groups += row.groups;
    totals.moved += row.moved;
    totals.freed += row.freed;
    totals.bytes += Number(row.bytes || 0);
    if (apply) {
      for (const key of row.paths || []) totals.storageFailures += await deleteStored(storage, pipeline, key);
    }
    out(`  ${meta.slug}: ${totals.groups} groups, ${totals.moved} rows ${apply ? "moved" : "to move"}, `
      + `${totals.freed} copies ${apply ? "deleted" : "to delete"} (${mb(totals.bytes)})`);
    cursor = [row.last_sha, row.last_deco];
  }
  return totals;
}

async function main() {
  const apply = flag("apply");
  const batch = Math.max(10, Math.min(2000, Number(arg("batch", "300")) || 300));
  const slug = arg("slug");
  if (!slug && !flag("all")) {
    console.error("usage: dedupe-mail-attachments.js --slug=<tenant> | --all  [--apply] [--batch=300]");
    process.exit(2);
  }
  const registry = require("../../src/services/tenant/registry.service");
  const metas = slug ? [await registry.resolveBySlug(slug)].filter(Boolean) : await registry.listActiveTenants();
  if (!metas.length) {
    console.error(`dedupe-mail-attachments: tenant "${slug}" is not in the registry`);
    process.exit(2);
  }
  out(apply ? "APPLYING: rows are moved and unreferenced copies deleted." : "DRY RUN: nothing is written. Add --apply to do it.");
  for (const meta of metas) {
    const t = await runTenant(registry, meta, { apply, batch });
    out(`${meta.slug}: ${t.groups} groups, ${t.moved} attachment rows ${apply ? "moved" : "to move"}, `
      + `${t.freed} stored copies ${apply ? "deleted" : "to delete"}, about ${mb(t.bytes)} ${apply ? "freed" : "to free"}`
      + (t.storageFailures ? `, ${t.storageFailures} stored files could not be deleted (listed above)` : ""));
  }
  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`dedupe-mail-attachments: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = { batchSql, referencingColumns, DOC_ID_COLUMN, MAIL_OWNED };
