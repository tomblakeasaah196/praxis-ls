"use strict";

/**
 * entity_ref type -> where to find a human label for it, for the audit
 * detail modal's "Entity" row (today: raw `corporate_entity:fc3f680f-…`).
 *
 * Deliberately NOT sourced from shared/crud/entity-registry.js. That registry
 * keys on the string each module passes to `makeService({ entity })`, which
 * its own header comment documents as unreliable for this exact purpose:
 * iam_role.service.js passes entity:"iam_role" for table `role`, and
 * corporate_entity.service.js is hand-rolled — it never calls makeService at
 * all (its own `ref()` hardcodes the "corporate_entity:" prefix directly), so
 * it has no entry in that registry whatsoever despite being the entity type
 * in the screenshot that started this. This map keys on the REAL entity_ref
 * prefix each module actually writes — verified per entry against the module
 * that emits it — rather than inheriting that registry's guesswork.
 *
 * Start small and exact rather than wrong-by-default for the ~90 entity
 * types this doesn't cover yet: an unlisted type just falls back to showing
 * the raw entity_ref, same as today. Add a line here as each type comes up.
 *
 * `table`/`pk`/`column` are never built from request input — same trust
 * boundary as audit_ledger.repo.js's rowExists/reactivate (see the comment
 * there) — so interpolating them directly into SQL is safe; only the id
 * value is a query parameter.
 *
 * `schema` picks which connection resolves the row:
 *   "identity"  always the live/identity schema (req.identityDb) — app_user,
 *               role and the rest of RBAC live there regardless of LIVE/TEST
 *               (see middleware/tenant-context.js).
 *   "tenant"    the caller's current env (req.tenantDb) — ordinary business
 *               tables, sandboxed separately from live.
 */
const ENTITY_LABEL = {
  app_user: { schema: "identity", table: "app_user", pk: "user_id", column: "full_name" },
  corporate_entity: { schema: "tenant", table: "corporate_entity", pk: "entity_id", column: "legal_name" },
  vacancy: { schema: "tenant", table: "vacancy", pk: "vacancy_id", column: "title" },
  // The Audit Log's names (USR-11, 10/12/2026): it read `employee:<uuid>`.
  // Each prefix is one a module writes (`client:${id}`, `employee:${id}`, the
  // CRUD kit's `client_master`, `supplier_master`, `iam_role`, `workflow`), and
  // each column was checked against its migration (0300, 0230, 0110, 0120).
  employee: { schema: "tenant", table: "employee", pk: "employee_id", column: "full_name" },
  client: { schema: "tenant", table: "client_master", pk: "client_id", column: "name" },
  client_master: { schema: "tenant", table: "client_master", pk: "client_id", column: "name" },
  supplier: { schema: "tenant", table: "supplier_master", pk: "supplier_id", column: "name" },
  supplier_master: { schema: "tenant", table: "supplier_master", pk: "supplier_id", column: "name" },
  treasury_account: { schema: "tenant", table: "treasury_account", pk: "treasury_account_id", column: "label" },
  iam_role: { schema: "identity", table: "role", pk: "role_id", column: "name" },
  role: { schema: "identity", table: "role", pk: "role_id", column: "name" },
  workflow: { schema: "tenant", table: "workflow", pk: "workflow_id", column: "name" },
  // A person's extra access and signing authorities are written against
  // `user_capability:<their user_id>` (permission.service), so the row names
  // the person whose access changed, not "User capability".
  user_capability: { schema: "identity", table: "app_user", pk: "user_id", column: "full_name" },
};

function parseRef(entityRef) {
  if (!entityRef) return null;
  const s = String(entityRef);
  const i = s.indexOf(":");
  if (i === -1) return null;
  const type = s.slice(0, i);
  const id = s.slice(i + 1);
  if (!type || !id) return null;
  return { type, id };
}

/**
 * Resolve `entity_ref` (e.g. "corporate_entity:fc3f680f-…") to a human label
 * ("SLAS Cameroun") for the audit detail modal. Best-effort: an unmapped
 * type, a since-deleted row, or a query error all resolve to `null` rather
 * than throwing — the modal already falls back to the raw entity_ref, and a
 * label lookup failing must never break the detail view.
 */
async function resolveEntityLabel(req, entityRef) {
  const parsed = parseRef(entityRef);
  if (!parsed) return null;
  const meta = ENTITY_LABEL[parsed.type];
  if (!meta) return null;
  const db = meta.schema === "identity" ? req.identityDb : req.tenantDb;
  try {
    const { rows } = await db((c) =>
      c.query(`SELECT ${meta.column} AS label FROM ${meta.table} WHERE ${meta.pk} = $1`, [parsed.id]),
    );
    return rows[0] ? rows[0].label || null : null;
  } catch {
    return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Names for a page of the Audit Log, in one query per record type rather than
 * one per row (USR-11). Reads this file's map first, then the notification
 * label registry (`shared/notifications/record-label.js`), which already names
 * invoices, files, quotations, payroll runs and the rest the way people say
 * them. Returns `Map<entity_ref, { label, noun }>`, with `label_fr` for a record
 * whose name is a sentence the server also keeps in French; anything unresolved is
 * simply absent and the row keeps its type. Never throws: a name is an
 * enrichment, and the log must list whether or not it works.
 */
/** The French of a label that is a sentence: a change's own, or a paper's until it has a number (`name`). */
function frenchOf(entry) {
  if (entry.name) return `CASE WHEN (${entry.label}) IS NULL THEN ${entry.name.fr} END`;
  return entry.label_fr ? `(${entry.label_fr})::text` : "NULL::text";
}

async function labelsFor(req, entityRefs) {
  const recordLabel = require("../../../shared/notifications/record-label");
  const byType = new Map();
  for (const ref of new Set((entityRefs || []).filter(Boolean))) {
    const parsed = recordLabel.parseRef(ref);
    if (!parsed || !UUID.test(parsed.id)) continue;
    if (!ENTITY_LABEL[parsed.type] && !recordLabel.REGISTRY[parsed.type]) continue;
    if (!byType.has(parsed.type)) byType.set(parsed.type, new Map());
    const ids = byType.get(parsed.type);
    const id = parsed.id.toLowerCase();
    if (!ids.has(id)) ids.set(id, []);
    ids.get(id).push(ref);
  }
  const out = new Map();
  for (const [type, ids] of byType) {
    const meta = ENTITY_LABEL[type];
    const entry = meta ? null : recordLabel.REGISTRY[type];
    const db = meta && meta.schema === "identity" ? req.identityDb : req.tenantDb;
    // `table`, `pk`, `column`, `from` and `label` are constants of this file
    // and of record-label.js; only the ids are parameters.
    const sql = meta
      ? `SELECT ${meta.pk}::text AS id, ${meta.column}::text AS label, NULL::text AS label_fr, NULL::text AS party FROM ${meta.table} WHERE ${meta.pk} = ANY($1::uuid[])`
      : `SELECT ${entry.pk}::text AS id, ${entry.name ? `COALESCE((${entry.label})::text, ${entry.name.en})` : `(${entry.label})::text`} AS label, ${frenchOf(entry)} AS label_fr, ${entry.party ? `(${entry.party})::text` : "NULL::text"} AS party FROM ${entry.from} WHERE ${entry.pk} = ANY($1::uuid[])`;
    // A savepoint, so a type whose table this schema lacks fails alone and
    // does not abort the request's transaction for the next type.
    const rows = await db(async (c) => {
      let saved = false;
      try {
        await c.query("SAVEPOINT praxis_audit_label");
        saved = true;
      } catch {
        /* @silent:parse autocommit: a failed lookup aborts nothing and needs no guard */
      }
      try {
        const res = await c.query(sql, [[...ids.keys()]]);
        if (saved) await c.query("RELEASE SAVEPOINT praxis_audit_label");
        return res.rows;
      } catch {
        if (saved) {
          try {
            await c.query("ROLLBACK TO SAVEPOINT praxis_audit_label");
          } catch {
            /* @silent:teardown the connection is already unusable; the original error is the useful one */
          }
        }
        return [];
      }
    });
    for (const row of rows) {
      const label = row.label && String(row.label).replace(/\s+/g, " ").trim();
      if (!label) continue;
      const party = row.party && String(row.party).replace(/\s+/g, " ").trim();
      const text = party ? `${label}, ${party}` : label;
      for (const ref of ids.get(String(row.id).toLowerCase()) || []) {
        out.set(ref, { label: text, noun: entry ? entry.noun : null, ...(row.label_fr ? { label_fr: String(row.label_fr).trim() } : {}) });
      }
    }
  }
  return out;
}

/** Run `sql` inside a savepoint, so a table this schema lacks fails alone and returns no rows. */
async function guarded(c, sql, params) {
  let saved = false;
  try {
    await c.query("SAVEPOINT praxis_audit_named");
    saved = true;
  } catch {
    /* @silent:parse autocommit: a failed lookup aborts nothing and needs no guard */
  }
  try {
    const res = await c.query(sql, params);
    if (saved) await c.query("RELEASE SAVEPOINT praxis_audit_named");
    return res.rows;
  } catch {
    if (saved) {
      try {
        await c.query("ROLLBACK TO SAVEPOINT praxis_audit_named");
      } catch {
        /* @silent:teardown the connection is already unusable; the original error is the useful one */
      }
    }
    return [];
  }
}

/**
 * The other half of `labelsFor`: what the Audit Log's search matches by NAME.
 *
 * The ledger stores `entity_ref` (`app_user:<uuid>`) and, since migration
 * 0510, the actor's name as a snapshot that most writers leave empty. So a
 * search for "Nadège" matched neither the changes made to her access nor,
 * mostly, what she did herself: the screen showed both names, resolved after
 * the search, and the search could not see them. Found filming Control
 * (16/12/2026), whose chapter's own example is a person's name.
 *
 * Returns `{ refs, userIds }`: every `type:id` in this file's map whose name
 * contains `term` (each prefix that points at the matching table), and the
 * ids of the people so named, for `actor_user_id`. At most `cap` per table.
 * Never throws: a name is an enrichment of the search, not a condition of it.
 */
async function refsNamed(req, term, cap = 200) {
  const t = String(term || "").trim();
  const out = { refs: [], userIds: [] };
  if (t.length < 2) return out;
  const like = `%${t.replace(/[\\%_]/g, (ch) => "\\" + ch)}%`;
  const tables = new Map();
  for (const [type, meta] of Object.entries(ENTITY_LABEL)) {
    const key = `${meta.schema}|${meta.table}|${meta.pk}|${meta.column}`;
    if (!tables.has(key)) tables.set(key, { meta, types: [] });
    tables.get(key).types.push(type);
  }
  for (const { meta, types } of tables.values()) {
    const db = meta.schema === "identity" ? req.identityDb : req.tenantDb;
    // `table`, `pk` and `column` are constants of this file; the term is a parameter.
    const rows = await db((c) =>
      guarded(c, `SELECT ${meta.pk}::text AS id FROM ${meta.table} WHERE ${meta.column}::text ILIKE $1 LIMIT ${Number(cap)}`, [like]),
    ).catch(() => []);
    for (const { id } of rows) {
      for (const type of types) out.refs.push(`${type}:${id}`);
      if (meta.table === "app_user") out.userIds.push(id);
    }
  }
  out.userIds = [...new Set(out.userIds)];
  return out;
}

module.exports = { ENTITY_LABEL, resolveEntityLabel, labelsFor, refsNamed };
