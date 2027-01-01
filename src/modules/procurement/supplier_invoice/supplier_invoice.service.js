/**
 * Supplier invoice (MOD-61, KB §8.5) — the finance end of procurement.
 * Lifecycle: createDraft, updateDraft → submit → post (Dr expense + input-VAT,
 * Cr the supplier's own account net of WHT + Cr WHT payable) → capture. Each
 * line's VAT goes where its charge says (shared/finance/input-vat), and stays
 * with a charge paid for the client.
 *
 * One the tenant's approval chain decides is posted by its last approval, and by
 * nothing else (INV-04). With no chain, Post is the decision. `match` compares
 * one that names its purchase order with the order and what was received (three
 * ways, within a tolerance set in the settings), then asks for the same approval.
 * All SQL is in the repo.
 *
 * A bill rests on its purchase order, or on the reason it has none with the day
 * it is due (D12, BIL-06): asked by `restsOn` whenever one is entered or corrected.
 */
"use strict";

const { rounding: { round, percentOf } } = require("@praxis/shared");
const repo = require("./supplier_invoice.repo");
const events = require("./supplier_invoice.events");
const orderMoney = require("../order-money");
const { DRAFTS, matchThreeWay, restsOn, assertOrderFits, BILLABLE_ORDERS, lineHt, vatByLine, withBudgetLines, coveredLine, billVat, buildPostingLines, payState, netPayable } = require("./supplier_invoice.rules");
const grnService = require("../goods_received/goods_received.service");
const orders = require("../purchase_order/purchase_order.repo");
const journalEntry = require("../../finance/journal_entry/journal_entry.service");
const partyAccounting = require("../../master/party-accounting.service");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const generate = require("../../../services/documents/generate");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
/** The grant the Post route asks for (supplier_invoice.routes.js). */
const POST_ACTION = "approve";
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { lockDocument, lockForPost } = require("../../../services/documents/lock-document");
const { atomically } = require("../../../shared/db/tx");
const { getRule } = require("../../../shared/config/settings");
const { financeAccounts } = require("../../../shared/config/finance-accounts");
const { inputVatAccounts } = require("../../../shared/finance/input-vat");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const fx = require("../../../shared/finance/foreign-currency");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { moneyText } = require("../../../shared/text/figures");
const { AppError } = require("../../../utils/errors");
const { assertSupplierUsable } = require("../supplier-eligibility");

// Read when used: the order's own service asks this one to take its payments.
const orderService = () => require("../purchase_order/purchase_order.service");

const ref = (id) => "supplier_invoice:" + id;
const ALREADY_POSTED = "This invoice has already been posted.";

async function replaceLines(client, id, lines, decimals) {
  await repo.deleteLines(client, id);
  for (const [i, ln] of lines.entries()) {
    // container_type_ref_id (0663) is what makes a carrier invoice reconcilable
    // line-by-line against the rate card it was priced from.
    await repo.insertLine(client, { supplier_invoice_id: id, line_no: i + 1, dictionary_item_id: ln.dictionary_item_id || null, label: ln.label || "Line", qty: ln.qty || 1, unit_price: ln.unit_price || 0, vat_amount: ln.vat_amount === null || ln.vat_amount === undefined ? null : round(ln.vat_amount, decimals), tax_code_id: ln.tax_code_id || null, container_type_ref_id: ln.container_type_ref_id || null, expense_account: ln.expense_account || null, costing_line_id: ln.costing_line_id || null, not_budgeted: ln.not_budgeted === true });
  }
}

/** How a charge is booked on a supplier's bill (its account, its VAT), for the form that enters one. */
async function chargeBooking(client, dictionaryItemId) {
  const booking = await repo.chargeBooking(client, dictionaryItemId);
  if (!booking) throw new AppError("NOT_FOUND", "Charge not found", 404);
  return booking;
}

/** A line that names its charge and no account takes the account of that charge's purchase rule. */
async function withAccounts(client, lines) {
  const out = [];
  for (const ln of lines) {
    if (ln.expense_account || !ln.dictionary_item_id) { out.push(ln); continue; }
    const { expense_account: account, label_en: en, label_fr: fr } = await chargeBooking(client, ln.dictionary_item_id);
    if (!account) {
      throw new AppError("NO_EXPENSE_ACCOUNT", `"${ln.label || en || fr}" names no account to record it on. Choose the account, or map a purchase rule for it in the Financial Dictionary.`, 422);
    }
    out.push({ ...ln, expense_account: account });
  }
  return out;
}

/**
 * What a forwarder buys (transport, handling, port and customs charges) is
 * followed file by file, and the ledger refuses an entry on those accounts
 * without the file. Said in words, and when the bill is entered: it came at
 * posting, as "blocked by a business rule", on a bill nobody can edit.
 */
async function assertFileNamed(client, { dossierId, lines, then }) {
  if (dossierId) return;
  const [account] = await repo.accountsNeedingFile(client, (lines || []).map((l) => l.expense_account).filter(Boolean));
  if (!account) return;
  throw new AppError(
    "DOSSIER_REQUIRED",
    `This bill needs its operations file: account ${account.code} is followed file by file. ${then}`,
    422,
    { dossier_id: ["required"] },
  );
}

/** The approved orders a bill can be entered on, for the form that asks for one first. */
const ordersToBill = (client, q = {}) => repo.ordersToBill(client, { statuses: BILLABLE_ORDERS, q: q.q, limit: q.limit, offset: q.offset });

/**
 * One of them with its lines as the bill's own: each charge with the account it
 * is booked on and the VAT it deducts, at the quantity and price ordered.
 */
async function orderToBill(client, poId) {
  const order = await repo.orderFacts(client, poId);
  if (!order || !BILLABLE_ORDERS.includes(order.status)) throw new AppError("NOT_FOUND", "Purchase order not found", 404);
  const decimals = await decimalsOf(client, order.currency);
  const lines = [];
  for (const it of await repo.orderItems(client, poId)) {
    const at = it.dictionary_item_id ? await repo.chargeBooking(client, it.dictionary_item_id) : null;
    lines.push({
      ...it, container_type_ref_id: null,
      vat_amount: percentOf(lineHt(it, decimals), at && at.vat_rate_percent, decimals),
      expense_account: at ? at.expense_account : null, account_label_en: at ? at.account_label_en : null,
      account_label_fr: at ? at.account_label_fr : null, requires_analytic: at ? at.requires_analytic : null,
    });
  }
  return { ...order, lines };
}

/**
 * What the bill rests on, checked: its order fits it, or its reason is said. The
 * columns to store. `was`, the bill as it stood: an order it already had, for the
 * same supplier, company and currency, is not asked again (it may be reopened
 * meanwhile).
 */
async function basisOf(client, bill, was = {}) {
  const kept = ["po_id", "supplier_id", "entity_id", "currency"].every((k) => bill[k] === was[k]);
  if (bill.po_id && !kept) assertOrderFits(await repo.orderFacts(client, bill.po_id), bill);
  return restsOn(bill);
}

/**
 * One paper of the supplier's is one bill (INV-34): nothing stopped the same
 * number from the same supplier being posted twice, and paid twice. Asked when
 * it is entered or corrected, with the supplier locked, and again before it goes
 * into the books, for one entered before this rule.
 */
async function assertNotEntered(client, bill, { inBooks = false } = {}) {
  if (!String(bill.supplier_ref || "").trim()) return;
  const first = await repo.sameNumber(client, bill, { inBooks });
  if (!first) return assertNotAProof(client, bill);
  throw new AppError(
    "BILL_ALREADY_ENTERED",
    first.doc_number
      ? `Invoice ${first.supplier_ref} from this supplier is already in the books, as ${first.doc_number}. If that one is wrong, reverse it first.`
      : `Invoice ${first.supplier_ref} from this supplier is already entered and is not posted yet. Correct that one instead, or check the number.`,
    409,
    { supplier_ref: ["invalid"], supplier_invoice_id: first.supplier_invoice_id },
  );
}

/** Attached to a payment as its proof, it was paid: owed again here, it would be paid twice (INV-61). */
async function assertNotAProof(client, bill) {
  const proof = await repo.proofNumbered(client, bill);
  if (!proof) return;
  throw new AppError(
    "BILL_ALREADY_A_PROOF",
    `Invoice ${proof.supplier_ref} from this supplier is already attached on file ${proof.file_ref}, as the proof of what was paid for "${proof.line_label}". Do not enter it here again.`,
    409,
    { supplier_ref: ["invalid"] },
  );
}

/** What the form offers: the budget lines of a file, each with what covers it already. */
async function budgetLines(client, { dossierId, exceptBill = null }) {
  const rows = await repo.budgetLines(client, dossierId, { exceptBill });
  return rows.map(({ exchange_rate_to_xaf: _rate, ...b }) => ({
    ...b,
    budget_ttc: Number(b.budget_ttc), asked: Number(b.asked), billed: Number(b.billed),
    left: Math.max(0, Number(b.budget_ttc) - Number(b.asked) - Number(b.billed)),
  }));
}

/** Whole sentences, each with its French. */
function coveredWords({ label, cash_request_ref: number, currency }, left) {
  if (!number) return `"${label}" is already covered by a payment request that is not approved yet.`;
  if (!(left > 0)) return `"${label}" is already covered by payment request ${number}.`;
  return `"${label}" is already covered by payment request ${number}, and only ${moneyText(left, currency)} of its budget is left to invoice here.`;
}

/**
 * On an operations file the cash is asked first and the supplier's invoice proves
 * it (D7): here it is refused for a line a payment request covers, by the name of
 * that request, which the form then offers to attach it to.
 */
async function assertNotCovered(client, { budget, lines, vatTotal = null, currency, day, decimals }) {
  const rate = budget.length ? (await fx.rateOrNull(client, currency, day || undefined)) ?? 1 : 1;
  const covered = coveredLine({ lines, budget, vats: vatByLine(lines, vatTotal, decimals), rate, decimals });
  if (!covered) return;
  const { line, left } = covered;
  throw new AppError(
    "BILL_LINE_COVERED",
    `${coveredWords(line, left)} Attach this invoice to that request instead: it is the proof of what was paid.`,
    409,
    { costing_line_id: line.costing_line_id, label: line.label, cash_request_id: line.cash_request_id, cash_request_ref: line.cash_request_ref, cash_given: line.cash_given === true, left, currency: line.currency },
  );
}

/**
 * A number that looks like one entered already may be the same paper typed twice
 * or another invoice: whoever enters it says which (INV-57). Asked when the
 * number is typed, never again after that.
 */
async function assertNotAlike(client, bill, { accepted = false } = {}) {
  if (accepted || !String(bill.supplier_ref || "").trim()) return;
  const first = await repo.numberAlike(client, bill);
  if (!first) return;
  const year = (day) => String(day).slice(0, 4);
  const where = first.doc_number ? `already in the books, as ${first.doc_number}` : "already entered";
  const how = first.other_year
    ? `Invoice ${first.supplier_ref} from this supplier is ${where}, dated in ${year(first.invoice_date)}, and this one is dated in ${year(bill.invoice_date)}.`
    : `Invoice ${first.supplier_ref} from this supplier is ${where}, and ${bill.supplier_ref} differs from it only by a dash, a slash or a dot.`;
  throw new AppError("BILL_NUMBER_ALIKE", `${how} If it is the same paper, do not enter it twice.`, 409, {
    entered: first.supplier_ref, invoice_date: first.invoice_date, other_year: first.other_year, doc_number: first.doc_number, supplier_invoice_id: first.supplier_invoice_id,
  });
}

/**
 * The tax its order keeps back for the tax office, on what this bill comes to
 * before VAT (INV-33): a part invoice carries its share. The order paid its
 * supplier the net, and its bill then offered the tax as still owed to them.
 */
async function withheldByOrder(client, { poId, lines, decimals }) {
  const order = poId ? await repo.orderFacts(client, poId) : null;
  return percentOf(lines.reduce((sum, l) => sum + lineHt(l, decimals), 0), Number((order && order.withheld_rate) || 0), decimals);
}

async function createDraft(client, { entityId, supplierId = null, poId = null, noPoReason = null, noPoNote = null, grnId = null, dossierId = null, supplierRef = null, currency = "XAF", vatTotal = null, whtTotal = null, invoiceDate = null, dueOn = null, acceptAlike = false, lines: asked = [], actor = {} }) {
  await client.query("BEGIN");
  try {
    await assertSupplierUsable(client, supplierId, { required: true, lock: true, notBlocked: true });
    const basis = await basisOf(client, { entity_id: entityId, supplier_id: supplierId, currency, po_id: poId, no_po_reason: noPoReason, no_po_note: noPoNote, due_on: dueOn });
    const numbered = { supplier_id: supplierId, supplier_ref: supplierRef, invoice_date: invoiceDate };
    await assertNotEntered(client, numbered);
    await assertNotAlike(client, numbered, { accepted: acceptAlike });
    const booked = await withAccounts(client, asked);
    await assertFileNamed(client, { dossierId, lines: booked, then: "Choose the file, then save again." });
    const decimals = await decimalsOf(client, currency);
    const budget = dossierId ? await repo.budgetLines(client, dossierId) : [];
    const lines = withBudgetLines(booked, budget);
    await assertNotCovered(client, { budget, lines, vatTotal, currency, day: invoiceDate, decimals });
    const withheld = whtTotal ?? (await withheldByOrder(client, { poId, lines, decimals }));
    // What it is worth until it is posted, when the entry's own rate replaces it.
    const rate = (await fx.rateOrNull(client, currency, invoiceDate || undefined)) ?? 1;
    const si = await repo.insertSI(client, { entity_id: entityId, supplier_id: supplierId, ...basis, grn_id: grnId, dossier_id: dossierId, supplier_ref: supplierRef, currency, fx_rate: rate, vat_total: billVat(lines, vatTotal, decimals), wht_total: round(withheld, decimals), invoice_date: invoiceDate, due_on: dueOn, status: "DRAFT" });
    if (lines.length) await replaceLines(client, si.supplier_invoice_id, lines, decimals);
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(si.supplier_invoice_id), after: si });
    await client.query("COMMIT");
    return get(client, si.supplier_invoice_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Correct one that is not in the books yet: entered wrongly, or sent back by its
 * approver. `patch` holds what changes, by column, null clearing it; `lines` left
 * out stay as they are. `accept_alike` in it is an answer, not a column (INV-57).
 *
 * What an approver is reading never changes under their eyes, so one in the
 * approval chain is refused. A request that waits for whoever may post it is
 * closed instead: it is made again once the invoice is right.
 */
async function updateDraft(client, { supplierInvoiceId, patch: { accept_alike: acceptAlike = false, ...patch } = {}, lines: asked = null, actor = {} }) {
  return atomically(client, async () => {
    const si = await lockDocument(client, "supplier_invoice", supplierInvoiceId);
    if (!DRAFTS.includes(si.status)) {
      throw new AppError("LOCKED", "This invoice is in the books, so it can no longer be changed. Reverse it, then enter it again.", 422);
    }
    const request = (await repo.approvalsOf(client, [supplierInvoiceId])).get(supplierInvoiceId);
    if (request && request.waiting && request.in_chain) {
      throw new AppError("APPROVAL_PENDING", "This invoice is waiting for approval, so it cannot be changed. Its approver can send it back.", 422);
    }
    const next = { ...si, ...patch };
    await assertSupplierUsable(client, next.supplier_id, { required: true, lock: true, notBlocked: next.supplier_id !== si.supplier_id });
    const basis = await basisOf(client, next, si);
    await assertNotEntered(client, next);
    const renumbered = ["supplier_id", "supplier_ref", "invoice_date"].some((k) => next[k] !== si[k]);
    await assertNotAlike(client, next, { accepted: acceptAlike || !renumbered });
    const stood = await repo.listLines(client, supplierInvoiceId);
    const given = asked ? await withAccounts(client, asked) : stood;
    await assertFileNamed(client, { dossierId: next.dossier_id, lines: given, then: "Choose the file, then save again." });
    const decimals = await decimalsOf(client, next.currency);
    const budget = next.dossier_id ? await repo.budgetLines(client, next.dossier_id, { exceptBill: supplierInvoiceId }) : [];
    // Its lines name a budget line of its file: moved to another file, they say it again.
    const refiled = next.dossier_id !== si.dossier_id;
    const lines = asked || refiled ? withBudgetLines(asked ? given : given.map((l) => ({ ...l, costing_line_id: null })), budget) : given;
    await assertNotCovered(client, { budget, lines, vatTotal: patch.vat_total ?? si.vat_total, currency: next.currency, day: next.invoice_date, decimals });
    const byLine = lines.some((l) => l.vat_amount !== null && l.vat_amount !== undefined);
    // It follows its order and its lines, unless somebody typed another amount: that one stays.
    const followed = Number(si.wht_total) === (await withheldByOrder(client, { poId: si.po_id, lines: stood, decimals }));
    const withheld = patch.wht_total ?? (followed ? await withheldByOrder(client, { poId: basis.po_id, lines, decimals }) : si.wht_total);
    const updated = await repo.update(client, supplierInvoiceId, {
      ...patch,
      ...basis,
      status: "DRAFT",
      vat_total: billVat(lines, patch.vat_total ?? (byLine ? null : si.vat_total), decimals),
      wht_total: round(withheld, decimals),
      // What it is worth until it is posted, in the currency of the order it was moved to.
      ...(next.currency === si.currency ? {} : { fx_rate: (await fx.rateOrNull(client, next.currency, next.invoice_date || undefined)) ?? 1 }),
      // The day chosen for its entry went with the date it had.
      entry_on: next.invoice_date === si.invoice_date ? si.entry_on : null,
    });
    if (asked || refiled) await replaceLines(client, supplierInvoiceId, lines, decimals);
    await decisions.cancel(client, ref(supplierInvoiceId), "Closed because the invoice was changed.");
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), before: si, after: updated });
    return get(client, supplierInvoiceId);
  });
}

/**
 * The day its entry takes when nobody says otherwise: the one it was sent for
 * approval with, else the date on the invoice, else the company's day (DN-06).
 */
const entryDay = async (client, si) => si.entry_on || si.invoice_date || numbering.companyToday(client, si.entity_id);

/**
 * Ask for its approval: from the tenant's chain, else from whoever may post it,
 * on the Approvals list. The chain weighs its total with VAT, in francs at the
 * rate of the day it is posted on.
 */
const askApproval = async (client, si, { total, day, actor }) => executor.start(client, {
  eventTypeKey: events.MATCHED, entityRef: ref(si.supplier_invoice_id), amountXaf: await fx.inFrancs(client, total, si.currency, day), actorUserId: actor.user_id || null,
  fallback: { moduleKey: events.MODULE, action: POST_ACTION, label: "Supplier invoice approval" },
});

/**
 * Where one that is not posted yet stands with its approval. `waiting`: somebody
 * has been asked. `by_chain`: the tenant's chain decides it, so it is never
 * posted directly. `refused_because`: why it last came back.
 */
const standing = (request, chainDecides) => ({
  waiting: Boolean(request && request.waiting),
  by_chain: request && request.waiting ? request.in_chain : chainDecides,
  refused_because: request && !request.waiting ? request.note : null,
});

async function computeMatch(client, si, lineRows) {
  const decimals = await decimalsOf(client, si.currency);
  const invoiceHt = lineRows.reduce((s, l) => s + lineHt(l, decimals), 0);
  const tolerance = await getRule(client, "procurement", "three_way_match", "tolerance_percent", 0);
  const po = si.po_id ? await repo.poFacts(client, si.po_id) : null;
  const grnExists = si.po_id ? (await repo.grnCountForPO(client, si.po_id)) > 0 : Boolean(si.grn_id);
  // All of a PO's GRN lines, not just the first note's (a PO can be received in
  // several partial deliveries, each its own GRN).
  const grns = si.po_id ? await grnService.list(client, { po_id: si.po_id }) : [];
  const grnLineRows = [];
  for (const g of grns) { (await grnService.listLines(client, g.grn_id)).forEach((l) => grnLineRows.push({ dictionary_item_id: l.dictionary_item_id, label: l.label, qty: l.received })); }
  const poLines = si.po_id ? await repo.poLineQty(client, si.po_id) : [];
  const others = si.po_id ? await repo.billedLines(client, { poId: si.po_id, exceptBill: si.supplier_invoice_id }) : [];
  const prTotal = po && po.pr_id ? await repo.prTotal(client, po.pr_id) : null;
  return matchThreeWay({
    poTotalHt: po ? po.total_ht : null,
    poTotal: (po && po.total_ttc) || 0,
    invoiceTotalHt: invoiceHt,
    invoiceVat: si.vat_total,
    billedHt: others.reduce((sum, l) => sum + lineHt(l, decimals), 0),
    billedVat: [...new Map(others.map((l) => [l.supplier_invoice_id, Number(l.vat_total)])).values()].reduce((a, b) => a + b, 0),
    grnExists,
    tolerancePercent: tolerance,
    prTotal,
    poLines,
    grnLines: grnLineRows,
    invoiceLines: lineRows.map((l) => ({ dictionary_item_id: l.dictionary_item_id, label: l.label, qty: l.qty || 1, unit_price: l.unit_price })),
    billedLines: others,
    poCurrency: po && po.currency ? po.currency : "XAF",
    invoiceCurrency: si.currency || "XAF",
  });
}

/** Run the three-way match and record MATCHED (or return reasons). */
async function match(client, { supplierInvoiceId, actor = {} }) {
  const si = await repo.getSI(client, supplierInvoiceId);
  if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
  if (si.status !== "DRAFT") throw new AppError("BAD_STATE", "Only a DRAFT supplier invoice can be matched", 422);
  await assertNotEntered(client, si, { inBooks: true });
  const lineRows = await repo.listLines(client, supplierInvoiceId);
  const result = await computeMatch(client, si, lineRows);
  await client.query("BEGIN");
  try {
    if (result.matched) {
      await repo.update(client, supplierInvoiceId, { status: "MATCHED" });
      const grns = si.po_id ? await grnService.list(client, { po_id: si.po_id }) : [];
      for (const g of grns) {   await grnService.markMatched(client, g.grn_id, true); }
      // A clean match asks for its approval, by the whole of it. It used to
      // pass an amount the match never gave, so a chain with limits sent every
      // invoice through all of its steps.
      const day = await entryDay(client, si);
      const started = await askApproval(client, si, { total: result.invoice_total_ht + Number(si.vat_total || 0), day, actor });
      // Its approval will post it on its own date: if the books cannot take that
      // day, the person who sends it is told, not the one who approves it (E2E-88).
      if (!started.autoApproved) await journalEntry.openPeriodFor(client, { entityId: si.entity_id, entryDate: day });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.MATCHED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), after: result });
    await client.query("COMMIT");
    return { supplier_invoice_id: supplierInvoiceId, ...result };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * The entry it makes on that day, with its totals. Refuses what the books would
 * refuse: a supplier no longer approved, a number already posted, an account that needs a file, a line
 * that names none. Asked when it is sent for approval, and again when it is
 * posted: a verification can be revoked in between, so the supplier is locked
 * just before the first payable and ledger effect.
 */
async function entryOf(client, si, entryDate) {
  await assertSupplierUsable(client, si.supplier_id, { required: true, lock: true });
  await assertNotEntered(client, si, { inBooks: true });
  const lines = await repo.listLines(client, si.supplier_invoice_id);
  await assertFileNamed(client, { dossierId: si.dossier_id, lines, then: "Edit the bill and choose its file." });
  const decimals = await decimalsOf(client, si.currency);
  // A request may have been raised for the line since the bill was entered.
  const budget = si.dossier_id ? await repo.budgetLines(client, si.dossier_id, { exceptBill: si.supplier_invoice_id }) : [];
  await assertNotCovered(client, { budget, lines, vatTotal: si.vat_total, currency: si.currency, day: entryDate, decimals });
  const supplierAccount = await partyAccounting.ownAccount(client, { kind: "supplier", partyId: si.supplier_id });
  const accounts = await financeAccounts(client);
  return buildPostingLines({
    lines, vatTotal: si.vat_total, whtTotal: si.wht_total, dossierId: si.dossier_id, supplierAccount,
    vatAccounts: await inputVatAccounts(client, lines, { onDate: entryDate }),
    whtAccount: accounts.tax_withheld, disbursementAccount: accounts.disbursement, decimals,
  });
}

/**
 * Send it for approval (INV-04). The tenant's chain decides it when one applies
 * to its amount; otherwise it waits on the Approvals list for whoever may post
 * it. The last approval posts it, on `entryDate` (left out, the date on the
 * invoice). Everything posting would refuse is said here, to the person who can
 * put it right, and not to its approver.
 */
async function submit(client, { supplierInvoiceId, entryDate: chosen = null, actor = {} }) {
  return atomically(client, async () => {
    const si = await lockForPost(client, "supplier_invoice", supplierInvoiceId, DRAFTS, ALREADY_POSTED);
    const request = (await repo.approvalsOf(client, [supplierInvoiceId])).get(supplierInvoiceId);
    if (request && request.waiting) throw new AppError("APPROVAL_PENDING", "This invoice is already waiting for approval.", 422);
    const entryDate = chosen || (await entryDay(client, si));
    await journalEntry.openPeriodFor(client, { entityId: si.entity_id, entryDate });
    const { totals } = await entryOf(client, si, entryDate);
    const updated = await repo.update(client, supplierInvoiceId, { entry_on: entryDate });
    const approval = await askApproval(client, si, { total: totals.amount_ttc, day: entryDate, actor });
    await audit(client, { actorUserId: actor.user_id || null, action: events.SUBMITTED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), after: { entry_on: entryDate, amount_ttc: totals.amount_ttc } });
    return { supplier_invoice: updated, approval };
  });
}

/** One the tenant's chain decides goes there first: posting it directly would skip the chain (INV-04). */
async function assertNoChainDecides(client, si, { total, day }) {
  const id = si.supplier_invoice_id;
  const decides = await executor.chainDecides(client, events.MATCHED);
  const request = (await repo.approvalsOf(client, [id])).get(id);
  if (!standing(request, decides(await fx.inFrancs(client, total, si.currency, day))).by_chain) return;
  throw new AppError("APPROVAL_NEEDED", "This invoice is approved before it is posted. Submit it for approval.", 422);
}

/**
 * Post it to the GL and capture the document. With no chain that decides it,
 * posting is the approval. `entryDate` left out is the day it was sent for
 * approval with, else the date on the invoice.
 */
const post = (client, opts) => atomically(client, () => postCore(client, opts));

async function postCore(client, { supplierInvoiceId, entryDate: chosen = null, sourceDocRef, actor = {}, ip = null, viaChain = false }) {
  // Its order first, as a payment of that order does, so the two never wait on each other.
  const asked = await repo.getSI(client, supplierInvoiceId);
  if (asked && asked.po_id) await orders.lockPO(client, asked.po_id);
  // DN-05: posted twice at once, it took two numbers and made two entries.
  const si = await lockForPost(client, "supplier_invoice", supplierInvoiceId, DRAFTS, ALREADY_POSTED);
  // Posting IS the approval outcome here, so posting directly while a chain is
  // live would skip it (W4).
  await assertNoPendingChain(client, ref(supplierInvoiceId), { viaChain, what: "supplier invoice" });
  const entryDate = chosen || (await entryDay(client, si));
  const built = await entryOf(client, si, entryDate);
  if (!viaChain) await assertNoChainDecides(client, si, { total: built.totals.amount_ttc, day: entryDate });
  const booked = await fx.entryAt(client, built.lines, { currency: si.currency, amount: built.totals.amount_ttc, date: entryDate });

  const { entry } = await journalEntry.buildAndInsert(client, {
    journalCode: "AC", entityId: si.entity_id, entryDate,
    description: "Supplier invoice " + (si.supplier_ref || si.supplier_invoice_id), sourceDocRef: sourceDocRef || ref(supplierInvoiceId), source: "SYSTEM_RULE",
    lines: booked.lines, validate: true, actor, ip,
  });
  const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId: si.entity_id, date: entryDate });
  const updated = await repo.update(client, supplierInvoiceId, { status: "POSTED_LOCKED", doc_number: number, entry_id: entry.entry_id, fx_rate: booked.rate, ...built.totals });
  // What we owe them starts here. It was only worked out at the first payment,
  // so their page said nothing was owed until part of it had been paid.
  await repo.refreshSupplierCache(client, si.supplier_id);
  await documents.capture(client, { entityRef: ref(supplierInvoiceId), docType: "SUPPLIER_INVOICE", status: "VERIFIED" });
  await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), actorUserId: actor.user_id || null });
  // Posting is the approval outcome: off the list, and the requester told
  // (by the chain already, when one decided it).
  await decisions.settle(client, ref(supplierInvoiceId), { approved: true, actor, notifyRequester: !viaChain });
  await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), after: { doc_number: number, entry_id: entry.entry_id, totals: built } });
  const taken = si.po_id ? await takeOrderPayments(client, { poId: si.po_id, actor, ip }) : 0;
  // Here and not in the button's route: its last approval and the assistant post it too (INV-43).
  await generate.documentSoon(client, { docType: "SUPPLIER_INVOICE", recordId: supplierInvoiceId });
  return { supplier_invoice: taken ? await repo.getSI(client, supplierInvoiceId) : updated, entry, doc_number: number, totals: built };
}

/**
 * Refused by its approver: a draft again, to be corrected and sent again. The
 * reason reaches whoever sent it (notify-approvals.onOutcome) and stays on its
 * row until then. It keeps the day it was sent with, offered again.
 */
async function sentBack(client, { id, actor = {} }) {
  const si = await lockDocument(client, "supplier_invoice", id);
  if (!DRAFTS.includes(si.status)) return null;
  const updated = await repo.update(client, id, { status: "DRAFT" });
  await audit(client, { actorUserId: actor.user_id || null, action: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id), before: { status: si.status }, after: { status: "DRAFT" } });
  return updated;
}

/**
 * Record that a payment request paid this invoice (15530, TRX-33).
 *
 * THIS NO LONGER POSTS, AND NO ROUTE REACHES IT. `pay` used to credit the
 * bank itself (Dr supplier / Cr treasury), which made a supplier invoice one of
 * eight doors money could leave by (TRX-02). Now Payables raises a payment
 * request; when that request is disbursed it posts Dr the supplier's own
 * account / Cr the paying account under its own name, and calls this to write
 * the payment row, move `amount_paid` and the status, and refresh the
 * supplier's payables. The entry it records is the REQUEST's entry, so the
 * invoice's history and the ledger point at the same posting.
 *
 * Inside the caller's transaction: the request's disbursement and this row
 * commit together or not at all. Its order, if it has one, is locked before it
 * and then stands where its money stands (INV-41); a part the order itself paid
 * (`poPaymentId`) was counted there already.
 */
async function recordPayment(client, { supplierInvoiceId, amount, paidOn, entryId, treasuryAccountId = null, poPaymentId = null, note = null, actor = {} }) {
  const si = await repo.getSI(client, supplierInvoiceId);
  if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
  const orderToFollow = poPaymentId ? null : si.po_id;
  if (orderToFollow) await orders.lockPO(client, orderToFollow);
  if (si.status !== "POSTED_LOCKED") {
    throw new AppError("BAD_STATE", `Only a posted supplier invoice can be paid (is ${si.status})`, 422);
  }
  const due = netPayable(si);
  const paidSoFar = await repo.paymentsTotal(client, supplierInvoiceId);
  const payAmt = Math.round(Number(amount) * 100) / 100;
  if (!(payAmt > 0)) throw new AppError("BAD_AMOUNT", "payment amount must be > 0", 422);
  const nextStatus = payState(due, paidSoFar + payAmt);

  const payment = await repo.insertPayment(client, {
    supplier_invoice_id: supplierInvoiceId,
    treasury_account_id: treasuryAccountId,
    amount: payAmt,
    paid_on: paidOn,
    entry_id: entryId,
    po_payment_id: poPaymentId,
    note,
    created_by: await resolveActorId(client, actor.user_id),
  });
  // Recompute from the children (Landing A's rule) and derive the status.
  const paidNow = await repo.paymentsTotal(client, supplierInvoiceId);
  const updated = await repo.update(client, supplierInvoiceId, { amount_paid: paidNow, status: nextStatus });
  await repo.refreshSupplierCache(client, si.supplier_id);
  if (orderToFollow) await orderService().followBills(client, { poId: orderToFollow, paidOn, actor });
  await emitEvent(client, { eventTypeKey: "supplier_invoice.paid", moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), actorUserId: actor.user_id || null, payload: { amount: payAmt, amount_paid: paidNow, status: nextStatus } });
  await audit(client, { actorUserId: actor.user_id || null, action: "supplier_invoice.paid", moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), after: { amount: payAmt, amount_paid: paidNow, status: nextStatus, entry_id: entryId } });
  return { supplier_invoice: updated, payment, amount_paid: paidNow, status: nextStatus, outstanding: Math.round((due - paidNow) * 100) / 100 };
}

/**
 * The money already paid on an order goes to the bills posted on it, oldest
 * first (BIL-08): Dr the supplier's own account / Cr the advance the order's
 * payment request put on their 4091. The expense was booked once by the bill,
 * and the money once by the request; this closes the one against the other.
 *
 * Runs when a bill is posted and when the order is paid, whichever comes second,
 * and before a bill asks for its own payment. One entry for each part, so a
 * reversed bill gives its part back to the order (`reverse` undoes it like any
 * other payment of the bill). Each side leaves the books at the francs it was
 * booked at, and the difference is an exchange gain or loss (E2E-95).
 *
 * Answers how many parts were taken.
 */
async function takeOrderPayments(client, { poId, actor = {}, ip = null }) {
  const bills = await orderMoney.billsWithRoom(client, poId, { lock: true });
  if (!bills.length) return 0;
  let parts = 0;
  for (const p of await orderMoney.paymentsWaiting(client, poId)) {
    for (const b of bills) {
      const amount = Math.round(Math.min(p.amount - p.taken, b.room) * 100) / 100;
      if (!(amount > 0)) continue;
      // The later of the two days: neither had happened before it.
      const day = b.entry_date > p.paid_on ? b.entry_date : p.paid_on;
      const { entry } = await journalEntry.buildAndInsert(client, {
        journalCode: "OD", entityId: b.entity_id, entryDate: day,
        description: `Supplier invoice ${b.doc_number}: paid in advance on its purchase order`,
        sourceDocRef: ref(b.supplier_invoice_id), source: "SYSTEM_RULE",
        lines: await advanceTaken(client, { bill: b, payment: p, amount }), validate: true, actor, ip,
      });
      await recordPayment(client, {
        supplierInvoiceId: b.supplier_invoice_id, amount, paidOn: day, entryId: entry.entry_id, poPaymentId: p.payment_id,
        note: "Paid in advance on its purchase order", actor,
      });
      p.taken += amount;
      b.room -= amount;
      b.paid += amount;
      parts += 1;
    }
  }
  return parts;
}

/** The two sides of that entry, each worth what it was booked at. */
async function advanceTaken(client, { bill, payment, amount }) {
  const side = (entryId, mirror) => partyAccounting.settlingAccount(client, { kind: "supplier", partyId: bill.supplier_id, entryId, mirror });
  const owed = await side(bill.entry_id);
  const advance = await side(payment.entry_id, "ADVANCE");
  const lines = [{ account_code: owed, debit: amount, credit: 0 }, { account_code: advance, debit: 0, credit: amount }];
  if (fx.isBase(bill.currency)) return lines;
  const decimals = await decimalsOf(client, fx.BASE);
  const francs = async (entryId, accountCode, before) => {
    const on = await fx.bookedOn(client, { entryId, accountCode });
    return on && fx.closing(on, { before, now: amount, decimals });
  };
  const given = await francs(payment.entry_id, advance, payment.taken);
  const due = (await francs(bill.entry_id, owed, bill.paid)) ?? given;
  return fx.withDifference([
    fx.worth(lines[0], { currency: bill.currency, base: due }),
    fx.worth(lines[1], { currency: bill.currency, base: given ?? due }),
  ], await financeAccounts(client));
}

/**
 * Reverse a posted supplier invoice (10721) — the REVERSED state, listed in
 * the CHECK since 0342, finally has a writer.
 *
 * FROM POSTED_LOCKED: reverses the posting entry (Dr expense+VAT / Cr
 * supplier) with a contra entry via journal_entry.reverseWithin: the same
 * accounts, the other way round, so a supplier merged since is unwound on the
 * account the bill used. `reverse` would commit this transaction half way.
 *
 * FROM PAID: additionally reverses every payment's entry (Dr the supplier / Cr
 * treasury), so a paid invoice can be fully unwound — the user's decision of
 * 2026-08-18. The payment ROWS are kept as the audit trail and `amount_paid`
 * stays derived from them (the invariant is never broken); the ledger is what
 * gets the contra entries, and the payables cache drops the invoice because
 * REVERSED is excluded from it.
 */
async function reverse(client, { supplierInvoiceId, reason = null, entryDate = null, actor = {}, ip = null }) {
  const si = await repo.getSI(client, supplierInvoiceId);
  if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
  if (!["POSTED_LOCKED", "PAID"].includes(si.status)) {
    throw new AppError("BAD_STATE", `Only a POSTED_LOCKED or PAID supplier invoice can be reversed (is ${si.status})`, 422);
  }
  // Reversing is the most consequential thing done to a closed record — the
  // approval chain must not be mid-flight (journal_entry.reverse has the same
  // caution, OBS L2).
  await assertNoPendingChain(client, ref(supplierInvoiceId), { viaChain: false, what: "supplier invoice" });
  const date = entryDate || (await numbering.companyToday(client, si.entity_id));

  await client.query("BEGIN");
  try {
    if (si.po_id) await orders.lockPO(client, si.po_id);
    // 1. The posting entry itself (Dr expense + VAT / Cr supplier + WHT).
    if (si.entry_id) {
      await journalEntry.reverseWithin(client, { entryId: si.entry_id, reason: reason || ("Reversed supplier invoice " + (si.doc_number || si.supplier_ref || supplierInvoiceId)), entryDate: date, actor, ip });
    }
    // 2. If money moved, each payment's entry too — the full unwind.
    const payments = await repo.listPayments(client, supplierInvoiceId);
    for (const p of payments) {
      if (p.entry_id) {
        /// eslint-disable-next-line no-await-in-loop
        await journalEntry.reverseWithin(client, { entryId: p.entry_id, reason: reason || ("Reversed payment of supplier invoice " + (si.doc_number || supplierInvoiceId)), entryDate: date, actor, ip });
      }
    }
    const updated = await repo.update(client, supplierInvoiceId, {
      status: "REVERSED",
      reversed_at: new Date().toISOString(),
      reversed_by: await resolveActorId(client, actor.user_id),
      reversal_reason: reason || null,
    });
    await repo.refreshSupplierCache(client, si.supplier_id);
    if (si.po_id) await orderService().followBills(client, { poId: si.po_id, actor });
    await emitEvent(client, { eventTypeKey: events.REVERSED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), actorUserId: actor.user_id || null, payload: { reason, reversed_entry: si.entry_id, payments_reversed: payments.filter((p) => p.entry_id).length } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.REVERSED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), before: si, after: updated });
    await client.query("COMMIT");
    return updated;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

async function get(client, id) {
  const si = await repo.getNamed(client, id);
  if (!si) return null;
  // One entered before its lines carried their VAT has a single total: each line
  // shows the share it is posted with.
  const lines = await repo.listLines(client, id);
  const vats = vatByLine(lines, si.vat_total, await decimalsOf(client, si.currency));
  si.lines = lines.map((l, i) => ({ ...l, vat_amount: vats[i] }));
  si.payments = await repo.listPayments(client, id);
  si.order = si.po_id ? await repo.orderFacts(client, si.po_id, id) : null;
  return si;
}

/** The list, each draft with where it stands with its approval: the screen offers Submit or Post by it. */
async function list(client, q) {
  const bills = await repo.listSI(client, q);
  const drafts = bills.filter((b) => DRAFTS.includes(b.status));
  if (!drafts.length) return bills;
  const decides = await executor.chainDecides(client, events.MATCHED);
  const requests = await repo.approvalsOf(client, drafts.map((b) => b.supplier_invoice_id));
  for (const b of drafts) b.approval = standing(requests.get(b.supplier_invoice_id), decides(await fx.francsOrNull(client, b.draft_ttc, b.currency)));
  return bills;
}

// The last approval posts it (BUILD_CONVENTIONS §2/§5). `atomic`: a posting the
// books refuse (its month closed meanwhile) leaves it waiting, with the reason
// on the approver's screen. It used to be approved, never posted, and off
// everybody's list.
onApproved.register("supplier_invoice", (client, { id, actor }) =>
  post(client, { supplierInvoiceId: id, sourceDocRef: "approval:" + id, actor: actor || {}, viaChain: true }), { atomic: true });
onApproved.registerReject("supplier_invoice", (client, { id, actor }) => sentBack(client, { id, actor: actor || {} }));

module.exports = { ordersToBill, orderToBill, createDraft, updateDraft, match, submit, post, recordPayment, takeOrderPayments, reverse, get, list, chargeBooking, budgetLines };
