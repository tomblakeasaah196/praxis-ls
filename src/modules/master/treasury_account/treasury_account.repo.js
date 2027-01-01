/**
 * Treasury-account repository (MOD-09). All SQL lives here.
 *
 * The 0519 revamp added category_id + a wide set of banking / cash /
 * MoMo identity columns. Writes go through the `writable` allow-list to
 * prevent mass assignment via `insertOne`/`updateOne` — the treasury table
 * carries verification stamps and CoA leaves; a body that could overwrite
 * either would be a straight-line path to fraud.
 */
"use strict";
const { insertOne, getById, page, updateOne } = require("../../../shared/db/query-helpers");
const { forMe } = require("../../../shared/db/wall-words");
const { sortable } = require("../../../shared/records/changed-at");

const WRITABLE = [
  // Identity + accounting
  "entity_id", "kind", "category_id", "label", "coa_code", "currency",
  "momo_network", "momo_fee_account",
  // Banking identity
  "bank_name", "branch", "account_number", "iban", "swift_bic", "routing_code", "holder_name",
  // Opening + statement
  "opening_balance", "opening_date", "statement_day",
  // Flags + verification
  "is_primary", "is_active", "is_verified", "verified_by", "verified_at",
  // Cash / petty
  "custodian_user_id", "location", "float_limit",
  // MoMo identity
  "momo_number", "momo_till", "momo_agent",
  // Audit surface
  "created_by", "updated_by",
];

const insert = (client, data) => insertOne(client, "treasury_account", data, "*", WRITABLE);
const get    = (client, id)   => getById(client, "treasury_account", "treasury_account_id", id);

async function update(client, id, fields) {
  if (!Object.keys(fields).length) return get(client, id);
  return updateOne(client, "treasury_account", "treasury_account_id", id, fields, "*", WRITABLE);
}

const ORDER = sortable("treasury_account", "t", { name: "t.label" });

/**
 * List with the category joined so the UI can render "Bank / MTN Mobile Money"
 * without a second round-trip. Filters: entity_id, kind (legacy),
 * category_id, is_active, custodian_user_id.
 */
async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const wh = [];
  const params = [];

  if (q.entity_id) { params.push(q.entity_id); wh.push("t.entity_id = $" + params.length); }
  if (q.kind)      { params.push(q.kind);      wh.push("t.kind = $" + params.length); }
  if (q.category_id) { params.push(q.category_id); wh.push("t.category_id = $" + params.length); }
  if (q.is_active !== undefined && q.is_active !== null && q.is_active !== "") {
    params.push(q.is_active === "true" || q.is_active === true);
    wh.push("t.is_active = $" + params.length);
  }
  if (q.is_primary !== undefined && q.is_primary !== null && q.is_primary !== "") {
    params.push(q.is_primary === "true" || q.is_primary === true);
    wh.push("t.is_primary = $" + params.length);
  }
  if (q.is_verified !== undefined && q.is_verified !== null && q.is_verified !== "") {
    params.push(q.is_verified === "true" || q.is_verified === true);
    wh.push("t.is_verified = $" + params.length);
  }
  if (q.custodian_user_id) { params.push(q.custodian_user_id); wh.push("t.custodian_user_id = $" + params.length); }
  if (q.search || q.q) {
    const term = (q.search || q.q).trim();
    if (term) {
      params.push(`%${term}%`);
      const p = params.length;
      wh.push(`(t.label ILIKE $${p} OR t.coa_code ILIKE $${p} OR t.account_number ILIKE $${p} OR t.bank_name ILIKE $${p} OR t.iban ILIKE $${p} OR t.momo_number ILIKE $${p} OR c.label ILIKE $${p})`);
    }
  }

  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";

  const { rows: countRows } = await client.query(
    "SELECT COUNT(*)::int AS total FROM treasury_account t LEFT JOIN treasury_category c ON c.treasury_category_id = t.category_id " + where,
    params,
  );
  const total = Number(countRows[0]?.total || 0);

  const queryParams = [...params, limit, offset];
  const { rows } = await client.query(
    "SELECT t.*, c.code AS category_code, c.label AS category_label, " +
    "       c.requires_custodian AS category_requires_custodian, " +
    "       c.is_bank_identity   AS category_is_bank_identity, " +
    "       c.is_momo_identity   AS category_is_momo_identity, " +
    "       c.coa_parent_code    AS category_coa_parent_code, " +
    // The list's renewal reminder: documents on this account that have
    // expired or expire within the default 60-day lead window
    // (corporate_entity.renewals.DEFAULT_LEAD_DAYS). The dossier breaks it down.
    "       (SELECT COUNT(*)::int FROM treasury_account_document d " +
    "         WHERE d.treasury_account_id = t.treasury_account_id " +
    "           AND d.expiry_date IS NOT NULL " +
    "           AND d.expiry_date <= (SELECT company_today()) + 60) AS docs_expiring, " +
    ORDER.changed +
    "  FROM treasury_account t " +
    "  LEFT JOIN treasury_category c ON c.treasury_category_id = t.category_id " +
    "  " + where +
    ` ORDER BY ${ORDER.by(q, "t.is_primary DESC, t.created_at DESC")}, t.treasury_account_id LIMIT $${queryParams.length - 1} OFFSET $${queryParams.length}`,
    queryParams,
  );
  rows.total = total;
  rows.limit = limit;
  rows.offset = offset;
  return rows;
}

/**
 * How many accounts in all and per category (T-02): the chips on the
 * Treasury page counted the rows on the current page, so "Bank (0)" was wrong
 * as soon as there were more than twenty accounts.
 */
async function summary(client) {
  const { rows } = await client.query(
    "SELECT category_id, COUNT(*)::int AS n FROM treasury_account GROUP BY category_id",
  );
  const byCategory = {};
  let total = 0;
  let uncategorised = 0;
  for (const r of rows) {
    const n = Number(r.n || 0);
    total += n;
    if (r.category_id) byCategory[r.category_id] = n;
    else uncategorised += n;
  }
  return { total, by_category: byCategory, uncategorised };
}

/** Fetch the account joined with its category — used by the create/update flow
 *  and by treasury-360 for the header. */
async function getWithCategory(client, id) {
  const { rows } = await client.query(
    "SELECT t.*, c.code AS category_code, c.label AS category_label, " +
    "       c.requires_custodian AS category_requires_custodian, " +
    "       c.is_bank_identity   AS category_is_bank_identity, " +
    "       c.is_momo_identity   AS category_is_momo_identity, " +
    "       c.coa_parent_code    AS category_coa_parent_code " +
    "  FROM treasury_account t " +
    "  LEFT JOIN treasury_category c ON c.treasury_category_id = t.category_id " +
    " WHERE t.treasury_account_id = $1",
    [id],
  );
  return rows[0] || null;
}

/**
 * Load a treasury_category by id. The service uses this to know the CoA
 * parent and the capability flags.
 */
async function getCategory(client, id) {
  const { rows } = await client.query(
    "SELECT * FROM treasury_category WHERE treasury_category_id = $1",
    [id],
  );
  return rows[0] || null;
}

/**
 * Load and lock the parent CoA row FOR UPDATE. Concurrency safety for nextLeafCode:
 * prevents concurrent transactions from allocating the same next leaf under this parent.
 * Also used to assert the parent is valid before leaf insertion.
 */
async function lockParentCoa(client, code) {
  const { rows } = await client.query(
    "SELECT code, class, is_postable, parent_code FROM chart_of_accounts WHERE code = $1 FOR UPDATE",
    [code],
  );
  return rows[0] || null;
}

/**
 * List the existing CoA leaf codes under a parent. Fed to rules.nextLeafCode
 * to pick the next 6-digit child.
 */
async function existingLeavesUnder(client, parentCode) {
  const { rows } = await client.query(
    "SELECT code FROM chart_of_accounts WHERE parent_code = $1",
    [parentCode],
  );
  return rows.map((r) => r.code);
}

/**
 * Insert a treasury-owned CoA leaf. is_system=false marks it as tenant-owned
 * (i.e. not the seeded statutory set), is_postable=true so entries can post
 * to it, and it inherits `entity_id` so the trial balance can be filtered by
 * corporate entity.
 */
async function insertLeafCoa(client, { code, parentCode, label, entityId }) {
  const { rows } = await client.query(
    "INSERT INTO chart_of_accounts " +
    "  (code, parent_code, label_fr, label_en, class, normal_balance, " +
    "   is_postable, requires_analytic, entity_id, is_system, is_active) " +
    " VALUES ($1, $2, $3, $3, 5, 'D', true, false, $4, false, true) RETURNING *",
    [code, parentCode, label || code, entityId || null],
  );
  return rows[0];
}

/**
 * Deactivate a CoA leaf. Called when a treasury account is deactivated —
 * history references the code and must survive, so we never delete the row.
 */
async function setLeafActive(client, code, active) {
  const { rows } = await client.query(
    "UPDATE chart_of_accounts SET is_active = $2 WHERE code = $1 RETURNING *",
    [code, active === true],
  );
  return rows[0] || null;
}

/**
 * Rename a CoA leaf's label to track the treasury_account's `label`. Called
 * from update(); the leaf's public name should follow the treasurer's.
 */
async function renameLeaf(client, code, label) {
  const { rows } = await client.query(
    "UPDATE chart_of_accounts SET label_fr = $2, label_en = $2 WHERE code = $1 RETURNING *",
    [code, label],
  );
  return rows[0] || null;
}

/**
 * "Clear primary" — inside a transaction the service opens, to make POST
 * /:id/primary an atomic swap: the previous primary in the same
 * (entity_id, category_id) goes false, then the target goes true.
 *
 * @deprecated for new callers — see clearPrimaryForEntity. Kept because the
 * deactivation-replacement path still reaches for it through helper composition
 * in tests; the SERVICE now clears per ENTITY (PR-10 / A1).
 */
async function clearPrimaryInCategory(client, { entityId, categoryId, exceptId }) {
  await client.query(
    "UPDATE treasury_account SET is_primary = false " +
    "  WHERE entity_id = $1 AND category_id = $2 AND treasury_account_id <> $3 AND is_primary = true",
    [entityId, categoryId, exceptId],
  );
}

/**
 * PR-10 / A1 — clear every OTHER primary for the ENTITY, categories included.
 *
 * `clearPrimaryInCategory` above scoped the clearing to (entity_id,
 * category_id), which let an entity accumulate one "primary" per category —
 * six accounts, six primaries, and a letterhead that could not say which
 * account an invoice should be paid into. The primary flag now means ONE
 * account per entity: the one the payment block prints and the Banking &
 * treasury tab shows. Setting a primary clears all the others in the same
 * transaction the service opens.
 */
async function clearPrimaryForEntity(client, { entityId, exceptId }) {
  await client.query(
    "UPDATE treasury_account SET is_primary = false " +
    "  WHERE entity_id = $1 AND treasury_account_id <> $2 AND is_primary = true",
    [entityId, exceptId],
  );
}

/**
 * How many primaries the entity has left — the service uses it to WARN (never
 * fail) when a change leaves the entity with none, so the letterhead's
 * "No primary account selected" state is a known condition, not a mystery.
 */
async function countPrimaries(client, entityId) {
  const { rows } = await client.query(
    "SELECT COUNT(*)::int AS n FROM treasury_account WHERE entity_id = $1 AND is_primary = true",
    [entityId],
  );
  return Number((rows[0] && rows[0].n) || 0);
}

// ── Documents (PR-03, Audit #1, #2) ──
async function listDocuments(client, accountId) {
  const { rows } = await client.query(
    "SELECT * FROM treasury_account_document WHERE treasury_account_id = $1 ORDER BY created_at DESC",
    [accountId],
  );
  return rows;
}

async function insertDocument(client, data) {
  return insertOne(client, "treasury_account_document", data, "*", [
    "treasury_account_id", "document_type", "title", "document_number",
    "vault_id", "file_name", "file_size", "mime_type", "issue_date", "expiry_date",
    "upload_status", "is_verified", "verified_by", "verified_at", "notes", "created_by", "letter_id",
  ]);
}

async function getDocument(client, documentId) {
  return getById(client, "treasury_account_document", "document_id", documentId);
}

async function deleteDocument(client, documentId) {
  const { rowCount } = await client.query(
    "DELETE FROM treasury_account_document WHERE document_id = $1",
    [documentId],
  );
  return rowCount > 0;
}

/**
 * Point a document record at the scan the vault now holds. The vault owns the
 * bytes and their hash; this row only records which vault row they are, and
 * the name, size and type the reader sees in the list.
 */
async function attachDocumentScan(client, documentId, { vault_id, file_name, file_size, mime_type }) {
  return updateOne(client, "treasury_account_document", "document_id", documentId, {
    vault_id,
    file_name: file_name ?? null,
    file_size: file_size ?? null,
    mime_type: mime_type ?? null,
    upload_status: "COMPLETED",
    updated_at: new Date(),
  }, "*", ["vault_id", "file_name", "file_size", "mime_type", "upload_status", "updated_at"]);
}

async function verifyDocument(client, documentId, verifiedBy) {
  return updateOne(client, "treasury_account_document", "document_id", documentId, {
    is_verified: true,
    verified_by: verifiedBy,
    verified_at: new Date(),
  }, "*", ["is_verified", "verified_by", "verified_at"]);
}

// ── Signatories (PR-03, Audit #3) ──
/**
 * The company wall: a signatory is a copy of somebody's name and contacts. For a
 * person this reader may not see, the line stays, because the mandate is the
 * account's, with their company in place of them and no way to reach them.
 */
async function signatoriesAsRead(client, rows) {
  const { walled, words } = await forMe(client);
  if (!walled || !rows.length) return rows;
  const { rows: apart } = await client.query(
    `SELECT s.signatory_id, p.full_name AS company FROM treasury_account_signatory s
       LEFT JOIN person_seen p ON p.user_id = s.user_id
      WHERE s.signatory_id = ANY($1::uuid[])
        AND (p.behind_wall OR (s.person_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entity_person x WHERE x.person_id = s.person_id)))`,
    [rows.map((r) => r.signatory_id)],
  );
  const hidden = new Map(apart.map((a) => [a.signatory_id, a.company]));
  const said = await words(rows.map((r) => ({ name: r.full_name, mail: r.email, phone: r.phone, role: r.role_title, notes: r.notes })));
  return rows.map((r, i) => {
    const as = said[i];
    if (!hidden.has(r.signatory_id) && as.name === r.full_name && as.mail === r.email && as.phone === r.phone) {
      return { ...r, role_title: as.role, notes: as.notes };
    }
    return {
      ...r, full_name: as.name === r.full_name ? hidden.get(r.signatory_id) || "…" : as.name, role_title: as.role,
      user_id: null, person_id: null, email: null, phone: null, notes: null, signature_card_doc_id: null, behind_wall: true,
    };
  });
}

async function listSignatories(client, accountId) {
  const { rows } = await client.query(
    "SELECT * FROM treasury_account_signatory WHERE treasury_account_id = $1 ORDER BY is_active DESC, signatory_type ASC, created_at ASC",
    [accountId],
  );
  return signatoriesAsRead(client, rows);
}

async function insertSignatory(client, data) {
  return insertOne(client, "treasury_account_signatory", data, "*", [
    "treasury_account_id", "user_id", "person_id", "full_name", "email", "phone",
    "role_title", "signatory_type", "rule_type", "limit_amount", "currency",
    "effective_from", "effective_to", "is_active", "signature_card_doc_id", "notes", "created_by",
  ]);
}

async function getSignatory(client, signatoryId) {
  const row = await getById(client, "treasury_account_signatory", "signatory_id", signatoryId);
  return row ? (await signatoriesAsRead(client, [row]))[0] : row;
}

async function updateSignatory(client, signatoryId, fields) {
  return updateOne(client, "treasury_account_signatory", "signatory_id", signatoryId, fields, "*", [
    "user_id", "person_id", "full_name", "email", "phone",
    "role_title", "signatory_type", "rule_type", "limit_amount", "currency",
    "effective_from", "effective_to", "is_active", "signature_card_doc_id", "notes",
  ]);
}

async function deleteSignatory(client, signatoryId) {
  const { rowCount } = await client.query(
    "DELETE FROM treasury_account_signatory WHERE signatory_id = $1",
    [signatoryId],
  );
  return rowCount > 0;
}

module.exports = {
  insert, get, update, list, getWithCategory, summary,
  getCategory, lockParentCoa, existingLeavesUnder, insertLeafCoa, setLeafActive, renameLeaf,
  clearPrimaryInCategory, clearPrimaryForEntity, countPrimaries,
  listDocuments, insertDocument, getDocument, deleteDocument, verifyDocument, attachDocumentScan,
  listSignatories, insertSignatory, getSignatory, updateSignatory, deleteSignatory,
};
