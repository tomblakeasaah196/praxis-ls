#!/usr/bin/env node
/**
 * File the signed PDF of the papers signed before signed files were kept
 * (SIG-03, 26/12/2026). A paper signed from now on files itself as soon as the
 * last person has signed; these never did, so their check page says "the
 * document exists but nothing is archived".
 *
 * Every signed paper is in one of these:
 *
 *   filed     it has its signed file: nothing to do.
 *   ready     everybody has signed, and it still says what they signed. The
 *             print it already has is kept when it is the one that was signed;
 *             otherwise the PDF is made from the record.
 *   waiting   somebody has still to sign, or its record is not finished.
 *   changed   it no longer says what was signed. No signed file is made for
 *             it: that would put today's page under yesterday's signatures. It
 *             is for a person to correct (the padlock on its page).
 *
 * Without --apply it only reads and counts. LIVE is only ever applied by a
 * person, after the owner has seen the count and typed his yes.
 *
 * It prints counts by type, and with --list the internal id of each paper that
 * changed: never a name, a number or an amount. Nothing is sent to anybody.
 * Safe to run again: a file is made once and never written over, and a run
 * that stops half way is simply run again.
 *
 * ── USE ─────────────────────────────────────────────────────────────────────
 *
 *   node scripts/ops/file-signed-papers.js --slug=<tenant> [--env=sandbox] [--list]
 *   node scripts/ops/file-signed-papers.js --slug=<tenant> [--env=sandbox] --apply
 */
"use strict";

const path = require("path");
const { SYSTEM } = require("../../src/shared/db/viewer");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const rules = require("../../src/services/signatures/paper-rules");
const papers = require("../../src/modules/vault/document_signature/signed_paper.service");

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const flag = (name) => process.argv.includes(`--${name}`);
const out = (line) => process.stdout.write(`${line}\n`);

const NONE = { filed: 0, kept: 0, made: 0, waiting: 0, changed: 0, failed: 0 };

/** Which count a paper falls in, from what `examine` found. */
function kindOf(found) {
  if (found.ready) return found.keep ? "kept" : "made";
  if (found.stands === "FILED") return "filed";
  return found.stands === "CHANGED" ? "changed" : "waiting";
}

/**
 * @param {boolean} [o.apply]    make the files; otherwise only count
 * @param {string} [o.origin]    the address the check code opens on
 * @param {(line: string) => void} [o.say]  told about each paper that could not be read or filed
 * @returns {Promise<{ byType: Map<string, object>, changed: string[] }>}
 */
async function fileAll(client, { env = "live", origin = null, apply = false, say = () => {} } = {}) {
  const { rows } = await client.query(
    "SELECT DISTINCT entity_ref, doc_type FROM document_signature WHERE revoked_at IS NULL ORDER BY doc_type, entity_ref",
  );
  const byType = new Map();
  const changed = [];
  for (const { entity_ref: ref } of rows) {
    const { docType, recordId } = rules.split(ref);
    if (!rules.ruleOf(docType)) continue;
    if (!byType.has(docType)) byType.set(docType, { ...NONE });
    const count = byType.get(docType);
    let kind;
    // One paper that cannot be drawn must not stop the others.
    try {
      kind = kindOf(await papers.examine(client, { docType, recordId, old: true }));
      if (apply && (kind === "kept" || kind === "made")) {
        const { stands } = await papers.file(client, { docType, recordId, env, origin, old: true });
        // Somebody signed or corrected it at this very moment: the next run sees it as it is then.
        if (stands !== "FILED") kind = "waiting";
      }
    } catch (err) {
      kind = "failed";
      say(`  ${docType} ${recordId}: ${err && err.message}`);
    }
    count[kind] += 1;
    if (kind === "changed") changed.push(`${docType} ${recordId}`);
  }
  return { byType, changed };
}

const SAYS = [
  ["filed", () => "already filed"],
  ["kept", (apply) => (apply ? "filed: the print that was signed is kept" : "to file: the print that was signed is kept")],
  ["made", (apply) => (apply ? "filed: made from the record" : "to file: made from the record")],
  ["waiting", () => "still waiting for a signature or for its record to finish"],
  ["changed", () => "changed since it was signed: no file is made"],
  ["failed", () => "could not be read or drawn (listed above)"],
];

async function main() {
  const slug = arg("slug");
  const env = arg("env") || "live";
  const apply = flag("apply");
  if (!slug || !["live", "sandbox"].includes(env)) {
    console.error("usage: file-signed-papers.js --slug=<tenant> [--env=live|sandbox] [--list] [--apply]");
    process.exit(2);
  }
  const registry = require("../../src/services/tenant/registry.service");
  const { originForSlug } = require("../../src/services/signatures/verify-link");
  const meta = await registry.resolveBySlug(slug);
  if (!meta) {
    console.error(`file-signed-papers: tenant "${slug}" is not in the registry`);
    process.exit(2);
  }
  out(apply ? `APPLYING: ${slug}, ${env}.` : `COUNT ONLY: ${slug}, ${env}. Nothing is written. Add --apply to file them.`);
  const { byType, changed } = await registry.withTenantConnection(meta, env, (client) =>
    fileAll(client, { env, origin: originForSlug(meta.slug), apply, say: out }), { viewer: SYSTEM });
  if (!byType.size) out("No signed paper.");
  for (const [docType, count] of byType) {
    out(`${docType}`);
    for (const [kind, says] of SAYS) if (count[kind]) out(`  ${String(count[kind]).padStart(5)}  ${says(apply)}`);
  }
  if (changed.length && flag("list")) {
    out("Changed since they were signed:");
    for (const paper of changed) out(`  ${paper}`);
  }
  process.exit([...byType.values()].some((c) => c.failed) ? 1 : 0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`file-signed-papers: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = { fileAll, kindOf };
