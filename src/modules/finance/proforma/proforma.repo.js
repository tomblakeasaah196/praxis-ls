/**
 * Proforma / customer-advance repository (MOD-50). All `advance` SQL lives here.
 */
"use strict";
const { insertOne, getById, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { netBilledSql } = require("../../../shared/finance/invoice-owed.sql");

const insertAdvance = (client, data) => insertOne(client, "advance", data);
const getAdvance = (client, id) => getById(client, "advance", "advance_id", id);

/** The operations file an advance is for: whose it is, and which company of the group runs it. */
async function fileFor(client, dossierId) {
  const { rows } = await client.query("SELECT dossier_id, ref, client_id, entity_id FROM dossier_visible WHERE dossier_id = $1", [dossierId]);
  return rows[0] || null;
}

/** Hold the file while a deposit is asked for on it. */
const holdFile = (client, dossierId) => client.query("SELECT 1 FROM dossier_visible WHERE dossier_id = $1 FOR UPDATE", [dossierId]);

/** Whether this company counts VAT on the deposits it receives (15975). */
async function countsDepositVat(client, entityId) {
  const { rows } = await client.query("SELECT deposit_vat FROM corporate_entity WHERE entity_id = $1", [entityId]);
  return rows.length > 0 && rows[0].deposit_vat === true;
}

const holdQuotation = (client, quotationId) => client.query("SELECT 1 FROM quotation WHERE quotation_id = $1 FOR UPDATE", [quotationId]);

/** What the file's posted invoices charge, less what was credited since: its disbursements, and its services with their VAT. */
async function billedOn(client, { dossierId, entityId }) {
  const { rows } = await client.query(
    `SELECT ${netBilledSql("i", "disbursement_total")} AS disbursement, ${netBilledSql("i", "service_ht")} + ${netBilledSql("i", "vat_total")} AS service
       FROM invoice i WHERE i.dossier_id = $1 AND i.entity_id = $2`,
    [dossierId, entityId],
  );
  return { disbursement: Math.max(Number(rows[0].disbursement), 0), service: Math.max(Number(rows[0].service), 0) };
}

/** What no invoice has taken off yet of the file's deposits: the part that pays for services, and the rest. */
async function heldOn(client, { clientId, dossierId, entityId }) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(a.service_amount - a.service_applied), 0) AS service,
            COALESCE(SUM(a.amount - a.applied_amount - a.service_amount + a.service_applied), 0) AS rest
       FROM advance a LEFT JOIN journal_entry je ON je.entry_id = a.entry_id
      WHERE a.client_id = $1 AND a.dossier_id = $2 AND COALESCE(je.entity_id, $3) = $3`,
    [clientId, dossierId, entityId],
  );
  return { service: Number(rows[0].service), rest: Number(rows[0].rest) };
}

/** The VAT a deposit's own entry declared, by account and code. */
async function vatOnEntry(client, entryId) {
  const { rows } = await client.query(
    `SELECT account_code, tax_code_id, SUM(credit) AS amount FROM journal_line
      WHERE entry_id = $1 AND tax_code_id IS NOT NULL AND credit > 0 GROUP BY 1, 2 ORDER BY 1, 2`,
    [entryId],
  );
  return rows;
}

/**
 * One page of advances, plus how many match the filter in total.
 *
 * `q` searches CLIENT NAME — the field the Finance hub's Proforma tab filters
 * on. It had no text search at all, so the hub filtered names in the browser
 * over a set `page()` had already clamped to 50.
 *
 * @returns {Promise<{rows: Array<object>, total: number}>}
 */
async function listAdvances(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.client_id) { params.push(q.client_id); wh.push("a.client_id = $" + params.length); }
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("a.dossier_id = $" + params.length); }
  if (q.q) { params.push("%" + q.q + "%"); wh.push("c.name ILIKE $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    // What reached an account kept in another currency is said with that currency: its entry's own line has it.
    "SELECT a.*, CASE WHEN a.account_amount IS NOT NULL THEN (SELECT jl.currency FROM journal_line jl " +
      "WHERE jl.entry_id = a.entry_id AND jl.debit = a.account_amount AND jl.currency <> 'XAF' LIMIT 1) END AS account_currency, " +
      `${TOTAL_COL} FROM advance a ` +
      "LEFT JOIN client_master c ON c.client_id = a.client_id " +
      where + " ORDER BY a.created_at DESC LIMIT $1 OFFSET $2",
    params,
  );
  return splitTotal(rows);
}

/** One page of the proforma invoices themselves, newest first: what the Control Tower's tile counts. */
async function listProformas(client, q = {}) {
  const { limit, offset } = page(q);
  const { rows } = await client.query(
    "SELECT i.invoice_id, i.doc_number, i.status, i.currency, i.total_ttc, i.created_at, c.name AS client_name, " +
      `${TOTAL_COL} FROM invoice i LEFT JOIN client_master c ON c.client_id = i.client_id ` +
      "WHERE i.type = 'PROFORMA' ORDER BY i.created_at DESC LIMIT $1 OFFSET $2",
    [limit, offset],
  );
  return splitTotal(rows);
}

module.exports = {
  insertAdvance, getAdvance, fileFor, holdFile, countsDepositVat, holdQuotation, billedOn, heldOn, vatOnEntry,
  listAdvances, listProformas,
};
