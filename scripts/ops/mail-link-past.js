#!/usr/bin/env node
/**
 * Link the mail that arrived before the app could (LED-04): each unlinked
 * conversation is read by the rule new mail follows (binding.service
 * `readPast`), and filed under its client, lead or file when that is certain.
 *
 * Without --apply it counts, inside a READ ONLY transaction: nothing is
 * written. LIVE is only ever applied by a person, after the owner has seen the
 * count and typed his yes.
 *
 * It prints counts and never a subject, a name or an address. Safe to run
 * again: a linked conversation is left alone, and so is one somebody unlinked.
 *
 * ── USE ─────────────────────────────────────────────────────────────────────
 *
 *   node scripts/ops/mail-link-past.js --slug=<tenant>            the count
 *   node scripts/ops/mail-link-past.js --slug=<tenant> --apply    does it
 */
"use strict";

const path = require("path");
const { SYSTEM } = require("../../src/shared/db/viewer");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const binding = require("../../src/modules/mail/binding/binding.service");
const world = require("../../src/modules/mail/binding/binding.world");

/** Applied in groups, so a stop half way keeps what is done and the mail sync is never locked out for long. */
const GROUP = 100;

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const out = (line) => process.stdout.write(`${line}\n`);

async function linkPast(client, { apply = false, onProgress = () => {} } = {}) {
  const { rows } = await client.query(
    `SELECT t.email_thread_id FROM email_thread t
       JOIN email_connection c ON c.email_connection_id = t.email_connection_id
      WHERE t.entity_ref IS NULL AND t.message_count > 0
      ORDER BY t.last_message_at DESC`,
  );
  const own = await world.ours(client);
  const count = { conversations: rows.length, client: 0, lead: 0, dossier: 0, supplier: 0, asks: 0, nothing: 0 };
  for (let i = 0; i < rows.length; i += GROUP) {
    if (apply) await client.query("BEGIN");
    try {
      for (const { email_thread_id: threadId } of rows.slice(i, i + GROUP)) {
        const { ref, asks } = await binding.readPast(client, { threadId, own, apply });
        if (ref) count[ref.split(":")[0]] += 1;
        else count[asks ? "asks" : "nothing"] += 1;
      }
      if (apply) await client.query("COMMIT");
    } catch (err) {
      if (apply) await client.query("ROLLBACK").catch(() => { /* @silent:expected the connection is already gone */ });
      throw err;
    }
    onProgress(Math.min(i + GROUP, rows.length), rows.length);
  }
  return count;
}

async function main() {
  const slug = arg("slug");
  const apply = process.argv.includes("--apply");
  if (!slug) {
    console.error("usage: mail-link-past.js --slug=<tenant> [--apply]");
    process.exit(2);
  }
  const registry = require("../../src/services/tenant/registry.service");
  const meta = await registry.resolveBySlug(slug);
  if (!meta) {
    console.error(`mail-link-past: tenant "${slug}" is not in the registry`);
    process.exit(2);
  }
  out(apply ? `APPLYING: ${slug}.` : `READ ONLY: ${slug}. Nothing is written. Add --apply to do it.`);
  await registry.withTenantConnection(meta, "live", async (client) => {
    if (!apply) await client.query("BEGIN READ ONLY").catch(() => { /* @silent:expected already inside a pinned transaction */ });
    try {
      const c = await linkPast(client, { apply, onProgress: (done, all) => { if (done % 2000 === 0) out(`  ${done} of ${all}`); } });
      out(`${c.conversations} conversations without a record: ${c.client} belong to a client, ${c.lead} to a lead, ${c.dossier} to a file; `
        + `${c.asks} have several possible answers; ${c.nothing} match nothing.`);
    } finally {
      if (!apply) await client.query("ROLLBACK").catch(() => { /* @silent:expected the pinned wrapper ends its own transaction */ });
    }
  }, { viewer: SYSTEM });
  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`mail-link-past: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = { linkPast };
