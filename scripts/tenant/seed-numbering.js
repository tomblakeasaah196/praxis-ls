#!/usr/bin/env node
/**
 * Seed a tenant's document-numbering schemes (setting section='numbering',
 * key=<module_key>) so issued documents render human numbers with a meaningful
 * code behind the company's Document Prefix: SLAS-INV-2026-0001,
 * SLAS-PO-2026-0007 (see services/documents/numbering.service.js schemeFor()).
 *
 *   node scripts/tenant/seed-numbering.js --slug=smartls            # SANDBOX only
 *   node scripts/tenant/seed-numbering.js --slug=smartls --live     # + live schema
 *   node scripts/tenant/seed-numbering.js --slug=smartls --force    # overwrite existing
 *
 * SANDBOX-ONLY by default so a TEST run never rewrites the numbering a live
 * tenant already customised. Idempotent: by default only keys NOT already set
 * are written (a tenant's own schemes are never clobbered); --force overwrites.
 *
 * A scheme sets the CODE, never a prefix (audit D4, 15/12/2026): the company's
 * Document Prefix always leads. This script used to store prefix:"INV" with
 * code:"", which replaced every company's prefix (DN-02, DN-03) and, after a
 * padding-only save dropped the empty code, printed INV-INV-2026-00044
 * (DN-01). The shape is @praxis/shared's numbering.scheme.
 */
"use strict";

const m = require("../../src/services/platform/migrator");

const args = Object.fromEntries(
  process.argv.slice(2).map((s) => {
    const mm = s.match(/^--([^=]+)=(.*)$/);
    return mm ? [mm[1], mm[2]] : [s.replace(/^--/, ""), true];
  }),
);

const slug = args.slug;
if (!slug) {
  console.error("usage: node scripts/tenant/seed-numbering.js --slug=<tenant-slug> [--live] [--force]");
  process.exit(1);
}
const force = args.force === true;
const schemas = args.live === true || args.all === true ? ["sandbox", "live"] : ["sandbox"];

// module_key → scheme. Defaults below fill in the rest (yearly reset, pad 4, "-").
// Keys mirror the moduleKey each issuer passes to numbering.allocate().
const DEFAULTS = { padding: 4, reset: "yearly", separator: "-" };
// The operation file (MOD-29) is not here: its reference is random (DN-10).
const SCHEMES = {
  "MOD-30":    { code: "TO",   label: "Transit order" },
  "MOD-32":    { code: "DN",   label: "Delivery note" },
  "MOD-27":    { code: "QUO",  label: "Quotation" },
  "MOD-50":    { code: "PRF",  label: "Proforma / customer advance" },
  "MOD-50-DI": { code: "DI",   label: "Deposit invoice (own sequence, shares MOD-50 perms)" },
  "MOD-51":    { code: "INV",  label: "Final invoice" },
  "MOD-51-CN": { code: "CN",   label: "Credit note (own sequence, shares MOD-51 perms)" },
  "MOD-52":    { code: "RCT",  label: "Payment receipt" },
  "MOD-60":    { code: "PO",   label: "Purchase order" },
  "MOD-62":    { code: "PR",   label: "Purchase request" },
  "MOD-61":    { code: "SINV", label: "Supplier invoice" },
  "MOD-49":    { code: "CASH", label: "Cash request + régie advance (shared MOD-49 sequence)" },
  "MOD-04":    { code: "SUP",  reset: "never", label: "Supplier code" },
  "MOD-03":    { code: "CLI",  reset: "never", label: "Client code" },
  "MOD-01-DOC": { code: "EDOC", label: "Corporate entity document" },
  "MOD-03-DOC": { code: "CDOC", label: "Client KYC document" },
  "MOD-04-DOC": { code: "SDOC", label: "Supplier KYC document" },
};

(async () => {
  const cli = m.client(m.tenantDbName(slug), { superuser: true });
  await cli.connect();
  try {
    const total = Object.keys(SCHEMES).length;
    for (const schema of schemas) {
       
      const { rows } = await cli.query(
        "SELECT 1 FROM information_schema.schemata WHERE schema_name = $1",
        [schema],
      );
      if (!rows.length) { console.warn(`[praxis-db] schema '${schema}' missing — skipped`); continue; }
       
      await cli.query(`SET search_path = ${schema}, public`);
      let wrote = 0;
      for (const [key, def] of Object.entries(SCHEMES)) {
        const value = { ...DEFAULTS, ...def };
        delete value.label; // `label` documents the key; it is not part of the stored scheme
         
        const res = await cli.query(
          force
            ? `INSERT INTO setting (section, key, value)
                 VALUES ('numbering', $1, $2::jsonb)
               ON CONFLICT (section, key) DO UPDATE
                 SET value = EXCLUDED.value, updated_at = now(), version = setting.version + 1`
            : `INSERT INTO setting (section, key, value)
                 VALUES ('numbering', $1, $2::jsonb)
               ON CONFLICT (section, key) DO NOTHING`,
          [key, JSON.stringify(value)],
        );
        wrote += res.rowCount || 0;
      }
      console.warn(`[praxis-db] ${schema}: ${wrote}/${total} numbering schemes ${force ? "written" : "written (existing kept)"}`);
    }
    console.warn(`[praxis-db] numbering schemes seeded for tenant '${slug}' ✓`);
  } finally {
    await cli.end();
  }
})()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("[praxis-db] numbering seed FAILED:", e.message || String(e));
    process.exit(1);
  });
