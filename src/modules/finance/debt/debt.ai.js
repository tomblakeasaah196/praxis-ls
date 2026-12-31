"use strict";
const service = require("./debt.service");
const validator = require("./debt.validator");
const { asks, idFrom, day, amount, flag, notSaid } = require("../../../services/ai/read-facts");

/**
 * Loans and bank credits (MOD-53). The AI reads them, records one and asks for
 * a repayment: both only go for approval. Approving, saying that money came in
 * and confirming what the bank took are a person's act on the screen.
 */
const VIEW = { module: "MOD-53", action: "view" };

/** What repaying a loan would come to. The page asks how much of it first, and so does this. */
function repayment(client, p) {
  if (!p.line_id && !p.everything && !p.amount) {
    throw notSaid(["line_id, everything or amount"]);
  }
  return service.proposal(client, { id: p.debt_id, lineId: p.line_id || null, everything: Boolean(p.everything), amount: p.amount ?? null, on: p.on || null });
}

module.exports = {
  entity: "debt_engagement",
  module_key: "MOD-53",
  screens: [],
  reads: [
    { key: "list_debt", service: (c, p) => service.list(c, p || {}), permission: VIEW, describe: "Loans and bank credits, borrowed and lent. Filters: view (open, to-approve, running, closed, all), status (PENDING, APPROVED, ACTIVE, SETTLED, REJECTED, CANCELLED), direction (BORROWED, LENT), facility (TERM_LOAN, BRIDGE_LOAN, SPOT_LOAN, CUSTOMS_ADVANCE, INVOICE_ADVANCE, CREDIT_LINE, OVERDRAFT, DISCOUNT, LEASE, GUARANTEE, OTHER_CREDIT, PRIVATE_LOAN), dossier_id (the loans an operations file used), party_id, q (number, name, the bank's reference). Each row has who lends or borrows, the amount, what is still owed (owed: principal, interest, total) and the next payment." },
    { key: "get_debt", service: (c, p) => service.get(c, p.debt_id || p.id || p), permission: VIEW, describe: "One loan by debt_id: its terms, its fees, its repayment table (schedule: each line PAID, ASKED, LATE or DUE), what is owed, what was paid and what waits (repayments, requests, fees_due, changes: a penalty or a new rate that a second person must approve), the parts it left in when we granted it in several (parts), what it truly costs a year (figures), what each file that used it has carried, who is reminded and when." },
    { key: "financing_summary", service: (c) => service.summary(c), permission: VIEW, describe: "Financing's figures in the base currency: we_owe (what is left on the loans we took), owed_to_us (what is left on the loans we granted), guaranteed (what banks guarantee for us), awaiting_approval (loans and loan payments waiting for a yes: count, amount), next_payment (the earliest one we owe) and next_receipt (the earliest one owed to us)." },
    { key: "list_loan_payments_due", service: (c, p) => service.agenda(c, { days: Math.min(366, Math.max(1, Number((p || {}).days) || 30)) }), permission: VIEW, describe: "Every loan payment and fee due in the next days (days, 30 unless said), late ones included, ours to pay and owed to us: rows (due_on, amount, currency, late, party_name, doc_number, whether a payment request asks for it), the totals in the base currency (to_pay, late, to_receive, late_to_us) and short: our accounts that do not hold enough for what they have to pay." },
    { key: "get_loan_repayment_proposal", service: repayment, schema: asks({ debt_id: idFrom("list_debt"), line_id: idFrom("get_debt").optional(), everything: flag("Repay all that is left of it").optional(), amount: amount("A part of it, in the loan's currency").optional(), on: day("The day it would be paid, today when left out").optional() }), permission: VIEW, describe: "What repaying a loan we took would come to, before asking for it: debt_id, and line_id (one payment of its table), everything (true, with on for the day) or amount. Answers principal, interest, penalty (what paying late costs), fees, total and whether it ends the loan." },
    { key: "list_debt_choices", service: (c) => service.choices(c), permission: VIEW, describe: "What recording a loan needs: our accounts that hold money, the credit lines that run with what is left to draw, who lends or borrows, and the people who can be reminded." },
  ],
  writes: [
    { key: "create_debt", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.create, permission: { module: "MOD-53", action: "create" }, confirm: true, describe: "Record a loan or a bank credit, which sends it for approval; no money moves. Needs entity_id, facility, party_id (or party: kind and name), principal, interest_method and interest_rate with rate_period (MONTH or YEAR), started_on, due_on, plan, and remind (user_ids and reminders: at least one person and one reminder; 7, 3 and 1 days before each payment unless the person says otherwise)." },
    { key: "ask_loan_repayment", service: (c, { debt_id: id, ...data }, actor) => service.ask(c, { id, data, actor }), schema: validator.schemas.aiRepay, permission: { module: "MOD-53", action: "edit" }, confirm: true, describe: "Ask for the repayment of a loan we took, by debt_id: line_id for one payment of its table, everything (true) for all that is left, or amount. It raises a payment request that waits for approval; nothing is paid. A payment that is late is asked for with its penalty, by the rate agreed; penalty gives the lender's own figure instead. The interest owed is paid first, then the principal. Read get_loan_repayment_proposal first and say the figures." },
  ],
};
