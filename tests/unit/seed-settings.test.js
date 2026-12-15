"use strict";
/**
 * Validates the seeded tenant settings (migrations/seeds/9050) without a DB:
 * every numbering jsonb parses and conforms to the numbering-scheme validator,
 * and the format engine produces a sensible number from each.
 */
const fs = require("fs");
const path = require("path");
const {
  schemas,
} = require("../../src/modules/security/numbering_setting/numbering_setting.validator");
const {
  formatNumber,
  foldStored,
} = require("../../src/services/documents/numbering.service");

const sql = fs.readFileSync(
  path.resolve(__dirname, "../../migrations/seeds/9050_seed_settings.sql"),
  "utf8",
);

// Pull ('numbering', 'MOD-xx', '{...}'::jsonb) tuples.
const rows = [
  ...sql.matchAll(/\('numbering',\s*'([^']+)',\s*'(\{[^']+\})'::jsonb\)/g),
].map((m) => ({ key: m[1], value: JSON.parse(m[2]) }));

describe("seeded numbering schemes (9050)", () => {
  it("seeds a scheme for every numbered accounting module", () => {
    const keys = rows.map((r) => r.key).sort();
    expect(keys).toEqual(["MOD-49", "MOD-50", "MOD-51", "MOD-55"]);
  });

  /**
   * The seed predates D4 (15/12/2026) and stores a `prefix`, which a scheme no
   * longer has: each company's Document Prefix leads. Read the D4 way, the
   * seeded prefix becomes the code, so the series keeps its shape behind the
   * company's prefix (SLAS-INV-2026-00001).
   */
  it.each(rows)(
    "%s, read the D4 way, passes the numbering-scheme validator",
    (row) => {
      const folded = foldStored(row.key, row.value);
      const parsed = schemas.put.safeParse({ scheme: folded });
      expect(parsed.success).toBe(true);
      const sample = formatNumber({ prefix: "SLAS", ...folded }, { year: 2026, seq: 1 });
      expect(sample).toMatch(/^SLAS-[A-Z]+-\d{4}-\d{5}$/); // e.g. SLAS-INV-2026-00001
      expect(folded.code).toBe(row.value.prefix);
    },
  );
});

describe("seeded finance business rules (9050)", () => {
  it("seeds the régie policy window and quote model", () => {
    expect(sql).toMatch(/'finance',\s*'regie'/);
    expect(sql).toMatch(/policy_window_days/);
    expect(sql).toMatch(/'finance',\s*'invoice'/);
    expect(sql).toMatch(/quote_model/);
  });
});
