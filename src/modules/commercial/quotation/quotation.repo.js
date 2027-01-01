/** Quotation repository (MOD-27). Header + lines. All SQL lives here. */
"use strict";
const { clientHeadingJoin, CLIENT_HEADING_COLUMNS } = require("../../master/financial_dictionary/client-heading.sql");
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { lineAmountSql, lineCostSql } = require("../../../shared/finance/line-money.sql");
const { saleVatJoin } = require("../../../shared/finance/sales-vat");
const { standsSql } = require("../../../shared/finance/deposits.sql");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");
const { quotation: { PRO_FORMA_DEPOSITS } } = require("@praxis/shared");

const insert = (client, data) => insertOne(client, "quotation", data);
const get = (client, id) => getById(client, "quotation", "quotation_id", id);
const insertLine = (client, data) => insertOne(client, "quotation_line", data);
const updateLine = (client, lineId, fields) => updateOne(client, "quotation_line", "quotation_line_id", lineId, fields);
/** The client families of the Financial Dictionary, for the family each line is in. */
const headingRegistry = async (client) =>
  (await client.query("SELECT code, name_fr AS fr, name_en AS en, sort_order AS sort FROM dictionary_ref WHERE kind = 'CLIENT_HEADING'")).rows;

async function deleteLines(client, id) { await client.query("DELETE FROM quotation_line WHERE quotation_id = $1", [id]); }
// The container type is joined so a reader has the name to print and `extra` to
// total the document's own TEU. LEFT JOIN: most lines carry no equipment, and a
// type deactivated since the quote was issued must still render its name.
const LINE_SELECT =
  "SELECT ql.*, dr.code AS container_type_code, dr.name_en AS container_type_en, " +
  "dr.name_fr AS container_type_fr, dr.extra AS container_type_extra, " +
  // The rate of the line's own tax code: its VAT, and the total's, are worked out from it.
  // Beside it the one its charge is sold at: at 0 % there, no VAT needs no reason.
  "tc.rate_percent AS tax_rate_percent, svat.rate_percent AS sale_tax_rate_percent, " +
  // The catalogue's names, for a reader in the other language.
  "di.label_en AS item_label_en, di.label_fr AS item_label_fr, " +
  // Its cost is the one the costing says, so the worksheet shows it as a figure
  // and keeps the box for a cost somebody typed (QUO-06).
  "EXISTS (SELECT 1 FROM quotation cq JOIN costing_line cl ON cl.costing_id = cq.costing_id " +
  "WHERE cq.quotation_id = ql.quotation_id AND ROUND(cl.unit_cost, 2) = ql.unit_cost " +
  "AND (cl.dictionary_item_id = ql.dictionary_item_id OR cl.label = ql.label)) AS cost_from_costing, " +
  // 14130: the catalogue's family beside the line's own override.
  CLIENT_HEADING_COLUMNS + " " +
  "FROM quotation_line ql LEFT JOIN dictionary_ref dr ON dr.ref_id = ql.container_type_ref_id " +
  "LEFT JOIN tax_code tc ON tc.tax_code_id = ql.tax_code_id " +
  "LEFT JOIN dictionary_item di ON di.dictionary_item_id = ql.dictionary_item_id " +
  saleVatJoin("di") + " " + clientHeadingJoin("di") + " ";
async function listLines(client, id) {
  const { rows } = await client.query(LINE_SELECT + "WHERE ql.quotation_id = $1 ORDER BY ql.line_no NULLS LAST, ql.quotation_line_id", [id]);
  return rows;
}
/** The lines of several, for a list that works something out of each. */
async function linesOfAll(client, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query("SELECT ql.* FROM quotation_line ql WHERE ql.quotation_id = ANY($1::uuid[])", [ids]);
  return rows;
}
/** The references of several files, by their id. */
async function fileRefsOf(client, ids) {
  const wanted = ids.filter(Boolean);
  if (!wanted.length) return {};
  const { rows } = await client.query("SELECT dossier_id, ref FROM dossier_visible WHERE dossier_id = ANY($1::uuid[])", [wanted]);
  return Object.fromEntries(rows.map((r) => [r.dossier_id, r.ref]));
}
/** The deposit invoices asked on several and not cancelled, oldest first. */
async function depositInvoicesOf(client, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(
    "SELECT quotation_id, deposit_invoice_id, doc_number, amount::float AS amount FROM deposit_invoice WHERE quotation_id = ANY($1::uuid[]) AND cancelled_at IS NULL ORDER BY created_at", [ids]);
  return rows;
}
async function update(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return get(client, id);
  return updateOne(client, "quotation", "quotation_id", id, fields, "*", null, { touch: "updated_at" });
}
/**
 * What one quotation is priced at and costs us, before our VAT: packages/shared
 * `quotation.figuresOf` in SQL. The supplier's VAT on a disbursement is on both
 * sides; what the costing counted and nobody is billed is on the cost's. A line
 * with no cost counts at 0 and is counted.
 */
const FIGURES_JOIN = `
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS line_count,
                COUNT(*) FILTER (WHERE ql.unit_cost IS NULL)::int AS uncosted,
                COALESCE(SUM(${lineAmountSql("ql")}), 0) AS price,
                COALESCE(SUM(${lineCostSql("ql", "q.currency")}), 0) + COALESCE(q.own_cost_total, 0) AS cost
           FROM quotation_line ql WHERE ql.quotation_id = q.quotation_id
       ) f ON TRUE`;

/**
 * Each offer once in any total, at the version last sent: not a revision still
 * being drafted, nor the version a sent revision replaced.
 */
const COUNTS_ONCE = "(q.superseded_at IS NULL AND NOT (q.status = 'DRAFT' AND q.supersedes_id IS NOT NULL))";

/**
 * Where the deposit of an accepted quotation stands, over its deposit invoices
 * that were not cancelled: none was asked for, its client still owes some of it,
 * or all of it came. What came on one is read as the deposit register reads it.
 */
const DEPOSIT_STATE = `(SELECT CASE WHEN COUNT(*) = 0 THEN 'TO_ASK' WHEN bool_or(dep.amount > dep.received) THEN 'WAITING' ELSE 'PAID' END
         FROM (SELECT di.amount, COALESCE((SELECT SUM(adv.amount) FROM advance adv WHERE adv.deposit_invoice_id = di.deposit_invoice_id AND ${standsSql("adv")}), 0) AS received
                 FROM deposit_invoice di WHERE di.quotation_id = q.quotation_id AND di.cancelled_at IS NULL) dep)`;

/** Refused on or after that day, in the company's own time. One from before the day was kept counts at the day it was sent. */
const refusedSince = (day, zone) => `COALESCE(q.answered_at, q.sent_at, q.created_at) >= (${day}::date)::timestamp AT TIME ZONE ${zone}`;

/**
 * What an offer was refused for. Before a quotation had reasons of its own
 * (16740), "Another reason" was the one of any paper: the same answer, so the
 * two are one line, not two that read alike.
 */
const REFUSED_FOR = "CASE q.decline_reason_code WHEN 'DECLINE_OTHER' THEN 'QUOTATION_OTHER' ELSE q.decline_reason_code END";

/** The list's filters, shared by its rows and its totals so the two cannot differ. */
function listFilters(q, params) {
  const wh = [];
  if (q.status) { params.push(q.status); wh.push("q.status = $" + params.length); }
  // The accepted ones, each of which prints as a pro forma (Billing, Pro Formas).
  if (q.pro_forma) wh.push("q.status IN ('ACCEPTED', 'CONVERTED')");
  if (q.deposit_state) { params.push(q.deposit_state); wh.push(`${DEPOSIT_STATE} = $${params.length}`); }
  // One reason of the refusals summary: what it counts is what is listed.
  if (q.reason && q.refused) {
    params.push(q.refused.since, q.refused.timeZone);
    wh.push("q.status = 'REJECTED'", refusedSince(`$${params.length - 1}`, `$${params.length}`));
    if (q.reason === "NONE") wh.push("q.decline_reason_code IS NULL");
    else { params.push(String(q.reason)); wh.push(`${REFUSED_FOR} = $${params.length}`); }
  }
  if (q.client_id) { params.push(q.client_id); wh.push("q.client_id = $" + params.length); }
  if (q.dossier_id) { params.push(q.dossier_id); wh.push("q.dossier_id = $" + params.length); }
  if (q.costing_id) { params.push(q.costing_id); wh.push("q.costing_id = $" + params.length); }
  if (q.quote_request_id) { params.push(q.quote_request_id); wh.push("q.quote_request_id = $" + params.length); }
  if (q.lead_id) { params.push(q.lead_id); wh.push("q.lead_id = $" + params.length); }
  // An old proposal link (§5.6): the quotation 14542 made of it.
  if (q.source_proposal_id) { params.push(q.source_proposal_id); wh.push("q.source_proposal_id = $" + params.length); }
  // Sold, and the work finished: the Control Tower's "Margin on Closed Files".
  if (String(q.closed_file || "") === "1") wh.push(CLOSED_FILE);
  // The Quotations list's search (§3.4): the number, the company, the request's reference or title.
  if (q.q && String(q.q).trim()) {
    params.push(`%${String(q.q).trim().slice(0, 120)}%`);
    const n = "$" + params.length;
    wh.push(`(q.doc_number ILIKE ${n} OR q.title ILIKE ${n} OR qr.public_ref ILIKE ${n} OR qr.title ILIKE ${n}
             OR cm.name ILIKE ${n} OR cm.legal_name ILIKE ${n} OR l.company_name ILIKE ${n})`);
  }
  return wh;
}
const CLOSED_FILE = `(q.status IN ('ACCEPTED', 'CONVERTED')
      AND EXISTS (SELECT 1 FROM dossier_visible d WHERE d.dossier_id = q.dossier_id AND d.status = 'COMPLETED'))`;
const LIST_TABLES = `quotation q
       LEFT JOIN quote_request qr ON qr.quote_request_id = q.quote_request_id
       LEFT JOIN client_master cm ON cm.client_id = q.client_id
       LEFT JOIN lead l ON l.lead_id = q.lead_id`;
const LIST_FROM = `
       FROM ${LIST_TABLES}`;

const ORDER = sortable("quotation", "q", {
  created_at: "q.created_at", viewed_at: "q.viewed_at", valid_until: "q.valid_until", answered_at: "q.answered_at",
});

/** `figures` adds each quotation's price and cost (the caller decides who may see them). */
async function list(client, q = {}, { figures = false } = {}) {
  const { limit, offset } = page(q); const params = [limit, offset];
  const wh = listFilters(q, params);
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  // The request's reference and the client's (or the prospect's) name ride along so the list and
  // the Client 360 can say what each offer answers without a second read.
  // A pro forma carries the day its client accepted; a quotation, the day it was written.
  const opensBy = q.pro_forma ? "q.answered_at DESC NULLS LAST, q.created_at DESC" : "q.created_at DESC";
  const { rows } = await client.query(
    `SELECT q.*, qr.public_ref AS quote_request_ref, qr.title AS quote_request_title,
            COALESCE(cm.name, cm.legal_name, l.company_name) AS client_name, l.company_name AS lead_name,
            ${q.pro_forma ? `${DEPOSIT_STATE} AS deposit_state, ` : ""}${figures ? "f.line_count AS figure_lines, f.price AS figure_price, f.cost AS figure_cost, f.uncosted AS figure_uncosted, " : ""}${ORDER.changed}, ${TOTAL_COL}
       ${LIST_FROM}${figures ? FIGURES_JOIN : ""}
       ${where} ORDER BY ${ORDER.by(q, opensBy)}, q.quotation_id LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows);
}

/** How many pro formas stand at each state of their deposit, under the list's own filters. */
function proFormaCounts(client, q = {}) {
  const params = [];
  const where = listFilters({ ...q, status: undefined, deposit_state: undefined, pro_forma: true }, params);
  return countByStatus(client, { column: DEPOSIT_STATE, from: LIST_TABLES, where, params, statuses: PRO_FORMA_DEPOSITS });
}

/** The list's totals under its filters, one row per currency, the most used first. */
async function figureTotals(client, q = {}) {
  const params = [];
  const wh = [...listFilters(q, params), COUNTS_ONCE, "f.line_count > 0"];
  const { rows } = await client.query(
    `SELECT q.currency, COUNT(*)::int AS quotations, SUM(f.price) AS price, SUM(f.cost) AS cost,
            COUNT(*) FILTER (WHERE f.uncosted > 0)::int AS uncosted
       ${LIST_FROM}${FIGURES_JOIN}
      WHERE ${wh.join(" AND ")}
      GROUP BY q.currency ORDER BY COUNT(*) DESC, q.currency`,
    params,
  );
  return rows;
}

/**
 * Sales & CRM, Margins: every offer since `since`, dated by the day it went out
 * (the day it was started, for a draft), with its figures, its service and who
 * it is for. The service is the file's, else the request's.
 */
async function marginRows(client, { since, timeZone }) {
  const { rows } = await client.query(
    `SELECT q.status, q.currency, to_char(COALESCE(q.sent_at, q.created_at) AT TIME ZONE $2, 'YYYY-MM') AS month,
            COALESCE(cm.client_id, l.lead_id) AS party_id,
            COALESCE(cm.name, cm.legal_name, l.company_name) AS party_name,
            st.service_type_id, st.name_en AS service_en, st.name_fr AS service_fr,
            f.price, f.cost, f.uncosted
       FROM quotation q
       LEFT JOIN lead l ON l.lead_id = q.lead_id
       LEFT JOIN client_master cm ON cm.client_id = COALESCE(q.client_id, l.client_id)
       LEFT JOIN quote_request qr ON qr.quote_request_id = q.quote_request_id
       LEFT JOIN dossier_visible d ON d.dossier_id = q.dossier_id
       LEFT JOIN service_type st ON st.service_type_id = COALESCE(d.service_type_id, qr.service_type_id)${FIGURES_JOIN}
      WHERE COALESCE(q.sent_at, q.created_at) >= ($1::date)::timestamp AT TIME ZONE $2
        AND ${COUNTS_ONCE} AND f.line_count > 0`,
    [since, timeZone],
  );
  return rows;
}

/**
 * The refusals since a day, one row per reason and currency, with the words of
 * the reason. One with no reason recorded has no code. A version refused and
 * then revised counts: the client did say no to it, and why.
 */
async function refusalRows(client, { since, timeZone }) {
  const { rows } = await client.query(
    `SELECT ${REFUSED_FOR} AS reason_code, r.label_en, r.label_fr, q.currency,
            COUNT(*)::int AS quotations, COALESCE(SUM(q.total_ttc), 0) AS total
       FROM quotation q
       LEFT JOIN signature_reason r ON r.reason_code = ${REFUSED_FOR}
      WHERE q.status = 'REJECTED' AND ${refusedSince("$1", "$2")}
      GROUP BY 1, r.label_en, r.label_fr, q.currency`,
    [since, timeZone],
  );
  return rows;
}

/* ── the request this quotation answers (meeting 6, PR 4) ──────────────────── */

/** The request a sales opportunity was converted from, newest first. */
async function quoteRequestForOpportunity(client, opportunityId) {
  if (!opportunityId) return null;
  const { rows } = await client.query(
    "SELECT quote_request_id FROM quote_request WHERE converted_opportunity_id = $1 ORDER BY created_at DESC LIMIT 1",
    [opportunityId],
  );
  return rows[0] ? rows[0].quote_request_id : null;
}

/**
 * What a signing email calls a quotation and who it is from (E2E-25): its
 * number, and the entity on the document. Either may be null on an old row.
 */
async function signingNames(client, id) {
  const { rows } = await client.query(
    `SELECT q.doc_number, COALESCE(ce.trading_name, ce.legal_name) AS company
       FROM quotation q LEFT JOIN corporate_entity ce ON ce.entity_id = q.entity_id
      WHERE q.quotation_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** The client's name, for the quotation's header and the send subject. Null when none. */
async function clientName(client, clientId) {
  if (!clientId) return null;
  const { rows } = await client.query("SELECT COALESCE(name, legal_name) AS name FROM client_master WHERE client_id = $1", [clientId]);
  return rows[0] ? rows[0].name : null;
}

/** What a document prints about a client: its name and its registrations. Null when none. */
async function clientParty(client, clientId) {
  if (!clientId) return null;
  const { rows } = await client.query("SELECT name, niu, rccm FROM client_master WHERE client_id = $1", [clientId]);
  return rows[0] || null;
}

/**
 * The request a costing was priced for through Sales' costing request (15510),
 * when the costing itself does not name it (E2E-03). Null when none.
 */
async function requestOfCosting(client, costingId) {
  if (!costingId) return null;
  const { rows } = await client.query(
    "SELECT quote_request_id FROM costing_request WHERE costing_id = $1 AND status <> 'CANCELLED' ORDER BY created_at DESC LIMIT 1",
    [costingId],
  );
  return rows[0] ? rows[0].quote_request_id : null;
}

async function quoteRequestHead(client, id) {
  if (!id) return null;
  const { rows } = await client.query(
    "SELECT quote_request_id, public_ref, stage, title, lead_id, client_id, entity_id, service_type_id, created_at FROM quote_request WHERE quote_request_id = $1",
    [id],
  );
  return rows[0] || null;
}

/**
 * The language the party writes in, EN or FR: the one the website was read in
 * when they asked, else what their company row records. Null when nobody knows.
 */
async function partyLanguage(client, q) {
  const { rows } = await client.query(
    `SELECT upper(COALESCE(
              (SELECT requester_language FROM quote_request WHERE quote_request_id = $1),
              (SELECT preferred_language FROM lead WHERE lead_id = $2),
              (SELECT preferred_language FROM client_master WHERE client_id = $3))) AS language`,
    [q.quote_request_id || null, q.lead_id || null, q.client_id || null],
  );
  return (rows[0] && rows[0].language) || null;
}

/**
 * The client's requests a quotation could answer — every one still open,
 * newest first, each with whether a quotation already answers it. The pricer
 * picks; `suggested` in the service is the one whose service matches the
 * file's and which nothing answers yet.
 */
async function openQuoteRequests(client, clientId) {
  if (!clientId) return [];
  const { rows } = await client.query(
    `SELECT qr.quote_request_id, qr.public_ref, qr.stage, qr.title, qr.service_type_id, qr.created_at,
            COALESCE(st.name_en, st.name_fr) AS service_name_en, COALESCE(st.name_fr, st.name_en) AS service_name_fr,
            EXISTS (SELECT 1 FROM quotation q WHERE q.quote_request_id = qr.quote_request_id
                     AND q.status IN ('DRAFT','SENT','ACCEPTED','CONVERTED')) AS answered
       FROM quote_request qr
       LEFT JOIN service_type st ON st.service_type_id = qr.service_type_id
      WHERE qr.client_id = $1 AND qr.stage NOT IN ('WON', 'LOST')
      ORDER BY qr.created_at DESC LIMIT 20`,
    [clientId],
  );
  return rows;
}

/** One open request, in `openQuoteRequests`' shape (ENG-04: a prospect's). */
async function openQuoteRequest(client, quoteRequestId) {
  const { rows } = await client.query(
    `SELECT qr.quote_request_id, qr.public_ref, qr.stage, qr.title, qr.service_type_id, qr.created_at,
            COALESCE(st.name_en, st.name_fr) AS service_name_en, COALESCE(st.name_fr, st.name_en) AS service_name_fr,
            EXISTS (SELECT 1 FROM quotation q WHERE q.quote_request_id = qr.quote_request_id
                     AND q.status IN ('DRAFT','SENT','ACCEPTED','CONVERTED')) AS answered
       FROM quote_request qr
       LEFT JOIN service_type st ON st.service_type_id = qr.service_type_id
      WHERE qr.quote_request_id = $1 AND qr.stage NOT IN ('WON', 'LOST')`,
    [quoteRequestId],
  );
  return rows[0] || null;
}

/** The costing it was priced from, and what our people wrote on it (QUO-31): `notes` is ours alone, no paper or public page reads it. */
async function costingHead(client, costingId) {
  if (!costingId) return null;
  const { rows } = await client.query(
    "SELECT costing_id, doc_number, status, NULLIF(btrim(remarks, E' \n\r\t'), '') AS notes FROM costing WHERE costing_id = $1", [costingId],
  );
  return rows[0] || null;
}

/* ── the costing a quotation is made from (G1) ─────────────────────────── */

/**
 * The costing's header with who it is for. Any status comes back, and carries
 * it: whether it is ready to be quoted is the service's question.
 */
async function costingToQuote(client, costingId) {
  const { rows } = await client.query(
    "SELECT costing_id, doc_number, dossier_id, quote_request_id, currency, status, family_order FROM costing WHERE costing_id = $1",
    [costingId],
  );
  const costing = rows[0] || null;
  if (costing && !costing.dossier_id && costing.quote_request_id) {
    // ENG-04: a sheet priced for a request before any file is quoted to the
    // request's company, a prospect included (`lead_id`), and numbered by the
    // request's entity.
    const r = await client.query(
      `SELECT COALESCE(q.client_id, l.client_id) AS client_id, q.lead_id,
              COALESCE(q.entity_id, l.entity_id) AS entity_id, q.service_type_id, q.public_ref
         FROM quote_request q LEFT JOIN lead l ON l.lead_id = q.lead_id
        WHERE q.quote_request_id = $1`,
      [costing.quote_request_id],
    );
    const req = r.rows[0] || {};
    return {
      ...costing,
      client_id: req.client_id || null, lead_id: req.lead_id || null,
      entity_id: req.entity_id || null, service_type_id: req.service_type_id || null,
      dossier_ref: null, request_ref: req.public_ref || null,
    };
  }
  if (!costing || !costing.dossier_id) return costing;
  // The file's client, entity and service ride along for the one-click
  // quotation (meeting 6, G1) — it is addressed to the file's client and
  // numbered by the file's entity, exactly as the costing itself is.
  const d = await client.query(
    "SELECT client_id, entity_id, service_type_id, ref FROM dossier_visible WHERE dossier_id = $1",
    [costing.dossier_id],
  );
  const file = d.rows[0] || {};
  return {
    ...costing,
    client_id: file.client_id || null,
    entity_id: file.entity_id || null,
    service_type_id: file.service_type_id || null,
    dossier_ref: file.ref || null,
  };
}

/**
 * Its lines, with the catalogue's classification beside each (§2.1).
 *
 * `costing_line.is_disbursement` is a copy taken when the line was written and
 * it drifts: a hand-typed line defaults it to false (0320), and nothing re-reads
 * the catalogue afterwards. `dictionary_item.direction` is the source of truth,
 * so it is joined here and `quotation.pricing.classifyLine` decides. A LEFT
 * JOIN: an ad-hoc line has no catalogue item and must still cross.
 */
/**
 * A charge paid for the client that the company has retired since, and now sells
 * as its own service (freight, QUO-03), is read as that service: a quotation is
 * a new paper, and a new paper offers what is offered today. `sold_instead` says
 * which lines, and their VAT is the one the service is sold at.
 */
async function costingLinesToQuote(client, costingId) {
  const { rows } = await client.query(
    `SELECT di.dictionary_item_id, cl.dictionary_item_id AS costing_item_id, cl.qty, cl.unit_cost,
            CASE WHEN now_sold.dictionary_item_id IS NOT NULL AND cl.label IN (was.label_en, was.label_fr)
                 THEN CASE WHEN cl.label = was.label_en THEN di.label_en ELSE di.label_fr END
                 ELSE cl.label END AS label,
            cl.is_disbursement, cl.client_heading, cl.container_type_ref_id,
            cl.upstream_vat_amount,
            now_sold.dictionary_item_id IS NOT NULL AS sold_instead,
            CASE WHEN now_sold.dictionary_item_id IS NOT NULL THEN svat.tax_code_id ELSE cl.tax_code_id END AS tax_code_id,
            CASE WHEN now_sold.dictionary_item_id IS NOT NULL THEN svat.rate_percent ELSE tc.rate_percent END AS tax_rate_percent,
            di.direction   AS dict_direction,
            di.category    AS dict_category,
            di.is_disbursement AS dict_is_disbursement,
            di.is_billable AS dict_is_billable,
            di.label_en    AS item_label_en,
            di.label_fr    AS item_label_fr,
            dr.code        AS container_type_code,
            dr.name_en     AS container_type_en,
            dr.name_fr     AS container_type_fr
       FROM costing_line cl
       LEFT JOIN dictionary_item was ON was.dictionary_item_id = cl.dictionary_item_id
       LEFT JOIN LATERAL (
         SELECT t.dictionary_item_id FROM dictionary_item t
          WHERE NOT was.is_active AND was.direction = 'DISBURSEMENT'
            AND t.sibling_group = was.sibling_group AND t.is_active AND t.direction = 'REVENUE'
            AND NOT EXISTS (SELECT 1 FROM dictionary_item b
                             WHERE b.sibling_group = was.sibling_group AND b.is_active AND b.direction = 'DISBURSEMENT')
          ORDER BY t.code LIMIT 1
       ) now_sold ON true
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = COALESCE(now_sold.dictionary_item_id, was.dictionary_item_id)
       ${saleVatJoin("di")}
       LEFT JOIN tax_code tc ON tc.tax_code_id = cl.tax_code_id
       LEFT JOIN dictionary_ref dr ON dr.ref_id = cl.container_type_ref_id
      WHERE cl.costing_id = $1
      ORDER BY cl.line_no NULLS LAST, cl.costing_line_id`,
    [costingId],
  );
  return rows;
}

/* ── one document (lean revamp, PR 4) ───────────────────────────────────── */

/** A quotation's sections, in the library's order (the service sorts; this reads). */
async function listSections(client, quotationId) {
  const { rows } = await client.query(
    "SELECT section_key, enabled, body_en, body_fr, story_ids FROM quotation_section WHERE quotation_id = $1",
    [quotationId],
  );
  return rows;
}

/** Write one section: insert or replace its on/off, its words and its stories. */
async function upsertSection(client, quotationId, s) {
  await client.query(
    `INSERT INTO quotation_section (quotation_id, section_key, enabled, body_en, body_fr, story_ids)
     VALUES ($1, $2, $3, $4, $5, $6::uuid[])
     ON CONFLICT (quotation_id, section_key) DO UPDATE
       SET enabled = EXCLUDED.enabled, body_en = EXCLUDED.body_en,
           body_fr = EXCLUDED.body_fr, story_ids = EXCLUDED.story_ids`,
    [quotationId, s.section_key, s.enabled !== false, s.body_en ?? null, s.body_fr ?? null, s.story_ids || []],
  );
}

/** The quotation a public token opens, by the token's hash. */
async function byShareHash(client, hash) {
  const { rows } = await client.query("SELECT * FROM quotation WHERE share_token_hash = $1", [hash]);
  return rows[0] || null;
}

async function insertView(client, { quotationId, kind = "VIEW", via = "LINK", agentLabel = null, visitorHash = null }) {
  await client.query(
    "INSERT INTO quotation_view (quotation_id, kind, via, agent_label, visitor_hash) VALUES ($1, $2, $3, $4, $5)",
    [quotationId, kind, via, agentLabel, visitorHash],
  );
}

async function listViews(client, quotationId, limit = 50) {
  const { rows } = await client.query(
    "SELECT opened_at, kind, via, agent_label FROM quotation_view WHERE quotation_id = $1 ORDER BY opened_at DESC LIMIT $2",
    [quotationId, limit],
  );
  return rows;
}

/** The first open of the link stamps viewed_at; returns true only for that first one. */
async function stampFirstView(client, quotationId) {
  const { rowCount } = await client.query(
    "UPDATE quotation SET viewed_at = now() WHERE quotation_id = $1 AND viewed_at IS NULL",
    [quotationId],
  );
  return rowCount > 0;
}

async function stampFirstDownload(client, quotationId) {
  await client.query(
    "UPDATE quotation SET downloaded_at = now() WHERE quotation_id = $1 AND downloaded_at IS NULL",
    [quotationId],
  );
}

/** A draft revision already made from this quotation, if any. */
async function openRevisionOf(client, quotationId) {
  const { rows } = await client.query(
    "SELECT quotation_id FROM quotation WHERE supersedes_id = $1 AND status = 'DRAFT' ORDER BY created_at DESC LIMIT 1",
    [quotationId],
  );
  return rows[0] ? rows[0].quotation_id : null;
}

/** The quotation a new version replaces, by the number its client knows it by. */
async function replacedBy(client, supersedesId) {
  if (!supersedesId) return null;
  const { rows } = await client.query("SELECT quotation_id, doc_number, version FROM quotation WHERE quotation_id = $1", [supersedesId]);
  return rows[0] || null;
}

/** The highest version number in this quotation's chain, walking back through supersedes_id. */
async function chainVersion(client, quotationId) {
  const { rows } = await client.query(
    `WITH RECURSIVE chain AS (
       SELECT quotation_id, supersedes_id, version, 1 AS depth FROM quotation WHERE quotation_id = $1
       UNION ALL
       SELECT q.quotation_id, q.supersedes_id, q.version, c.depth + 1
         FROM quotation q JOIN chain c ON q.quotation_id = c.supersedes_id
        WHERE c.depth < 50
     ) SELECT COALESCE(MAX(version), 1) AS v FROM chain`,
    [quotationId],
  );
  return Number(rows[0] ? rows[0].v : 1);
}

/** Sent offers past their date (the nightly expiry). */
async function sentPastValidity(client, limit = 500) {
  const { rows } = await client.query(
    "SELECT quotation_id FROM quotation WHERE status = 'SENT' AND valid_until IS NOT NULL AND valid_until < (SELECT company_today()) ORDER BY valid_until LIMIT $1",
    [limit],
  );
  return rows.map((r) => r.quotation_id);
}

/** The company row and, through it, who to tell and how to name the company. */
async function leadHead(client, leadId) {
  if (!leadId) return null;
  const { rows } = await client.query(
    `SELECT lead_id, company_name, contact_name, email, phone, client_id, owner_user_id, entity_id, merged_into_lead_id, status
       FROM lead WHERE lead_id = $1`,
    [leadId],
  );
  return rows[0] || null;
}

/** A company row's quotations that name no client yet, whatever their state. */
async function withoutClient(client, leadId) {
  const { rows } = await client.query("SELECT * FROM quotation WHERE lead_id = $1 AND client_id IS NULL ORDER BY created_at", [leadId]);
  return rows;
}

/** The open file a request's quotation was priced on: `{ dossier_id, ref }`, or null. */
async function fileOfRequest(client, { quoteRequestId, quotationId = null }) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref
       FROM quotation q JOIN dossier_visible d ON d.dossier_id = q.dossier_id
      WHERE q.quote_request_id = $1 AND q.status IN ('SENT', 'ACCEPTED', 'CONVERTED')
      ORDER BY (q.quotation_id = $2) DESC NULLS LAST, (q.status <> 'SENT') DESC, q.created_at DESC
      LIMIT 1`,
    [quoteRequestId, quotationId],
  );
  return rows[0] || null;
}

/** The accepted quotations of a request take its file, when they name none. Returns their ids. */
async function attachAccepted(client, { quoteRequestId, dossierId }) {
  const { rows } = await client.query(
    `UPDATE quotation SET dossier_id = $2
      WHERE quote_request_id = $1 AND dossier_id IS NULL AND status IN ('ACCEPTED', 'CONVERTED')
      RETURNING quotation_id`,
    [quoteRequestId, dossierId],
  );
  return rows.map((r) => r.quotation_id);
}

/** The document an acceptance names, while it is there to be read. */
async function proofDocument(client, docId) {
  if (!docId) return null;
  const { rows } = await client.query(
    "SELECT doc_id, doc_type, entity_ref FROM document_vault WHERE doc_id = $1 AND trashed_at IS NULL AND status <> 'ARCHIVED'",
    [docId],
  );
  return rows[0] || null;
}

/** The proof of these quotations joins the documents of their operations file. One filed on another stays there. */
const proofsToFile = (client, quotationIds) =>
  client.query(
    `UPDATE document_vault v SET dossier_id = q.dossier_id
       FROM quotation q
      WHERE q.quotation_id = ANY($1::uuid[]) AND q.acceptance_document_id = v.doc_id
        AND q.dossier_id IS NOT NULL AND v.dossier_id IS NULL`,
    [quotationIds],
  );

/** The client's own company row (one per client since 14512), for a quotation typed for a client. */
async function leadOfClient(client, clientId) {
  if (!clientId) return null;
  const { rows } = await client.query(
    "SELECT lead_id FROM lead WHERE client_id = $1 AND merged_into_lead_id IS NULL ORDER BY created_at LIMIT 1",
    [clientId],
  );
  return rows[0] ? rows[0].lead_id : null;
}

/* ── templates ─────────────────────────────────────────────────────────────── */

async function listTemplates(client, { includeInactive = false } = {}) {
  const { rows } = await client.query(
    `SELECT * FROM quotation_template ${includeInactive ? "" : "WHERE active"} ORDER BY is_default DESC, lower(name)`,
  );
  return rows;
}

const getTemplate = (client, id) => getById(client, "quotation_template", "template_id", id);
const insertTemplate = (client, data) => insertOne(client, "quotation_template", data);
async function updateTemplate(client, id, fields) {
  if (!Object.keys(fields).length) return getTemplate(client, id);
  return updateOne(client, "quotation_template", "template_id", id, fields, "*", null, { touch: "updated_at" });
}
async function clearDefaultTemplate(client, exceptId = null) {
  await client.query("UPDATE quotation_template SET is_default = false WHERE is_default AND template_id IS DISTINCT FROM $1", [exceptId]);
}

/**
 * The template for a request's service: one whose service types include it,
 * else the default (§3.5 "New Quotation picks the template whose service types
 * include the request's, else the default").
 */
async function templateFor(client, serviceTypeId) {
  const { rows } = await client.query(
    `SELECT * FROM quotation_template
      WHERE active AND (($1::uuid IS NOT NULL AND $1::uuid = ANY(service_type_ids)) OR is_default)
      ORDER BY CASE WHEN $1::uuid IS NOT NULL AND $1::uuid = ANY(service_type_ids) THEN 0 ELSE 1 END, created_at
      LIMIT 1`,
    [serviceTypeId || null],
  );
  return rows[0] || null;
}

/** The company of a deal nobody named one for: `mainEntityId`, the one rule
 *  the request, the costing and the file follow too. */
const defaultEntityId = (client) => require("../../master/corporate_entity/corporate_entity.repo").mainEntityId(client);

module.exports = {
  insert, get, insertLine, updateLine, headingRegistry, deleteLines, listLines, linesOfAll, fileRefsOf, depositInvoicesOf, update, list, proFormaCounts, figureTotals, marginRows, refusalRows, signingNames, requestOfCosting, clientName, clientParty, defaultEntityId,
  quoteRequestForOpportunity, quoteRequestHead, partyLanguage, openQuoteRequests, openQuoteRequest, costingHead, costingToQuote, costingLinesToQuote,
  listSections, upsertSection, byShareHash, insertView, listViews, stampFirstView, stampFirstDownload,
  openRevisionOf, replacedBy, chainVersion, sentPastValidity, leadHead, leadOfClient, withoutClient, fileOfRequest, attachAccepted, proofDocument, proofsToFile,
  listTemplates, getTemplate, insertTemplate, updateTemplate, clearDefaultTemplate, templateFor,
};
