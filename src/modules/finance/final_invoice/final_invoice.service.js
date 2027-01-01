/**
 * Final invoice (MOD-51, KB §8.3) — full document lifecycle per
 * doc/BUILD_CONVENTIONS.md. All SQL is in final_invoice.repo; this service
 * orchestrates the transaction, the ledger post, numbering and document capture.
 *
 *   createDraft → updateDraft (while DRAFT) → submit (opens approval chain) →
 *   post (numbers, posts revenue+débours+VAT, clears advance, captures the doc).
 * Registered with the approval dispatcher so a cleared chain posts automatically.
 */
"use strict";

const { lineMoney, rounding: { round, sumOf, units } } = require("@praxis/shared");
const repo = require("./final_invoice.repo");
const reconciliation = require("../../costing/dossier_reconciliation/dossier_reconciliation.service");
const events = require("./final_invoice.events");
const {
  reconcileAgainstQuotation, matchQuoted, atRealCost, billedAlready, billedByCharge, onlyQuantities, amountAsked, missingTaxNumber,
} = require("./final_invoice.rules");
const { getRule } = require("../../../shared/config/settings");
const journalEntry = require("../journal_entry/journal_entry.service");
const accountToPay = require("../../master/account-to-pay");
const partyAccounting = require("../../master/party-accounting.service");
const determination = require("../../../services/accounting/determination");
const { applyAdvances } = require("../../../services/accounting/invoicing.rules");
const numbering = require("../../../services/documents/numbering.service");
const { lockDocument, lockForPost } = require("../../../services/documents/lock-document");
const documents = require("../../../services/documents/document.service");
const generate = require("../../../services/documents/generate");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const executor = require("../../../services/workflow/executor");
const onApproved = require("../../../services/workflow/on-approved");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
// Read when used: the package reads the invoice's paper, which reads this module.
const supportingBills = () => require("../invoice_package/invoice_package.service");
// And the quotation makes invoices with it.
const quotationService = () => require("../../commercial/quotation/quotation.service");
const { withMoneyLog } = require("../../../shared/observability/money-log");
const { catalogueItems, withNature, naturesOf, assertBilled } = require("../../../shared/finance/billed-charges");
const { assertOffered } = require("../../../shared/finance/retired-charges");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { linesInFrancs } = require("../../../shared/finance/quotation-in-francs");
const { vatOn, codeSaid, asChosen, reasonRequired } = require("../../../shared/finance/line-vat");
const depositVat = require("../proforma/deposit-vat");
const depositMoves = require("../proforma/deposit-moves");
const receiptMoves = require("../smart_receivables/receipt-moves");
const { holdFile } = require("../proforma/proforma.repo");

const ref = (id) => "invoice:" + id;

/**
 * The heading every client's account hangs from. The figures of an invoice are
 * worked out against it before anything is posted; `postCore` names the
 * client's own account, and nothing is ever posted to the heading (E2E-77).
 */
const CLIENT_HEADING = "4111";

/** Every invoice is in the ledger's currency (`invoice.currency` has no other writer). */
const INVOICE_CURRENCY = "XAF";

/**
 * §2.7 — THE PRICING GUARD. Lines may not be invented at the invoice.
 *
 * `updateDraft` took whatever lines a caller sent, at whatever prices. That is
 * the hole through which costing COST figures reached invoice fb7db2f3, and it
 * is open to the AI tool surface (`update_final_invoice`) on the same terms.
 * Fixing the qty/price mangling (§2.2) does not close it: the numbers arrive
 * intact and still wrong.
 *
 * Policy is a tenant setting, because "must every charge be quoted first" is a
 * commercial rule, not a constant — some tenants bill ad-hoc work routinely:
 *
 *   QUOTATION_WHEN_PRESENT  (default) enforce when the dossier HAS an accepted
 *                           quotation; allow free billing when it has none.
 *                           Catches the real defect without blocking ad-hoc
 *                           invoices, which is why it is the default rather
 *                           than the strict mode.
 *   QUOTATION_REQUIRED      additionally refuse to bill a dossier with no
 *                           accepted quotation at all.
 *   FREE                    no check — the pre-existing behaviour, kept as an
 *                           explicit opt-out rather than a silent default.
 *
 * THE OVERRIDE is deliberately allowed, deliberately loud, and gated. A late
 * charge that genuinely was not quoted is a real business event, and a control
 * that cannot be released gets worked around (someone bills a second dossier).
 * So a caller may pass `pricing_override: { reason }`, which is stored on the
 * invoice, written to the audit trail, and shown to whoever approves. A reason
 * under 10 characters is not a reason.
 *
 * NO REASON is asked for a charge billed at what the file really paid for it
 * (owner, 23/12/2026: "pass-through charges are billed at what we really pay,
 * supplier VAT included"; CGI art. 137(3)). It is on the quotation as a charge
 * paid for the client, and the cost recorded on the file is the proof. With no
 * recorded cost, or another amount, the reason is asked as before.
 *
 * WHO may write it depends on what it explains (E2E-117). A larger quantity, at
 * the price agreed, is explained by whoever prepares the invoice and read by
 * whoever approves it before anything is posted. Another price, a charge nobody
 * quoted, or an invoice nobody is asked to approve takes somebody who approves
 * invoices: `approve` plus the APPROVER authority, which the controller reads
 * and says here (`approves`). The assistant gives no reason at all: it carries
 * one flat permission and no authority (final_invoice.ai.js).
 *
 * A caller that does not say `approves` has not got it, so a new entry point
 * starts from the closed side.
 */
const PRICING_MODES = new Set(["QUOTATION_WHEN_PRESENT", "QUOTATION_REQUIRED", "FREE"]);

async function pricingPolicy(client) {
  const mode = String(await getRule(client, "finance", "invoice_pricing", "source", "QUOTATION_WHEN_PRESENT"))
    .toUpperCase().trim();
  return {
    mode: PRICING_MODES.has(mode) ? mode : "QUOTATION_WHEN_PRESENT",
    tolerance: Number(await getRule(client, "finance", "invoice_pricing", "unit_price_tolerance", 0.01)),
  };
}

/** The accepted quotation an invoice answers to and its lines in francs: null when it kept no rate to say them at. */
async function acceptedLines(client, { dossierId = null, quotationId = null }) {
  const quotation = await repo.acceptedQuotationFor(client, { dossierId, quotationId });
  return { quotation, quoted: quotation ? await linesInFrancs(client, quotation, await repo.quotationLinesFor(client, quotation.quotation_id)) : [] };
}

/**
 * How these lines differ from what the client accepted: their prices, and what
 * the file's other invoices bill of them already (E2E-117). A charge paid for
 * the client may come to what the file really paid for it instead; `charges`
 * names the ones that do. `alone` compares the lines with the quotation only.
 */
async function differencesOf(client, { quotation, quoted, lines, dossierId = null, invoiceId = null, tolerance, alone = false }) {
  const decimals = await decimalsOf(client, INVOICE_CURRENCY);
  const already = alone ? null : billedAlready(
    await repo.otherInvoices(client, { dossierId, quotationId: quotation.quotation_id, invoiceId }), quoted, { decimals });
  const compared = (paid = {}) =>
    reconcileAgainstQuotation(lines, quoted, { tolerance, decimals, converted: quotation.currency !== INVOICE_CURRENCY, already, ...paid }).violations;
  const violations = compared();
  const passedOn = violations.map((v) => lines[v.line_no - 1]).filter((l) => l.is_disbursement === true && l.dictionary_item_id);
  if (!dossierId || !passedOn.length) return { violations, charges: [] };
  const costs = await repo.realCosts(client, { dossierId, itemIds: [...new Set(passedOn.map((l) => l.dictionary_item_id))], invoiceId });
  const atCost = atRealCost(lines, quoted, costs, { decimals });
  return { violations: compared({ atCost, costs }), charges: costs.filter((c) => atCost.has(String(c.dictionary_item_id))) };
}

/**
 * An invoice that is not what the client accepted, naming every line that
 * differs. `mayExplain`: whoever is saving it may write the reason themselves.
 */
function notAsQuoted(quotation, violations, mayExplain) {
  const { quotation_id, doc_number } = quotation;
  const differences = violations.map((v) => v.message).join("; ");
  return new AppError(
    "NOT_PRICED_BY_QUOTATION",
    mayExplain
      ? `These lines do not match the accepted quotation ${doc_number || quotation_id}: ${differences}. Correct them, or save them with a written reason: whoever approves the invoice reads it.`
      : `These lines do not match the accepted quotation ${doc_number || quotation_id}: ${differences}. Correct them, or ask someone who approves invoices to save them with a reason.`,
    422,
    { quotation_id, doc_number, violations, may_explain: mayExplain },
  );
}

/**
 * Whether somebody is asked to approve an invoice of these lines before it is
 * posted. A company may ask nobody, or only from an amount on. Lines whose
 * total cannot be worked out yet, a charge with no Sale rule, are read by every
 * step.
 */
async function someoneApproves(client, { entityId, dossierId, lines, onDate = null }) {
  const decides = await executor.chainDecides(client, events.ISSUED);
  if (!decides(null)) return false;
  const decimals = await decimalsOf(client, INVOICE_CURRENCY);
  const econLines = econLinesFrom(lines.map((l) => ({ ...l, line_ht: amountAsked(l, decimals) })), dossierId);
  const entryDate = onDate || (await numbering.companyToday(client, entityId));
  try {
    return decides((await determination.resolve(client, { context: "sale", counterpartAccount: CLIENT_HEADING, entryDate, lines: econLines })).totals.total);
  } catch (err) {
    if (err instanceof AppError && err.status < 500) return true;
    throw err;
  }
}

/** What the trail keeps of a price check, written once the invoice is there to be named. */
const keepTrail = async (client, invoiceId, { trail }, actor) => {
  if (trail) await audit(client, { actorUserId: actor.user_id || null, moduleKey: events.MODULE, entityRef: ref(invoiceId), ...trail });
};

/**
 * What a saved draft bills that another invoice bills already (E2E-117), unless
 * somebody said why. Asked again when it is submitted: another invoice may have
 * been written since, and one made from the quotation in one click takes every
 * line of it, whatever the file has billed.
 */
async function billedAgain(client, inv, lines) {
  if (inv.pricing_override_reason) return { quotation: null, violations: [] };
  const policy = await pricingPolicy(client);
  if (policy.mode === "FREE") return { quotation: null, violations: [] };
  const { quotation, quoted } = await acceptedLines(client, { dossierId: inv.dossier_id, quotationId: inv.quotation_id });
  if (!quoted || !quoted.length) return { quotation, violations: [] };
  const { violations } = await differencesOf(client, { quotation, quoted, lines, dossierId: inv.dossier_id, invoiceId: inv.invoice_id, tolerance: policy.tolerance });
  return { quotation, violations: violations.filter((v) => v.code === "ALREADY_BILLED") };
}

/** Priced as the client accepted: nothing to explain, and nothing for the trail. */
const AS_QUOTED = { reason: null, trail: null };

/**
 * Returns the reason to keep on the invoice (or null) and what the trail says of
 * it (`keepTrail`). Throws 422 listing every violation — all of them, not the
 * first: a pricer fixing one line at a time against a silent endpoint is how an
 * afternoon disappears. A reason from somebody it does not belong to is no
 * reason: the same refusal comes back, and `may_explain` in it says who may
 * write one.
 *
 * The prices compared are the quotation's in francs, at the rate it was sent
 * with (E2E-74).
 *
 * `asAccepted`: the server copied the lines off the quotation itself. What
 * other invoices bill of them is said when the draft is submitted, not by
 * refusing the copy.
 */
async function assertPricedSource(client, {
  invoice, entityId, dossierId, quotationId = null, lines, override = null, approves = false, asAccepted = false,
}) {
  const dossier = dossierId || (invoice && invoice.dossier_id) || null;
  // Before any question of price: no invoice on a file whose reconciliation is
  // not settled (owner, 28/12/2026). Under FREE pricing too. An invoice with no
  // file behind it has no reconciliation to wait for.
  if (dossier) await reconciliation.invoiceGateFor(client, { dossierId: dossier });

  const policy = await pricingPolicy(client);
  if (policy.mode === "FREE" || !Array.isArray(lines) || !lines.length) return AS_QUOTED;

  const { quotation, quoted } = await acceptedLines(client, { dossierId: dossier, quotationId });

  const reason = (override && String(override.reason || "").trim()) || null;
  // An approver's covers any difference. An editor's is weighed once they are known.
  const released = Boolean(reason) && approves;
  if (reason && reason.length < 10) {
    throw new AppError("OVERRIDE_REASON_REQUIRED", "Say why the invoice differs from the quotation, in at least 10 characters. Whoever approves it reads the reason.", 422);
  }

  if (!quotation) {
    if (policy.mode === "QUOTATION_REQUIRED" && !released) {
      throw new AppError(
        "NO_ACCEPTED_QUOTATION",
        "This operations file has no accepted quotation, and your company bills only what a client has accepted. Have a quotation accepted first, or ask someone who approves invoices to save it with a reason.",
        422,
        { may_explain: approves },
      );
    }
    return { reason: released ? reason : null, trail: null };
  }

  const named = { quotation_id: quotation.quotation_id, doc_number: quotation.doc_number };
  // Who gave it stays in the trail: `submit` asks again when nobody is left to read an editor's.
  const explained = { reason, trail: { action: "final_invoice.pricing_override", after: { ...named, reason, approver: approves } } };
  if (released) return explained;
  if (!quoted) {
    throw new AppError(
      "NOT_PRICED_BY_QUOTATION",
      `The accepted quotation ${quotation.doc_number || quotation.quotation_id} is in ${quotation.currency} and was sent before its exchange rate was kept with it, so these prices cannot be compared with it. Ask someone who approves invoices to save them with a reason.`,
      422,
      { ...named, violations: [], may_explain: approves },
    );
  }
  const { violations, charges } = await differencesOf(client, {
    quotation, quoted, lines, dossierId: dossier, invoiceId: invoice ? invoice.invoice_id : null, tolerance: policy.tolerance, alone: asAccepted,
  });
  if (violations.length) {
    const mayExplain = approves || (onlyQuantities(violations) && (await someoneApproves(client, { entityId, dossierId: dossier, lines })));
    if (reason && mayExplain) return explained;
    throw notAsQuoted(quotation, violations, mayExplain);
  }
  return { reason: null, trail: charges.length ? { action: "final_invoice.billed_at_real_cost", after: { ...named, charges } } : null };
}

/**
 * The lines as they may be billed, against the Financial Dictionary: a charge
 * is a disbursement or a service because the dictionary says so, never because
 * a box was ticked (E2E-09), and nothing a client is never billed goes through
 * (E2E-75): an own cost, a deposit, a charge whose Billable is off. What the
 * client accepted on the file's quotation is billed as agreed, whatever the
 * dictionary says since. Unlike the price above, no reason releases either.
 *
 * Each line also says its VAT, as it stands on the invoice's day (line-vat): what
 * was chosen, else what the client accepted for that charge, else the charge's
 * own. `reasonsOwed` names the services without VAT that have not said why.
 *
 * `refuse: false` only gives each line its nature and its VAT: a draft's figures
 * can be looked at while it still names something nobody is billed.
 *
 * `had` is the lines the invoice holds already, when somebody is changing them:
 * a charge retired since stays on it, and goes on no new line (QUO-03).
 */
async function checkedLines(client, { entityId, dossierId, quotationId = null, lines, onDate = null, refuse = true, had = null }) {
  const items = await catalogueItems(client, lines);
  const quotation = items.size ? await repo.acceptedQuotationFor(client, { dossierId, quotationId }) : null;
  const quoted = quotation ? await repo.quotationLinesFor(client, quotation.quotation_id) : [];
  if (had && items.size) await assertOffered(client, lines, { kept: [...had, ...quoted] });
  const accepted = naturesOf(quoted);
  const agreed = (l) => accepted.get(String(l.dictionary_item_id));
  if (refuse) assertBilled(lines, items, { what: "invoice", agreed: (l) => agreed(l) !== undefined });
  const vat = await vatOn(client, [...lines, ...quoted], { entityId, onDate });
  const said = vat.said(withNature(lines, items, agreed), { follows: quoted.map(asChosen) });
  return { lines: said, reasonsOwed: vat.reasonsOwed(said), quotation, quoted };
}

/**
 * The amount a line keeps when it is saved again as it was. In a family the
 * client accepted at one price, a line is billed at its exact share
 * (`agreed_ht`, from `quotation.convertToInvoice`: no request can send it), and
 * the price for one beside it has two decimals. Worked out again from that
 * price, 12,500 of them would come to another total than the one accepted. A
 * line whose quantity, price or nature changed is worked out like any other.
 * A new draft has no line yet: the ones the client accepted answer for it
 * (`toBill` put them on the screen).
 */
function amountsAgreed(saved) {
  const same = (money) => [Number(money.qty), round(money.unit_price, 2), money.is_disbursement === true, Number(money.supplier_vat_amount) || 0].join("|");
  const left = new Map();
  for (const l of saved) {
    const key = `${l.dictionary_item_id}|${l.container_type_ref_id || ""}|${same(l)}`;
    left.set(key, [...(left.get(key) || []), l.line_ht]);
  }
  return (ln, money) => (left.get(`${ln.dictionary_item_id}|${ln.container_type_ref_id || ""}|${same(money)}`) || []).shift() ?? null;
}

/**
 * §2.2 — qty and unit price are preserved, and the extension is OURS.
 *
 * This used to hardcode `qty: 1` and write the caller's `amount` into
 * `unit_price`, discarding any real quantity. An invoice built from a costing
 * of "40 × 2,000,000" therefore printed ONE unit at 80,000,000 — the extended
 * cost masquerading as a unit price (invoice fb7db2f3). `invoice_line.qty` has
 * existed since 0230:85; nothing was ever putting anything in it.
 *
 * A charge passed on also carries the supplier's VAT for the whole line (15775):
 * the client is billed what we really pay.
 *
 * `line_ht` is whole in the invoice's currency (E2E-83), and is computed here
 * rather than taken from the payload (`amountsAgreed` is the one exception). A caller
 * that can state the total independently of qty × price is a caller that can
 * state a total which does not equal qty × price, and the printed document
 * would then contradict its own arithmetic.
 *
 * `tax_code_id` is persisted (0230:88), and so is why there is none (15855): the
 * paper and the ledger both read the line, so they charge the same VAT.
 */
async function replaceLines(client, invoice, lines, { accepted = [] } = {}) {
  const decimals = await decimalsOf(client, invoice.currency);
  const saved = await repo.listLines(client, invoice.invoice_id);
  const agreed = amountsAgreed(saved.length ? saved : accepted);
  await repo.deleteLines(client, invoice.invoice_id);
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const isDisbursement = ln.is_disbursement === true;
    const vat = ln.supplier_vat_amount;
    const money = {
      // The deprecated `amount` form means one unit at that price.
      qty: ln.unit_price !== undefined ? Number(ln.qty ?? 1) : 1,
      unit_price: round(ln.unit_price !== undefined ? ln.unit_price : ln.amount, 2),
      is_disbursement: isDisbursement,
      supplier_vat_amount: isDisbursement && vat !== null && vat !== undefined ? lineMoney.supplierVatOf(ln, decimals) : null,
    };
    await repo.insertLine(client, {
      invoice_id: invoice.invoice_id, dictionary_item_id: ln.dictionary_item_id,
      label: ln.label || "Line", ...money,
      // Never on a disbursement: the DB CHECK and the ledger trigger both
      // refuse that pair, and a 422 from the schema is the first line of
      // defence — this is the second, for callers that bypass it.
      tax_code_id: isDisbursement ? null : ln.tax_code_id || null,
      vat_reason: isDisbursement ? null : ln.vat_reason ?? null,
      // Which box this charge was for (0663). NULL for anything with no
      // equipment dimension, and for every line invoiced before it shipped.
      container_type_ref_id: ln.container_type_ref_id || null,
      // 14130: the family this line prints under; null = the catalogue's.
      client_heading: ln.client_heading && String(ln.client_heading).trim() ? String(ln.client_heading).trim() : null,
      line_ht: lineMoney.lineAmount({ ...money, line_ht: ln.agreed_ht ?? agreed(ln, money) }, decimals),
      line_no: i + 1,
    });
  }
}

/** The stored lines of an invoice or a credit note as the ledger reads them. */
const econLinesFrom = (lineRows, dossierId) =>
  lineRows.map((l) => ({
    dictionary_item_id: l.dictionary_item_id, label: l.label, amount: Number(l.line_ht), is_disbursement: l.is_disbursement,
    tax_code_id: codeSaid(l), dossier_id: dossierId,
  }));

/**
 * What an invoice or a credit note still needs before the ledger can take it
 * (E2E-77): its client, whose own account carries it, and its operations file
 * when a line posts to an account followed file by file. Sales (706, 707) and
 * amounts paid for a client (4731) both are, so in practice every one needs it.
 *
 * Said on the screen before the document is submitted, and refused here. The
 * ledger used to be the one to refuse, after somebody had approved it, in words
 * about accounts and triggers.
 */
async function missingToPost(client, doc, determinedLines) {
  const missing = [];
  if (!doc.client_id) missing.push("client_id");
  if (!doc.dossier_id && determinedLines.length) {
    const codes = [...new Set(determinedLines.map((l) => l.account_code))];
    if (await repo.needsOperationsFile(client, codes)) missing.push("dossier_id");
  }
  return missing;
}

/** Refuse a document that names no client or no file, saying what to choose. `what` is how a person calls it. */
async function assertPostable(client, doc, determinedLines, what = "invoice") {
  const missing = await missingToPost(client, doc, determinedLines);
  if (!missing.length) return;
  const file = `Every ${what} is recorded on the file it is for.`;
  const said = missing.length === 2
    ? `This ${what} has no client and no operations file. Edit the draft, choose both, then try again.`
    : missing[0] === "client_id"
      ? `This ${what} has no client. Edit the draft, choose the client, then try again.`
      : `This ${what} has no operations file. ${file} Edit the draft, choose the file, then try again.`;
  throw new AppError("INVOICE_INCOMPLETE", said, 422, { missing });
}

const addDays = (day, days) => new Date(Date.parse(day + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

/**
 * The day payment is due, from the days the client agreed to. With no days
 * recorded anywhere it stays empty: a due date nobody agreed is not ours to
 * invent, and an invoice without one is never called overdue.
 */
async function dueOn(client, invoice, issuedOn) {
  if (invoice.payment_due_on) return invoice.payment_due_on;
  const days = await repo.paymentDays(client, { clientId: invoice.client_id, dossierId: invoice.dossier_id, quotationId: invoice.quotation_id });
  return days === null ? null : addDays(issuedOn, days);
}

/** Insert a DRAFT invoice. TX-AGNOSTIC: assumes the caller's transaction context
 *  (so it can run inside a costing-approval tx OR standalone). */
async function createDraftCore(client, opts) {
  const { entityId, clientId = null, dossierId = null, quotationId = null, lines: asked = [], actor = {}, pricingOverride = null, approves = false, asAccepted = false } = opts;
  // §2.7 — check BEFORE the row exists: a refused invoice should leave nothing
  // behind. The quotation-conversion path passes lines lifted straight off the
  // quotation (`asAccepted`), so it reconciles against itself and sails through.
  const { lines } = await checkedLines(client, { entityId, dossierId, quotationId, lines: asked, had: [] });
  const priced = await assertPricedSource(client, { invoice: null, entityId, dossierId, quotationId, lines, override: pricingOverride, approves, asAccepted });
  const invoice = await repo.insertInvoice(client, {
    entity_id: entityId, client_id: clientId, dossier_id: dossierId, quotation_id: quotationId, type: "FINAL",
    status: "DRAFT", issued_by: await resolveActorId(client, actor.user_id),
    pricing_override_reason: priced.reason,
  });
  if (lines.length) {
    const offer = asAccepted || !dossierId ? null : await acceptedOffer(client, { dossierId });
    await replaceLines(client, invoice, lines, { accepted: offer ? offer.lines : [] });
    if (offer && billsItAll(lines, offer.lines)) await quotationService().printAsAccepted(client, { ...offer, invoiceId: invoice.invoice_id });
  }
  await keepTrail(client, invoice.invoice_id, priced, actor);
  await audit(client, { actorUserId: actor.user_id || null, action: events.DRAFTED, moduleKey: events.MODULE, entityRef: ref(invoice.invoice_id), after: invoice });
  return get(client, invoice.invoice_id);
}

async function createDraft(client, opts) {
  await client.query("BEGIN");
  try {
    const r = await createDraftCore(client, opts);
    await client.query("COMMIT");
    return r;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}


/**
 * The quotation an invoice still answers to on this file: the one it was made
 * from, for as long as it stays there. Made before there was a file, it takes
 * its quotation along to the one it is put on; moved to another, it keeps it
 * only when the quotation is on that file too.
 */
async function quotationOn(client, inv, dossierId) {
  if (!inv || !inv.quotation_id) return null;
  if (!inv.dossier_id || inv.dossier_id === dossierId) return inv.quotation_id;
  return dossierId && (await repo.quotationFile(client, inv.quotation_id)) === dossierId ? inv.quotation_id : null;
}

async function updateDraft(client, { invoiceId, patch = {}, lines: asked = null, actor = {}, pricingOverride = null, approves = false }) {
  const inv = await repo.getInvoice(client, invoiceId);
  if (!inv) throw new AppError("NOT_FOUND", "Invoice not found", 404);
  if (inv.status !== "DRAFT") throw new AppError("LOCKED", "Only a DRAFT invoice can be edited (post a reversal instead)", 422);
  await require("../../vault/document_signature/signed_paper.service").assertEditable(client, "FINAL_INVOICE", invoiceId);
  // §2.7 — the hole this closes. Checked against the dossier the lines will
  // END UP on, not the one they came from: a patch may move the invoice and
  // its lines in the same call, and validating the old dossier's quotation
  // would check the lines against an offer they no longer belong to.
  const dossierId = patch.dossier_id !== undefined ? patch.dossier_id : inv.dossier_id;
  const quotationId = await quotationOn(client, inv, dossierId);
  const { lines } = Array.isArray(asked)
    ? await checkedLines(client, { entityId: inv.entity_id, dossierId, quotationId, lines: asked, had: await repo.listLines(client, invoiceId) })
    : { lines: null };
  const priced = Array.isArray(lines)
    ? await assertPricedSource(client, { invoice: inv, entityId: inv.entity_id, dossierId, quotationId, lines, override: pricingOverride, approves })
    : null;
  // Moved to another file with its lines as they are: that file is asked too.
  if (!priced && patch.dossier_id && patch.dossier_id !== inv.dossier_id) await reconciliation.invoiceGateFor(client, { dossierId: patch.dossier_id });
  await client.query("BEGIN");
  try {
    const fields = { quotation_id: quotationId };
    for (const k of ["client_id", "dossier_id"]) if (patch[k] !== undefined) fields[k] = patch[k];
    // Only ever set on a call that actually re-stated the lines; a later patch
    // that touches nothing else must not silently clear the recorded reason.
    if (priced) fields.pricing_override_reason = priced.reason;
    await repo.updateInvoice(client, invoiceId, fields);
    if (priced) {
      await replaceLines(client, inv, lines);
      await keepTrail(client, invoiceId, priced, actor);
    }
    await client.query("COMMIT");
    return get(client, invoiceId);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Send it for approval, or post it at once when no chain is set. `entryDate` is
 * the invoice's own date: it stays on the invoice while somebody approves it,
 * and it is the day of its entry, its number and its due date (E2E-88). It used
 * to be the day of the approval, so an invoice dated for the new year was
 * refused by a month that did not exist, after its approver had said yes.
 *
 * Its supporting bills go with it (BIL-05, owner, 28/12/2026: "we dont submit
 * invoices without supporting documents"): what the client pays back is proved
 * to the franc, or somebody wrote why it cannot be, before anybody is asked to
 * approve. Whoever approves the invoice approves both.
 */
async function submit(client, { invoiceId, entryDate, sourceDocRef = ref(invoiceId), slug = null, actor = {}, ip = null }) {
  const inv = await repo.getInvoice(client, invoiceId);
  if (!inv) throw new AppError("NOT_FOUND", "Invoice not found", 404);
  if (inv.status !== "DRAFT") throw new AppError("BAD_STATE", "Only a DRAFT invoice can be submitted", 422);
  const saved = await repo.listLines(client, invoiceId);
  if (saved.length === 0) throw new AppError("NO_LINES", "Invoice has no lines", 422);
  // Its sheet may have been opened again since the draft was saved.
  if (inv.dossier_id) await reconciliation.invoiceGateFor(client, { dossierId: inv.dossier_id });
  // Again: a draft can wait while the dictionary changes, and one saved before
  // its charges said what they are can hold a disbursement as a service (E2E-89).
  const { lines: lineRows, reasonsOwed } = await checkedLines(client, {
    entityId: inv.entity_id, dossierId: inv.dossier_id, quotationId: inv.quotation_id, lines: saved, onDate: entryDate,
  });
  const restated = lineRows.some((l, i) => ["is_disbursement", "tax_code_id", "vat_reason"].some((k) => l[k] !== saved[i][k]));
  const econLines = econLinesFrom(lineRows, inv.dossier_id);
  const again = await billedAgain(client, inv, lineRows);
  if (again.violations.length) {
    throw notAsQuoted(again.quotation, again.violations,
      await someoneApproves(client, { entityId: inv.entity_id, dossierId: inv.dossier_id, lines: lineRows, onDate: entryDate }));
  }
  await journalEntry.openPeriodFor(client, { entityId: inv.entity_id, entryDate });
  const noTaxNumber = await taxNumberMissing(client, inv);
  // Each bill is opened here, before a transaction is held.
  await supportingBills().assertReady(client, { invoiceId, slug });

  await client.query("BEGIN");
  try {
    // DN-05: a second submit of the same draft waits here, then is refused.
    await lockForPost(client, "invoice", invoiceId, ["DRAFT"], "This invoice has already been submitted.");
    if (restated) await replaceLines(client, inv, lineRows);
    await repo.updateInvoice(client, invoiceId, { status: "SUBMITTED_FOR_APPROVAL", issued_on: entryDate });
    const determined = await determination.resolve(client, { context: "sale", counterpartAccount: CLIENT_HEADING, entryDate, lines: econLines });
    await assertPostable(client, inv, determined.lines);
    if (reasonsOwed.length) throw reasonRequired(reasonsOwed);
    await supportingBills().submitWithInvoice(client, { invoiceId, actor });
    const started = await executor.start(client, { eventTypeKey: events.ISSUED, entityRef: ref(invoiceId), amountXaf: determined.totals.total, actorUserId: actor.user_id || null });
    await emitEvent(client, { eventTypeKey: events.ISSUED, moduleKey: events.MODULE, entityRef: ref(invoiceId), actorUserId: actor.user_id || null });
    let posted = null;
    if (started.autoApproved) {
      // Its reason was written for an approver to read, and there is none: the chain changed since (E2E-117).
      if (inv.pricing_override_reason && (await repo.explainedByEditor(client, invoiceId))) {
        throw new AppError("REASON_NEEDS_APPROVER", "Nobody is asked to approve this invoice, so its reason must come from someone who approves invoices. Ask them to save the draft again.", 422);
      }
      posted = await postCore(client, { invoice: inv, econLines, entryDate, sourceDocRef, actor, ip });
    }
    await client.query("COMMIT");
    return { invoice: await get(client, invoiceId), approval: started, posted, tax_number_missing: noTaxNumber };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** The client billed without a NIU, said before the invoice is submitted and to whoever submits it (E2E-84). */
const taxNumberMissing = async (client, inv) =>
  missingTaxNumber(await repo.clientTaxNumber(client, { clientId: inv.client_id, entityId: inv.entity_id }));

/**
 * What this invoice deducts of the client's advances, up to its total. ONE rule
 * for the preview and for the posting, so what the screen shows is what is
 * deducted: the preview used to show everything the client had left with us,
 * more than the invoice itself at times. `declared` is the VAT in it that was
 * declared when the money arrived (BIL-03, proforma/deposit-vat.js), and
 * `deposits` each one it takes, with its number, for the paper to list (BIL-02).
 */
async function advancesFor(client, invoice, totals, { forUpdate = false } = {}) {
  const open = await repo.openAdvances(client, {
    clientId: invoice.client_id, dossierId: invoice.dossier_id, entityId: invoice.entity_id, forUpdate,
  });
  const deducted = applyAdvances(totals.total, open, { disbursement: totals.disbursement_total });
  const declared = await depositVat.declaredIn(client, { advances: open, allocations: deducted.allocations });
  const deposits = deducted.allocations.map((alloc) => {
    const of = open.find((a) => a.advance_id === alloc.advance_id);
    const vat = (declared.of.get(alloc.advance_id) || []).reduce((n, v) => n + v.amount, 0);
    return { advance_id: alloc.advance_id, number: of.doc_number, received_on: of.received_on, amount: alloc.amount, vat: round(vat, 2) };
  });
  return { ...deducted, open, declared, deposits };
}

/** Post to GL + number + capture. Assumes an OPEN transaction. */
async function postCore(client, { invoice, econLines, entryDate, sourceDocRef, actor = {}, ip = null }) {
  // DN-05: never number an invoice twice, whichever path posts it.
  const current = await lockDocument(client, "invoice", invoice.invoice_id);
  if (current.status === "POSTED_LOCKED" || current.doc_number) {
    throw new AppError("ALREADY_POSTED", "This invoice has already been posted as " + (current.doc_number || "a numbered invoice") + ".", 409);
  }
  // A deposit recorded at this moment waits, then finds the invoice and is used on it (INV-31).
  if (invoice.dossier_id) await holdFile(client, invoice.dossier_id);
  // The client's own account, given to it now when it has none yet: a DRAFT
  // client of a won quotation is invoiced like any other (E2E-77).
  await assertPostable(client, invoice, []);
  const clientAccount = await partyAccounting.ownAccount(client, { kind: "client", partyId: invoice.client_id });
  const determined = await determination.resolve(client, { context: "sale", counterpartAccount: clientAccount, entryDate, lines: econLines });
  await assertPostable(client, invoice, determined.lines);
  const saleEntry = await journalEntry.buildAndInsert(client, {
    journalCode: "VT", entityId: invoice.entity_id, entryDate,
    description: "Final invoice", sourceDocRef, source: "SYSTEM_RULE",
    lines: determined.lines, validate: true, actor, ip,
  });
  const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId: invoice.entity_id, date: entryDate });

  const { open: advances, declared, deposits: taken, ...advanceApplied } = await advancesFor(client, invoice, determined.totals, { forUpdate: true });
  if (advanceApplied.applied_total > 0) {
    await journalEntry.buildAndInsert(client, {
      journalCode: "OD", entityId: invoice.entity_id, entryDate,
      description: "Apply customer advance to invoice", sourceDocRef, source: "SYSTEM_RULE",
      lines: await depositMoves.linesFor(client, { invoice, clientAccount, advances, takes: advanceApplied.allocations, declared }),
      validate: true, actor, ip,
    });
    for (const [i, alloc] of advanceApplied.allocations.entries()) {
      await repo.takeAdvance(client, { invoiceId: invoice.invoice_id, advanceId: alloc.advance_id, amount: alloc.amount, service: alloc.service_amount, vat: taken[i].vat });
    }
  }

  // Its date, when it is due, the advance deducted and the account it asks to be
  // paid into are written with its number, in the update that locks it, before
  // anything prints or signs it (15770, E2E-78, 15972).
  const updated = await repo.updateInvoice(client, invoice.invoice_id, {
    status: "POSTED_LOCKED", doc_number: number, entry_id: saleEntry.entry.entry_id,
    issued_on: entryDate, payment_due_on: await dueOn(client, invoice, entryDate), advance_applied: advanceApplied.applied_total, advance_vat: declared.total,
    pay_to_account: await accountToPay.keptOnPaper(client, { entityId: invoice.entity_id, currency: invoice.currency }),
    service_ht: determined.totals.subtotal_ht, disbursement_total: determined.totals.disbursement_total,
    vat_total: determined.totals.tax_total, total_ttc: determined.totals.total,
  });
  // What the client paid on an invoice of this file credited since pays this one
  // (INV-54), and its paper says so.
  await receiptMoves.useFreed(client, { clientId: invoice.client_id, dossierId: invoice.dossier_id, entityId: invoice.entity_id, issuing: invoice.invoice_id, onDate: entryDate, actor, ip });
  // The shipment it bills, as it stands today: a reprint after a change of vessel
  // is the paper the client holds (BIL-14).
  await shipmentDetails.snapshotOnto(client, { table: "invoice", id: invoice.invoice_id, dossierId: invoice.dossier_id });
  await documents.capture(client, { entityRef: ref(invoice.invoice_id), docType: "FINAL_INVOICE", status: "VERIFIED" });
  await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(invoice.invoice_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(invoice.invoice_id), after: { doc_number: number, totals: determined.totals, advanceApplied }, ip });
  // Here and not in the button's route: its last approval posts it too (INV-58).
  await generate.documentSoon(client, { docType: "FINAL_INVOICE", recordId: invoice.invoice_id });
  return { invoice: updated, entry: saleEntry.entry, doc_number: number, totals: determined.totals, advance_applied: advanceApplied };
}

/** Dispatcher entry point: post an approved invoice by id (in the acting txn). */
/**
 * OBS L2. Issuing an invoice is the single most-asked-about event in the product and it wrote nothing to the log. `postApproved` returns null when the invoice is already POSTED_LOCKED, so a duplicate post is now visible as an ok event with a null entry_id rather than as nothing at all.
 */
async function postApproved(client, opts) {
  const { id } = opts;
  return withMoneyLog(
    "invoice.posted",
    (out) => ({ doc: id, invoice_id: id, entry_id: out && out.entry ? out.entry.entry_id : null, total_ttc: out && out.invoice ? out.invoice.total_ttc : null, doc_number: out && out.invoice ? out.invoice.doc_number : null }),
    () => postApprovedCore(client, opts),
  );
}

async function postApprovedCore(client, { id, actor = {} }) {
  const exists = await repo.getInvoice(client, id);
  if (!exists) return null;
  // DN-05: lock before the check, so a second approval waits and finds it posted.
  const invoice = await lockDocument(client, "invoice", id);
  if (invoice.status === "POSTED_LOCKED" || invoice.doc_number) return null;
  const lineRows = await repo.listLines(client, id);
  // The date chosen when it was submitted (E2E-88). One submitted before the
  // date was kept takes the company's day (DN-06).
  const entryDate = invoice.issued_on || (await numbering.companyToday(client, invoice.entity_id));
  return postCore(client, { invoice, econLines: econLinesFrom(lineRows, invoice.dossier_id), entryDate, sourceDocRef: "approval:" + id, actor });
}

/**
 * One page of invoices plus the total matching the filter, for the HTTP layer
 * to surface as `X-Total-Count`.
 */
const listPaged = (client, q) => repo.listInvoices(client, q);

/**
 * Bare array of invoices. Kept as-is for the AI tool registry, which describes
 * `list` as returning a list and would otherwise start handing the model a
 * `{rows, total}` envelope it has no schema for.
 */
const list = async (client, q) => (await repo.listInvoices(client, q)).rows;

async function get(client, id) {
  const invoice = await repo.getNamed(client, id);
  if (!invoice) return null;
  invoice.lines = await repo.listLines(client, id);
  return invoice;
}

/**
 * The chain refused it: back to its author as a draft, to be corrected and
 * submitted again, as a quotation or a costing is. It stayed "submitted" for
 * good, so nobody could edit it, submit it or bill the file again. The reason
 * reaches the author with the refusal (notify-approvals.onOutcome). It keeps
 * the date it was given, offered again at the next Submit.
 */
async function rejectedByChain(client, { id, actor = {} }) {
  const invoice = await lockDocument(client, "invoice", id);
  if (invoice.status !== "SUBMITTED_FOR_APPROVAL") return null;
  const updated = await repo.updateInvoice(client, id, { status: "DRAFT" });
  await audit(client, { actorUserId: actor.user_id || null, action: "invoice.rejected", moduleKey: events.MODULE, entityRef: ref(id), before: { status: invoice.status }, after: { status: "DRAFT" } });
  return updated;
}

// `atomic`: the decision and the posting are one. A posting the ledger refuses
// (a closed month, a charge with no sale rule) leaves the invoice waiting for
// approval with the reason on the approver's screen; it used to leave it
// approved, unposted, and out of everybody's list.
onApproved.register("invoice", (client, { id, actor }) => postApproved(client, { id, actor }), { atomic: true });
onApproved.registerReject("invoice", (client, { id, actor }) => rejectedByChain(client, { id, actor: actor || {} }));

/**
 * Read-only VAT/total preview for a DRAFT invoice. Runs determination WITHOUT
 * posting so the UI can show HT / disbursement / TVA / TTC before the user records
 * the invoice, the advance it will deduct (each deposit, and each receipt whose
 * invoice was credited since: receipt-moves) and what is then left to pay, and
 * `missing`: what it still needs before it can be submitted (missingToPost).
 * `books` says why the books cannot take its date, null when they can (E2E-88),
 * and `vat_reasons` names the services without VAT that do not say why.
 * `by_price` names the lines that only their price ties to the quotation, for
 * Finance to check: Sales typed them by hand, and their charge came later.
 * `billed_again` names those another invoice bills already: it cannot be
 * submitted with them, unless it is saved with a reason (E2E-117).
 */
async function previewTotals(client, { invoiceId, entryDate = null }) {
  const inv = await repo.getInvoice(client, invoiceId);
  if (!inv) throw new AppError("NOT_FOUND", "Invoice not found", 404);
  const at = entryDate || (await numbering.companyToday(client, inv.entity_id));
  const { lines: lineRows, reasonsOwed, quotation, quoted } = await checkedLines(client, {
    entityId: inv.entity_id, dossierId: inv.dossier_id, quotationId: inv.quotation_id, lines: await repo.listLines(client, invoiceId), onDate: at, refuse: false,
  });
  const matched = quotation ? matchQuoted(lineRows, (await linesInFrancs(client, quotation, quoted)) || []) : [];
  const econLines = econLinesFrom(lineRows, inv.dossier_id);
  // A line typed by hand has no VAT and no account until its charge is chosen: no figures before that.
  const unnamed = determination.withoutCharge(econLines);
  const determined = econLines.length && !unnamed.length
    ? await determination.resolve(client, { context: "sale", counterpartAccount: CLIENT_HEADING, entryDate: at, lines: econLines })
    : { lines: [], totals: { subtotal_ht: 0, disbursement_total: 0, tax_total: 0, total: 0 } };
  const deducted = await advancesFor(client, inv, determined.totals);
  const receipts = await receiptMoves.foreseen(client, { clientId: inv.client_id, dossierId: inv.dossier_id, entityId: inv.entity_id, owed: deducted.net_due });
  const paid = receipts.reduce((n, r) => n + r.amount, 0);
  return {
    totals: unnamed.length ? null : determined.totals, advance_applied: round(deducted.applied_total + paid, 2), advance_vat: deducted.declared.total, net_due: round(deducted.net_due - paid, 2),
    deposits: [...deducted.deposits, ...receipts],
    line_count: lineRows.length, missing: await missingToPost(client, inv, determined.lines), unnamed, vat_reasons: reasonsOwed,
    by_price: matched.flatMap((m, i) => (m.by_price ? [{ line_no: i + 1, label: lineRows[i].label, quoted_as: m.quoted.label }] : [])),
    billed_again: (await billedAgain(client, inv, lineRows)).violations,
    books: await journalEntry.dayNotOpen(client, { entityId: inv.entity_id, entryDate: at }),
    tax_number_missing: await taxNumberMissing(client, inv),
  };
}

/**
 * What the file paid for each charge the client pays back, beside what the
 * accepted quotation says of it (owner, 23/12/2026: the invoice shows quoted
 * next to real). `left` is what no other invoice bills yet, and `left_vat` the
 * supplier's VAT in it, as far as a supplier bill says.
 */
async function realCosts(client, { dossierId, invoiceId = null }) {
  const inv = invoiceId ? await repo.getInvoice(client, invoiceId) : null;
  const { quoted } = await acceptedLines(client, { dossierId, quotationId: await quotationOn(client, inv, dossierId) });
  const decimals = await decimalsOf(client, INVOICE_CURRENCY);
  const passedOn = (quoted || []).filter((l) => l.is_disbursement === true && l.dictionary_item_id);
  const costs = await repo.realCosts(client, { dossierId, invoiceId });
  const known = new Map(costs.map((c) => [c.dictionary_item_id, c]));
  return [...new Set([...passedOn.map((l) => l.dictionary_item_id), ...known.keys()])].map((id) => {
    const { recorded = 0, billed = 0, vat = 0, billed_vat: billedVat = 0 } = known.get(id) || {};
    const lines = passedOn.filter((l) => l.dictionary_item_id === id);
    const left = Math.max(round(round(recorded, decimals) - round(billed, decimals), decimals), 0);
    return {
      dictionary_item_id: id, recorded: Number(recorded), billed: Number(billed), left,
      left_vat: Math.min(Math.max(round(vat - billedVat, decimals), 0), left),
      quoted: lines.length ? sumOf(lines.map((l) => lineMoney.lineAmount(l, decimals)), decimals) : null,
    };
  });
}

/**
 * What a new invoice on this file starts with (INV-63): the lines the client
 * accepted, as they were accepted, less what the file's other invoices bill of
 * them already, a draft included. Filling an invoice used to be one press on
 * the quotation, which takes the right to edit quotations: whoever keeps the
 * invoices typed every line again. A line billed in part comes with the
 * quantity left. `left_out` counts the ones with nothing left.
 */
async function toBill(client, { dossierId, invoiceId = null }) {
  const offer = await acceptedOffer(client, { dossierId });
  if (!offer) return { quotation: null, lines: [], left_out: 0 };
  const { quotation, lines } = offer;
  const decimals = await decimalsOf(client, INVOICE_CURRENCY);
  const papers = await repo.otherInvoices(client, { dossierId, quotationId: quotation.quotation_id, invoiceId });
  const already = billedAlready(papers, lines, { decimals });
  const left = lines.flatMap((l, k) => {
    const [quoted, billed] = [units(Number(l.qty) || 1, 4), already[k].quantity];
    if (billed >= quoted) return [];
    if (!billed) return [l];
    const vat = l.supplier_vat_amount;
    return [{ ...l, qty: (quoted - billed) / 1e4, line_ht: null, supplier_vat_amount: vat ? round((Number(vat) * (quoted - billed)) / quoted, decimals) : vat }];
  });
  return { quotation: { quotation_id: quotation.quotation_id, doc_number: quotation.doc_number }, lines: left.map(shown), left_out: lines.length - left.length };
}

/** A quoted line as the invoice window reads it: what it costs us and our margin are not the reader's to see. */
const SHOWN = [
  "dictionary_item_id", "label", "item_label_en", "item_label_fr", "qty", "unit_price", "line_ht", "is_disbursement", "supplier_vat_amount",
  "tax_code_id", "vat_reason", "sale_tax_code_id", "sale_tax_rate_percent", "client_heading",
  "container_type_ref_id", "container_type_code", "container_type_en", "container_type_fr", "container_type_extra",
];
const shown = (l) => Object.fromEntries(SHOWN.filter((k) => l[k] !== undefined).map((k) => [k, l[k]]));

/** The quotation the client accepted on a file with its lines in francs. Null with none, and with one that kept no rate. */
async function acceptedOffer(client, { dossierId }) {
  const quotation = await repo.acceptedQuotationFor(client, { dossierId });
  const lines = quotation && (await quotationService().acceptedInFrancs(client, quotation));
  return lines && lines.length ? { quotation, lines } : null;
}

/** Whether these lines are the whole offer, each line as it was accepted: only then do its families count as many of each. */
function billsItAll(lines, accepted) {
  const key = (l) => [l.dictionary_item_id, l.container_type_ref_id || "", Number(l.qty) || 1, round(l.unit_price, 2)].join("|");
  return lines.length === accepted.length && lines.map(key).sort().join() === accepted.map(key).sort().join();
}

/**
 * What the file's other invoices bill already, charge by charge, for the
 * invoice window to say before anything is saved (E2E-117): the very invoices
 * the check above counts. A company that prices its invoices freely compares
 * them with no quotation: `quoted` is then null, as for a charge it does not name.
 */
async function alreadyBilled(client, { dossierId, invoiceId = null }) {
  const inv = invoiceId ? await repo.getInvoice(client, invoiceId) : null;
  const { quotation, quoted } = (await pricingPolicy(client)).mode === "FREE"
    ? { quotation: null, quoted: [] }
    : await acceptedLines(client, { dossierId, quotationId: await quotationOn(client, inv, dossierId) });
  const papers = await repo.otherInvoices(client, { dossierId, quotationId: quotation ? quotation.quotation_id : null, invoiceId });
  return billedByCharge(papers, quoted || [], { decimals: await decimalsOf(client, INVOICE_CURRENCY) });
}

module.exports = {
  createDraft, createDraftCore, updateDraft, submit, postApproved, previewTotals, realCosts, alreadyBilled, toBill, list, listPaged, get,
  assertPostable, missingToPost, econLinesFrom, CLIENT_HEADING,
};
