/**
 * What can ask for money, and what paying it means for the record that asked
 * (TRX-30, TRX-33). The payment request is the only exit for money
 * (BUILD_CONVENTIONS §1.1), so every screen that used to pay on its own now
 * raises a request through `cash_request.service.requestPayment`, and this
 * registry is how that service learns, per source kind:
 *
 *   module, action  the grant that lets a person ask from that source's screen
 *                   (the request itself is then approved like any other)
 *   describe        what the source owes, who is paid, and the request lines,
 *                   each with the account a direct payment settles (§2.2)
 *   beforeBooks     a payment dated before the company's books start is
 *                   recorded without an entry (PAY-08): its amounts belong to
 *                   the opening balances, the rule the payroll itself follows
 *   settles         the account of the party it pays, read again when the money
 *                   moves: the one its own posting used (E2E-77). A request
 *                   raised before that party had its own account carries the
 *                   general one, which takes no entry any more
 *   booked          for a debt in another currency: what the books hold of it,
 *                   in that currency and in francs, and what is paid already.
 *                   Paying it closes that account at those francs (E2E-95)
 *   sharedWith      the record it shares its money with, held in its place while
 *                   it is asked for: a bill and its order (INV-59), the
 *                   returns of one tax and one period
 *   beforeAsked     what the source settles on its own first: a bill takes the
 *                   money already paid on its purchase order (BIL-08)
 *   assertPaidOnce  refuses while another record asks for this same money, or
 *                   paid it: a tax return and the one for every company. Read
 *                   too when a refused request is opened again
 *   beforePaid      what the source must write in the books before the payment
 *                   does: a loan's interest up to that day. Its answer reaches
 *                   onPaid as `prepared`
 *   onReleased      a request was refused, or closed before it was all paid:
 *                   what it kept aside is free again (a client's deposit)
 *   onReversed      the entry of one of its payments was reversed, in Treasury
 *                   or in Journals: the money came back, so it can be asked for
 *                   again (a client's refund). A source without one still counts
 *                   that payment
 *   onPaid          what disbursing an instalment does to the source: a
 *                   supplier invoice gains its payment row and becomes PAID, a
 *                   payroll run becomes DISBURSED, a loan records its repayment,
 *                   a tax return becomes PAID. NEVER a posting of the money:
 *                   the request already posted it, and the source only records
 *                   the fact. (An order hands its advance to its bills.)
 *
 * Accounts come from ('finance','accounts') through `accountFor`, with the
 * seeded chart's leaves as fallbacks, so a tenant that numbers its chart
 * differently says so in settings.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { decimalsOf, decimalsSettling } = require("../../../shared/finance/currency-decimals");
const fx = require("../../../shared/finance/foreign-currency");
const { accountFor } = require("../../../shared/config/finance-accounts");
const partyAccounting = require("../../master/party-accounting.service");
const { netPayable } = require("../../procurement/supplier_invoice/supplier_invoice.rules");
const { PAYABLE } = require("../../procurement/purchase_order/purchase_order.rules");
const orderMoney = require("../../procurement/order-money");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { moneyText } = require("../../../shared/text/figures");

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const one = async (client, sql, params) => (await client.query(sql, params)).rows[0] || null;

/** A role in ('finance','accounts'), else the seeded leaf. */
async function account(client, role, fallback) {
  try {
    return await accountFor(client, role);
  } catch (err) {
    // @silent:expected — NO_ACCOUNT means the tenant never configured this role;
    // the seeded leaf below is the documented default (finance-accounts.js).
    if (err && err.code === "NO_ACCOUNT") return fallback;
    throw err;
  }
}

/** Which liability a tax return settles (KB §15 to §17). */
const TAX_ROLE = {
  TVA: ["tax_vat", "4441"],
  IS: ["tax_profit", "441"],
  MIN_TAX: ["tax_profit", "441"],
  WHT: ["tax_withheld", "4474"],
  CNPS: ["tax_social", "4313"],
  DIPE: ["tax_social", "4313"],
  PATENTE: ["tax_other", "641"],
  DSF: ["tax_other", "641"],
};

/**
 * The withheld-tax return pays each account what that account holds: the tax on
 * salaries sits on 4471 and the tax kept back from suppliers on 4474, and one
 * of them paid for both would close neither. Null when the return kept no split
 * (computed before it had one) or the split is not what is due.
 */
async function withheldLines(client, d, due) {
  const parts = (d.computed_dataset && d.computed_dataset.by_account) || [];
  let left = due;
  const taken = [];
  for (const p of parts) {
    const amount = round2(Math.min(left, Number(p.amount)));
    if (!(amount > 0)) continue;
    taken.push({ settle_account: p.account_code, amount });
    left = round2(left - amount);
  }
  if (!taken.length || left > 0.005) return null;
  const { rows } = await client.query("SELECT code, COALESCE(NULLIF(label_en, ''), label_fr) AS label FROM chart_of_accounts WHERE code = ANY($1)", [taken.map((t) => t.settle_account)]);
  const nameOf = new Map(rows.map((r) => [r.code, r.label]));
  return taken.map((t) => ({ ...t, label: `${d.kind} ${d.period_code}: ${nameOf.get(t.settle_account) || t.settle_account}` }));
}

/* ── Supplier invoice (Payables, MOD-61) ───────────────────────────────────── */
const SUPPLIER_INVOICE = {
  module: "MOD-61",
  action: "edit",
  label: "Supplier invoice",
  async describe(client, id) {
    const si = await one(client,
      `SELECT si.*, COALESCE(s.trading_name, s.name, s.legal_name) AS supplier_name
         FROM supplier_invoice si LEFT JOIN supplier_master s ON s.supplier_id = si.supplier_id
        WHERE si.supplier_invoice_id = $1`, [id]);
    if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
    if (!["POSTED_LOCKED", "PAID"].includes(si.status)) {
      throw new AppError("BAD_STATE", "Post the supplier invoice before asking for its payment", 422);
    }
    // Paid before payment requests existed: the old /pay wrote these, and they
    // are not counted by any request.
    const legacy = await one(client,
      `SELECT COALESCE(SUM(p.amount), 0) AS paid FROM supplier_invoice_payment p
         LEFT JOIN journal_entry je ON je.entry_id = p.entry_id
        WHERE p.supplier_invoice_id = $1 AND COALESCE(je.source_doc_ref, '') NOT LIKE 'cash_request:%'`, [id]);
    const ref = si.doc_number || si.supplier_ref || String(id).slice(0, 8);
    return {
      entity_id: si.entity_id,
      dossier_id: si.dossier_id || null,
      currency: si.currency || "XAF",
      beneficiary: si.supplier_name || null,
      label: "Supplier invoice " + ref,
      // Less the tax withheld, which is paid to the tax authority instead.
      total: netPayable(si),
      paid_outside: round2(legacy.paid),
      asked_elsewhere: await orderMoney.comingFromOrder(client, { poId: si.po_id, supplierInvoiceId: id }),
      lines: [{ label: "Supplier invoice " + ref, settle_account: await partyAccounting.accountOnEntry(client, { kind: "supplier", entryId: si.entry_id }) }],
    };
  },
  async sharedWith(client, id) {
    const si = await one(client, "SELECT po_id FROM supplier_invoice WHERE supplier_invoice_id = $1", [id]);
    return si && si.po_id ? { kind: "PURCHASE_ORDER", id: si.po_id } : null;
  },
  async beforeAsked(client, { sourceId, actor }) {
    const si = await one(client, "SELECT po_id FROM supplier_invoice WHERE supplier_invoice_id = $1", [sourceId]);
    if (si && si.po_id) await require("../../procurement/supplier_invoice/supplier_invoice.service").takeOrderPayments(client, { poId: si.po_id, actor });
  },
  async settles(client, id) {
    const si = await one(client, "SELECT supplier_id, entry_id FROM supplier_invoice WHERE supplier_invoice_id = $1", [id]);
    return si ? partyAccounting.settlingAccount(client, { kind: "supplier", partyId: si.supplier_id, entryId: si.entry_id }) : null;
  },
  async booked(client, id) {
    const si = await one(client, "SELECT entry_id FROM supplier_invoice WHERE supplier_invoice_id = $1", [id]);
    const on = si && await fx.bookedOn(client, {
      entryId: si.entry_id, accountCode: await partyAccounting.accountOnEntry(client, { kind: "supplier", entryId: si.entry_id }),
    });
    if (!on) return null;
    const { paid } = await one(client, "SELECT COALESCE(SUM(amount), 0) AS paid FROM supplier_invoice_payment WHERE supplier_invoice_id = $1", [id]);
    return { ...on, paid: Number(paid), account_code: await SUPPLIER_INVOICE.settles(client, id) };
  },
  async onPaid(client, { sourceId, amount, paidOn, entry, treasuryAccountId, cr, actor }) {
    const supplierInvoice = require("../../procurement/supplier_invoice/supplier_invoice.service");
    await supplierInvoice.recordPayment(client, {
      supplierInvoiceId: sourceId, amount, paidOn, entryId: entry.entry_id, treasuryAccountId,
      note: "Payment request " + (cr.doc_number || cr.cash_request_id), actor,
    });
  },
};

/* ── Purchase order (Procurement, MOD-60) ───────────────────────────────────── */
const PURCHASE_ORDER = {
  module: "MOD-60",
  action: "edit",
  label: "Purchase order",
  /**
   * An order is paid before its bill: an advance to the supplier (4091, KB §B.9),
   * which the bill takes off what it owes. So once its bills come to the whole
   * order, their own payment is what is asked.
   */
  async describe(client, id) {
    const po = await one(client,
      `SELECT po.*, COALESCE(po.supplier_name, s.trading_name, s.name, s.legal_name) AS payee, s.coa_advance_account
         FROM purchase_order po LEFT JOIN supplier_master s ON s.supplier_id = po.supplier_id
        WHERE po.po_id = $1`, [id]);
    if (!po) throw new AppError("NOT_FOUND", "Purchase order not found", 404);
    if (po.status === "CLOSED") throw new AppError("BAD_STATE", "This purchase order is closed, so nothing more is paid on it", 422);
    if (![...PAYABLE, "PAID"].includes(po.status)) {
      throw new AppError("BAD_STATE", "Approve the purchase order before asking for its payment", 422);
    }
    const money = (await orderMoney.moneyOf(client, [id])).get(id);
    if (!(money.total > 0)) throw new AppError("BAD_AMOUNT", "This purchase order has no amount to pay", 422);
    if (money.bills_to_ask > 0 && !(money.to_request > 0)) {
      throw new AppError("ORDER_BILLED", "The supplier's invoice is already in the books for this purchase order. Ask for the payment of that invoice", 409);
    }
    const label = "Purchase order " + (po.doc_number || String(id).slice(0, 8));
    return {
      entity_id: po.entity_id,
      dossier_id: po.dossier_id || null,
      currency: po.currency || "XAF",
      beneficiary: po.payee || null,
      label,
      total: money.total,
      // Recorded on the order before payment requests: it still counts.
      paid_outside: money.unbooked,
      asked_elsewhere: money.billed_apart,
      // Theirs, or the general one until it is paid (`settles`).
      lines: [{ label, settle_account: po.coa_advance_account || partyAccounting.PARTY.supplier.mirrors.ADVANCE }],
    };
  },
  async settles(client, id) {
    const po = await one(client, "SELECT supplier_id FROM purchase_order WHERE po_id = $1", [id]);
    return po ? partyAccounting.advanceAccount(client, { kind: "supplier", partyId: po.supplier_id }) : null;
  },
  async onPaid(client, { sourceId, amount, paidOn, entry, treasuryAccountId, cr, actor }) {
    const purchaseOrder = require("../../procurement/purchase_order/purchase_order.service");
    await purchaseOrder.recordPayment(client, {
      poId: sourceId, amount, paidOn, entryId: entry.entry_id, treasuryAccountId,
      note: "Payment request " + (cr.doc_number || cr.cash_request_id), actor,
    });
  },
};

/* ── Payroll run (MOD-17) ───────────────────────────────────────────────────── */
const PAYROLL = {
  module: "MOD-17",
  action: "approve",
  label: "Payroll",
  beforeBooks: true,
  async describe(client, id) {
    const run = await one(client, "SELECT * FROM payroll_run WHERE payroll_run_id = $1", [id]);
    if (!run) throw new AppError("NOT_FOUND", "Payroll run not found", 404);
    if (!["VALIDATED", "DISBURSED"].includes(run.status)) {
      throw new AppError("BAD_STATE", "Validate the payroll before asking for its payment", 422);
    }
    // What 422 holds for this run, one line for the net pay and one for each
    // other beneficiary (PAY-10): the same figures the posting credited.
    const posting = require("../../hr/payroll/payroll.posting");
    const { rows: items } = await client.query(
      "SELECT i.*, e.full_name AS employee_name FROM payroll_run_item i LEFT JOIN staff_seen e ON e.employee_id = i.employee_id WHERE i.payroll_run_id = $1", [id]);
    const month = posting.monthLabel(run.period_code);
    const parts = posting.payables(items);
    const payable = round2(parts.reduce((s, l) => s + l.amount, 0));
    const settle = await account(client, "payroll_payable", "422");
    return {
      entity_id: run.entity_id,
      currency: "XAF",
      beneficiary: "Staff, " + month,
      label: "Payroll " + month,
      total: payable,
      paid_outside: run.status === "DISBURSED" ? payable : 0,
      lines: parts.map((l) => ({ label: `${l.label}, ${month}`, amount: l.amount, settle_account: settle })),
    };
  },
  async onPaid(client, { sourceId, fullyPaid, actor }) {
    if (!fullyPaid) return;
    const payroll = require("../../hr/payroll/payroll.service");
    await payroll.markPaid(client, { id: sourceId, actor });
  },
};

/* ── Salary advance (MOD-17) ────────────────────────────────────────────────── */
const SALARY_ADVANCE = {
  module: "MOD-17",
  action: "approve",
  label: "Salary advance",
  beforeBooks: true,
  async describe(client, id) {
    const a = await one(client,
      `SELECT a.*, e.full_name, e.entity_id AS employer_id FROM salary_advance a LEFT JOIN staff_seen e ON e.employee_id = a.employee_id
        WHERE a.salary_advance_id = $1`, [id]);
    if (!a) throw new AppError("NOT_FOUND", "Salary advance not found", 404);
    // Only the kinds that hand money over. Damage, overpayment and "other" are
    // deductions of money already owed: nothing is paid out for them.
    if (!["ADVANCE", "ACOMPTE", "LOAN"].includes(a.kind || "ADVANCE")) {
      throw new AppError("NOTHING_TO_PAY", "This deduction recovers money already owed. Nothing is paid out for it", 422);
    }
    if (!["ACTIVE", "SUSPENDED"].includes(a.status)) {
      throw new AppError("BAD_STATE", "Only an active advance can be paid out", 422);
    }
    return {
      // Without a company the request got no number and no books to post in.
      entity_id: a.entity_id || a.employer_id,
      currency: "XAF",
      beneficiary: a.full_name || null,
      label: "Salary advance " + (a.full_name || ""),
      total: round2(a.amount),
      // Handed over without a request (PAY-06): asking for it would pay it twice.
      paid_outside: a.paid_outside ? round2(a.amount) : 0,
      lines: [{ label: "Salary advance " + (a.full_name || ""), settle_account: await account(client, "staff_advance", "4211") }],
    };
  },
  async onPaid() {},
};

/* ── Loan instalment (Financing, MOD-53) ────────────────────────────────────── */
const LOAN_REPAYMENT = {
  module: "MOD-53",
  action: "edit",
  label: "Loan repayment",
  // Each instalment is its own request: "paid in full" is that request's own
  // amount, never the whole loan.
  perRequest: true,
  /**
   * `part` says what of the loan is asked: an instalment, an amount, or all of
   * it (debt.request). Its interest is owed on the lender's own account, month
   * after month, so that is what paying it settles, like the principal.
   */
  async describe(client, id, { amount = null, principalPart = 0, interestPart = 0, asked = null, part = null } = {}) {
    const eng = await one(client, "SELECT * FROM debt_engagement WHERE debt_engagement_id = $1", [id]);
    if (!eng) throw new AppError("NOT_FOUND", "Loan not found", 404);
    if (eng.direction === "LENT") throw new AppError("BAD_STATE", "A loan we granted is repaid to us, so it asks for no payment", 422);
    if (eng.status !== "ACTIVE") throw new AppError("NOT_ACTIVE", "Only an active loan can be repaid", 422);
    const typed = round2(Number(amount || 0) || Number(principalPart || 0) + Number(interestPart || 0));
    if (!part && !(typed > 0)) throw new AppError("BAD_AMOUNT", "Enter the amount to repay", 422);
    const of = eng.drawdown_entry_id
      ? await loanRequests().repaymentLines(client, eng, part || { amount: typed })
      : await asTyped(client, eng, { principalPart, interestPart, asked });
    return {
      entity_id: eng.entity_id,
      dossier_id: eng.dossier_id || null,
      currency: eng.currency || "XAF",
      beneficiary: eng.lender_name || eng.lender_kind,
      label: of.label,
      // An instalment is its own request: the loan is not a single debt to
      // "request in full", so the amount is exactly what was asked.
      total: of.total,
      paid_outside: 0,
      per_request: true,
      lines: of.lines,
    };
  },
  async booked(client, id) {
    const loans = require("../../finance/debt/debt.repo");
    return require("../../finance/debt/debt.repayment").held(client, await loans.get(client, id));
  },
  async beforePaid(client, { sourceId, shares, paidOn, cr, actor }) {
    return loanRequests().beforePaid(client, { id: sourceId, cashRequestId: cr.cash_request_id, amount: toLender(shares), on: paidOn, actor });
  },
  async onPaid(client, { sourceId, shares, paidOn, entry, cr, treasuryAccountId, prepared, actor }) {
    const part = (label) => round2(shares.filter((s) => s.line.label === label).reduce((a, s) => a + s.amount, 0));
    await loanRequests().repaid(client, {
      id: sourceId, plan: prepared, principal: part("Principal"), interest: part("Interest"), fees: part("Fees"),
      on: paidOn, entryId: entry.entry_id, cashRequestId: cr.cash_request_id, treasuryAccountId, actor,
    });
  },
  onReleased: (client, { cr }) => loanRequests().released(client, { cashRequestId: cr.cash_request_id }),
};

const loanRequests = () => require("../../finance/debt/debt.request");
/** What of a payment goes to the lender: all but the fees. */
const toLender = (shares) => round2(shares.filter((s) => s.line.label !== "Fees").reduce((a, s) => a + s.amount, 0));

/** A loan whose money is not in the books: its two parts as they were typed, the interest a cost of that day. */
async function asTyped(client, eng, { principalPart, interestPart, asked }) {
  const repaid = await one(client, "SELECT COALESCE(SUM(principal_part), 0) AS p FROM debt_repayment WHERE debt_engagement_id = $1 AND status = 'POSTED'", [eng.debt_engagement_id]);
  // Principal already asked for but not yet repaid: a request's Principal line.
  const pending = asked ? round2(asked.principal_pending || 0) : 0;
  const left = round2(Number(eng.principal) - Number(repaid.p) - pending);
  const principal = round(principalPart, await decimalsSettling(client, eng.currency, left));
  const interest = round(interestPart, await decimalsOf(client, eng.currency));
  if (principal > left + 0.005) {
    throw new AppError(
      "OVER_PRINCIPAL",
      left > 0 ? `Only ${moneyText(left, eng.currency)} of the principal is left to repay` : "All of the principal is already repaid, or already asked for",
      422,
      { principal_left: Math.max(0, left) },
    );
  }
  const lines = [];
  if (principal > 0) lines.push({ label: "Principal", budget_amount: principal, settle_account: eng.coa_code || await account(client, "loan", "162") });
  if (interest > 0) lines.push({ label: "Interest", budget_amount: interest, settle_account: await account(client, "loan_interest", "671") });
  return { total: round2(principal + interest), lines, label: "Loan repayment " + (eng.lender_name || eng.lender_kind) };
}

/* ── A loan we grant (Financing, MOD-53): its money leaves here ──────────────── */
const LOAN_ADVANCE = {
  module: "MOD-53",
  action: "edit",
  label: "Loan granted",
  async describe(client, id) {
    const debt = require("../../finance/debt/debt.service");
    const loan = await one(client, "SELECT * FROM debt_engagement WHERE debt_engagement_id = $1", [id]);
    if (!loan) throw new AppError("NOT_FOUND", "Loan not found", 404);
    if (loan.direction !== "LENT" || !["APPROVED", "ACTIVE"].includes(loan.status)) {
      throw new AppError("BAD_STATE", "Approve the loan before asking for its payment", 422);
    }
    const name = [loan.doc_number, loan.lender_name].filter(Boolean).join(" ");
    return {
      entity_id: loan.entity_id, dossier_id: null, currency: loan.currency, beneficiary: loan.lender_name,
      label: "Loan granted " + name,
      // Less the fee we keep back, which the borrower owes and never receives.
      total: await debt.toPayOut(client, loan),
      paid_outside: 0,
      lines: [{ label: "Loan granted " + name, settle_account: loan.coa_code }],
    };
  },
  async onPaid(client, { sourceId, paidOn, entry, treasuryAccountId, actor }) {
    await require("../../finance/debt/debt.service").paidOut(client, { id: sourceId, paidOn, entry, treasuryAccountId, actor });
  },
  onReleased: (client, { sourceId, actor }) => require("../../finance/debt/debt.service").payoutClosed(client, { id: sourceId, actor }),
};

/* ── A fee of a loan, paid apart from it (Financing, MOD-53) ─────────────────── */
const LOAN_FEE = {
  module: "MOD-53",
  action: "edit",
  label: "Loan fee",
  perRequest: true,
  async describe(client, id, { part = null } = {}) {
    const loan = await one(client, "SELECT * FROM debt_engagement WHERE debt_engagement_id = $1", [id]);
    if (!loan) throw new AppError("NOT_FOUND", "Loan not found", 404);
    if (!part) throw new AppError("BAD_STATE", "Ask for a fee from the loan's own page", 422);
    const of = await loanRequests().feeLine(client, loan, part);
    return { entity_id: loan.entity_id, dossier_id: null, currency: loan.currency, beneficiary: loan.lender_name, label: of.label, total: of.total, paid_outside: 0, per_request: true, lines: of.lines };
  },
  async onPaid(client, { sourceId, paidOn, entry, cr, fullyPaid, actor }) {
    if (fullyPaid) await loanRequests().feePaid(client, { id: sourceId, cashRequestId: cr.cash_request_id, on: paidOn, entryId: entry.entry_id, actor });
  },
};

/* ── Tax return (Tax Center, MOD-07) ────────────────────────────────────────── */
const TAX = {
  module: "MOD-07",
  action: "edit",
  label: "Tax",
  sharedWith: (client, id) => require("../../finance/tax_declaration/tax_declaration.service").paymentHeldWith(client, id),
  assertPaidOnce: (client, id) => require("../../finance/tax_declaration/tax_declaration.service").assertPaidOnce(client, id),
  async describe(client, id, { amount = null } = {}) {
    const d = await one(client, "SELECT * FROM tax_declaration WHERE tax_declaration_id = $1", [id]);
    if (!d) throw new AppError("NOT_FOUND", "Tax declaration not found", 404);
    if (!["APPROVED", "FILED", "PAID"].includes(d.status)) {
      throw new AppError("BAD_STATE", "Approve or file the declaration before asking for its payment", 422);
    }
    const due = d.amount_due === null || d.amount_due === undefined ? round(amount, await decimalsOf(client, "XAF")) : round2(d.amount_due);
    if (!(due > 0)) throw new AppError("NOTHING_DUE", "This declaration has no amount due. Enter the amount to pay", 422);
    const [role, fallback] = TAX_ROLE[d.kind] || ["tax_other", "641"];
    const split = d.kind === "WHT" ? await withheldLines(client, d, due) : null;
    return {
      entity_id: d.entity_id,
      currency: "XAF",
      beneficiary: d.kind === "CNPS" || d.kind === "DIPE" ? "CNPS" : "Tax authority",
      label: d.kind + " " + d.period_code,
      total: due,
      paid_outside: d.status === "PAID" ? due : 0,
      lines: split || [{ label: d.kind + " " + d.period_code, settle_account: await account(client, role, fallback) }],
    };
  },
  async onPaid(client, { sourceId, fullyPaid, paidOn, actor }) {
    if (!fullyPaid) return;
    const before = await one(client, "SELECT * FROM tax_declaration WHERE tax_declaration_id = $1", [sourceId]);
    const { rows: [row] } = await client.query(
      "UPDATE tax_declaration SET status = 'PAID', paid_on = $2, updated_at = now() WHERE tax_declaration_id = $1 RETURNING *",
      [sourceId, paidOn],
    );
    await audit(client, { actorUserId: actor.user_id || null, action: "tax_declaration.paid", moduleKey: "MOD-07", entityRef: "tax_declaration:" + sourceId, before, after: row });
  },
};

/* ── A client's deposit given back (Billing, MOD-50, INV-29) ─────────────────── */
const DEPOSIT_REFUND = {
  module: "MOD-50",
  action: "edit",
  label: "Deposit refund",
  chainOf: "CLIENT_REFUND",
  async describe(client, id) {
    const deposit = await depositMoves().refundable(client, id);
    const label = "Refund of deposit " + (deposit.number || "");
    return {
      entity_id: deposit.entity_id,
      currency: "XAF",
      beneficiary: deposit.client_name || null,
      label,
      // Less what invoices used: that part is theirs no more.
      total: round2(Number(deposit.amount) - Number(deposit.applied_amount)),
      paid_outside: 0,
      lines: [{ label, settle_account: await partyAccounting.accountOnEntry(client, { kind: "client", entryId: deposit.entry_id, mirror: "ADVANCE" }) }],
    };
  },
  async settles(client, id) {
    const a = await one(client, "SELECT client_id, entry_id FROM advance WHERE advance_id = $1", [id]);
    return a ? partyAccounting.settlingAccount(client, { kind: "client", partyId: a.client_id, entryId: a.entry_id, mirror: "ADVANCE" }) : null;
  },
  beforePaid: (client, { sourceId }) => depositMoves().beforeRefund(client, sourceId),
  onPaid: (client, { amount, paidOn, prepared, actor }) => depositMoves().refundPaid(client, { deposit: prepared, amount, onDate: paidOn, actor }),
  onReleased: (client, { sourceId, actor }) => depositMoves().refundReleased(client, { id: sourceId, actor }),
  onReversed: (client, { sourceId, onDate, actor, ip }) => depositMoves().refundReversed(client, { id: sourceId, onDate, actor, ip }),
};
const depositMoves = () => require("../../finance/proforma/deposit-moves");
const receiptMoves = () => require("../../finance/smart_receivables/receipt-moves");
const creditNotes = () => require("../../finance/credit_note/credit_note.repo");

/* ── Client refund against a credit note (Billing, MOD-51) ──────────────────── */
const CLIENT_REFUND = {
  module: "MOD-51",
  action: "edit",
  label: "Client refund",
  async describe(client, id) {
    const cn = await one(client,
      `SELECT i.*, COALESCE(c.trading_name, c.name, c.legal_name) AS client_name
         FROM invoice i LEFT JOIN client_master c ON c.client_id = i.client_id
        WHERE i.invoice_id = $1 AND i.type = 'CREDIT_NOTE'`, [id]);
    if (!cn) throw new AppError("NOT_FOUND", "Credit note not found", 404);
    if (cn.status !== "POSTED_LOCKED") throw new AppError("BAD_STATE", "Post the credit note before refunding it", 422);
    // Only what the client paid beyond their invoices: a note on an invoice they
    // have not paid lowers what they owe, and what it gave back to a deposit is
    // refunded from that deposit.
    const { asked, left, to_deposits: toDeposits } = (await creditNotes().refundableOn(client, [id])).get(id);
    return {
      entity_id: cn.entity_id,
      currency: cn.currency || "XAF",
      beneficiary: cn.client_name || null,
      label: "Refund of credit note " + (cn.doc_number || ""),
      total: round2(asked + left),
      nothing_left: asked > 0 ? null : toDeposits > 0
        ? new AppError("REFUND_THE_DEPOSIT", `This credit note gave ${moneyText(toDeposits)} back to the client's deposits. Refund them from Billing, Proformas & Deposits.`, 409)
        : new AppError("NOTHING_OVERPAID", "The client has paid nothing beyond their invoices, so this credit note has nothing to refund: it lowers what they owe.", 409),
      paid_outside: 0,
      // The credit note left the client in credit on their own account; the
      // refund clears it there.
      lines: [{ label: "Refund of credit note " + (cn.doc_number || ""), settle_account: await partyAccounting.accountOnEntry(client, { kind: "client", entryId: cn.entry_id }) }],
    };
  },
  async settles(client, id) {
    const cn = await one(client, "SELECT client_id, entry_id FROM invoice WHERE invoice_id = $1 AND type = 'CREDIT_NOTE'", [id]);
    return cn ? partyAccounting.settlingAccount(client, { kind: "client", partyId: cn.client_id, entryId: cn.entry_id }) : null;
  },
  beforePaid: async (client, { sourceId }) => receiptMoves().beforeRefund(client, await creditNotes().getInvoice(client, sourceId)),
  async onPaid() {},
  onReleased: async (client, { sourceId, actor }) => receiptMoves().refundReleased(client, await creditNotes().getInvoice(client, sourceId), { actor }),
  onReversed: async (client, { sourceId, onDate, actor, ip }) => receiptMoves().refundReleased(client, await creditNotes().getInvoice(client, sourceId), { onDate, actor, ip }),
};

/* ── Asset purchase (Assets, MOD-54) ────────────────────────────────────────── */
const ASSET_PURCHASE = {
  module: "MOD-54",
  action: "edit",
  label: "Asset purchase",
  async describe(client, id) {
    const a = await one(client, "SELECT * FROM asset WHERE asset_id = $1", [id]);
    if (!a) throw new AppError("NOT_FOUND", "Asset not found", 404);
    if (!a.coa_asset_code) throw new AppError("NO_ASSET_ACCOUNT", "Give the asset its account before paying for it", 422);
    return {
      entity_id: a.entity_id,
      currency: "XAF",
      beneficiary: null,
      label: "Asset " + a.label,
      total: round2(a.acquisition_cost),
      paid_outside: 0,
      lines: [{ label: a.label, settle_account: a.coa_asset_code }],
    };
  },
  async onPaid() {},
};

/**
 * A bank charge, interest or direct debit found at reconciliation (TRX-35).
 * Raised by `recordAfterTheFact`, never from a button on a source, so it has no
 * `describe`: the statement line is its whole description.
 */
const BANK_CHARGE = { module: "MOD-09", action: "edit", label: "Bank charge" };
// Raised by Treasury, after the fact, never from a "Request payment" button
// (15550): a transfer's fee or the shortfall its custodian counted, and a cash
// box counted short. Each names the record that found the loss.
const TREASURY_TRANSFER = { module: "MOD-82", action: "edit", label: "Treasury transfer" };
const CASH_COUNT = { module: "MOD-83", action: "approve", label: "Cash count" };

const SOURCES = {
  SUPPLIER_INVOICE, PURCHASE_ORDER, PAYROLL, SALARY_ADVANCE, LOAN_REPAYMENT, LOAN_ADVANCE, LOAN_FEE, TAX, CLIENT_REFUND, DEPOSIT_REFUND, ASSET_PURCHASE, BANK_CHARGE,
  TREASURY_TRANSFER, CASH_COUNT,
};

function sourceFor(kind) {
  const s = SOURCES[String(kind || "").toUpperCase()];
  if (!s || !s.describe) throw new AppError("BAD_SOURCE_KIND", `"${kind}" cannot ask for a payment from its own screen`, 422);
  return s;
}

/** Audit the source's side of a payment, so its own history says it was paid. */
async function noteOnSource(client, { kind, sourceId, cr, amount, actor }) {
  await emitEvent(client, {
    eventTypeKey: "payment_request.source_paid", moduleKey: "MOD-49",
    entityRef: String(kind).toLowerCase() + ":" + sourceId, actorUserId: actor.user_id || null,
    payload: { cash_request_id: cr.cash_request_id, amount },
  });
  await audit(client, {
    actorUserId: await resolveActorId(client, actor.user_id), action: "payment_request.source_paid", moduleKey: "MOD-49",
    entityRef: String(kind).toLowerCase() + ":" + sourceId, after: { cash_request_id: cr.cash_request_id, doc_number: cr.doc_number, amount },
  });
}

module.exports = { SOURCES, sourceFor, noteOnSource, TAX_ROLE };
