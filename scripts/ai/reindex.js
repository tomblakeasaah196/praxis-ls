#!/usr/bin/env node
/**
 * Self-learn backfill — build the AI knowledge corpora from scratch (or refresh).
 *   node scripts/ai/reindex.js --global                 # the shared knowledge base (documents)
 *   node scripts/ai/reindex.js --tenant=acme            # one company's memory, LIVE and TEST
 *   node scripts/ai/reindex.js --tenant=acme --env=live # one environment only (live | sandbox)
 *   node scripts/ai/reindex.js --all                    # global + every company
 * Idempotent: unchanged content is not embedded again.
 *
 * A company's memory is the same pass the worker runs every fifteen minutes
 * (`ingest.refreshTenantMemory`), so running this by hand is never needed to
 * keep it current: it is for a first fill you do not want to wait for, or for
 * looking at what a pass does. It prints every lookup with what it found, does
 * ALL of them even when one fails, and then exits 1 if any did. The global
 * corpus is the same: a source that cannot be stored is named and skipped.
 *
 * `--global` needs the documents themselves, which are `doc/` files. The
 * production image carries the Help chapters (doc/manual) and NONE of the
 * other listed documents, so on the server it is run with the checkout's
 * `doc/` mounted over the image's (scripts/deploy.sh does that after each
 * release). It stores the listed documents it finds (knowledge/documents.js),
 * KEEPS the stored copy of a listed document whose file is not here, and
 * removes every source that is not on the list: the source code, the screen
 * sources and the table structure an older run left, which nothing ever read.
 * Run where there is no document at all, it stores and removes nothing.
 */
"use strict";

const m = require("../../src/services/platform/migrator");
const documents = require("../../src/services/ai/knowledge/documents");
const { tenantNames } = require("../check-guide");
const ingest = require("../../src/services/ai/ingest.service");
const provisioning = require("../../src/services/platform/provisioning.service");

const a = Object.fromEntries(
  process.argv.slice(2).map((s) => {
    const mm = s.match(/^--([^=]+)=(.*)$/);
    return mm ? [mm[1], mm[2]] : [s.replace(/^--/, ""), true];
  }),
);

// Everything that could not be done, of any kind: the run finishes the rest, then exits 1.
let lookupFailures = 0;

/** What could not be stored, grouped by why: one reason, how many, and the first few by name. */
function reportFailed(failed) {
  const byReason = new Map();
  for (const f of failed) byReason.set(f.reason, [...(byReason.get(f.reason) || []), f.ref]);
  for (const [reason, refs] of byReason) {
    console.warn(`  ✗ ${refs.length} not stored: ${reason}`);
    console.warn(`      ${refs.slice(0, 5).join(", ")}${refs.length > 5 ? `, and ${refs.length - 5} more` : ""}`);
  }
}

async function reindexGlobal() {
  // Every company's assistant reads these, so no document is stored naming one (documents.js).
  const { items, missing, skipped } = documents.collect({ names: tenantNames() });
  if (!items.length) {
    console.warn("[praxis-ai] global: no document found here, so nothing was stored and nothing was removed.");
    console.warn("            The documents are the doc/ files of a checkout.");
    lookupFailures += 1;
    return;
  }
  if (missing.length) {
    console.warn(`  ✗ ${missing.length} listed document(s) are not here; what is stored of them is kept as it is:`);
    console.warn(`      ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? `, and ${missing.length - 5} more` : ""}`);
    console.warn("      The production image carries the Help chapters only: run from a checkout, or with its doc/ mounted.");
  }
  for (const s of skipped) console.warn(`  ✗ not taken: ${s.ref} (${s.reason})`);
  lookupFailures += missing.length + skipped.length;
  // What belongs is every LISTED document, found here or not (ingest.ingestGlobal):
  // a place that holds part of doc/ must not empty the corpus of the rest.
  const chapters = documents.chapters();
  const r = await ingest.ingestGlobal(items, {
    prune: true,
    keep: documents.listed().map((ref) => `doc:${ref}`),
    keepPattern: chapters.read ? null : documents.CHAPTER_REF,
  });
  console.warn(`[praxis-ai] global: ${r.changed}/${r.total} documents (re)indexed`
    + `${r.removed ? `, ${r.removed} stored sources removed that are not part of the knowledge base` : ""}`
    + `${r.notEmbedded ? `, ${r.notEmbedded} not embedded (the embeddings service returned no vector)` : ""}`);
  reportFailed(r.failed);
  lookupFailures += r.failed.length + r.notEmbedded;
}

const ENVS = a.env === "live" || a.env === "sandbox" ? [a.env] : ["live", "sandbox"];

/**
 * One company: its memory in each environment, from that environment's own
 * records. The company's copy of the table structure is no longer written
 * here: it was database language in an operator's answer (audit A4), the same
 * for every company, and the refresh removes what an earlier run left.
 */
async function reindexTenant(slug) {
  for (const env of ENVS) {
    const cli = m.client(m.tenantDbName(slug), { superuser: true });
    await cli.connect();
    try {
      await cli.query(`SET search_path = ${env}, public`);
      const r = await ingest.refreshTenantMemory(cli);
      if (r.skipped) {
        console.warn(`[praxis-ai] ${slug} (${env}): skipped (${r.skipped})`);
        continue;
      }
      console.warn(`[praxis-ai] ${slug} (${env}): ${r.cards} cards, ${r.written} written (about ${r.tokens} tokens embedded), ${r.unchanged} unchanged, ${r.removed} removed`);
      for (const l of r.lookups) {
        const note = l.status === "failed" ? `FAILED: ${l.error}`
          : l.status === "skipped" ? "skipped: no such table here"
            : `${l.cards} cards${l.capped ? " (the newest only: the limit was reached)" : ""}${l.duplicates ? `, ${l.duplicates} with a ref already used` : ""}`;
        console.warn(`  ${l.status === "failed" ? "✗" : "·"} ${l.key}: ${note}`);
        if (l.status === "failed") lookupFailures += 1;
      }
      reportFailed(r.failed);
      lookupFailures += r.failed.length;
    } finally {
      await cli.end();
    }
  }
}

(async () => {
  if (a.global || a.all) await reindexGlobal();
  if (a.tenant) await reindexTenant(a.tenant);
  if (a.all) {
    for (const slug of await provisioning.listTenantSlugs()) await reindexTenant(slug);
  }
  if (!a.global && !a.tenant && !a.all) {
    console.warn("usage: reindex.js --global | --tenant=<slug> [--env=live|sandbox] | --all");
  }
  if (lookupFailures) throw new Error(`${lookupFailures} lookup(s), card(s) or source(s) failed; the others were done (see above)`);
})()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("[praxis-ai] reindex FAILED:", e.message);
    process.exit(1);
  });
