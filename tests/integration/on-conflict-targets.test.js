"use strict";

/**
 * Every `ON CONFLICT (columns)` the server sends names a unique index the
 * tenant schema really has.
 *
 * Postgres refuses the whole statement when it does not, and no unit test can
 * see it: a budget reconciliation could not be filled in for three months,
 * because its lines are unique only WHERE costing_line_id IS NOT NULL and the
 * statement left that part out (found 25/12/2026).
 *
 * Tables of the platform's own database are not in this schema and are skipped,
 * and so is a target built at run time. Runs only with DATABASE_URL.
 */

const fs = require("fs");
const path = require("path");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;
const SRC = path.join(__dirname, "../../src");

const columns = (list) => list.split(",").map((s) => s.trim().toLowerCase()).sort().join(",");

/** `{ table, columns, partial, at }` for every upsert written in src/. */
function upserts() {
  const files = fs.readdirSync(SRC, { recursive: true }).map(String).filter((f) => f.endsWith(".js"));
  return files.flatMap((file) => {
    const text = fs.readFileSync(path.join(SRC, file), "utf8").replace(/["'`]\s*\+\s*["'`]/g, " ");
    return [...text.matchAll(/ON CONFLICT\s*\(([\w\s,]+)\)\s*(WHERE\s[^`"]*?)?\s*DO\b/gi)].flatMap((m) => {
      const before = text.slice(0, m.index);
      // The table without its schema, which may be a `${prefix}` or a name.
      const [, table = ""] = [...before.matchAll(/INSERT INTO\s+([^\s(]+)/gi)].pop() || [];
      const name = table.replace(/^.*[.}]/, "").toLowerCase();
      return /^\w+$/.test(name) ? [{ table: name, columns: columns(m[1]), partial: !!m[2], at: `${file}:${before.split("\n").length}` }] : [];
    });
  });
}

d("ON CONFLICT targets (real Postgres)", () => {
  test("each names a unique index of its table", async () => {
    const { Client } = require("pg");
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    const { rows } = await client.query(
      `SELECT t.relname AS table, i.indpred IS NOT NULL AS partial,
              (SELECT string_agg(a.attname, ',') FROM unnest(i.indkey) AS k(n) LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.n) AS columns
         FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
        WHERE i.indisunique AND i.indexprs IS NULL AND t.relnamespace = to_regnamespace(current_schema())`,
    ).finally(() => client.end());
    const unique = new Map();
    for (const r of rows) unique.set(r.table, [...(unique.get(r.table) || []), { columns: columns(r.columns), partial: r.partial }]);

    const ours = upserts().filter((u) => unique.has(u.table));
    expect(ours.length).toBeGreaterThan(50);
    const refused = ours.filter((u) => !unique.get(u.table).some((x) => x.columns === u.columns && (!x.partial || u.partial)));
    expect(refused.map((u) => `${u.at} ${u.table} (${u.columns})`)).toEqual([]);
  });
});
