/**
 * What one loan has to be paid by a day (BIL-11): the payments of its table,
 * the fees paid on their own, and a loan without a table on its last day. A
 * late one is still due, asked for or not: it is owed until it is paid.
 */
"use strict";

const { loan: rules, financing } = require("@praxis/shared");
const repo = require("./debt.repo");
const tables = require("./debt.table");
const requests = require("./debt.request");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;

/** What one running loan has to be paid by a day: [{ kind, no, due_on, amount, late, status, cash_request_id, request_number }]. */
async function ofLoan(client, loan, { by, today }) {
  const id = loan.debt_engagement_id;
  const out = [];
  if (financing.isMoney(loan)) {
    const lines = tables.standing(await repo.lines(client, id), { loan, today });
    for (const l of lines) {
      if (l.status === "PAID" || l.due_on > by || !(l.to_pay > 0)) continue;
      out.push({ kind: "PAYMENT", no: l.no, due_on: l.due_on, amount: l.to_pay, late: l.late, status: l.status, cash_request_id: l.status === "ASKED" ? l.cash_request_id : null, request_number: l.status === "ASKED" ? l.request_number : null });
    }
    const end = rules.dayOf(loan.due_on);
    const owed = clean(Number(loan.principal) - Number(loan.principal_paid) + Math.max(0, Number(loan.interest_charged) - Number(loan.interest_paid)));
    if (!lines.length && end && end <= by && owed > 0) {
      out.push({ kind: "WHOLE", no: null, due_on: end, amount: owed, late: end < today, status: end < today ? "LATE" : "DUE", cash_request_id: null, request_number: null });
    }
  }
  if (loan.direction !== "LENT") {
    const fees = await requests.feesDue(client, loan, { today, to: by, decimals: await decimalsOf(client, loan.currency) });
    for (const f of fees) {
      if (f.status === "PAID" || f.due_on > by || !(f.amount > 0)) continue;
      out.push({ kind: "FEE", no: null, fee_kind: f.kind, fee_label: f.label, due_on: f.due_on, amount: f.amount, late: f.due_on < today, status: f.status, cash_request_id: f.cash_request_id, request_number: f.request_number });
    }
  }
  return out;
}

/** Its total, in the loan's own currency. */
const owedBy = async (client, loan, { by, today }) => clean((await ofLoan(client, loan, { by, today })).reduce((a, d) => a + d.amount, 0));

module.exports = { ofLoan, owedBy };
