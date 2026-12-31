/**
 * Project costing (MOD-46, KB §6.7). A dossier BUDGET: what this file will cost
 * us, our own sales VAT left out (costing.rules), with a draft → approve
 * lifecycle. No GL (budget only) — actuals post via cost_tracking (MOD-47) and are reconciled
 * against this by dossier_reconciliation. SQL in the repo.
 *
 * WHAT A COSTING IS NOT (12766). It is not a price, and it does not open an
 * invoice. Costing is raised by an operations officer; the final invoice is
 * raised by a finance officer from the accepted quotation. A document that
 * silently creates another department's document is a control weakness rather
 * than a convenience, so the two paths that used to do it — a synchronous
 * `ensureDraftForCosting` here and an orchestration backstop on
 * `costing.approved` — are both gone.
 */
"use strict";
const { rounding: { round, percentOf } } = require("@praxis/shared");
const repo = require("./costing.repo");
const events = require("./costing.events");
const {
  computeCosting, lineAmounts, toXaf, snapshotLines, diffLines, planLineWrites, summariseBudget,
  statusWords, approvalBoxes, returnsOf, versionsRejected, sentBack, approvedBy, NUDGE_STAGE, NUDGE_DAILY_LIMIT,
} = require("./costing.rules");
const suggest = require("./costing.suggest");
const version = require("./costing.version");
const numbering = require("../../../services/documents/numbering.service");
const currency = require("../../master/currency/currency.service");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically, afterCommit } = require("../../../shared/db/tx");
const { logger } = require("../../../config/logger");
const { AppError } = require("../../../utils/errors");
const { companySalesVat } = require("../../../shared/finance/sales-vat");
const { vatOn } = require("../../../shared/finance/line-vat");
const { assertOffered } = require("../../../shared/finance/retired-charges");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const fx = require("../../../shared/finance/foreign-currency");
const { moneyText } = require("../../../shared/text/figures");
const recordLabel = require("../../../shared/notifications/record-label");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const shipmentRules = require("../../operations/shipment_details/shipment_details.rules");

const LOCKED = new Set(["APPROVED_LOCKED"]);

/**
 * The unlock loop — the way out of APPROVED_LOCKED (10718).
 *
 * `setStatus` refuses ANY transition out of a locked status before it looks at
 * the target, which is correct for the ordinary flow and is exactly why an
 * approved costing could never be corrected. Rather than punch a hole in that
 * guard, unlock is its own small state machine handled ahead of it: request,
 * grant, deny. Legacy did the same (api/costing/transition.php:175-205) and
 * parked the request in its own status so "someone has asked" is visible.
 */
const UNLOCK_FLOW = {
  REQUEST_UNLOCK: { from: "APPROVED_LOCKED", to: "UNLOCK_REQUESTED" },
  // Legacy returns to DRAFT (transition.php:192), and DRAFT is the only status
  // updateDraft will edit — anywhere else would be unlocked in name and still
  // uneditable in fact.
  UNLOCK: { from: "UNLOCK_REQUESTED", to: "DRAFT" },
  DENY_UNLOCK: { from: "UNLOCK_REQUESTED", to: "APPROVED_LOCKED" },
};

/*
 * WHY THERE IS NO INVOICE GUARD HERE ANY MORE (12766, owner decision).
 *
 * `assertInvoiceNotPosted` used to refuse an unlock once the dossier's final
 * invoice had left DRAFT. Its premise was that approving a costing priced the
 * invoice, so reopening the costing underneath a posted receivable would let
 * the priced basis move while booked revenue stayed put.
 *
 * That premise no longer holds twice over. The invoice prices from the accepted
 * QUOTATION, never from the costing (`final_invoice.assertPricedSource`), and
 * as of this change a costing does not open an invoice at all. So a posted
 * invoice says nothing about whether this file's BUDGET is still correct.
 *
 * And the guard blocked a real case. A file is billed; a week later the carrier
 * sends a detention charge because the box sat past its free time. The only
 * correct response is to reopen the costing, add the line, raise the cash to
 * pay it, and amend the invoice. Refusing the unlock left that spend with
 * nowhere to be budgeted, which is how it ends up off the file's margin
 * entirely. Rare, and precisely the case a costing exists to capture.
 *
 * What still protects the ledger is unchanged and lives where it belongs: an
 * ISSUED or POSTED invoice cannot be silently edited (`updateDraft` refuses
 * anything but DRAFT — post a reversal instead), and every unlock needs a
 * written reason plus an APPROVER-capable grant.
 */

/**
 * REQUEST_UNLOCK / UNLOCK / DENY_UNLOCK.
 *
 * Permissions are NOT ported from the legacy role lists. Hardcoded role names
 * are strictly less expressive than this system's module grants plus the SoD
 * capability overlay, so the routes express the same intent as `edit` for the
 * request and `approve` + APPROVER for the decision — the split
 * costing.routes.js already documents for SUBMIT vs APPROVE.
 */
async function unlockTransition(client, { id, action, reason = null, actor = {} }) {
  const step = UNLOCK_FLOW[action];
  if (!step) throw new AppError("BAD_ACTION", "unknown unlock action", 422);

  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Costing not found", 404);
  if (before.status !== step.from) {
    throw new AppError(
      "BAD_STATE",
      `${action} needs a costing in ${step.from}; this one is ${before.status}`,
      422,
    );
  }
  if (action === "REQUEST_UNLOCK" && !String(reason || "").trim()) {
    // The audit answer to "why is this approved costing open again". Legacy
    // appended it to a free-text remarks blob; here it is a column.
    throw new AppError("REASON_REQUIRED", "Say why the costing needs reopening", 422);
  }
  // Unlocked, the sheet would change under the version somebody is deciding.
  if (action === "REQUEST_UNLOCK" && (await version.waiting(client, id))) {
    throw new AppError("VERSION_WAITING", "A new version of this costing is waiting for approval. Have it decided first.", 409);
  }

  const patch = { status: step.to };
  if (action === "REQUEST_UNLOCK") {
    // DATA 2.4: FK to app_user, which lives in LIVE while this row may land in
    // SANDBOX. check-actor-fk-guard.js cannot see this idiom (it matches
    // `x_by:` in an object literal, not `patch.x_by =`), so it is guarded by
    // hand for the same reason the guard exists.
    patch.unlock_requested_by = await resolveActorId(client, actor.user_id);
    patch.unlock_requested_at = new Date().toISOString();
    patch.unlock_reason = reason;
  }
  if (action === "UNLOCK") {
    // DATA 2.4 — as above.
    patch.unlocked_by = await resolveActorId(client, actor.user_id);
    patch.unlocked_at = new Date().toISOString();
    // The sheet is editable again, so it is no longer locked. Leaving the old
    // stamp would make the printed document claim a lock that is not in force.
    patch.locked_at = null;
    // The paper it had ends with it (`endSigned` below).
    patch.paper_totals = null;
  }
  // DENY_UNLOCK deliberately keeps unlock_reason and the request metadata: the
  // fact that a reopening was asked for and refused is the audit trail.

  const row = await repo.update(client, id, patch);
  // An unlock request waits on an approver: on the Approvals list and in
  // Awaiting Me until it is granted or refused. The people of the costing's own
  // approval chain are told, by alert and by email (CST-17).
  if (action === "REQUEST_UNLOCK") {
    await decisions.askToUnlock(client, {
      entityRef: "costing:" + id, requestedBy: actor.user_id || null, amountXaf: Number(before.total_ttc_xaf) || null,
    });
  } else {
    await decisions.settle(client, "costing:" + id, { approved: action === "UNLOCK", actor });
  }
  if (action === "UNLOCK") {
    /*
     * The seals stop speaking for the sheet the moment it is editable again
     * (14190). Left live, the re-approval printed its three seals BESIDE the
     * first three — six on one page, then nine. Kept, not deleted: a copy
     * printed before the unlock still verifies, as replaced by the next version.
     */
    await endSigned(client, id, { actor, reason: before.unlock_reason || "Unlocked to be changed.", approved: true });
  }
  await emitEvent(client, {
    eventTypeKey: events.unlockEvent(action),
    moduleKey: events.MODULE,
    entityRef: "costing:" + id,
    actorUserId: actor.user_id || null,
  });
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: events.unlockEvent(action),
    moduleKey: events.MODULE,
    entityRef: "costing:" + id,
    before,
    after: row,
  });
  return row;
}

/**
 * The VAT a line's SUPPLIER charges us, resolved server-side (12768), whether the
 * line is paid for the client or a service of ours (`rules.lineAmounts` says what
 * each does with it).
 *
 * The rate is the source of truth when present: the amount is DERIVED from it
 * here (net × rate), never trusted from the client, so a payload cannot ship a
 * rate of 19.25% with an amount that says something else. A free-text amount
 * (no rate) is stored as given: the exception for a supplier bill whose VAT is
 * not a clean rate. All NULL when nobody said the supplier charges any.
 */
function supplierVat(l, decimals) {
  const rate = l.upstream_vat_rate_percent;
  if (rate !== undefined && rate !== null && Number.isFinite(Number(rate))) {
    const { net } = lineAmounts({ qty: l.qty || 1, unit_cost: l.unit_cost }, decimals);
    return {
      upstream_vat_rate_percent: Number(rate),
      upstream_vat_amount: percentOf(net, rate, decimals),
      // E2E-10 (15600): the code the rate was picked as, so the sheet shows
      // back exactly the code chosen. Null is "No VAT" (rate 0, no code).
      upstream_vat_tax_code_id: l.upstream_vat_tax_code_id || null,
    };
  }
  const amt = l.upstream_vat_amount;
  return {
    upstream_vat_rate_percent: null,
    upstream_vat_amount: amt !== undefined && amt !== null ? round(amt, decimals) : null,
    upstream_vat_tax_code_id: null,
  };
}

/** Nobody has said what this charge costs. A 0 somebody typed is a price. */
const unpriced = (l) => l.unit_cost === null || l.unit_cost === undefined;

/** The columns one payload line writes, whether it is new or being amended. */
function lineFields(l, lineNo, decimals) {
  return {
    dictionary_item_id: l.dictionary_item_id || null,
    label: l.label || "Line",
    // 12766: the sheet's order. Assigned from the payload's order, which is
    // the order the person arranged the lines in on screen.
    line_no: lineNo,
    qty: l.qty || 1,
    unit_cost: l.unit_cost ?? 0,
    // 15842: the 0 above is then no price, and the sheet does not go for approval.
    price_missing: unpriced(l),
    is_disbursement: l.is_disbursement === true,
    // The VAT this service is SOLD at, kept for the quotation. It adds nothing
    // to the costing (`withCompanyVat`). Never on a disbursement: a tax code there
    // would post output tax we do not owe, so one arriving is dropped.
    tax_code_id: l.is_disbursement === true ? null : (l.tax_code_id || null),
    // Which box this charge was priced for (0663). NULL for anything with no
    // equipment dimension, which is most of the catalogue.
    container_type_ref_id: l.container_type_ref_id || null,
    // 14130: the pricer's family for this line on this file; blank = the
    // catalogue's. Carried to the quotation and invoice.
    client_heading: l.client_heading && String(l.client_heading).trim() ? String(l.client_heading).trim() : null,
    ...supplierVat(l, decimals),
    // 16642: said by `withCompanyVat`, never by a payload.
    vat_not_recovered: l.is_disbursement !== true && l.vat_not_recovered === true,
  };
}

/**
 * A budget line that cash has already been requested against cannot be removed
 * by an amendment (12771).
 *
 * `cash_request_line.costing_line_id` is RESTRICT, so the delete would fail
 * anyway — with a raw 23503 and a constraint name, from inside a transaction.
 * This is the same refusal said in a sentence, naming the requests, so the
 * author knows the answer is "reduce it to zero", not "try again".
 *
 * Reducing a line BELOW what is committed stays legal and is the whole point of
 * Q6: the ledger then shows the line over-consumed, and the balance is settled
 * in reconciliation. It is only the disappearance of the line that is refused,
 * because a claim pointing at nothing is a claim nobody can reconcile.
 */
async function assertNoClaims(client, dropping) {
  if (!dropping.length) return;
  const claimed = await repo.claimsOnLines(client, dropping.map((l) => l.costing_line_id));
  if (!claimed.length) return;
  const byId = new Map(dropping.map((l) => [l.costing_line_id, l]));
  const named = claimed.map((c) => {
    const line = byId.get(c.costing_line_id);
    const asked = (c.doc_numbers || []).join(", ");
    return `${(line && line.label) || "line"}${asked ? ` (${asked})` : ""}`;
  });
  throw new AppError(
    "LINE_HAS_CLAIMS",
    `Cash has already been requested against ${named.join("; ")}. Set the line to zero instead of removing it, so the claim keeps the budget line it was drawn against.`,
    409,
    { lines: claimed },
  );
}

/** Does its supplier charge VAT on this line? */
const billsVat = (l) => Number(l.upstream_vat_rate_percent) > 0 || Number(l.upstream_vat_amount) > 0;

/**
 * The lines as this company's VAT registration reads them: each service with the
 * VAT code it is sold at, and whether the VAT its supplier charges is recovered.
 *
 * A company that charges no VAT recovers none (16642), so what its suppliers
 * charge on its own services is part of its cost.
 *
 * Nobody chooses our VAT on a costing any more (owner, 31/12/2026), and nothing
 * here adds it up. The quotation made from the costing still needs it, so a line
 * keeps it without showing it: the code it was saved with, "no VAT" included,
 * else the one its charge is sold at, else the company's rate. A caller that
 * names one is heard.
 */
async function withCompanyVat(client, { costing_id: costingId }, lines, prior) {
  const { writes } = planLineWrites(prior, lines);
  const before = new Map(prior.map((p) => [p.costing_line_id, p]));
  const read = writes.map(({ index, id }) => {
    const line = lines[index];
    if (line.is_disbursement === true || line.tax_code_id !== undefined) return line;
    const was = before.get(id);
    return was && was.is_disbursement !== true ? { ...line, tax_code_id: was.tax_code_id ?? null } : line;
  });
  const ours = read.filter((l) => l.is_disbursement !== true);
  const unsaid = ours.filter((l) => l.tax_code_id === undefined);
  if (!unsaid.length && !ours.some(billsVat)) return read;
  const costing = await repo.get(client, costingId);
  const entityId = costing ? await entityForCosting(client, costing) : null;
  const vat = unsaid.length ? await vatOn(client, unsaid, { entityId }) : null;
  const said = new Map(vat ? vat.said(unsaid).map((l, i) => [unsaid[i], l.tax_code_id || null]) : []);
  const { charged } = await companySalesVat(client, { entityId });
  return read.map((l) => (l.is_disbursement === true ? l : {
    ...l,
    ...(said.has(l) ? { tax_code_id: said.get(l) } : {}),
    vat_not_recovered: !charged,
  }));
}

/**
 * Write the payload's lines onto the sheet, KEEPING the id of every line that
 * survives (12771).
 *
 * ── WHY THIS IS NO LONGER A DELETE-AND-REINSERT ────────────────────────────
 *
 * It was, and every `costing_line_id` therefore changed on every DRAFT save. A
 * cash request claims a budget line BY ID, so that link would have broken at
 * exactly the moment it matters — the amendment, which is the case Q6 is
 * entirely about. Identity is matched on the logical key `diffLines` has always
 * used (dictionary item + container type, normalised label as the fallback),
 * so the amendment diff and the budget link agree on what "the same line" means.
 *
 * Two lines can legitimately share that key — the same charge priced for a 20'
 * and a 40' box is one item and two container types, but a hand-typed sheet can
 * repeat a label — so the pool is a QUEUE per key and matching pops in order.
 * A repeat therefore keeps its position rather than being matched arbitrarily.
 *
 * The claims guard runs BEFORE any write, so a refused amendment leaves the
 * sheet exactly as it was rather than half-applied and rolled back.
 */
async function replaceLines(client, { costing_id: costingId, currency: code }, asked, { checked = false } = {}) {
  const decimals = await decimalsOf(client, code);
  const prior = await repo.lineIdentities(client, costingId);
  const { writes, keptIds, dropped } = planLineWrites(prior, asked);

  // Before ANY write, so a refused amendment leaves the sheet exactly as it
  // was rather than half-applied and rolled back.
  await assertNoClaims(client, dropped);
  // `checked`: a version was held to this, and its VAT settled, when it was
  // proposed (costing.version). It becomes the sheet as it was approved.
  if (!checked) await assertOffered(client, asked, { kept: prior });
  const lines = checked ? asked : await withCompanyVat(client, { costing_id: costingId }, asked, prior);

  await repo.deleteLinesExcept(client, costingId, keptIds);
  for (const w of writes) {
    const fields = lineFields(lines[w.index], w.index + 1, decimals);
     
    await (w.id
      ? repo.updateLine(client, w.id, fields)
      : repo.insertLine(client, { costing_id: costingId, ...fields }));
  }
}

/**
 * Recompute the stored totals from the lines as they now stand.
 *
 * Read back through `listLines` rather than trusting the payload: it is the same
 * read `get` uses, so the number stored on the row and the number the worksheet
 * footer shows cannot diverge.
 *
 * What an older paper said (`paper_totals`, 16640) ends here: these are new
 * figures, and the next paper says them.
 */
async function persistTotals(client, { costing_id: costingId, currency }, exchangeRateToXaf) {
  const lines = await repo.listLines(client, costingId);
  const totals = computeCosting(lines, await decimalsOf(client, currency));
  await repo.update(client, costingId, {
    total_ht: totals.total_ht,
    total_vat: totals.vat_total,
    total_ttc: totals.total_ttc,
    total_ttc_xaf: toXaf(totals.total_ttc, exchangeRateToXaf, await decimalsOf(client, "XAF")),
    paper_totals: null,
  });
  return totals;
}

/**
 * The rate this sheet is priced at, defaulted from Currencies & FX.
 *
 * A rate typed from memory is a number nobody can check six months later.
 * `fx_rate_daily` is synced daily and manually overridable, so the default is a
 * real quote for the sheet's own date. An explicit rate in the payload always
 * wins — the operator may have contracted at a different one.
 *
 * Falls back to 1 rather than failing: a missing FX quote must not stop someone
 * costing a file, and the resulting sheet is still correct in its own currency.
 */
async function resolveRate(client, { currencyCode, explicit }) {
  const code = String(currencyCode || "XAF").toUpperCase();
  // EUR (and XOF) convert to XAF at a fixed parity: the sheet shows it
  // read-only, and a different figure sent by an API caller is refused rather
  // than silently stored (meeting 6, F1).
  const fixed = currency.parityToXaf(code, explicit);
  if (fixed !== null) return fixed;
  if (explicit !== undefined && explicit !== null && Number(explicit) > 0) return Number(explicit);
  if (code === "XAF") return 1;
  try {
    const hit = await currency.rateFor(client, {
      base: code, quote: "XAF", date: new Date().toISOString().slice(0, 10),
    });
    const rate = Number(hit && hit.rate);
    if (Number.isFinite(rate) && rate > 0) return rate;
    throw new Error(`FX lookup for ${code}->XAF returned an unusable rate`);
  } catch (err) {
    // @silent:expected — ONLY "no quote on file for this pair/date" is
    // ordinary (a currency added this morning, a weekend with no sync): the
    // sheet stays valid in its own currency and the operator can type the
    // rate. Anything else must not price the sheet at 1: it propagates and is
    // recorded as a fault (audit 08/12, money).
    if (!err || err.code !== "NO_FX_RATE") throw err;
    logger.info({ err: err.message, currency: code }, "no FX quote for costing; defaulting rate to 1");
  }
  return 1;
}

/**
 * Turn the one-live-costing-per-file unique index into a sentence.
 *
 * 12766 added `uq_costing_one_live_per_dossier`. Without this the caller gets a
 * raw 23505 with a constraint name in it; with it they are told which sheet
 * already exists so they can go and open it — which is the thing legacy's
 * duplicate check was reaching for and got wrong (it searched a period-filtered
 * endpoint, so a costing raised last month was invisible and you got a second).
 */
async function assertNoLiveCosting(client, dossierId) {
  const existing = await repo.liveForDossier(client, dossierId);
  if (existing) {
    throw new AppError(
      "COSTING_EXISTS",
      // Word for word the screen's own (features/costing/pages.tsx): one French
      // for both. Which one it is rides the details, for the button that opens it.
      "A file has one costing. Open that one; if it is approved, request an unlock to amend it.",
      409,
      {
        costing_id: existing.costing_id,
        status: existing.status,
        doc_number: existing.doc_number ?? null,
      },
    );
  }
}

// Read when used: it reads the template service, which reads this module.
const signedPaper = () => require("../../vault/document_signature/signed_paper.service");

/** Its signatures were given to what is about to change: that version ends, and the next one is signed again. */
const endSigned = (client, id, { actor = {}, reason = null, approved = false } = {}) =>
  signedPaper().end(client, { entityRef: "costing:" + id, actor, reason: reason || "Sent back to be corrected.", approved });

/**
 * Whether its author can correct this costing: a draft, which is where a
 * rejection returns it. A costing refused before that rule kept the status
 * REJECTED: it opens again the same way, unless another costing has replaced
 * it on its file or its request since.
 */
async function correctable(client, costing) {
  if (costing.status === "DRAFT") return true;
  return costing.status === "REJECTED" && !(await repo.otherLive(client, costing));
}

async function assertCorrectable(client, costing) {
  if (await correctable(client, costing)) return;
  if (costing.status !== "REJECTED") throw new AppError("LOCKED", "Only a DRAFT costing can be edited", 422);
  const other = await repo.otherLive(client, costing);
  throw new AppError(
    "COSTING_EXISTS",
    other.doc_number
      ? `Costing ${other.doc_number} replaced this one. Open that one to go on.`
      : "Another costing replaced this one. Open that one to go on.",
    409,
    { costing_id: other.costing_id, status: other.status, doc_number: other.doc_number ?? null },
  );
}

/**
 * Nothing goes for approval with a charge nobody has priced: its approver would
 * read a charge that costs nothing. The refusal names them, each with the box it
 * is for, and the lines come beside it so a screen can say it in its language.
 */
async function assertPriced(client, costing) {
  const open = (await repo.listLines(client, costing.costing_id))
    .filter((l) => l.price_missing === true)
    .map(({ line_no, label, item_label_en, item_label_fr, container_type_en, container_type_fr, container_type_code }) =>
      ({ line_no, label, item_label_en, item_label_fr, container_type_en, container_type_fr, container_type_code }));
  if (!open.length) return;
  const charges = [...new Set(open.map((l) => (l.container_type_en ? `${l.label} (${l.container_type_en})` : l.label)))].join(", ");
  throw new AppError(
    "LINE_NEEDS_PRICE",
    `No price yet for ${charges}. Type it, or 0 if it costs nothing, then submit again.`,
    422,
    { lines: open },
  );
}

async function assertValidator(client, userId) {
  if (!userId) return;
  if (!(await repo.isValidatorCandidate(client, userId))) {
    throw new AppError(
      "VALIDATOR_NOT_LINE_MANAGER",
      "The costing validator must have an active role flagged as Line manager. Update the role under Security, then select the validator again.",
      422,
      { validator_id: ["Must hold a line-manager role"] },
    );
  }
}

async function createDraft(client, { data, actor = {} }) {
  if (data.dossier_id) await assertNoLiveCosting(client, data.dossier_id);
  await assertValidator(client, data.validator_id);
  const rate = await resolveRate(client, {
    currencyCode: data.currency, explicit: data.exchange_rate_to_xaf,
  });
  await client.query("BEGIN");
  try {
    const costing = await repo.insert(client, {
      dossier_id: data.dossier_id || null, currency: data.currency || "XAF",
      // ENG-04: a costing Operations price for a request, before any file.
      quote_request_id: data.quote_request_id || null,
      // §2.2: margin_percent is deprecated and never written — costing stops
      // at HT/VAT/TTC; margin belongs to the quotation.
      exchange_rate_to_xaf: rate, status: "DRAFT",
      // §3.3: remarks + the named validator (legacy save.php:29,:6,:33). The
      // assignment moment is recorded so a stalled validation is visible.
      remarks: data.remarks || null,
      validator_id: data.validator_id || null,
      validator_assigned_at: data.validator_id ? new Date() : null,
    });
    if (Array.isArray(data.lines) && data.lines.length) await replaceLines(client, costing, data.lines);
    await persistTotals(client, costing, rate);
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: "costing:" + costing.costing_id, after: costing });
    await client.query("COMMIT");
    return get(client, costing.costing_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * The costing a costing request is priced in (ENG-04): a DRAFT with no
 * operations file, pointing at the request. One live one per request
 * (`uq_costing_one_live_per_request`); asked twice, the first is returned.
 * Runs on the caller's transaction (costing_request.start owns it), so it does
 * not open its own.
 */
async function createForRequest(client, { quoteRequestId, actor = {} }) {
  const existing = await repo.liveForRequest(client, quoteRequestId);
  if (existing) return existing;
  const rate = await resolveRate(client, { currencyCode: "XAF" });
  const costing = await repo.insert(client, {
    dossier_id: null, quote_request_id: quoteRequestId, currency: "XAF",
    exchange_rate_to_xaf: rate, status: "DRAFT",
  });
  await persistTotals(client, costing, rate);
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE,
    entityRef: "costing:" + costing.costing_id, after: { ...costing, source: "costing_request" },
  });
  return costing;
}

/**
 * A won request's costing moves to the file the win opened (ENG-04): the
 * request's costing becomes the file's one costing, as if it had been priced
 * there. Skipped, never failed, when the file already has a live costing (one
 * per file) or the request has none. Returns the costing moved, or null.
 */
async function attachToFile(client, { quoteRequestId, dossierId }) {
  if (!quoteRequestId || !dossierId) return null;
  const live = await repo.liveForRequest(client, quoteRequestId);
  if (!live) return null;
  if (await repo.liveForDossier(client, dossierId)) return null;
  const moved = await repo.update(client, live.costing_id, { dossier_id: dossierId });
  await audit(client, {
    actorUserId: null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: "costing:" + live.costing_id,
    before: { dossier_id: null }, after: { dossier_id: dossierId, source: "request_won" },
  });
  return moved;
}

/** Whoever prepared the costing a request was priced with, or null. */
async function preparerForRequest(client, quoteRequestId) {
  const live = await repo.liveForRequest(client, quoteRequestId);
  return live ? repo.preparerOf(client, live.costing_id) : null;
}

async function updateDraft(client, { id, patch = {}, lines = null, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Costing not found", 404);
  await assertCorrectable(client, before);
  if (before.status === "DRAFT") await signedPaper().assertEditable(client, "COSTING", id);
  if (patch.validator_id !== undefined) await assertValidator(client, patch.validator_id);
  await client.query("BEGIN");
  try {
    // One refused before a rejection returned it to Draft becomes a draft here.
    if (before.status === "REJECTED") await endSigned(client, id, { actor });
    const fields = before.status === "DRAFT" ? {} : { status: "DRAFT" };
    // §2.2: margin_percent removed from the patchable set — deprecated column.
    for (const k of ["currency", "remarks"]) if (patch[k] !== undefined) fields[k] = patch[k];
    // Meeting 6, G2: the family order chosen on the sheet (jsonb array of
    // heading keys), carried to the quotation priced from it.
    if (patch.family_order !== undefined) fields.family_order = patch.family_order ? JSON.stringify(patch.family_order) : null;
    if (patch.currency !== undefined || patch.exchange_rate_to_xaf !== undefined) {
      fields.exchange_rate_to_xaf = await resolveRate(client, {
        currencyCode: patch.currency !== undefined ? patch.currency : before.currency,
        explicit: patch.exchange_rate_to_xaf,
      });
    }
    // §3.3: naming (or changing) the validator stamps when it happened.
    if (patch.validator_id !== undefined) {
      fields.validator_id = patch.validator_id;
      fields.validator_assigned_at = patch.validator_id ? new Date() : null;
    }
    if (Object.keys(fields).length) await repo.update(client, id, fields);
    const sheet = { costing_id: id, currency: fields.currency || before.currency };
    if (Array.isArray(lines)) await replaceLines(client, sheet, lines);
    await persistTotals(
      client, sheet,
      fields.exchange_rate_to_xaf !== undefined ? fields.exchange_rate_to_xaf : before.exchange_rate_to_xaf,
    );
    // Editing a costing was the one transition on this document that left no
    // trail: `actor` was accepted and dropped. On a sheet that can be unlocked
    // and re-approved, "who changed the figure between approvals" is precisely
    // the question the audit log exists to answer.
    const after = await repo.get(client, id);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE,
      entityRef: "costing:" + id, before, after,
    });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * The corporate entity a sheet is numbered under: its file's, else (ENG-04, a
 * costing priced for a request) the request's, its company's, or the tenant's
 * only entity.
 */
async function entityForCosting(client, costing) {
  if (costing.dossier_id) {
    const { rows } = await client.query("SELECT entity_id FROM dossier_visible WHERE dossier_id = $1", [costing.dossier_id]);
    if (rows[0] && rows[0].entity_id) return rows[0].entity_id;
  }
  const source = costing.quote_request_id ? await repo.requestForCosting(client, costing.quote_request_id) : null;
  if (source && source.entity_id) return source.entity_id;
  return require("../../master/corporate_entity/corporate_entity.repo").mainEntityId(client);
}

/**
 * Approve the sheet and give it its number, in one go (owner, 31/12/2026, D1:
 * every paper is numbered at its approval). A costing refused and sent again is
 * still without one, so no number is spent on a paper nobody approved; until
 * then it is named by who it is for ("Draft costing for Acme"). A number once
 * given is kept for life: a sheet unlocked and approved again keeps its own, as
 * does one numbered at its submission, before this rule.
 *
 * The row is held, so two people approving at once give it one number.
 *
 * With no company to number it under (`numbering.allocate` requires one) the
 * approval stands without a number: a gap in the file's data, not a reason to
 * refuse the decision. Its next approval tries again.
 */
const approveNumbered = (client, before, patch) => atomically(client, async () => {
  const id = before.costing_id;
  const held = await version.lock(client, id);
  if (held.status !== before.status) throw new AppError("LOCKED", ONLY_WAITING, 422);
  if (!held.doc_number) {
    const entityId = await entityForCosting(client, held);
    if (entityId) patch.doc_number = (await numbering.allocate(client, { moduleKey: events.MODULE, entityId })).number;
    else logger.warn({ costing_id: id }, "costing approved with no corporate entity to number it under; it has no reference");
  }
  return repo.update(client, id, patch);
});

/**
 * The seal each transition applies (Q22, Q27).
 *
 * ── WHY THE TRANSITION SIGNS, AND NOT A PERSON ─────────────────────────────
 *
 * The legacy costing PDF carries three stamped boxes — raised, validated,
 * approved — and they are stamped because somebody walked the page round the
 * office. Ours has the signature engine, so the question was only whether to
 * ask the user for a second click after the one that already means "I approve
 * this".
 *
 * It does not. The button IS the decision: a validator who has just pressed
 * "Submit for approval" has validated, and asking them to then choose a
 * signature card is asking the same question twice — which is how a control
 * becomes a thing people click through. Sealing inside the transition also
 * makes the two impossible to separate: there is no path that records an
 * approval without a seal, and no seal that is not backed by a status change.
 *
 * SES, not AES (Q27). The evidence actually collected is an authenticated
 * session, and `assurance_level` records what was collected rather than what
 * was asked for (guide §1.3(b)). Step-up stays off for this doc type — the
 * tenant policy seeded by 12767 leaves `stepup_enabled` false — because a
 * costing is an internal budget and an emailed code per transition, three
 * times per file, is the control that gets switched off.
 *
 * ── AND WHY A FAILURE HERE DOES NOT UNDO THE APPROVAL ──────────────────────
 *
 * Best-effort, deliberately. The decision is the business fact; the seal is
 * its evidence. A tenant that has not seeded `signature_policy.COSTING`, or
 * that has emptied it, would otherwise find every costing transition failing
 * with EMPTY_SIGNATURE_MENU on a screen that says nothing about signatures —
 * an approval blocked by a settings row nobody knew existed. It is logged at
 * error level: an unsealed approval is a real gap in the evidence chain, just
 * not one worth refusing the approval over.
 */
const SEAL_REASON = {
  // E2E-02 (owner, 17/12/2026): one hand-off now, whichever verb carried it.
  // REVIEWED_ACCEPTED was the validator's seal, and there is no validator.
  SUBMIT_VALIDATION: "ACKNOWLEDGED",
  SUBMIT_APPROVAL: "ACKNOWLEDGED",
  APPROVE: "APPROVED_DISPATCH",
};

/*
 * Which transitions the SIGNER must confirm (owner decision, 28 Sep 2026):
 * approving, with a fingerprint or face, or the emailed code on a device
 * without passkeys. Submitting is a hand-off, sealed silently. Validating
 * needed it too until the validation step was retired (E2E-02, 17/12/2026).
 */
const NEEDS_PROOF = new Set(["APPROVE"]);

/*
 * SUBMITTING (E2E-02, owner decision of 17/12/2026).
 *
 * The end-to-end test found a costing passed by hand twice: the author picked
 * a validator, the validator pressed Validate (eight seconds, no busy sign),
 * and only then did the Costing approval chain open. The owner removed the
 * middle step. Submit now puts the costing straight into the chain bound to
 * `costing.submitted` (the CEO today; a step before the CEO is added in
 * Configure > Approval Chains, never here).
 *
 * Both SUBMIT_ verbs do this, so an older client or an AI tool still sending
 * SUBMIT_VALIDATION is not refused. A costing left SUBMITTED_FOR_VALIDATION
 * by the old flow (LIVE has some) is submitted the same way: its validation
 * task closes and the chain opens, so nothing is stranded.
 */
const SUBMIT = new Set(["SUBMIT_VALIDATION", "SUBMIT_APPROVAL"]);
const SUBMITTABLE = new Set(["DRAFT", "SUBMITTED_FOR_VALIDATION", "REJECTED"]);
const ONLY_WAITING = "Only a costing waiting for approval can be approved or rejected.";
/** The statuses a costing waits on somebody in, and so can be sent back from. */
const AWAITING_STATUSES = new Set(["SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL"]);

/** A rejection always says why (owner, 10/12/2026). A chain has asked already. */
function rejectionReason(reason, viaChain) {
  const why = String(reason || "").trim();
  if (!viaChain && why.length < 3) {
    throw new AppError("REASON_REQUIRED", "Say why this is rejected", 422, {
      reason: ["Say why this is rejected, so the requester knows what to change."],
    });
  }
  return why || null;
}

/**
 * An approver sends the costing back: it returns to Draft, in its author's
 * hands, with its lines and the reason. They correct it and submit it again. It
 * still has no number, unless it was approved once before. Until 26/12/2026 a rejection ended the costing: no screen could
 * open it again, and on a request nothing said so.
 *
 * The reason is kept on the decision. A chain has already written it on its own
 * step, and told whoever submitted it (executor.act); refused on the sheet
 * itself, it is written here. The seals stop speaking for a sheet that can
 * change, as they do when an approved one is reopened.
 */
async function sendBack(client, { before, actor = {}, reason = null, viaChain = false }) {
  const id = before.costing_id;
  const entityRef = "costing:" + id;
  return atomically(client, async () => {
    const row = await repo.update(client, id, { status: "DRAFT" });
    // One that waits with no decision open gets one, so the reason has its place.
    if (!viaChain) await decisions.open(client, { entityRef, moduleKey: events.MODULE, label: "Costing approval", notify: false });
    await decisions.settle(client, entityRef, { approved: false, actor, note: reason, notifyRequester: !viaChain });
    const last = returnsOf(await repo.approvalTrail(client, id)).pop();
    await endSigned(client, id, { actor, reason: (last && last.reason) || reason });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.statusChange("REJECTED"), moduleKey: events.MODULE,
      entityRef, before, after: { ...row, reason: (last && last.reason) || reason },
    });
    return row;
  });
}

async function sealTransition(client, { id, to, doc, actor = {}, settled = null }) {
  const signReason = SEAL_REASON[to];
  if (!signReason || !actor.user_id) return;
  try {
    // Required lazily: document_signature pulls the template service, which
    // requires this module back for the costing projection.
    const signatures = require("../../vault/document_signature/document_signature.service");
    const presets = require("../../../services/signatures/presets");
    const menu = await presets.resolveMenu(client, { docType: "COSTING" });
    await signatures.signInternal(client, {
      entityRef: "costing:" + id,
      docType: "COSTING",
      presetCode: menu.default,
      signReason,
      actor,
      // The document as it stands INSIDE this transaction, passed in rather
      // than left to `signInternal` to load: its own loader would run after
      // the caller has decided WHEN to build it, and the whole point is that
      // this payload is the post-transition sheet, not the pre-transition one.
      doc,
      // One seal per step, whatever path led back to it (14190).
      supersedeStep: true,
      settled,
      // setStatus has already refused a validate/approve without proof, so a
      // seal with none here is a hand-off (submit) or a workflow chain's
      // advance — sealed on the session, as before.
      silent: !settled,
    });
  } catch (err) {
    logger.error(
      { err, costing_id: id, transition: to },
      "costing transition could not be sealed; the status change stands, the evidence does not",
    );
  }
}

/**
 * Approved, it is with Sales: nobody has to send it (COST-5). After the commit,
 * because telling people posts chat messages; a failure is logged, never thrown.
 * For the sheet's first approval, and for each next version (costing.version).
 */
const giveToSales = (client, { id, actor = {} }) =>
  afterCommit(client, () => require("../costing_request/costing_request.service").costingApproved(client, { costingId: id, actor }));

/**
 * What follows an approval, of the sheet or of its next version: it is said, the
 * shipment and the lines are frozen as approved, and a settled reconciliation
 * opens again.
 */
async function afterApproval(client, { before, row, actor = {} }) {
  const id = row.costing_id;
  await emitEvent(client, { eventTypeKey: events.APPROVED, moduleKey: events.MODULE, entityRef: "costing:" + id, actorUserId: actor.user_id || null });
  // Freeze the file's shipment details onto the costing (0661). An approved
  // costing must keep citing the vessel and route it was approved with, even
  // after the carrier rolls the booking and ops updates the file. Never
  // throws — see shipment_details.snapshotOnto.
  await shipmentDetails.snapshotOnto(client, { table: "costing", id, dossierId: before.dossier_id });
  // Budget Reconciliation (MOD-76, owner decision Q6). If the sheet was already
  // settled, approving an amended costing re-opens it: the new line is
  // automatically in the projected grid and any previously-typed values stay
  // put, but the file is back on Operations' desk. guide §4.7.
  //
  // Best-effort: reopen() returns null when the sheet is not SETTLED (the
  // common path), so no wrapping is needed for that. A genuine failure must
  // not fail the approval — but it must not vanish either. A settled sheet
  // that did not re-open is the living-sheet guarantee breaking, and this
  // runs on the request's autocommit connection (req.tenantDb does not open a
  // transaction — see registry.acquire), so the APPROVE above is already
  // durable. Log it for us rather than swallowing it (doc/ERROR_HANDLING.md
  // class D — tell engineering, not the approver).
  if (before.dossier_id) {
    try {
      const recon = require("../dossier_reconciliation/dossier_reconciliation.service");
      await recon.reopen(client, { dossierId: before.dossier_id, reason: "The costing was changed and approved again.", actor });
    } catch (err) {
      logger.warn(
        { err: err && err.message, dossier_id: before.dossier_id, costing_id: id },
        "[costing] reconciliation reopen after costing re-approval failed (best-effort) — the settled sheet may not have re-opened",
      );
    }
  }
  // Freeze the LINES too (12766), so the next amendment after an unlock can
  // show the approver what moved instead of fourteen unchanged rows.
  await snapshotApproval(client, { costing: row, actor });
}

async function setStatus(client, { id, to, actor = {}, viaChain = false, proof = null, reason = null }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Costing not found", 404);
  // 15872: an approved costing whose next version waits. That is what is decided;
  // the approved sheet stays in force until then.
  if (before.status === "APPROVED_LOCKED" && (to === "APPROVE" || to === "REJECT")) {
    const next = await version.waiting(client, id);
    if (next) return version.decide(client, { before, version: next, to, actor, viaChain, proof, reason });
  }
  if (LOCKED.has(before.status)) throw new AppError("LOCKED", "Costing is " + before.status, 422);
  // The word each move is recorded under. A rejection puts the sheet itself back in DRAFT (sendBack).
  const flow = { SUBMIT_VALIDATION: "SUBMITTED_FOR_APPROVAL", SUBMIT_APPROVAL: "SUBMITTED_FOR_APPROVAL", APPROVE: "APPROVED_LOCKED", REJECT: "REJECTED" };
  const status = flow[to];
  if (!status) throw new AppError("BAD_ACTION", "unknown transition", 422);
  // A second press, or a second tab, must not open a second chain or re-seal.
  if (SUBMIT.has(to) && !SUBMITTABLE.has(before.status)) {
    throw new AppError(
      "ALREADY_SUBMITTED",
      before.status === "SUBMITTED_FOR_APPROVAL"
        ? "This costing is already waiting for approval."
        : "Only a draft costing can be submitted for approval.",
      422,
    );
  }
  if (SUBMIT.has(to) && before.status === "REJECTED") {
    await assertCorrectable(client, before);
    await endSigned(client, id, { actor });
  }
  if (SUBMIT.has(to)) await assertPriced(client, before);
  if (to === "APPROVE" || to === "REJECT") {
    // Decided only while it waits: one sent back is a draft again, and a draft
    // is submitted before anybody approves it.
    const waits = to === "APPROVE" ? before.status === "SUBMITTED_FOR_APPROVAL" : AWAITING_STATUSES.has(before.status);
    if (!waits) throw new AppError("LOCKED", ONLY_WAITING, 422);
    // Approving/rejecting directly while a chain is live would skip it (W4).
    await assertNoPendingChain(client, "costing:" + id, { viaChain, what: "costing" });
  }
  if (to === "REJECT") {
    return sendBack(client, { before, actor, reason: rejectionReason(reason, viaChain), viaChain });
  }

  // Segregation of duties (owner decision, 28 Sep 2026): the person who
  // validated a sheet never approves it. Raising and validating may be one
  // person — an operations manager can do both — but approval is a second pair
  // of eyes. SUPER_ADMIN alone is exempt: it is the training account.
  // The CEO may approve what they validated (APR-01, owner decision Q9), logged
  // as an override by makerCheck.
  if (to === "APPROVE" && before.validated_by && String(before.validated_by) === String(actor.user_id)
      && !(await repo.isSuperAdmin(client, actor.user_id))) {
    const { makerCheck } = require("../../../services/workflow/maker-checker");
    await makerCheck(client, {
      actor, makerId: before.validated_by, entityRef: "costing:" + id, moduleKey: "MOD-46",
      code: "SAME_VALIDATOR_APPROVER", message: "You validated this costing, so someone else must approve it",
      what: "costing approval",
    });
  }

  /*
   * The signer's confirmation, checked against the sheet AS THEY SAW IT —
   * before anything moves. A missing or stale proof refuses the transition
   * itself: an approval that could not be confirmed is not an approval.
   * A workflow chain's automatic advance (viaChain) carries no person to ask.
   */
  let settled = null;
  if (NEEDS_PROOF.has(to) && !viaChain) {
    const signingProof = require("../../vault/document_signature/signing-proof.service");
    settled = await signingProof.settle(client, { actor, docType: "COSTING", entityRef: "costing:" + id, proof });
  }

  const patch = { status };
  const now = new Date().toISOString();

  if (SUBMIT.has(to)) {
    // Submitted again, it is a new paper, in the figures of today (16640).
    patch.paper_totals = null;
    // Its budget and its approval limits are in francs: a rate nobody had when
    // it was drafted is looked up now, and none on file is a refusal (E2E-95).
    if (fx.lacksRate(before.currency, before.exchange_rate_to_xaf)) {
      patch.exchange_rate_to_xaf = await fx.rateToBase(client, before.currency);
      patch.total_ttc_xaf = toXaf(before.total_ttc, patch.exchange_rate_to_xaf, await decimalsOf(client, "XAF"));
    }
  }
  // `validated_by` / `validated_at` are no longer written (E2E-02): nobody
  // validates. They stay on the rows the old flow validated.
  if (to === "APPROVE") {
    // DATA 2.4 — as above. `approver_id` has existed since 0320 and was never
    // written, which is why the file 360's People block showed a null approver
    // on every costing ever approved.
    patch.approver_id = await resolveActorId(client, actor.user_id);
    patch.approved_at = now;
    patch.locked_at = now;
  }

  const row = to === "APPROVE" ? await approveNumbered(client, before, patch) : await repo.update(client, id, patch);
  // A costing the old flow left waiting for its validator: that task closes
  // here, before the chain opens, so the Approvals list does not keep asking
  // a validator for a step that no longer exists.
  if (SUBMIT.has(to) && before.status === "SUBMITTED_FOR_VALIDATION") {
    await decisions.cancel(client, "costing:" + id, "The validation step was retired: the costing went to its approval chain.");
  }
  if (to === "APPROVE") {
    // The requester hears the decision, from here or from the chain (which
    // already told them).
    await decisions.settle(client, "costing:" + id, { approved: true, actor, notifyRequester: !viaChain });
  }
  // On submit-for-approval, open the tenant's configurable approval chain (if any
  // workflow is bound to costing.submitted).
  // No workflow bound → autoApproved and the manual APPROVE path stays available;
  // see the note on W8 in purchase_order.service.js for why nothing auto-advances.
  if (status === "SUBMITTED_FOR_APPROVAL") {
    // `total_ht` — the money the sheet commits us to. Read from the stored
    // column (12766) rather than recomputed: it is the figure the registry and
    // the KPI strip show, so the threshold and the screen agree.
    await executor.start(client, {
      eventTypeKey: "costing.submitted", entityRef: "costing:" + id, amountXaf: Number(row.total_ttc_xaf) || null, actorUserId: actor.user_id || null,
      // No chain: the APPROVE button decides it, and it is on the list meanwhile.
      fallback: { moduleKey: events.MODULE, label: "Costing approval" },
    });
  }
  if (status === "APPROVED_LOCKED") await afterApproval(client, { before, row, actor });
  /*
   * The seal, LAST — after the row is updated and after the approval snapshot
   * is frozen, so the payload it hashes is the sheet as the decision left it.
   *
   * Sealing before the update would attest to the status the sheet was moving
   * OUT of: an approver's seal would read `SUBMITTED_FOR_APPROVAL`, and the
   * verification portal would show a document whose own seal disagrees with
   * it. `templateSvc.loadRecord` is not used to build that payload — inside
   * this transaction it would read uncommitted rows — so the projection is
   * built here from the row we just wrote.
   */
  await sealTransition(client, { id, to, doc: await sealDoc(client, row), actor, settled });
  await audit(client, { actorUserId: actor.user_id || null, action: events.statusChange(status), moduleKey: events.MODULE, entityRef: "costing:" + id, before, after: row });
  if (status === "APPROVED_LOCKED") await giveToSales(client, { id, actor });
  return row;
}

/**
 * The costing as the canonical payload wants it, built inside the transaction.
 *
 * It is the SAME projection the document renders from — `loadRecord` — because
 * canonical.js hashes the shape the registry produces, and hashing a second,
 * hand-rolled shape would mean the seal attests to something the page does not
 * show. The call is safe here for the one reason the comment at the call site
 * gives: it reads the rows this transaction has already written, on this
 * client, so it sees the post-transition state.
 */
async function sealDoc(client, row) {
  const templateSvc = require("../../documents/template/template.service");
  const rec = await templateSvc.loadRecord(client, "COSTING", row.costing_id);
  return rec ? rec.data : null;
}

/**
 * What the approvers decided on the sheet: every rejection for the Trail
 * (`returns`), the one still to answer (`sent_back`), and who approved it. A
 * failure to read them must not fail the sheet: it is logged, and the sheet
 * opens without.
 */
async function decided(client, costing) {
  try {
    const tasks = await repo.approvalTrail(client, costing.costing_id);
    return {
      returns: returnsOf(tasks),
      sent_back: costing.correctable ? sentBack(costing, tasks) : null,
      versions_rejected: versionsRejected(tasks),
      // Who approved the sheet in force, never a step of the version that waits (15872).
      approved_by_name: costing.approved_at ? approvedBy(version.roundsInForce(costing, tasks)) : null,
    };
  } catch (err) {
    logger.warn({ err, costing_id: costing.costing_id }, "[costing] could not read the decisions taken on the sheet; it opens without its rejections");
    return { returns: [], sent_back: null, versions_rejected: [], approved_by_name: null };
  }
}

/**
 * The open approval task on a costing, as the sheet names it: in a chain or
 * a decision taken on the sheet itself, and the role or person it waits on.
 * Null when nothing is open. A failure to read it must not fail the sheet, so
 * it is logged and the sheet falls back to "Waiting for approval".
 */
async function pendingApproval(client, id) {
  try {
    const t = await repo.pendingApproval(client, id);
    if (!t) return null;
    return {
      approval_task_id: t.approval_task_id,
      in_chain: Boolean(t.workflow_id),
      role_name: t.assigned_role_name || null,
      user_name: t.assigned_user_name || null,
    };
  } catch (err) {
    logger.warn({ err, costing_id: id }, "[costing] could not read the open approval task; the sheet says only that it waits for approval");
    return null;
  }
}

/**
 * Who the printed sheet names (CST-08): who prepared it, and one box per
 * approver (costing.rules approvalBoxes). `row` is the costing's own row.
 *
 * The amount routes the chain as it does on submission (setStatus), so a draft
 * prints the boxes its approval will really go through. Best-effort, like every
 * derivation a document makes: a chain that cannot be read prints the single
 * box, and the sheet still prints.
 */
async function signatories(client, row) {
  const approver = row.approved_at ? { name: row.approver_name || null, title: row.approver_title || null, at: row.approved_at } : null;
  try {
    // Approved again as a new version (15872): only that round signed this sheet,
    // and a version still waiting, or refused, signed nothing of it.
    const facts = { status: row.status, unlocked_at: version.roundStart(row, await version.lastApproved(client, row.costing_id)), approver };
    const wf = await executor.workflowFor(client, "costing.submitted");
    const chain = wf ? executor.applicableSteps(await executor.stepsOf(client, wf.workflow_id), Number(row.total_ttc_xaf) || null) : [];
    const roles = await repo.roleNames(client, chain.map((s) => s.role_id));
    const steps = chain.map((s) => ({ ...s, role_name: roles.get(String(s.role_id)) || null }));
    const tasks = version.roundsInForce(row, await repo.approvalTrail(client, row.costing_id));
    return { prepared_by: await repo.preparedBy(client, row.costing_id), approvals: approvalBoxes({ ...facts, tasks, steps }) };
  } catch (err) {
    logger.warn({ err, costing_id: row.costing_id }, "[costing] could not read the approval chain; the sheet prints one approval box");
    return { prepared_by: null, approvals: approvalBoxes({ status: row.status, unlocked_at: row.unlocked_at, approver }) };
  }
}

/** The frozen line set for one approval. Best-effort: the approval itself has
 *  already landed, and losing a diff must not undo it. */
async function snapshotApproval(client, { costing, actor = {} }) {
  try {
    const lines = await repo.listLines(client, costing.costing_id);
    const revision = (await repo.snapshotCount(client, costing.costing_id)) + 1;
    await repo.insertSnapshot(client, {
      costing_id: costing.costing_id,
      revision,
      lines: JSON.stringify(snapshotLines(lines, await decimalsOf(client, costing.currency))),
      total_ht: costing.total_ht,
      total_vat: costing.total_vat,
      total_ttc: costing.total_ttc,
      currency: costing.currency,
      // DATA 2.4 — FK to app_user, resolved against the schema being written to.
      approved_by: await resolveActorId(client, actor.user_id),
    });
  } catch (err) {
    logger.error({ err, costing_id: costing.costing_id }, "costing approval snapshot failed; the amendment diff will be unavailable for this revision");
  }
}

/**
 * The worksheet, with everything it needs to render itself.
 *
 * `amendment` is present only on a sheet that has been approved before and has
 * since moved — which is exactly when somebody is about to be asked to approve
 * it a second time and needs to know what changed.
 */
async function get(client, id, { lang = "en" } = {}) {
  const costing = await repo.get(client, id);
  if (!costing) return null;
  const lines = await repo.listLines(client, id);
  costing.lines = lines;
  costing.correctable = await correctable(client, costing);
  const decimals = await decimalsOf(client, costing.currency);
  costing.totals = computeCosting(lines, decimals);
  // A sheet out of its author's hands shows the totals it was submitted with:
  // they are what was approved, and what its printed copy says.
  if (costing.status !== "DRAFT" && costing.total_ttc !== null && costing.total_ttc !== undefined) {
    Object.assign(costing.totals, { total_ht: Number(costing.total_ht), vat_total: Number(costing.total_vat), total_ttc: Number(costing.total_ttc) });
  }
  costing.totals.total_ttc_xaf = toXaf(costing.totals.total_ttc, costing.exchange_rate_to_xaf, await decimalsOf(client, "XAF"));

  // The file this sheet is costing — its reference, its client, its service and
  // its carrier. The worksheet needs all four to name what it is looking at,
  // and a sheet opened from a pasted link has a uuid and nothing else
  // (FRONTEND_GUIDE §3.11 rule 2: the body renders from the RESPONSE).
  costing.file = costing.dossier_id
    ? await repo.dossierForCosting(client, costing.dossier_id)
    : null;
  // ENG-04: a sheet priced for a request before any file names that request,
  // its company and its service, so the editor says what it is pricing.
  costing.request = !costing.dossier_id && costing.quote_request_id
    ? await repo.requestForCosting(client, costing.quote_request_id)
    : null;
  // The ask it answers, if any: the editor says when Sales had the price.
  Object.assign(costing, {
    costing_request: costing.quote_request_id
      ? await repo.costingRequestFor(client, costing.costing_id)
      : null,
    // The rate a supplier's VAT starts at on a line added by hand (E2E-10),
    // while lines can be added.
    sales_vat: costing.correctable
      ? await companySalesVat(client, { entityId: (costing.file || costing.request || {}).entity_id || null })
      : null,
  });
  // E2E-02: who it is waiting on. The sheet says "Waiting for CEO approval"
  // and links to Approvals rather than drawing an Approve button the chain
  // would refuse (`assertNoPendingChain`).
  // 15872: the approved sheet, and the version that would take its place.
  Object.assign(costing, { next_version: await version.describe(client, costing, lines, decimals) });
  costing.approval = AWAITING_STATUSES.has(costing.status) || costing.next_version
    ? await pendingApproval(client, id)
    : null;
  Object.assign(costing, await decided(client, costing));
  costing.containers = costing.dossier_id
    ? await repo.containerTypesOnFile(client, costing.dossier_id)
    : [];

  /*
   * The shipment facts — frozen if the sheet was approved, live if it is still
   * being worked on. Same rule, and the same fallback direction, as the transit
   * order (transit_order.service.js:142): a draft should reflect whatever ops
   * last learned about the file, while an approved sheet must keep citing the
   * vessel and route it was approved WITH, because the carrier will roll the
   * booking and ops will update the file.
   *
   * `shipment_details_source` reports which was used rather than leaving the
   * reader to infer it. 0661 has been writing that snapshot onto costings since
   * it landed, and until now nothing read it back.
   */
  let details = shipmentRules.inLanguage(costing.shipment_details_snapshot, lang);
  let source = details ? "SNAPSHOT" : null;
  if (!details && costing.dossier_id) {
    try {
      details = await shipmentDetails.forDossier(client, costing.dossier_id, { lang, bothLanguages: true });
      source = "LIVE";
    } catch (err) {
      // A file whose service type lost its field set must not make the costing
      // unreadable — the same forgiving-read rule shipment_details follows.
      logger.warn({ err, costing_id: id }, "[costing] shipment details unavailable");
      details = null;
    }
  }
  costing.shipment_details = details;
  costing.shipment_details_source = source;

  const snapshot = await repo.latestSnapshot(client, id);
  if (snapshot) {
    const diff = diffLines(snapshot.lines || [], lines, decimals);
    costing.amendment = diff.has_changes
      ? { ...diff, since_revision: snapshot.revision, approved_at: snapshot.approved_at }
      : null;
  } else {
    costing.amendment = null;
  }
  return costing;
}

/**
 * THE BUDGET — what this sheet has authorised, and what is left of it (12771).
 *
 * A costing is the operations file's fulfilment budget, and this is the read
 * that makes that true rather than merely said: per line, what was approved,
 * what cash requests have committed against it, what has actually been paid,
 * and what a new request may still claim.
 *
 * A line's `budget` is CASH, what it takes to pay its supplier in full:
 * `cost` + `recoverable_vat` (`rules.cashBudget`). The second is the VAT a
 * supplier charges us on a service of ours. We pay it and we recover it, so it
 * may be asked for, and it is no cost.
 *
 * Read from the LIVE costing line, never from an approval snapshot. Amending
 * the budget is precisely how the remaining balance is meant to move — raise
 * Port Charges from 150 000 to 200 000 and the next request can claim 50 000
 * more, the same evening. `cash_request.costing_revision` records which
 * revision each request was raised against for the audit trail; it is not an
 * input to this arithmetic.
 *
 * Callable on ANY status, deliberately. The gate that says a cash request needs
 * an APPROVED_LOCKED costing lives on the request's submission, where it can
 * name the costing and offer a way forward. Refusing the read as well would
 * mean an operations officer could not see the budget they are waiting on.
 *
 * `excludeCashRequestId` answers the question a WORKSHEET asks — "how much of
 * this budget was available to me" — rather than the registry's "how much is
 * left now". They differ by exactly this request's own claim, which is why a
 * request must never be measured against a balance it is itself inside.
 */
async function budget(client, costingId, { excludeCashRequestId = null } = {}) {
  const costing = await repo.get(client, costingId);
  if (!costing) throw new AppError("NOT_FOUND", "Costing not found", 404);
  const [rows, revision] = await Promise.all([
    // Asked on behalf of a request, the ledger leaves that request out — see
    // `budgetForCosting`. Otherwise an approved request reads as a breach of
    // the budget it was approved against.
    repo.budgetForCosting(client, costingId, { excludeCashRequestId }),
    // How many times this sheet has been approved. A cash request stamps it so
    // an auditor can ask "against which version of the budget?" — the ledger
    // itself never reads it.
    repo.snapshotCount(client, costingId),
  ]);
  const { lines, totals } = summariseBudget(rows);
  return {
    costing_id: costing.costing_id,
    doc_number: costing.doc_number || null,
    dossier_id: costing.dossier_id,
    status: costing.status,
    revision,
    currency: costing.currency,
    exchange_rate_to_xaf: Number(costing.exchange_rate_to_xaf),
    // The gate the cash request applies, answered here so a screen can explain
    // itself before the user gets a 403 from somewhere else.
    can_fund: costing.status === "APPROVED_LOCKED",
    lines,
    totals,
  };
}

/** The registry page: rows plus the true match count (X-Total-Count). */
const listPaged = (client, q) => repo.list(client, q);

/**
 * Bare array. Kept alongside `listPaged` for the AI tool registry, which
 * describes `list` as returning a list and would otherwise be handed a
 * `{rows, total}` envelope it has no schema for — the same split
 * final_invoice.service.js makes, for the same reason.
 */
const list = async (client, q) => (await repo.list(client, q)).rows;

/**
 * The KPI strip, aggregated over the SAME filter the page used.
 *
 * Its own endpoint rather than a `meta` block, matching cost_tracking: the
 * registry re-pages far more often than the totals change, and a client that
 * wants one should not have to pay for the other.
 */
const kpis = (client, q) => repo.kpis(client, q);

/** The standard charge set for a file, priced. Read-only — see costing.suggest. */
/** The sheet a price is being put into, from the query — or null for "no conversion". */
const sheetOf = (q) =>
  q.currency
    ? { currency: String(q.currency).toUpperCase(), rate: q.exchange_rate_to_xaf ? Number(q.exchange_rate_to_xaf) : null }
    : null;

const suggestLines = (client, q = {}) =>
  suggest.build(client, { dossierId: q.dossier_id, quoteRequestId: q.quote_request_id, tier: q.tier, onDate: q.on_date, sheet: sheetOf(q) });

/**
 * The rate a costing in `currency` should default to — the Currencies module's
 * quote for today (or `on_date`), as "1 <currency> = rate XAF". The sheet
 * offers it and the pricer may overwrite it; what is saved is what the sheet
 * sends. `found: false` means nothing is on file and the sheet must be given a
 * rate by hand rather than silently priced at 1.
 *
 * `fixed: true` (with `authority`) marks a treaty parity — EUR → XAF is
 * 655.957 (BEAC) — which the sheet shows read-only: the pricer may not
 * overwrite it, and the API refuses another figure.
 */
async function fxRate(client, { currency: code, on_date: onDate } = {}) {
  const c = String(code || "XAF").toUpperCase();
  const date = onDate || new Date().toISOString().slice(0, 10);
  if (c === "XAF") return { currency: c, rate_to_xaf: 1, as_of_date: date, source: "identity", found: true, fixed: false };
  try {
    const hit = await currency.rateFor(client, { base: c, quote: "XAF", date });
    const rate = Number(hit && hit.rate);
    if (Number.isFinite(rate) && rate > 0) {
      return {
        currency: c,
        rate_to_xaf: rate,
        as_of_date: hit.as_of_date || date,
        source: hit.source || null,
        found: true,
        fixed: hit.is_fixed === true,
        authority: hit.authority || null,
      };
    }
  } catch (err) {
    if (err.code !== "NO_FX_RATE") throw err;
  }
  return { currency: c, rate_to_xaf: null, as_of_date: null, source: null, found: false, fixed: false };
}

const priceLine = (client, q = {}) =>
  suggest.priceOne(client, {
    dossierId: q.dossier_id || null,
    dictionaryItemId: q.dictionary_item_id,
    containerTypeRefId: q.container_type_ref_id || null,
    onDate: q.on_date || null,
    sheet: sheetOf(q),
  });

// A cleared approval chain approves+locks the costing (BUILD_CONVENTIONS §2/§5).
onApproved.register("costing", (client, { id, actor }) => setStatus(client, { id, to: "APPROVE", actor: actor || {}, viaChain: true }));
// A chain that ends in a refusal sends it back to its author (E2E-02). Without
// this the sheet sat SUBMITTED_FOR_APPROVAL with no task left, offering an
// Approve button to a costing the CEO had just refused.
onApproved.registerReject("costing", (client, { id, actor }) => setStatus(client, { id, to: "REJECT", actor: actor || {}, viaChain: true }));


/* ═══════════════════ THE COSTING GATE (12774) ═════════════════════════════
 *
 * A cash request cannot be funded until its file's costing is APPROVED_LOCKED
 * (12771, owner decision Q4: no money leaves without a costing). So a requester
 * whose sheet is sitting in somebody's queue is blocked by a PERSON, and until
 * now the software told them nothing about who, offered them nothing to do
 * about it, and made them leave the screen to find out.
 *
 * These two functions are the whole of that: `gate` says where the file's
 * budget has got to and who is holding it, and `nudge` chases them — three
 * times a day and no more.
 */

/**
 * The costing gate for one operations file.
 *
 * Returns `null` when the file has no costing at all, which is a real answer
 * and not an error: it is the state the screen offers "create one" for.
 */
async function gate(client, { dossierId }) {
  if (!dossierId) throw new AppError("NO_DOSSIER", "dossier_id is required", 422);
  const row = await repo.gateForDossier(client, dossierId);
  if (!row) return { dossier_id: dossierId, costing: null };

  const stage = NUDGE_STAGE[row.status] || null;
  const used = Number(row.nudges_today) || 0;
  return {
    dossier_id: dossierId,
    costing: {
      costing_id: row.costing_id,
      doc_number: row.doc_number,
      status: row.status,
      // A PAIR, never a joined string — the rule every projection here follows.
      status_words: statusWords(row.status),
      total_ttc: row.total_ttc === null || row.total_ttc === undefined ? null : Number(row.total_ttc),
      currency: row.currency,
    },
    // The gate the cash request applies, answered here so the screen can
    // explain itself before the user meets a 403 somewhere else.
    can_fund: row.status === "APPROVED_LOCKED",
    // Kept for older screens: nothing needs a validator since the validation
    // step was retired (E2E-02, 17/12/2026), so this is always false.
    needs_validator: false,
    stage,
    awaiting: stage
      ? {
        // A step assigned to a ROLE names everyone holding it; one assigned to
        // a person names them. Either way the screen can say who.
        user_id: row.awaiting_user_id || (stage === "VALIDATION" ? row.validator_id : null) || null,
        name: row.awaiting_user_name || (stage === "VALIDATION" ? row.validator_name : null) || null,
        role_id: row.awaiting_role_id || null,
        role_name: row.awaiting_role_name || null,
      }
      : null,
    // The owner's ceiling, and what is left of it today (12774).
    nudges_used: used,
    nudges_remaining: Math.max(0, NUDGE_DAILY_LIMIT - used),
    nudge_limit: NUDGE_DAILY_LIMIT,
  };
}

/** What a reminder is headed with. It is numbered at its approval: one that waits for it goes by who it is for. */
function nudgeTitle({ stage, number, who }) {
  if (stage === "VALIDATION" && number) return `Costing ${number} is waiting for your validation`;
  if (number) return `Costing ${number} is waiting for your approval`;
  return who ? `Draft costing for ${who} is waiting for your approval` : "A costing is waiting for your approval";
}

/**
 * Chase whoever is holding this costing — three times a day, no more.
 *
 * WHO IS CHASED, and why it is not simply "the approver". At validation the
 * person is the one NAMED on the sheet (`validator_id`, mandatory since 12766).
 * At approval it is whoever holds the oldest PENDING approval task, which may
 * be a person or a role; a role names everyone holding it, because a step
 * nobody in particular owns is still somebody's job.
 *
 * WHY IT REFUSES RATHER THAN SILENTLY DOING NOTHING. A quota that swallows the
 * fourth press looks identical to a broken button. It answers 429 with the
 * count and the reset, so the screen can say "no reminders left today" before
 * the press and explain it after.
 */
async function nudge(client, { id, actor = {} }) {
  const costing = await repo.get(client, id);
  if (!costing) throw new AppError("NOT_FOUND", "Costing not found", 404);

  const stage = NUDGE_STAGE[costing.status];
  if (!stage) {
    throw new AppError(
      "NOT_PENDING",
      `${costing.doc_number ? `Costing ${costing.doc_number}` : "This costing"} is ${costing.status}. There is nobody waiting to act on it.`,
      422,
      { status: costing.status },
    );
  }

  // Before BEGIN: a refusal must not open and roll back a transaction.
  const used = await repo.nudgesToday(client, id);
  if (used >= NUDGE_DAILY_LIMIT) {
    throw new AppError(
      "NUDGE_QUOTA_EXHAUSTED",
      `This costing has already been chased ${used} times today. The limit is ${NUDGE_DAILY_LIMIT} a day. It resets tomorrow.`,
      429,
      { nudges_used: used, nudges_remaining: 0, nudge_limit: NUDGE_DAILY_LIMIT },
    );
  }

  const row = await repo.gateForDossier(client, costing.dossier_id);
  const recipients = stage === "VALIDATION"
    ? [costing.validator_id].filter(Boolean)
    : (row && row.awaiting_user_id
      ? [row.awaiting_user_id]
      : await repo.usersInRole(client, row && row.awaiting_role_id));

  if (!recipients.length) {
    throw new AppError(
      "NO_RECIPIENT",
      "Nobody is named to act on this costing yet, so there is no one to remind.",
      422,
      { status: costing.status },
    );
  }

  const ref = "costing:" + id;
  const named = costing.doc_number ? null : await recordLabel.resolve(client, ref);
  const who = named ? named.label.replace(/^for /, "") : "";
  await client.query("BEGIN");
  try {
    const notifications = require("../../notification/notification.service");
    await notifications.notifyMany(client, recipients, {
      eventTypeKey: events.NUDGED,
      title: nudgeTitle({ stage, number: costing.doc_number, who }),
      // The AMOUNT is in the body deliberately: a recipient triaging a queue
      // decides what to open by what it costs, and a reminder that makes them
      // open the sheet to find out has spent its one chance at their attention.
      body: costing.total_ttc
        ? `${moneyText(costing.total_ttc, costing.currency)}. A cash request for this file cannot be funded until it is approved.`
        : "A cash request for this file cannot be funded until it is approved.",
      about: { actorUserId: actor.user_id || null, variant: stage },
      // A decision somebody is chasing by hand: it is an approval, whoever's list
      // it sits on (categories.js).
      category: "approvals",
      entityRef: ref,
      priority: "HIGH",
      // `/costing/costing/`, singular. The route is `costing/costing/:costingId`
      // (client/src/app/app.tsx); `/costing/costings/<id>` matched no route at
      // all and fell through to `path="*"`, which redirects to the Control
      // Tower — so this nudge opened the dashboard, silently, with no 404 to
      // notice. Derived from the ref by rules/entity-route.js now, and kept
      // explicit here only because the tag and the body are.
      url: "/costing/costing/" + id,
      // One tag per sheet and per stage, so a second reminder REPLACES the
      // first on the recipient's lock screen instead of stacking three
      // identical banners — which is the pressure the quota exists to avoid.
      pushTag: `costing-nudge:${id}:${stage}`,
      renotify: true,
      emailFallback: true,
    });

    for (const userId of recipients) {
       
      await repo.insertNudge(client, {
        costing_id: id,
        // DATA 2.4 — identity lives in LIVE while this row may land in SANDBOX;
        // resolveActorId answers null rather than raising 23503.
        recipient_user_id: await resolveActorId(client, userId),
        stage,
        sent_by: await resolveActorId(client, actor.user_id),
      });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.NUDGED, moduleKey: events.MODULE, entityRef: ref, after: { stage, recipients: recipients.length } });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  // Counted AFTER the commit, so what the screen shows is what the table holds.
  const nowUsed = await repo.nudgesToday(client, id);
  return {
    sent: recipients.length,
    stage,
    nudges_used: nowUsed,
    nudges_remaining: Math.max(0, NUDGE_DAILY_LIMIT - nowUsed),
    nudge_limit: NUDGE_DAILY_LIMIT,
  };
}

module.exports = {
  createDraft, createForRequest, attachToFile, preparerForRequest, updateDraft, setStatus, unlockTransition, get, budget, signatories,
  list, listPaged, kpis, suggestLines, priceLine, fxRate, gate, nudge,
  /* The parts of a sheet its next version is written with (costing.version). */
  lineFields, withCompanyVat, assertNoClaims, replaceLines, persistTotals, afterApproval, endSigned, giveToSales, rejectionReason, sealTransition, sealDoc,
  validatorCandidates: (client) => repo.validatorCandidates(client),
  /* Exported for the unit tests: the rate a sheet is stamped with. */
  resolveRate,
};
