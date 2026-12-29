#!/usr/bin/env node
/**
 * Freight becomes the company's own sale with a margin (QUO-03), for a company
 * already at work. The work is done by dictionary_sell_freight() (migration
 * 15815), which says what it adds and what it leaves alone; a new company gets
 * it from its seeds (90999996).
 *
 * Without --apply it does the work inside a transaction, counts it, and takes
 * all of it back: what is printed is what would happen, and nothing is kept.
 * LIVE is only ever applied by a person, after the owner has seen the count and
 * typed his yes.
 *
 * --apply asks for the VAT code of each freight. The rate of each is for the
 * company's accountant to say (QUO-08), so it is named here by the person who
 * has the answer and never guessed. It is a setting of the charge, changed
 * later in the Financial Dictionary.
 *
 * It prints the charges, and counts of papers: never a client, a number or an
 * amount. Safe to run again: what is there is left as it is.
 *
 * ── USE ─────────────────────────────────────────────────────────────────────
 *
 *   node scripts/ops/freight-own-sale.js --slug=<tenant> [--env=sandbox]
 *   node scripts/ops/freight-own-sale.js --slug=<tenant> [--env=sandbox] --apply \
 *        --vat-ocean=<code> --vat-inland=<code> --vat-air=<code>
 */
"use strict";

const path = require("path");
const { SYSTEM } = require("../../src/shared/db/viewer");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const { audit } = require("../../src/shared/events/emit");
const events = require("../../src/modules/master/financial_dictionary/financial_dictionary.events");

const FREIGHTS = ["ocean", "inland", "air"];

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const out = (line) => process.stdout.write(`${line}\n`);

/** Papers that name a freight paid on behalf, by kind and status. They keep it. */
const PAPERS = `
  WITH behalf AS (
    SELECT DISTINCT d.dictionary_item_id
      FROM dictionary_item d
      JOIN dictionary_item s ON s.sibling_group = d.sibling_group AND s.direction = 'REVENUE'
     WHERE d.direction = 'DISBURSEMENT' AND lower(btrim(s.label_en)) IN ('ocean freight', 'inland freight', 'air freight')
  )
  SELECT 'costing' AS paper, c.status::text AS status, count(DISTINCT c.costing_id)::int AS n
    FROM costing_line l JOIN costing c USING (costing_id) JOIN behalf USING (dictionary_item_id) GROUP BY 1, 2
  UNION ALL
  SELECT 'quotation', q.status::text, count(DISTINCT q.quotation_id)::int
    FROM quotation_line l JOIN quotation q USING (quotation_id) JOIN behalf USING (dictionary_item_id) GROUP BY 1, 2
  UNION ALL
  SELECT 'invoice', i.status::text, count(DISTINCT i.invoice_id)::int
    FROM invoice_line l JOIN invoice i USING (invoice_id) JOIN behalf USING (dictionary_item_id) GROUP BY 1, 2
  UNION ALL
  SELECT 'cash request', r.status::text, count(DISTINCT r.cash_request_id)::int
    FROM cash_request_line l JOIN cash_request r USING (cash_request_id) JOIN behalf USING (dictionary_item_id) GROUP BY 1, 2
  ORDER BY 1, 2`;

/** The VAT each freight bills at, as its own Sale rule says it. */
const VAT_NOW = `
  SELECT di.code::text AS code, di.label_en, tc.code::text AS vat_code, tc.rate_percent::float AS rate
    FROM dictionary_item di
    LEFT JOIN posting_rule pr ON pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = 'sale'
    LEFT JOIN tax_code tc ON tc.tax_code_id = pr.tax_code_id
   WHERE di.direction = 'REVENUE' AND di.is_active AND lower(btrim(di.label_en)) IN ('ocean freight', 'inland freight', 'air freight')
   ORDER BY di.label_en`;

/**
 * @param {object} [o.vat]      the VAT code of each freight, by its key in FREIGHTS
 * @param {boolean} [o.apply]   keep the work; otherwise all of it is taken back
 * @returns {Promise<{steps: object[], papers: object[], vatNow: object[]}>}
 */
async function sellFreight(client, { vat = {}, apply = false } = {}) {
  await client.query("BEGIN");
  try {
    // A colleague saving a charge at this moment is waited for, not for long.
    await client.query("SET LOCAL lock_timeout = '5s'");
    const { rows: steps } = await client.query("SELECT charge, did, item_code, item_label, many FROM dictionary_sell_freight($1::jsonb)", [JSON.stringify(vat)]);
    // The rules every charge needs are checked at the end: ask now, so a count finds what applying would.
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    const { rows: papers } = await client.query(PAPERS);
    const { rows: vatNow } = await client.query(VAT_NOW);
    if (apply && steps.some((s) => s.did !== "NOT_FOUND")) {
      await audit(client, {
        action: events.UPDATED, moduleKey: events.MODULE, entityRef: "dictionary:freight",
        after: { steps, vat }, metadata: { source: "scripts/ops/freight-own-sale.js" },
      });
    }
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    return { steps, papers, vatNow };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => { /* @silent:expected the connection is already gone */ });
    throw err;
  }
}

const SAYS = {
  ACCOUNT_ADDED: (s) => `account ${s.item_code} ${s.item_label} is added to the chart`,
  LINE_ADDED: (s) => `${s.item_code} ${s.item_label} is added, on ${s.many} services`,
  RATES_COPIED: (s) => `${s.item_code} ${s.item_label} gets ${s.many} carrier rates`,
  VAT_SET: (s) => `${s.item_code} bills VAT at ${s.item_label}`,
  RETIRED: (s) => `${s.item_code} ${s.item_label}, paid on behalf of the client, is retired`,
  NOT_FOUND: (s) => `${s.item_label} is not in this dictionary: nothing to do`,
};

async function main() {
  const slug = arg("slug");
  const env = arg("env") || "live";
  const apply = process.argv.includes("--apply");
  const vat = Object.fromEntries(FREIGHTS.map((k) => [k, arg(`vat-${k}`)]).filter(([, code]) => code));
  if (!slug || !["live", "sandbox"].includes(env)) {
    console.error("usage: freight-own-sale.js --slug=<tenant> [--env=live|sandbox] [--apply --vat-ocean=<code> --vat-inland=<code> --vat-air=<code>]");
    process.exit(2);
  }
  const unsaid = FREIGHTS.filter((k) => !vat[k]);
  if (apply && unsaid.length) {
    console.error(`freight-own-sale: name the VAT code of each freight before applying. Missing: ${unsaid.map((k) => `--vat-${k}`).join(", ")}`);
    process.exit(2);
  }
  const registry = require("../../src/services/tenant/registry.service");
  const meta = await registry.resolveBySlug(slug);
  if (!meta) {
    console.error(`freight-own-sale: tenant "${slug}" is not in the registry`);
    process.exit(2);
  }
  out(apply ? `APPLYING: ${slug}, ${env}.` : `COUNT ONLY: ${slug}, ${env}. All of it is taken back. Add --apply to keep it.`);
  const { steps, papers, vatNow } = await registry.withTenantConnection(meta, env, (client) => sellFreight(client, { vat, apply }), { viewer: SYSTEM });
  if (!steps.length) out("Nothing to change: freight is already this company's own sale.");
  for (const s of steps) out(`  ${s.charge.padEnd(7)} ${SAYS[s.did](s)}`);
  for (const v of vatNow) out(`  ${v.code} ${v.label_en} bills VAT ${v.vat_code ? `at ${v.vat_code}, ${v.rate}%` : "at the company's own rate"}`);
  out(papers.length ? "Papers that name a freight paid on behalf. They keep it, and open, print and post as before:" : "No paper names a freight paid on behalf.");
  for (const p of papers) out(`  ${p.paper.padEnd(13)} ${p.status.padEnd(24)} ${p.n}`);
  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`freight-own-sale: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = { sellFreight, SAYS };
