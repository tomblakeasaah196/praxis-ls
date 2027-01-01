/**
 * The pro forma of an accepted quotation (BIL-01, D9), whichever way the client
 * said yes: the quotation's own lines and number, printed as a paper to pay on,
 * with the deposit staff ask for (packages/shared rules/deposit-asked.js).
 *
 * It is not a record. The quotation keeps what is asked, and the paper is drawn
 * from it (services/documents/templates/pro-forma-document.js). Nothing is
 * booked and nothing is sent by itself.
 */
"use strict";

const { depositAsked } = require("@praxis/shared");
const repo = require("./quotation.repo");
const events = require("./quotation.events");
const { audit } = require("../../../shared/events/emit");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");

const ACCEPTED = ["ACCEPTED", "CONVERTED"];
const isAccepted = (q) => Boolean(q) && ACCEPTED.includes(q.status);

/** What is asked on a quotation, from what it keeps. `lines`: its own, when the caller has them. */
async function asked(client, q, lines = null, choice = q) {
  return depositAsked.askedOn({
    basis: choice.deposit_basis || null,
    value: choice.deposit_value === null || choice.deposit_value === undefined ? null : Number(choice.deposit_value),
    total: q.total_ttc,
    lines: lines || (await repo.listLines(client, q.quotation_id)),
  }, await decimalsOf(client, q.currency));
}

async function accepted(client, id) {
  const q = await repo.get(client, id);
  if (!q) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  if (!isAccepted(q)) throw new AppError("QUOTATION_NOT_ACCEPTED", "A pro forma is made once the client has accepted the quotation.", 409);
  return q;
}

/** Keep what the pro forma asks for. The same choice again leaves the paper's date as it was. */
async function ask(client, { id, basis, value = null, actor = {} }) {
  const q = await accepted(client, id);
  const choice = { deposit_basis: basis, deposit_value: depositAsked.TYPED.includes(basis) ? value : null };
  const deposit = await asked(client, q, null, choice);
  const no = depositAsked.refusal(deposit);
  if (no) throw new AppError("DEPOSIT_REFUSED", no, 422, { value: [no] });
  // Kept as it is asked: rounded, and in the quotation's own decimals.
  if (basis === "PERCENT") choice.deposit_value = deposit.percent;
  if (basis === "AMOUNT") choice.deposit_value = deposit.amount;
  const before = await asked(client, q);
  if (!q.deposit_asked_at || before.basis !== deposit.basis || before.percent !== deposit.percent || before.amount !== deposit.amount) {
    await repo.update(client, id, { ...choice, deposit_asked_at: new Date() });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.DEPOSIT_ASKED, moduleKey: events.MODULE, entityRef: `quotation:${id}`,
      before: { basis: before.basis, amount: before.amount }, after: { basis: deposit.basis, percent: deposit.percent, amount: deposit.amount },
    });
  }
  return require("./quotation.service").get(client, id);
}

/** What the paper says beside the quotation's own fields. */
async function paper(client, id) {
  const q = await accepted(client, id);
  const { rows } = await client.query("SELECT ref FROM dossier_visible WHERE dossier_id = $1", [q.dossier_id]);
  return {
    date: q.deposit_asked_at || q.answered_at, accepted_on: q.answered_at,
    file_ref: rows[0] ? rows[0].ref : null,
    deposit: await asked(client, q),
  };
}

/**
 * Every accepted quotation, as Billing lists its pro forma: what it asks for, and
 * the deposit invoices already made on it, so nobody asks twice. `status` is
 * where its deposit stands; `figures` counts each, whichever one is shown.
 */
async function listPaged(client, q = {}) {
  const { rows, total } = await repo.list(client, { ...q, status: undefined, deposit_state: q.status, pro_forma: true });
  const figures = await repo.proFormaCounts(client, q);
  const ids = rows.map((r) => r.quotation_id);
  const [lines, deposits] = [await repo.linesOfAll(client, ids), await repo.depositInvoicesOf(client, ids)];
  const files = await repo.fileRefsOf(client, rows.map((r) => r.dossier_id));
  const out = [];
  for (const r of rows) {
    const mine = (list) => list.filter((x) => x.quotation_id === r.quotation_id);
    out.push({
      quotation_id: r.quotation_id, doc_number: r.doc_number, client_id: r.client_id, client_name: r.client_name,
      dossier_id: r.dossier_id, dossier_ref: files[r.dossier_id] || null, entity_id: r.entity_id,
      currency: r.currency, total_ttc: Number(r.total_ttc), answered_at: r.answered_at, changed_at: r.changed_at,
      deposit_asked: await asked(client, r, mine(lines)), deposit_state: r.deposit_state,
      deposit_invoices: mine(deposits).map(({ deposit_invoice_id, doc_number, amount }) => ({ deposit_invoice_id, doc_number, amount })),
    });
  }
  return { rows: out, total, figures };
}

module.exports = { isAccepted, asked, ask, paper, listPaged };
