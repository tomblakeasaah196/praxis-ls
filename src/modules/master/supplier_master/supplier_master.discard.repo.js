/**
 * Discarding a draft supplier (audit A-06, 14/12/2026): the SQL. The same
 * three questions as the client's (client_master.discard.repo.js):
 *
 *   history(id)   what this supplier has done that a delete would erase. Any
 *                 count above zero refuses the discard ("Deactivate instead").
 *   children(id)  the supplier's OWN rows, for the snapshot taken before they go.
 *   removeAll(id) the delete itself, inside the caller's transaction.
 *
 * Every table that points at a supplier is counted (the foreign keys to
 * supplier_master, plus the vault, signatures, change requests and the
 * supplier's auxiliary account): a delete that had to guess whether a record
 * mattered would be guessing with the audit trail.
 */
"use strict";

/** Plain-language names for the refusal, keyed as `history` returns them. */
const HISTORY_LABELS = {
  purchase_orders: "purchase orders",
  supplier_invoices: "supplier invoices",
  expenses: "expenses or expense rates",
  journal_lines: "journal lines",
  signatures: "signatures",
  change_requests: "change requests",
  other_documents: "documents filed against it",
  related_parties: "linked clients, merged suppliers or people",
};

async function history(c, supplierId) {
  const { rows } = await c.query(
    `WITH sm AS (
       SELECT supplier_id, coa_aux_account FROM supplier_master WHERE supplier_id = $1
     ),
     own_docs AS (
       SELECT vault_id FROM supplier_document WHERE supplier_id = $1 AND vault_id IS NOT NULL
       UNION
       SELECT vault_id FROM supplier_beneficial_owner WHERE supplier_id = $1 AND vault_id IS NOT NULL
     )
     SELECT
       (SELECT count(*) FROM purchase_order WHERE supplier_id = $1)::int AS purchase_orders,
       (SELECT count(*) FROM supplier_invoice WHERE supplier_id = $1)::int AS supplier_invoices,
       ((SELECT count(*) FROM office_expense WHERE supplier_id = $1)
        + (SELECT count(*) FROM expense_rate WHERE provider_supplier_id = $1))::int AS expenses,
       (SELECT count(*) FROM journal_line jl, sm WHERE jl.account_code = sm.coa_aux_account)::int AS journal_lines,
       (SELECT count(*) FROM signature_party WHERE party_id = $1)::int AS signatures,
       (SELECT count(*) FROM party_change_request
         WHERE lower(party_kind) = 'supplier' AND party_id = $1)::int AS change_requests,
       (SELECT count(*) FROM document_vault
         WHERE supplier_id = $1 AND doc_id NOT IN (SELECT vault_id FROM own_docs))::int AS other_documents,
       ((SELECT count(*) FROM client_master WHERE linked_supplier_id = $1)
        + (SELECT count(*) FROM supplier_master WHERE merged_into_id = $1)
        + (SELECT count(*) FROM entity_person WHERE supplier_id = $1))::int AS related_parties`,
    [supplierId],
  );
  return rows[0];
}

async function children(c, supplierId) {
  const q = async (sql) => (await c.query(sql, [supplierId])).rows;
  return {
    contacts: await q("SELECT * FROM supplier_contact WHERE supplier_id = $1"),
    addresses: await q("SELECT * FROM supplier_address WHERE supplier_id = $1"),
    bank_accounts: await q("SELECT * FROM supplier_bank_account WHERE supplier_id = $1"),
    beneficial_owners: await q("SELECT * FROM supplier_beneficial_owner WHERE supplier_id = $1"),
    registrations: await q("SELECT * FROM party_registration WHERE supplier_id = $1"),
    documents: await q("SELECT * FROM supplier_document WHERE supplier_id = $1"),
    vault_documents: await q(
      "SELECT doc_id, doc_type, storage_path, content_hash, status, entity_ref, original_name FROM document_vault WHERE supplier_id = $1",
    ),
    aliases: await q("SELECT * FROM party_alias WHERE lower(party_kind) = 'supplier' AND party_id = $1"),
    verified_domains: await q("SELECT * FROM party_verified_domain WHERE lower(party_kind) = 'supplier' AND party_id = $1"),
  };
}

/**
 * The delete. Contacts, addresses, banks, owners, registrations and documents
 * cascade with the supplier row. Vault files are ARCHIVED and detached, never
 * deleted, exactly as for a client: the vault is the archive.
 */
async function removeAll(c, supplierId) {
  await c.query("DELETE FROM party_alias WHERE lower(party_kind) = 'supplier' AND party_id = $1", [supplierId]);
  await c.query("DELETE FROM party_verified_domain WHERE lower(party_kind) = 'supplier' AND party_id = $1", [supplierId]);
  await c.query(
    "UPDATE document_vault SET status = 'ARCHIVED', supplier_id = NULL, entity_ref = COALESCE(entity_ref, 'supplier:' || $1::text) WHERE supplier_id = $1",
    [supplierId],
  );
  // Its open compliance flags close with it: left open, Compliance Flags listed them under a bare
  // "supplier:<uuid>" with Upload buttons for a party that no longer exists (filming Control, 16/12/2026).
  await c.query("UPDATE compliance_flag SET resolved_at = now() WHERE entity_ref = 'supplier:' || $1::text AND resolved_at IS NULL", [supplierId]);
  const { rowCount } = await c.query("DELETE FROM supplier_master WHERE supplier_id = $1 AND registration_status = 'DRAFT'", [supplierId]);
  return rowCount;
}

module.exports = { HISTORY_LABELS, history, children, removeAll };
