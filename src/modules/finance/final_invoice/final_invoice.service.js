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

const { lineMoney, rounding: { round, sumOf } } = require("@praxis/shared");
const repo = require("./final_invoice.repo");
const reconciliation = require("../../costing/dossier_reconciliation/dossier_reconciliation.service");
const events = require("./final_invoice.events");
const { reconcileAgainstQuotation, matchQuoted, atRealCost, missingTaxNumber } = require("./final_invoice.rules");
const { getRule } = require("../../../shared/config/settings");
const journalEntry = require("../journal_entry/journal_entry.service");
const partyAccounting = require("../../master/party-accounting.service");
const determination = require("../../../services/accounting/determination");
const { applyAdvances } = require("../../../services/accounting/invoicing.rules");
const numbering = require("../../../services/documents/numbering.service");
const { lockDocument, lockForPost } = require("../../../services/documents/lock-document");
const documents = require("../../../services/documents/document.service");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const executor = require("../../../services/workflow/executor");
const onApproved = require("../../../services/workflow/on-approved");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { withMoneyLog } = require("../../../shared/observability/money-log");
const { catalogueItems, withNature, naturesOf, assertBilled } = require("../../../shared/finance/billed-charges");
const { assertOffered } = require("../../../shared/finance/retired-charges");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { linesInFrancs } = require("../../../shared/finance/quotation-in-francs");
const { vatOn, codeSaid, asChosen, reasonRequired } = require("../../../shared/finance/line-vat");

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
 * WHO may release it is decided at the edge, not here: the routes gate the
 * field's PRESENCE on `approve` + the APPROVER authority
 * (routes.js OVERRIDE_GATE) while the route itself stays on `edit`, so a
 * pricer can still fix a typo but only an approver can bill off-contract. The
 * AI surface refuses the field outright — it carries one flat permission and no
 * capability layer, so it cannot express that pairing (final_invoice.ai.js).
 *
 * This service therefore treats an override as already-authorised. It is the
 * last line, not the gate: a new caller that reaches `updateDraft` without
 * passing through one of those two doors would inherit the old hole, so keep
 * new entry points gated the same way.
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

/**
 * Returns the override reason to persist (or null). Throws 422 listing every
 * violation — all of them, not the first: a pricer fixing one line at a time
 * against a silent endpoint is how an afternoon disappears.
 *
 * The prices compared are the quotation's in francs, at the rate it was sent
 * with (E2E-74).
 */
async function assertPricedSource(client, { invoice, dossierId, quotationId = null, lines, override = null, actor = {} }) {
  const dossier = dossierId || (invoice && invoice.dossier_id) || null;
  /* MOD-76/Q18, owner decision (warn by default, guide's default): before
   * any pricing question is asked, the file's reconciliation gate. Runs even
   * under FREE pricing — the gate asks "is this file settled", not "how is
   * it priced" — and only when there IS a dossier: an invoice with no file
   * behind it has no reconciliation to obey. `once` distinguishes the act
   * of drafting (invoice === null — warn loudly, notify the validators)
   * from later line edits (audit only, so Finance is not pinged per saved
   * typo). When block_final_invoice is on this THROWS 422 instead (same
   * throw shape as the pricing failures below). */
  if (dossier) await reconciliation.invoiceGateFor(client, { dossierId: dossier, actor, once: !invoice });

  const policy = await pricingPolicy(client);
  if (policy.mode === "FREE" || !Array.isArray(lines) || !lines.length) return null;

  const quotation = await repo.acceptedQuotationFor(client, { dossierId: dossier, quotationId });

  const reason = override && String(override.reason || "").trim();
  const overriding = Boolean(reason);
  if (overriding && reason.length < 10) {
    throw new AppError("OVERRIDE_REASON_REQUIRED", "Billing off-quotation needs a written reason of at least 10 characters: it is shown to whoever approves the invoice", 422);
  }

  if (!quotation) {
    if (policy.mode === "QUOTATION_REQUIRED" && !overriding) {
      throw new AppError(
        "NO_ACCEPTED_QUOTATION",
        "This operations file has no accepted quotation, and your company bills only what a client has accepted. Have a quotation accepted first, or ask someone who approves invoices to save it with a reason.",
        422,
      );
    }
    return overriding ? reason : null;
  }

  if (overriding) {
    await audit(client, {
      actorUserId: actor.user_id || null, action: "final_invoice.pricing_override", moduleKey: events.MODULE,
      entityRef: invoice ? ref(invoice.invoice_id) : "invoice:new",
      after: { quotation_id: quotation.quotation_id, doc_number: quotation.doc_number, reason },
    });
    return reason;
  }

  const named = { quotation_id: quotation.quotation_id, doc_number: quotation.doc_number };
  const quoted = await linesInFrancs(client, quotation, await repo.quotationLinesFor(client, quotation.quotation_id));
  if (!quoted) {
    throw new AppError(
      "NOT_PRICED_BY_QUOTATION",
      `The accepted quotation ${quotation.doc_number || quotation.quotation_id} is in ${quotation.currency} and was sent before its exchange rate was kept with it, so these prices cannot be compared with it. Ask someone who approves invoices to save them with a reason.`,
      422,
      { ...named, violations: [] },
    );
  }
  const decimals = await decimalsOf(client, INVOICE_CURRENCY);
  const compared = (atCost) =>
    reconcileAgainstQuotation(lines, quoted, { tolerance: policy.tolerance, decimals, converted: quotation.currency !== INVOICE_CURRENCY, atCost });
  let { ok, violations } = compared();
  const passedOn = violations.map((v) => lines[v.line_no - 1]).filter((l) => l.is_disbursement === true && l.dictionary_item_id);
  if (dossier && passedOn.length) {
    const itemIds = [...new Set(passedOn.map((l) => l.dictionary_item_id))];
    const costs = await repo.realCosts(client, { dossierId: dossier, itemIds, invoiceId: invoice ? invoice.invoice_id : null });
    const paid = atRealCost(lines, quoted, costs, { decimals });
    ({ ok, violations } = compared(paid));
    if (ok) {
      await audit(client, {
        actorUserId: actor.user_id || null, action: "final_invoice.billed_at_real_cost", moduleKey: events.MODULE,
        entityRef: invoice ? ref(invoice.invoice_id) : "invoice:new",
        after: { ...named, charges: costs.filter((c) => paid.has(String(c.dictionary_item_id))) },
      });
    }
  }
  if (!ok) {
    throw new AppError(
      "NOT_PRICED_BY_QUOTATION",
      `These lines do not match the accepted quotation ${quotation.doc_number || quotation.quotation_id}: ` +
        violations.map((v) => v.message).join("; ") +
        ". Correct them, or ask someone who approves invoices to save them with a reason.",
      422,
      { ...named, violations },
    );
  }
  return null;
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
async function replaceLines(client, invoice, lines) {
  const decimals = await decimalsOf(client, invoice.currency);
  const agreed = amountsAgreed(await repo.listLines(client, invoice.invoice_id));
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
  const { entityId, clientId = null, dossierId = null, quotationId = null, lines: asked = [], actor = {}, pricingOverride = null } = opts;
  // §2.7 — check BEFORE the row exists: a refused invoice should leave nothing
  // behind. The quotation-conversion path passes lines lifted straight off the
  // quotation, so it reconciles against itself and sails through.
  const { lines } = await checkedLines(client, { entityId, dossierId, quotationId, lines: asked, had: [] });
  const overrideReason = await assertPricedSource(client, { invoice: null, dossierId, quotationId, lines, override: pricingOverride, actor });
  const invoice = await repo.insertInvoice(client, {
    entity_id: entityId, client_id: clientId, dossier_id: dossierId, quotation_id: quotationId, type: "FINAL",
    status: "DRAFT", issued_by: await resolveActorId(client, actor.user_id),
    pricing_override_reason: overrideReason,
  });
  if (lines.length) await replaceLines(client, invoice, lines);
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

async function updateDraft(client, { invoiceId, patch = {}, lines: asked = null, actor = {}, pricingOverride = null }) {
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
  const overrideReason = Array.isArray(lines)
    ? await assertPricedSource(client, { invoice: inv, dossierId, quotationId, lines, override: pricingOverride, actor })
    : null;
  await client.query("BEGIN");
  try {
    const fields = { quotation_id: quotationId };
    for (const k of ["client_id", "dossier_id"]) if (patch[k] !== undefined) fields[k] = patch[k];
    // Only ever set on a call that actually re-stated the lines; a later patch
    // that touches nothing else must not silently clear the recorded reason.
    if (Array.isArray(lines)) fields.pricing_override_reason = overrideReason;
    await repo.updateInvoice(client, invoiceId, fields);
    if (Array.isArray(lines)) await replaceLines(client, inv, lines);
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
 */
async function submit(client, { invoiceId, entryDate, sourceDocRef = ref(invoiceId), actor = {}, ip = null }) {
  const inv = await repo.getInvoice(client, invoiceId);
  if (!inv) throw new AppError("NOT_FOUND", "Invoice not found", 404);
  if (inv.status !== "DRAFT") throw new AppError("BAD_STATE", "Only a DRAFT invoice can be submitted", 422);
  const saved = await repo.listLines(client, invoiceId);
  if (saved.length === 0) throw new AppError("NO_LINES", "Invoice has no lines", 422);
  // Again: a draft can wait while the dictionary changes, and one saved before
  // its charges said what they are can hold a disbursement as a service (E2E-89).
  const { lines: lineRows, reasonsOwed } = await checkedLines(client, {
    entityId: inv.entity_id, dossierId: inv.dossier_id, quotationId: inv.quotation_id, lines: saved, onDate: entryDate,
  });
  const restated = lineRows.some((l, i) => ["is_disbursement", "tax_code_id", "vat_reason"].some((k) => l[k] !== saved[i][k]));
  const econLines = econLinesFrom(lineRows, inv.dossier_id);
  await journalEntry.openPeriodFor(client, { entityId: inv.entity_id, entryDate });
  const noTaxNumber = await taxNumberMissing(client, inv);

  await client.query("BEGIN");
  try {
    // DN-05: a second submit of the same draft waits here, then is refused.
    await lockForPost(client, "invoice", invoiceId, ["DRAFT"], "This invoice has already been submitted.");
    if (restated) await replaceLines(client, inv, lineRows);
    await repo.updateInvoice(client, invoiceId, { status: "SUBMITTED_FOR_APPROVAL", issued_on: entryDate });
    const determined = await determination.resolve(client, { context: "sale", counterpartAccount: CLIENT_HEADING, entryDate, lines: econLines });
    await assertPostable(client, inv, determined.lines);
    if (reasonsOwed.length) throw reasonRequired(reasonsOwed);
    const started = await executor.start(client, { eventTypeKey: events.ISSUED, entityRef: ref(invoiceId), amountXaf: determined.totals.total, actorUserId: actor.user_id || null });
    await emitEvent(client, { eventTypeKey: events.ISSUED, moduleKey: events.MODULE, entityRef: ref(invoiceId), actorUserId: actor.user_id || null });
    let posted = null;
    if (started.autoApproved) posted = await postCore(client, { invoice: inv, econLines, entryDate, sourceDocRef, actor, ip });
    await client.query("COMMIT");
    return { invoice: await get(client, invoiceId), approval: started, posted, tax_number_missing: noTaxNumber };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** The client billed without a NIU, said before the invoice is submitted and to whoever submits it (E2E-84). */
const taxNumberMissing = async (client, inv) =>
  missingTaxNumber(await repo.clientTaxNumber(client, { clientId: inv.client_id, entityId: inv.entity_id }));

/**
 * What this invoice deducts of the client's advances, up to `total`. ONE rule
 * for the preview and for the posting, so what the screen shows is what is
 * deducted: the preview used to show everything the client had left with us,
 * more than the invoice itself at times.
 */
async function advancesFor(client, invoice, total, { forUpdate = false } = {}) {
  const open = await repo.openAdvances(client, {
    clientId: invoice.client_id, dossierId: invoice.dossier_id, entityId: invoice.entity_id, forUpdate,
  });
  return { open, ...applyAdvances(total, open) };
}

/** Post to GL + number + capture. Assumes an OPEN transaction. */
async function postCore(client, { invoice, econLines, entryDate, sourceDocRef, actor = {}, ip = null }) {
  // DN-05: never number an invoice twice, whichever path posts it.
  const current = await lockDocument(client, "invoice", invoice.invoice_id);
  if (current.status === "POSTED_LOCKED" || current.doc_number) {
    throw new AppError("ALREADY_POSTED", "This invoice has already been posted as " + (current.doc_number || "a numbered invoice") + ".", 409);
  }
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

  const { open: advances, ...advanceApplied } = await advancesFor(client, invoice, determined.totals.total, { forUpdate: true });
  if (advanceApplied.applied_total > 0) {
    // Each advance leaves the account its own entry put it on, so the client's
    // advance account closes with it.
    const left = new Map();
    for (const alloc of advanceApplied.allocations) {
      const { entry_id: entryId } = advances.find((a) => a.advance_id === alloc.advance_id);
      const account = await partyAccounting.settlingAccount(client, { kind: "client", partyId: invoice.client_id, entryId, mirror: "ADVANCE" });
      left.set(account, round((left.get(account) || 0) + alloc.amount, 2));
    }
    await journalEntry.buildAndInsert(client, {
      journalCode: "OD", entityId: invoice.entity_id, entryDate,
      description: "Apply customer advance to invoice", sourceDocRef, source: "SYSTEM_RULE",
      lines: [
        ...[...left].map(([account, amount]) => ({ account_code: account, debit: amount, credit: 0, dossier_id: invoice.dossier_id })),
        { account_code: clientAccount, debit: 0, credit: advanceApplied.applied_total, dossier_id: invoice.dossier_id },
      ],
      validate: true, actor, ip,
    });
    for (const alloc of advanceApplied.allocations) {
       
      await repo.addAdvanceApplied(client, alloc.advance_id, alloc.amount);
    }
  }

  // Its date, when it is due and the advance deducted are written with its
  // number, in the update that locks it, before anything prints or signs it
  // (15770, E2E-78).
  const updated = await repo.updateInvoice(client, invoice.invoice_id, {
    status: "POSTED_LOCKED", doc_number: number, entry_id: saleEntry.entry.entry_id,
    issued_on: entryDate, payment_due_on: await dueOn(client, invoice, entryDate), advance_applied: advanceApplied.applied_total,
    service_ht: determined.totals.subtotal_ht, disbursement_total: determined.totals.disbursement_total,
    vat_total: determined.totals.tax_total, total_ttc: determined.totals.total,
  });
  // The shipment it bills, as it stands today: a reprint after a change of vessel
  // is the paper the client holds (BIL-14).
  await shipmentDetails.snapshotOnto(client, { table: "invoice", id: invoice.invoice_id, dossierId: invoice.dossier_id });
  await documents.capture(client, { entityRef: ref(invoice.invoice_id), docType: "FINAL_INVOICE", status: "VERIFIED" });
  await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(invoice.invoice_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(invoice.invoice_id), after: { doc_number: number, totals: determined.totals, advanceApplied }, ip });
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
  const invoice = await repo.getInvoice(client, id);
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
 * the invoice, the advance it will deduct and what is then left to pay, and
 * `missing`: what it still needs before it can be submitted (missingToPost).
 * `books` says why the books cannot take its date, null when they can (E2E-88),
 * and `vat_reasons` names the services without VAT that do not say why.
 * `by_price` names the lines that only their price ties to the quotation, for
 * Finance to check: Sales typed them by hand, and their charge came later.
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
  const deducted = await advancesFor(client, inv, determined.totals.total);
  return {
    totals: unnamed.length ? null : determined.totals, advance_applied: deducted.applied_total, net_due: deducted.net_due,
    line_count: lineRows.length, missing: await missingToPost(client, inv, determined.lines), unnamed, vat_reasons: reasonsOwed,
    by_price: matched.flatMap((m, i) => (m.by_price ? [{ line_no: i + 1, label: lineRows[i].label, quoted_as: m.quoted.label }] : [])),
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
  const quotation = await repo.acceptedQuotationFor(client, { dossierId, quotationId: await quotationOn(client, inv, dossierId) });
  const quoted = quotation ? (await linesInFrancs(client, quotation, await repo.quotationLinesFor(client, quotation.quotation_id))) || [] : [];
  const decimals = await decimalsOf(client, INVOICE_CURRENCY);
  const passedOn = quoted.filter((l) => l.is_disbursement === true && l.dictionary_item_id);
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

module.exports = {
  createDraft, createDraftCore, updateDraft, submit, postApproved, previewTotals, realCosts, list, listPaged, get,
  assertPostable, missingToPost, econLinesFrom, CLIENT_HEADING,
};
