/**
 * Smart-receivables repository (MOD-52). Receipts, allocations, and the
 * outstanding/ageing reads. All SQL for this module lives here.
 */
"use strict";
const { insertOne, updateOne, getById, page, TOTAL_COL, splitTotal, focusFirst } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");
const { POSTED_SQL, invoiceDateSql, settledSql, owedSql } = require("../../../shared/finance/invoice-owed.sql");
const { requestPaidSql, requestAskedSql } = require("../../../shared/finance/entry-stands.sql");
const { receivedMoneySql, receiptStatusSql, restSql } = require("../../../shared/finance/receipts.sql");

const insertReceipt = (client, data) => insertOne(client, "payment_receipt", data);
const getReceipt = (client, id) => getById(client, "payment_receipt", "receipt_id", id);

/**
 * Money of a receipt put on an invoice. More of the same receipt on the same
 * invoice adds to it. `on_issue` is the part put there the day the invoice was
 * issued, which its paper takes off (16320).
 */
async function insertAllocation(client, { receipt_id: receiptId, invoice_id: invoiceId, amount, on_issue: onIssue = 0 }) {
  const { rows } = await client.query(
    `INSERT INTO payment_allocation AS pa (receipt_id, invoice_id, amount, on_issue) VALUES ($1, $2, $3, $4)
     ON CONFLICT (receipt_id, invoice_id) DO UPDATE SET amount = pa.amount + EXCLUDED.amount, on_issue = pa.on_issue + EXCLUDED.on_issue RETURNING *`,
    [receiptId, invoiceId, amount, onIssue],
  );
  return rows[0];
}

/** The receipts that pay an invoice, held, the last received first, each with what it pays there. */
async function paying(client, invoiceId) {
  const { rows } = await client.query(
    `SELECT pa.allocation_id, pa.receipt_id, pa.amount::float AS amount FROM payment_allocation pa JOIN payment_receipt r ON r.receipt_id = pa.receipt_id
      WHERE pa.invoice_id = $1 AND pa.amount > 0 AND ${receivedMoneySql("r")}
      ORDER BY r.received_on DESC, r.created_at DESC, r.receipt_id FOR UPDATE OF r, pa`,
    [invoiceId],
  );
  return rows;
}

/** An invoice credited needs less of a receipt: that much is on the receipt again, for its file first (16320). */
const release = (client, { allocationId, amount }) =>
  client.query("UPDATE payment_allocation SET amount = amount - $2, released = released + $2 WHERE allocation_id = $1", [allocationId, amount]);

/** That much of what was released on a file is used again: it waits for the file no more. */
const takeReleased = (client, { receiptId, dossierId, amount }) =>
  client.query(
    `UPDATE payment_allocation pa SET released = pa.released - t.taken
       FROM (SELECT f.allocation_id, LEAST(f.released, $3 - SUM(f.released) OVER (ORDER BY f.allocation_id) + f.released) AS taken
               FROM payment_allocation f JOIN invoice i ON i.invoice_id = f.invoice_id
              WHERE f.receipt_id = $1 AND i.dossier_id = $2 AND f.released > 0) t
      WHERE pa.allocation_id = t.allocation_id AND t.taken > 0`,
    [receiptId, dossierId, amount],
  );

/**
 * The money credit notes took off the invoices of this client's files and that
 * still waits for them on its receipts, the oldest first: what a file's next
 * invoice uses by itself (INV-54). Not in it: what a refund of those notes gave
 * back or keeps, and money that never was on one of the file's invoices, which a
 * person places (E2E-98). `left` is the file's, `left_to_use` all the receipt has.
 */
async function freedOn(client, { clientId, entityId, dossierId = null, receiptId = null, forUpdate = false }) {
  if (!clientId || !entityId) return [];
  if (forUpdate) {
    await client.query(
      `SELECT 1 FROM payment_receipt r WHERE r.client_id = $1 AND EXISTS (
         SELECT 1 FROM payment_allocation pa JOIN invoice i ON i.invoice_id = pa.invoice_id WHERE pa.receipt_id = r.receipt_id AND pa.released > 0 AND i.dossier_id = $2)
        ORDER BY r.received_on, r.created_at, r.receipt_id FOR UPDATE`, [clientId, dossierId]);
  }
  const { rows } = await client.query(
    `WITH refunds AS (${REFUNDS(requestAskedSql)}), given_back AS (${GIVEN_BACK}), freed AS (${FREED})
     SELECT r.receipt_id, r.client_id, r.doc_number, r.entry_id, r.received_on, freed.dossier_id, (freed.released - freed.given_back)::float AS waiting
       FROM freed JOIN payment_receipt r ON r.receipt_id = freed.receipt_id
      WHERE freed.entity_id = $2
      ORDER BY r.received_on, r.created_at, r.receipt_id, freed.dossier_id`,
    [[clientId], entityId],
  );
  const wanted = rows.filter((r) => (!dossierId || r.dossier_id === dossierId) && (!receiptId || r.receipt_id === receiptId));
  if (!wanted.length) return [];
  const left = await leftOnReceipts(client, [clientId]);
  return wanted
    .map(({ waiting, ...r }) => ({ ...r, left_to_use: left.get(r.receipt_id) || 0, left: Math.min(waiting, left.get(r.receipt_id) || 0) }))
    .filter((r) => r.left > 0);
}

/** The receipt an entry recorded, whichever screen reverses it. `corrects` is the receipt whose reversal this entry is. */
async function receiptOfEntry(client, entryId) {
  const { rows } = await client.query(
    `SELECT r.receipt_id, r.client_id, r.doc_number, je.entity_id, r.entry_id IS DISTINCT FROM $1 AS corrects
       FROM payment_receipt r JOIN journal_entry je ON je.entry_id = r.entry_id
      WHERE r.entry_id = $1 OR r.entry_id = (SELECT corrects_entry_id FROM journal_entry WHERE entry_id = $1)`, [entryId]);
  return rows[0] || null;
}

/** The files whose invoices a receipt pays, or once paid. In one order, so two callers hold them the same way. */
async function filesPaidBy(client, receiptId) {
  const { rows } = await client.query(
    `SELECT DISTINCT i.client_id, i.dossier_id, i.entity_id FROM payment_allocation pa JOIN invoice i ON i.invoice_id = pa.invoice_id
      WHERE pa.receipt_id = $1 AND i.dossier_id IS NOT NULL ORDER BY i.dossier_id`, [receiptId]);
  return rows;
}

/** Hold a receipt and the invoices it pays, in the order everything that moves its money does, so nobody uses it while it is taken back. Those invoices. */
async function holdReceipt(client, receiptId) {
  const { rows } = await client.query(
    `SELECT i.invoice_id FROM invoice i WHERE i.invoice_id IN (SELECT invoice_id FROM payment_allocation WHERE receipt_id = $1)
      ORDER BY i.payment_due_on ASC NULLS LAST, i.created_at ASC FOR NO KEY UPDATE`, [receiptId]);
  await client.query("SELECT 1 FROM payment_receipt WHERE receipt_id = $1 FOR UPDATE", [receiptId]);
  return rows.map((r) => r.invoice_id);
}

/** The client accounts an entry credited: where the money of a receipt landed. Never the exchange gain it may also have credited. */
async function accountsCredited(client, entryId) {
  const { rows } = await client.query("SELECT account_code FROM journal_line WHERE entry_id = $1 AND credit > 0 AND account_code LIKE '4%' ORDER BY credit DESC, account_code", [entryId]);
  return rows.map((r) => r.account_code);
}

/** The entries that moved a receipt's money to the account of an invoice it pays, still in the books. */
async function movesOf(client, { receiptId, sourceDocRef }) {
  const { rows } = await client.query(
    `SELECT je.entry_id FROM journal_entry je JOIN payment_receipt r ON r.receipt_id = $1
      WHERE je.source_doc_ref = $2 AND je.status = 'validated' AND je.source = 'SYSTEM_RULE' AND je.entry_id <> r.entry_id AND je.corrects_entry_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM journal_entry rev WHERE rev.corrects_entry_id = je.entry_id AND rev.status = 'validated')
      ORDER BY je.created_at, je.entry_id`, [receiptId, sourceDocRef]);
  return rows.map((r) => r.entry_id);
}

const updateReceipt = (client, id, fields) => {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and writable allow-list in query-helpers.
  if (!Object.keys(fields).length) return getReceipt(client, id);
  return updateOne(client, "payment_receipt", "receipt_id", id, fields, "*", null);
};

/** The bank, till or mobile money account the money landed in: its ledger account and currency, and the company that holds it. */
async function treasuryAccount(client, treasuryAccountId) {
  const { rows } = await client.query("SELECT coa_code, currency, entity_id FROM treasury_account WHERE treasury_account_id = $1", [treasuryAccountId]);
  return rows[0] || null;
}

/** The company, when there is only one. */
async function onlyCompany(client) {
  const { rows } = await client.query("SELECT entity_id FROM corporate_entity WHERE is_active IS NOT false LIMIT 2");
  return rows.length === 1 ? rows[0].entity_id : null;
}

/** The company whose books hold an entry. */
async function companyOfEntry(client, entryId) {
  const { rows } = await client.query("SELECT entity_id FROM journal_entry WHERE entry_id = $1", [entryId]);
  return rows[0] ? rows[0].entity_id : null;
}

/**
 * The account that holds what is left of a posted receipt: the one its entry
 * credited beyond the invoices the money went to. It is the client's own
 * account as it was that day, which is another one once they were merged. Never
 * the exchange gain a payment in another currency may also have credited.
 */
async function accountOfWhatIsLeft(client, { receiptId, entryId }) {
  const { rows } = await client.query(
    `SELECT jl.account_code FROM journal_line jl
      WHERE jl.entry_id = $2 AND jl.credit > 0 AND jl.account_code LIKE '4%'
      ORDER BY jl.credit - COALESCE((
        SELECT SUM(pa.amount) FROM payment_allocation pa JOIN invoice i ON i.invoice_id = pa.invoice_id
         WHERE pa.receipt_id = $1 AND EXISTS (
           SELECT 1 FROM journal_line il WHERE il.entry_id = i.entry_id AND il.account_code = jl.account_code AND il.debit > 0)), 0) DESC
      LIMIT 1`,
    [receiptId, entryId],
  );
  return rows[0] ? rows[0].account_code : null;
}

/**
 * Open FINAL invoices, oldest first, each with what it still owes
 * (invoice-owed.sql): its total less the money received, the advance deducted
 * and the credit notes, which is `allocated` here. `entry_id` is its posting,
 * whose account the money received is credited to (E2E-77). `entityId` keeps to
 * one company's: money in one company's books pays no invoice of another.
 *
 * `forUpdate` locks the invoice rows for the caller's transaction (DATA 5.3).
 * Without it two concurrent receipts for the same client both saw the same open
 * invoices, both FIFO-allocated against them, and both committed — allocating an
 * invoice beyond its value. That makes `outstanding` negative, and because this
 * very query filters `outstanding > 0`, the over-allocated invoice then
 * DISAPPEARS from ageing and dunning. The error hides itself.
 *
 * FOR UPDATE cannot be used with the LEFT JOIN aggregate in one statement
 * (Postgres: "FOR UPDATE cannot be applied to the nullable side of an outer
 * join"), so the lock is taken on `invoice` explicitly first, in the same order
 * the allocation walks them — oldest due date first — which also gives a
 * consistent lock order and avoids deadlock between two concurrent receipts.
 */
async function openInvoices(client, { clientId = null, entityId = null, forUpdate = false }) {
  if (forUpdate) {
    await client.query(
      "SELECT i.invoice_id FROM invoice i " +
        `WHERE i.type = 'FINAL' AND i.status IN ${POSTED_SQL} ` +
        "  AND ($1::uuid IS NULL OR i.client_id = $1) AND ($2::uuid IS NULL OR i.entity_id = $2) " +
        "ORDER BY i.payment_due_on ASC NULLS LAST, i.created_at ASC " +
        "FOR UPDATE",
      [clientId, entityId],
    );
  }

  const { rows } = await client.query(
    `SELECT i.invoice_id, i.doc_number, i.client_id, c.name AS client_name, i.dossier_id, i.entity_id, i.currency, i.entry_id, i.total_ttc, i.payment_due_on, ${invoiceDateSql("i")} AS invoice_date, ` +
      `  ${settledSql("i")} AS allocated, ${owedSql("i")} AS outstanding ` +
      "FROM invoice i LEFT JOIN client_master c ON c.client_id = i.client_id " +
      `WHERE i.type = 'FINAL' AND i.status IN ${POSTED_SQL} ` +
      `  AND ${owedSql("i")} > 0 ` +
      "  AND ($1::uuid IS NULL OR i.client_id = $1) AND ($2::uuid IS NULL OR i.entity_id = $2) " +
      "ORDER BY i.payment_due_on ASC NULLS LAST, i.created_at ASC",
    [clientId, entityId],
  );
  return rows;
}

/** `rest`: what each posted receipt of these clients holds that no invoice took. */
const REST = `
       SELECT r.receipt_id, r.client_id, je.entity_id, r.received_on, r.created_at, ${restSql("r")} AS amount
         FROM payment_receipt r JOIN journal_entry je ON je.entry_id = r.entry_id
        WHERE ${receivedMoneySql("r")} AND r.client_id = ANY($1::uuid[])`;
/**
 * `refunds`: those of their credit notes. `of` says which count: those asked for,
 * which keep their money, or those paid. A note on no invoice is money we owe as
 * it is, so its refund is not of a receipt.
 */
const REFUNDS = (of) => `
       SELECT cn.client_id, cn.entity_id, cn.reverses_invoice_id, SUM(${of("cr")}) AS amount
         FROM cash_request cr JOIN invoice cn ON cn.invoice_id = cr.source_id AND cn.type = 'CREDIT_NOTE'
        WHERE cr.source_kind = 'CLIENT_REFUND' AND cr.status <> 'REJECTED' AND cn.client_id = ANY($1::uuid[]) AND cn.reverses_invoice_id IS NOT NULL
        GROUP BY 1, 2, 3`;
/** What of a refund came off receipts: all but what an overpaid invoice covers itself. `f` is a row of `refunds`, `i` its invoice. */
const OFF_RECEIPTS = `GREATEST(f.amount - GREATEST(${settledSql("i")} - i.total_ttc, 0), 0)`;

/** `given_back`: what of the refunds came off receipts, for each file. */
const GIVEN_BACK = `
       SELECT f.client_id, f.entity_id, i.dossier_id, SUM(${OFF_RECEIPTS}) AS amount
         FROM refunds f JOIN invoice i ON i.invoice_id = f.reverses_invoice_id GROUP BY 1, 2, 3`;
/** `freed`: what credit notes released on each receipt for each file, and how much of it the file's refunds gave back or keep, the oldest first. */
const FREED = `
       SELECT r.receipt_id, r.client_id, i.entity_id, i.dossier_id, SUM(pa.released) AS released,
              LEAST(SUM(pa.released), GREATEST(COALESCE(g.amount, 0) - SUM(SUM(pa.released)) OVER w + SUM(pa.released), 0)) AS given_back
         FROM payment_allocation pa JOIN payment_receipt r ON r.receipt_id = pa.receipt_id JOIN invoice i ON i.invoice_id = pa.invoice_id
         LEFT JOIN given_back g ON g.client_id = r.client_id AND g.entity_id = i.entity_id AND g.dossier_id = i.dossier_id
        WHERE pa.released > 0 AND r.client_id = ANY($1::uuid[]) AND ${receivedMoneySql("r")} AND i.dossier_id IS NOT NULL
        GROUP BY r.receipt_id, i.entity_id, i.dossier_id, g.amount
       WINDOW w AS (PARTITION BY r.client_id, i.entity_id, i.dossier_id ORDER BY r.received_on, r.created_at, r.receipt_id)`;

/**
 * What each posted receipt of these clients has left: its amount less the
 * invoices it pays. Money given back since is no longer there to use, nor is
 * what a refund still waiting to be paid keeps, so both come off too: what was
 * freed for the refund's own file first, then the oldest receipt first.
 *
 * @returns {Promise<Map<string, number>>} by receipt
 */
async function leftOnReceipts(client, clientIds) {
  const ids = [...new Set(clientIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    `WITH refunds AS (${REFUNDS(requestAskedSql)}), given_back AS (${GIVEN_BACK}), freed AS (${FREED}), rest AS (${REST}), here AS (
       SELECT rest.*, COALESCE((SELECT SUM(freed.given_back) FROM freed WHERE freed.receipt_id = rest.receipt_id), 0) AS off FROM rest)
     SELECT here.receipt_id,
            GREATEST(LEAST(here.amount - here.off, SUM(here.amount) OVER w - COALESCE(
              (SELECT SUM(g.amount) FROM given_back g WHERE g.client_id = here.client_id AND g.entity_id = here.entity_id), 0)
              + SUM(here.off) OVER (PARTITION BY here.client_id, here.entity_id) - SUM(here.off) OVER w), 0) AS left_to_use
       FROM here
     WINDOW w AS (PARTITION BY here.client_id, here.entity_id ORDER BY here.received_on, here.created_at, here.receipt_id)`,
    [ids],
  );
  return new Map(rows.map((r) => [r.receipt_id, Number(r.left_to_use)]));
}
/**
 * How much more goes back to a client than their receipts hold, with the refunds
 * paid and with those only asked for. Above zero when the money of a refund is
 * not there: its receipt was reversed, or an invoice used it.
 */
async function refundsBeyond(client, { clientId, entityId }) {
  const beyond = async (of) => {
    const { rows } = await client.query(
      `WITH rest AS (${REST}), refunds AS (${REFUNDS(of)})
       SELECT GREATEST(COALESCE((SELECT SUM(${OFF_RECEIPTS}) FROM refunds f JOIN invoice i ON i.invoice_id = f.reverses_invoice_id WHERE f.entity_id = $2), 0)
                     - COALESCE((SELECT SUM(amount) FROM rest WHERE entity_id = $2), 0), 0)::float AS n`,
      [[clientId], entityId],
    );
    return rows[0].n;
  };
  return { paid: await beyond(requestPaidSql), asked: await beyond(requestAskedSql) };
}
const withWhatIsLeft = async (client, rows) => {
  const left = await leftOnReceipts(client, rows.map((r) => r.client_id));
  return rows.map((r) => ({ ...r, left_to_use: left.get(r.receipt_id) || 0 }));
};

/** The account the money landed in, and whose it is. */
const RECEIVED_ON_JOIN = `LEFT JOIN treasury_account ta ON ta.treasury_account_id = r.treasury_account_id
  LEFT JOIN corporate_entity ce ON ce.entity_id = ta.entity_id`;
const RECEIVED_ON_COLUMNS = `ta.label AS account_label, ta.currency AS account_currency, ta.entity_id, COALESCE(ce.trading_name, ce.legal_name) AS entity_name`;

/** A receipt as its page shows it: the account it landed in, whether its money was taken back, and what is left of it. */
async function receiptInFull(client, id) {
  const { rows } = await client.query(
    `SELECT r.*, ${receiptStatusSql("r")} AS status, c.name AS client_name, ${RECEIVED_ON_COLUMNS} FROM payment_receipt r ${RECEIVED_ON_JOIN}
       LEFT JOIN client_master c ON c.client_id = r.client_id WHERE r.receipt_id = $1`,
    [id],
  );
  return (await withWhatIsLeft(client, rows))[0] || null;
}

const ORDER = sortable("payment_receipt", "r", { received_on: "r.received_on" });

/** Where a receipt can stand: written, in the books, or taken back out of them. */
const STATUSES = ["DRAFT", "POSTED_LOCKED", "REVERSED"];

/**
 * One page of receipts, plus how many match the filter in total.
 *
 * `q` searches the client, the receipt's number and the account it landed in.
 * `status` keeps one of STATUSES; the totals above the list count each of them
 * under the same search.
 *
 * limit/offset now go through `page()` rather than being taken raw: the caller
 * passed `q.limit` straight from the query string, so a non-numeric or
 * unbounded value reached the SQL unclamped.
 *
 * `month=current` keeps the receipts of this month that reached the books and
 * were not reversed since: what the Control Tower's tile adds up.
 *
 * @returns {Promise<{rows: Array<object>, total: number}>}
 */
async function listReceipts(client, { clientId = null, status = null, limit, offset, q: text = null, month = null, focus = null, sort } = {}) {
  const { limit: lim, offset: off } = page({ limit, offset });
  const params = [];
  const wh = ["1=1"];
  if (clientId) { params.push(clientId); wh.push("r.client_id = $" + params.length); }
  if (text) { params.push("%" + text + "%"); wh.push(`(c.name ILIKE $${params.length} OR r.doc_number ILIKE $${params.length} OR ta.label ILIKE $${params.length})`); }
  if (month === "current") wh.push(receivedMoneySql("r") + " AND r.received_on >= date_trunc('month', (SELECT company_today()))::date");
  const from = `payment_receipt r ${RECEIVED_ON_JOIN} LEFT JOIN client_master c ON c.client_id = r.client_id`;
  const figures = await countByStatus(client, { column: receiptStatusSql("r"), from, where: [...wh], params: [...params], statuses: STATUSES });
  if (status) { params.push(status); wh.push(`${receiptStatusSql("r")} = $${params.length}`); }
  const first = focusFirst({ focus }, params, "r.receipt_id");
  params.push(lim, off);
  const { rows } = await client.query(
    `SELECT r.*, ${receiptStatusSql("r")} AS status, c.name AS client_name, ${RECEIVED_ON_COLUMNS}, ${ORDER.changed}, ${TOTAL_COL} FROM ${from} ` +
      "WHERE " + wh.join(" AND ") +
      ` ORDER BY ${first}${ORDER.by({ sort }, "r.received_on DESC, r.created_at DESC")}, r.receipt_id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const found = splitTotal(rows);
  return { ...found, rows: await withWhatIsLeft(client, found.rows), figures };
}

/** The invoices a receipt pays, by their numbers. One whose credit note took it all back is no longer among them. */
async function allocationsForReceipt(client, receiptId) {
  const { rows } = await client.query(
    `SELECT pa.*, i.doc_number, ${invoiceDateSql("i")} AS invoice_date FROM payment_allocation pa
       JOIN invoice i ON i.invoice_id = pa.invoice_id WHERE pa.receipt_id = $1 AND pa.amount > 0 ORDER BY invoice_date, i.doc_number`,
    [receiptId],
  );
  return rows;
}

/** Whom a reminder is written to: the name on their papers, their tax numbers and where they are. */
async function addressee(client, clientId) {
  const { rows } = await client.query(
    `SELECT c.client_id, COALESCE(NULLIF(c.legal_name, ''), c.name) AS name, c.niu, c.rccm,
            NULLIF(concat_ws(', ', COALESCE(a.line1, NULLIF(c.address, '')), COALESCE(a.city, NULLIF(c.city, ''))), '') AS address
       FROM client_master c
       LEFT JOIN LATERAL (SELECT line1, city FROM client_address WHERE client_id = c.client_id AND is_active
                           ORDER BY is_primary DESC, (type IN ('BILLING','REGISTERED')) DESC, created_at LIMIT 1) a ON true
      WHERE c.client_id = $1`, [clientId]);
  return rows[0] || null;
}

/** The names of these clients, by id. */
async function clientNames(client, ids) {
  if (!ids.length) return new Map();
  const { rows } = await client.query("SELECT client_id, name FROM client_master WHERE client_id = ANY($1::uuid[])", [ids]);
  return new Map(rows.map((r) => [r.client_id, r.name]));
}

module.exports = {
  insertReceipt, getReceipt, receiptInFull, updateReceipt, insertAllocation, treasuryAccount, onlyCompany, companyOfEntry,
  accountOfWhatIsLeft, openInvoices, addressee, clientNames, listReceipts, allocationsForReceipt,
  paying, release, takeReleased, freedOn, receiptOfEntry, filesPaidBy, holdReceipt, accountsCredited, movesOf, refundsBeyond,
};
