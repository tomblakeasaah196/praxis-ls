/**
 * What the tenant schema itself says about how rows hang together: every
 * single-column foreign key, every primary key, and which tables are
 * append-only.
 *
 * A primary key of several columns (a portal chat read marker is keyed by
 * client, user and thread) is a list of columns, and a row's id is then the
 * list of its values: `idOf`, `keyPart` and `whereKey` handle both shapes. Read once per purge from pg_catalog, never from a hand list.
 *
 * Scoped to the session's current schema (`live` for a purge), because one
 * tenant database holds both `live` and `sandbox` and pg_constraint is
 * database-wide: a key read without the namespace would match the other
 * schema's copy of the same table (the lesson of migration 13791).
 */
"use strict";

/** confdeltype: a = no action, r = restrict, c = cascade, n = set null, d = set default. */
async function load(c) {
  const fks = await c.query(
    `SELECT ct.relname AS child_table, ca.attname AS child_col, NOT ca.attnotnull AS nullable,
            pt.relname AS parent_table, pa.attname AS parent_col, con.confdeltype AS on_delete
       FROM pg_constraint con
       JOIN pg_class ct ON ct.oid = con.conrelid
       JOIN pg_class pt ON pt.oid = con.confrelid
       JOIN pg_attribute ca ON ca.attrelid = con.conrelid AND ca.attnum = con.conkey[1]
       JOIN pg_attribute pa ON pa.attrelid = con.confrelid AND pa.attnum = con.confkey[1]
      WHERE con.contype = 'f'
        AND array_length(con.conkey, 1) = 1
        AND ct.relnamespace = to_regnamespace(current_schema())
        AND pt.relnamespace = to_regnamespace(current_schema())
      ORDER BY ct.relname, ca.attname`,
  );
  const pks = await c.query(
    `SELECT t.relname AS table_name, array_agg(a.attname::text ORDER BY k.ord) AS cols
       FROM pg_index i
       JOIN pg_class t ON t.oid = i.indrelid
       CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      WHERE i.indisprimary
        AND t.relnamespace = to_regnamespace(current_schema())
      GROUP BY t.relname`,
  );
  const appendOnly = await c.query(
    `SELECT DISTINCT t.relname AS table_name
       FROM pg_trigger g
       JOIN pg_class t ON t.oid = g.tgrelid
       JOIN pg_proc p ON p.oid = g.tgfoid
      WHERE NOT g.tgisinternal
        AND p.proname = 'forbid_mutation'
        AND t.relnamespace = to_regnamespace(current_schema())`,
  );

  // Links the schema does not declare: a uuid column with no foreign key
  // (`quotation.lead_id`), a list of them, and a text reference written
  // "<record>:<uuid>" (`notification.entity_ref`). links.js says what each does.
  const undeclared = await c.query(
    `SELECT t.relname AS table_name, a.attname AS col, NOT a.attnotnull AS nullable,
            CASE format_type(a.atttypid, NULL) WHEN 'uuid' THEN 'uuid' WHEN 'uuid[]' THEN 'uuids' ELSE 'text' END AS kind
       FROM pg_class t
       JOIN pg_attribute a ON a.attrelid = t.oid
      WHERE t.relkind IN ('r', 'p')
        AND t.relnamespace = to_regnamespace(current_schema())
        AND a.attnum > 0 AND NOT a.attisdropped
        AND (format_type(a.atttypid, NULL) IN ('uuid', 'uuid[]')
             OR (format_type(a.atttypid, NULL) = 'text' AND (a.attname LIKE '%\\_ref' OR a.attname = 'ref_entity')))
        AND NOT EXISTS (SELECT 1 FROM pg_constraint con
                         WHERE con.contype = 'f' AND con.conrelid = t.oid AND a.attnum = ANY(con.conkey))
        AND NOT EXISTS (SELECT 1 FROM pg_index i
                         WHERE i.indrelid = t.oid AND i.indisprimary AND i.indnatts = 1 AND a.attnum = ANY(i.indkey::int2[]))
      ORDER BY t.relname, a.attnum`,
  );

  const byParent = new Map();
  for (const fk of fks.rows) {
    if (!byParent.has(fk.parent_table)) byParent.set(fk.parent_table, []);
    byParent.get(fk.parent_table).push(fk);
  }
  const pk = new Map(pks.rows.map((r) => [r.table_name, r.cols.length === 1 ? r.cols[0] : r.cols]));
  const kept = new Set(appendOnly.rows.map((r) => r.table_name));
  const loose = new Map();
  for (const u of undeclared.rows) {
    if (kept.has(u.table_name)) continue;
    if (!loose.has(u.table_name)) loose.set(u.table_name, []);
    loose.get(u.table_name).push({ col: u.col, kind: u.kind, nullable: u.nullable });
  }
  return {
    referencing: (table) => byParent.get(table) || [],
    pkOf: (table) => pk.get(table) || null,
    isAppendOnly: (table) => kept.has(table),
    /** [[table, [{ col, kind: 'uuid'|'uuids'|'text', nullable }]]] of the tables that can be changed. */
    undeclared: () => [...loose],
  };
}

/** A catalogue built from plain arrays, for tests that need no database. */
function fromArrays({ fks = [], pks = {}, appendOnly = [], undeclared = [] }) {
  return {
    referencing: (table) => fks.filter((f) => f.parent_table === table),
    pkOf: (table) => pks[table] || null,
    isAppendOnly: (table) => appendOnly.includes(table),
    undeclared: () => undeclared,
  };
}

/** Identifiers come from pg_catalog, but they reach SQL text: quote them anyway. */
function ident(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(String(name))) throw new Error(`purge: unexpected identifier ${name}`);
  return `"${name}"`;
}

/** A row's id under its primary key: one value, or the list of a composite key's values. */
function idOf(pk, row) {
  return Array.isArray(pk) ? pk.map((col) => row[col]) : row[pk];
}

/** The id as it appears in a node's key ("client_message_cursor:<client>|<user>|<thread>"). */
function keyPart(id) {
  if (!Array.isArray(id)) return id;
  return id.map((v) => (v instanceof Date ? v.toISOString() : String(v))).join("|");
}

/** `WHERE` text and parameters that pick exactly this row, from parameter `$start`. */
function whereKey(pk, id, start = 1) {
  if (!Array.isArray(pk)) return { sql: `${ident(pk)} = $${start}`, params: [id] };
  return { sql: pk.map((col, i) => `${ident(col)} = $${start + i}`).join(" AND "), params: id };
}

module.exports = { load, fromArrays, ident, idOf, keyPart, whereKey };
