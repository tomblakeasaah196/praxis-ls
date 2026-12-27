/**
 * Transit order (MOD-30) — the client's written authorisation to declare their
 * cargo, and the instruction sheet the declaration is built from.
 *
 * ── WHAT CHANGED FROM THE LEGACY, AND WHY ───────────────────────────────────
 *
 * The legacy module (`api/operation/transit_order/create.php`, plus a 1031-line
 * print screen) did exactly one thing: INSERT a row, allocate a number, print.
 * Four defects came with that shape, and the design below is a response to each
 * rather than a reorganisation for its own sake.
 *
 * 1. THE NUMBER WAS BURNED ON PAGE LOAD. `transit-order.php` renders
 *    `$nextOtNumber` into the form before anyone types, and `create.php`
 *    re-derives it with `MAX(ot_number_sequence) + 1`. Abandon the form and the
 *    sequence has a hole; two operators open it at once and both print the same
 *    number until whoever saves second is silently renumbered. Here a number is
 *    allocated in `issue()`, inside the transaction that commits the issue, via
 *    the tenant numbering service whose UPSERT…RETURNING serialises allocation.
 *    A draft costs nothing.
 *
 * 2. NOTHING RECORDED THE SIGNATURE. The whole instrument exists to be signed
 *    and stamped by the client, and the legacy row had no column for it. So an
 *    order was authorised in exactly the same sense whether the client had
 *    agreed or not. `sign()` takes the scan, and `lodge()` refuses without it.
 *
 * 3. SHIPMENT FACTS WERE COPIED, NOT REFERENCED — twice over. `get_file.php`
 *    read fifteen columns off the file to populate read-only boxes, and the
 *    print template re-derived vessel/route/reference with its own JavaScript
 *    (`smartTransportRef`, `smartConveyance`, `smartRoute`) — a third copy of
 *    logic that already existed twice in PHP. None of it was stored, so a
 *    reprint two weeks later silently showed different facts than the copy the
 *    client signed. Here the facts come from the shipment-details projection
 *    (0660) and are FROZEN onto the order at issue (0661), so the reprint
 *    matches the signature.
 *
 * 4. IT WAS DETACHED FROM THE FILE'S TIMELINE. Creating an order told the
 *    milestone engine nothing. This emits the lifecycle events, and every
 *    chain's declaration stage waits for `transit_order.lodged` (15757), so
 *    the file's timeline moves when the order actually moves.
 *
 * ── APPROVED, THEN SENT ─────────────────────────────────────────────────────
 *
 * A draft is sent for approval on its own chain before it is numbered (owner
 * decision, 23/12/2026): _shared/paper-approval.js, the same for the delivery
 * note. Its approval numbers it and carries the last approver's signature
 * (26/12/2026): _shared/paper-signature.js. Send to Client is
 * _shared/paper-send.js, and the order leaves once we have signed it.
 *
 * Every write runs through `atomically`, never a raw BEGIN: the send issues a
 * draft inside its own transaction, and the approval engine's decision and what
 * it does to the order commit together.
 *
 * All SQL is in the repo; all lifecycle and arithmetic decisions are in rules.
 */
"use strict";

const repo = require("./transit_order.repo");
const events = require("./transit_order.events");
const rules = require("./transit_order.rules");
// Shared with the delivery note: both are documents derived from the same file,
// and two copies of "which dossier column feeds which document field" would
// drift the first time a column was added.
const prefillShared = require("../_shared/dossier-prefill");
const customsRegimes = require("../_shared/customs-regimes");
const { paperApproval } = require("../_shared/paper-approval");
const { paperCorrection } = require("../_shared/paper-correct");
const { paperSignature } = require("../_shared/paper-signature");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const shipmentDetails = require("../shipment_details/shipment_details.service");
const shipmentRules = require("../shipment_details/shipment_details.rules");
const files = require("../operations_file/operations_file.service");
const { assertOpenFile } = require("../operations_file/operations_file.rules");
const currency = require("../../master/currency/currency.service");
const { timezoneOf, zonedWallClockToUtc } = require("../../dashboard/workspace/workspace.time");
const { filePaper } = require("@praxis/shared");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const ref = (id) => "transit_order:" + id;
const today = () => new Date().toISOString().slice(0, 10);

/** A file has one transit order: refused, with the one it has, when another is put on it. */
async function assertOnlyOrder(client, { dossierId, fileRef = null, except = null }) {
  await repo.holdDossier(client, dossierId);
  const existing = await repo.liveForDossier(client, dossierId, { except });
  if (!existing) return;
  const file = fileRef || (await repo.dossierBrief(client, dossierId))?.ref || "";
  throw new AppError(
    "DUPLICATE_ORDER",
    `File ${file} already has its transit order (${existing.ot_number || "a draft"}). A file has one: open that one.`,
    409,
    { existing },
  );
}

/** The order, held for the change about to be made to it. */
async function held(client, id) {
  const row = await repo.lockTO(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Transit order not found", 404);
  return row;
}

/** Our signature on it: the last approver's (26/12/2026). The order dispatches
 *  nothing: it is the client's instruction, which we accept. */
const signature = paperSignature({ docType: "TRANSIT_ORDER", prefix: "transit_order", reason: "REVIEWED_ACCEPTED" });

/** Send for Approval, Withdraw, and what the chain's answer does (15754). */
const approval = paperApproval({
  prefix: "transit_order",
  name: "transit order",
  moduleKey: events.MODULE,
  chain: events.SUBMITTED,
  lock: (client, id) => repo.lockTO(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  read: (client, id) => get(client, id),
  ready: async (client, row) => rules.assertCanIssue(row, await repo.listLines(client, row.transit_order_id)),
  // What the chain's thresholds read. A currency with no rate on file has no
  // amount in XAF, and then every step of the chain applies.
  amount: (row) => rules.computeValues(row).declared_value_xaf,
  // Approving it gives it its number and our signature: nobody clicks for either.
  issue: (client, args) => issue(client, args),
  signature,
  // Opened again, it shows the file as it is now, not as it was when it was issued.
  unlocking: {
    eventKey: events.UNLOCKED,
    fields: { issued_at: null, issued_by: null, shipment_details_snapshot: null },
    signed: rules.LOCKED.signed,
    open: rules.LOCKED.open,
  },
});

/**
 * An order the client has signed is corrected as its next version (owner
 * decision, 26/12/2026: "if it has already been signed by client NO EDIT, until
 * we request unlock and probably a new version"). It keeps its number, both
 * sides sign again, and what was signed stays as it was, shown as replaced.
 * Before the client has signed there is no version to end: `unlock` opens it.
 */
const nextVersion = paperCorrection({
  prefix: "transit_order",
  name: "transit order",
  moduleKey: events.MODULE,
  from: ["SIGNED"],
  refused: rules.NOT_CORRECTED,
  again: { signature_vault_id: null, signature_request_id: null, signed_by_name: null, signed_at: null },
  signedOn: (row) => row.signature_vault_id,
  lock: (client, id) => repo.lockTO(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  read: (client, id) => repo.getFull(client, id),
  fileOpen: (client, dossierId) => approval.assertFileOpen(client, dossierId),
});

/**
 * Correct a signed order. Who opened it, and why, stands on the draft like any
 * other unlocking. Opened and corrected in one move, as `update` does: a
 * correction that is refused leaves the signed order as it was.
 */
async function correct(client, { id, reason, patch = {}, lines = null, actor = {} }) {
  await atomically(client, async () => {
    await nextVersion(client, { id, reason, actor });
    await repo.update(client, id, {
      unlocked_at: new Date(), unlock_reason: String(reason).trim(), unlocked_by: await resolveActorId(client, actor.user_id),
    });
    if (lines || Object.keys(patch).length) await update(client, { id, patch, lines, actor });
  });
  return get(client, id);
}

/* ── declared-value FX ────────────────────────────────────────────────────── */

/**
 * The rate that expresses a declared value in XAF — the duty base.
 *
 * 10692 stored it as a hand-typed number; that is the wrong input for a rate
 * the tenant already maintains in the currency master (MOD-08, `fx_rate_daily`,
 * fed by the live exchangerate-api sync). So it is now DERIVED, never accepted
 * from the caller: the currency master's base→quote rows are the single source
 * of truth, a manual override still wins via the resolver, and `1` is the
 * identity for XAF itself.
 *
 * The stored rows are base→quote (1 base = rate quote). The order needs the
 * inverse direction (XAF per declared-currency unit), so when no direct
 * code→XAF row exists the base XAF→code row is inverted.
 *
 * @returns {{ rate: number, source: string, as_of_date: string } | null}
 *          null when the currency has no rate yet (caller falls back to 1, and
 *          the form's currencies endpoint surfaces the gap).
 */
async function fxToXaf(client, code) {
  const c = String(code || "XAF").toUpperCase();
  if (c === "XAF") return { rate: 1, source: "identity", as_of_date: today() };
  // Only "no quote on file" moves on to the next direction or to null. Any
  // other failure (a dropped connection, a bug in the lookup) propagates and is
  // recorded as a fault, rather than pricing the order at 1 (audit 08/12).
  const noRate = (err) => {
    if (!err || err.code !== "NO_FX_RATE") throw err;
  };
  try {
    const direct = await currency.rateFor(client, { base: c, quote: "XAF", date: today() });
    return { rate: Number(direct.rate), source: direct.source, as_of_date: direct.as_of_date };
  } catch (err) {
    noRate(err);
  }
  try {
    const inverse = await currency.rateFor(client, { base: "XAF", quote: c, date: today() });
    return {
      rate: Math.round((1 / Number(inverse.rate)) * 1e8) / 1e8,
      source: inverse.source,
      as_of_date: inverse.as_of_date,
    };
  } catch (err) {
    // @silent:expected — no quote either way is an ordinary state; the
    // currencies endpoint shows the gap on the form.
    noRate(err);
    return null;
  }
}

/**
 * The currencies the form offers, with their live rate to XAF attached — one
 * call, so the picker and its derived-rate field can never disagree about the
 * vocabulary or the number. Reads the same active set as the currency master
 * (MOD-08), but is served under MOD-30 so the transit-order screen works even
 * when the finance.fx feature is off for a tenant.
 */
async function currenciesForOrder(client) {
  const rows = await currency.listCurrencies(client);
  const out = [];
  for (const c of rows) {
    const fx = await fxToXaf(client, c.code);
    out.push({
      code: c.code,
      name: c.name,
      symbol: c.symbol || null,
      is_base: c.is_base === true,
      rate_to_xaf: fx ? fx.rate : null,
      rate_source: fx ? fx.source : null,
      rate_as_of_date: fx ? fx.as_of_date : null,
    });
  }
  return out;
}

/* ── reads ─────────────────────────────────────────────────────────────────── */

/**
 * One order, with its lines, its computed value reconciliation, and the
 * shipment facts — frozen if the order has been issued, live if it is a draft.
 *
 * WHY THE FALLBACK IS THIS WAY ROUND. A draft has no snapshot, and showing it
 * the live projection is right: it is still being prepared and should reflect
 * whatever ops last learned about the file. An issued order has a snapshot and
 * must show that, because it is what the client signed. Which one was used is
 * reported in `shipment_details_source` rather than left for the reader to
 * infer — a document that cannot tell you whether it is current or historic is
 * how the legacy reprint problem went unnoticed for years.
 */
async function get(client, id, { lang = "en" } = {}) {
  const to = await repo.getFull(client, id);
  if (!to) return null;
  const lines = await repo.listLines(client, id);

  let details = shipmentRules.inLanguage(to.shipment_details_snapshot, lang);
  let source = details ? "SNAPSHOT" : null;
  if (!details && to.dossier_id) {
    try {
      details = await shipmentDetails.forDossier(client, to.dossier_id, { lang, bothLanguages: true });
      source = "LIVE";
    } catch (err) {
      // A file whose service type lost its field set must not make the order
      // unreadable — same forgiving-read rule shipment_details itself follows.
      logger.warn({ err, transit_order_id: id }, "[transit_order] shipment details unavailable");
      details = null;
    }
  }

  const signed = await signature.read(client, id);
  return {
    ...to,
    // Who signed it for us and, when they did it online, for the client.
    our_signature: signed.ours,
    client_signature: signed.theirs,
    // It cannot leave before we have signed it (paper-send).
    awaits_our_signature: to.status === "ISSUED" && !signed.ours && (await signature.used(client)),
    // It is with the client, whichever button asked them (TRO-05: one email, not two).
    out_for_signature: to.status === "ISSUED" && !to.client_refusal ? await signature.asked(client, id) : null,
    lines,
    totals: rules.computeValues(to, lines),
    shipment_details: details,
    shipment_details_source: source,
    // What the UI may offer, decided by the same table the service enforces —
    // so a button can never exist for a transition the API would refuse.
    allowed_transitions: filePaper.transitionsOf(to, rules.NEXT[to.status]),
    issue_blockers: to.status === "DRAFT" ? rules.issueBlockers(to, lines) : [],
    // Whether anybody is asked when it is sent for approval, so the question
    // before it says what will happen.
    approval_chain: to.status === "DRAFT" && !["PENDING", "APPROVED"].includes(to.approval_state)
      ? await approval.asksSomebody(client, to) : null,
    // Signed or out for signature, and which version it is (SIG-01). Read when
    // used: the signature engine loads the order back through its template.
    paper: await require("../../vault/document_signature/signed_paper.service").facts(client, "TRANSIT_ORDER", id, { signedOnPaper: to.signature_vault_id }),
  };
}

/**
 * A create body, prefilled from the file the order is for.
 *
 * The dialog already SHOWS the operator the file's regime, commodity, weight,
 * packages and marks in a read-only panel, then asks them to type the same
 * things in again underneath. That gap is where a transit order comes to
 * disagree with the file it was raised from — and the document that disagrees is
 * the one lodged with customs.
 *
 * Returns `{ body, inferred, from, existing }`: `body` is shaped exactly like the create
 * payload so the form can spread it, `from` names what was copied, and
 * `inferred` names the one value that was DERIVED rather than read (the
 * direction, from the regime or the service) so the UI can mark it.
 * Nothing here is binding — every field stays editable.
 */
const prefill = async (client, { dossier_id }) => {
  const d = await repo.dossierForPrefill(client, dossier_id);
  if (!d) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  return {
    // The entity's money defaults ride on the same row from the join.
    ...prefillShared.transitOrderFrom(d, { default_currency: d.default_currency }, customsRegimes.codes(await customsRegimes.list(client))),
    // A file has one order, so the form says it before anything is typed.
    existing: await repo.liveForDossier(client, dossier_id),
  };
};

const listPaged = (client, q) => repo.listPaged(client, q);
/** The rows alone, for the assistant. */
const list = async (client, q) => (await listPaged(client, q)).rows;
const summary = (client, q) => repo.statusCounts(client, q);

/** The checklist vocabulary, served so the form is never a hard-coded copy. */
const docTypes = () => rules.SUBMITTED_DOC_TYPES;

/* ── lines ─────────────────────────────────────────────────────────────────── */

/**
 * Replace the cargo lines wholesale.
 *
 * G23: the previous implementation did `if (!l || !l.inventory_item_id)
 * continue;` — skipping every line that was not a catalogue item. The validator
 * marked `inventory_item_id` OPTIONAL and `label` free text, and
 * `transit_order_line` declares `label NOT NULL` and got its
 * `inventory_item_id` column only in 0477. So the commonest possible payload —
 * `{ label: "30 sacs ciment", packages: 30 }`, which is exactly what a
 * forwarding order carries and what the legacy print view produced — returned
 * 201 with an allocated number, a captured document, and ZERO LINES. No error.
 *
 * A blank label is now rejected by name instead of dropped, which is the actual
 * fix: the failure mode was silence, not strictness.
 */
async function replaceLines(client, transitOrderId, lines) {
  await repo.deleteLines(client, transitOrderId);
  const out = [];
  for (let i = 0; i < (lines || []).length; i += 1) {
    const l = lines[i] || {};
    const label = String(l.label || "").trim();
    if (!label) {
      throw new AppError("VALIDATION_ERROR", `Cargo line ${i + 1} has no description`, 422, {
        lines: [`line ${i + 1}: a description is required`],
      });
    }
    const row = await repo.insertLine(client, {
      transit_order_id: transitOrderId,
      inventory_item_id: l.inventory_item_id || null,
      label,
      marks: l.marks || null,
      hs_code: l.hs_code || null,
      packages: Number(l.packages) || 1,
      weight: l.weight || null,
      value_amount: l.value_amount === null || l.value_amount === undefined ? null : Number(l.value_amount),
      line_no: i + 1,
    });
    out.push(row);
  }
  return out;
}

/* ── writes ────────────────────────────────────────────────────────────────── */

/**
 * Create a DRAFT. No number, no captured document — both of those are what
 * `issue()` is for.
 *
 * The entity falls back to the dossier's own when the caller does not name one.
 * The legacy system was single-entity so the question never arose; here an
 * order printed on the wrong letterhead is a real error, and the file already
 * knows the answer.
 *
 * ONE ORDER PER FILE (owner decision, 26/12/2026): the client authorises the
 * declaration of a file once. A cancelled order no longer counts.
 */
async function create(client, {
  entityId = null, dossierId = null, customsRegime = null, customsRegimeOther = null,
  serviceDirection = null, declaredValue = null, declaredCurrency = "XAF",
  insuranceType = "CLIENT", surveyorParty = "CLIENT", departureDate = null, instructions = null,
  submittedDocs = [], lines = [], actor = {},
} = {}) {
  let entity = entityId;
  let brief = null;
  const regimes = await customsRegimes.list(client);
  customsRegimes.assertOffered(regimes, customsRegime);
  if (dossierId) {
    brief = await repo.dossierBrief(client, dossierId);
    if (!brief) throw new AppError("NOT_FOUND", "Operations file not found", 404);
    // Nothing new starts on a file that is over; what was already on it may
    // still be signed, lodged or cancelled.
    assertOpenFile(brief.status);
    if (!entity) entity = brief.entity_id;
    // The file's own regime is the default — retyping a value the file already
    // holds is how the two come to disagree.
    if (!customsRegime && !customsRegimeOther && brief.customs_regime
        && customsRegimes.codes(regimes).includes(brief.customs_regime)) {
      customsRegime = brief.customs_regime;
    }
  }

  const docs = rules.normaliseDocs(submittedDocs);
  const declaredCurrencyCode = (declaredCurrency || "XAF").toUpperCase();
  // Derived, never trusted from the caller — the rate is the currency master's
  // business, and a hand-typed figure is how two copies of "the rate" drift.
  const fx = await fxToXaf(client, declaredCurrencyCode);

  const id = await atomically(client, async () => {
    if (dossierId) await assertOnlyOrder(client, { dossierId, fileRef: brief.ref });
    const to = await repo.insertTO(client, {
      entity_id: entity,
      dossier_id: dossierId,
      status: "DRAFT",
      ot_number: null,
      customs_regime: customsRegime,
      customs_regime_other: customsRegime ? null : customsRegimeOther,
      service_direction: serviceDirection,
      declared_value: declaredValue,
      declared_currency: declaredCurrencyCode,
      declared_fx_to_xaf: fx ? fx.rate : 1,
      insurance_type: insuranceType,
      surveyor_party: surveyorParty,
      departure_date: departureDate,
      instructions,
      submitted_docs: JSON.stringify(docs),
      // Same FK guard as `issued_by` below — see DATA 2.4.
      created_by: await resolveActorId(client, actor.user_id),
    });
    await replaceLines(client, to.transit_order_id, lines);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE,
      entityRef: ref(to.transit_order_id), after: to,
    });
    return to.transit_order_id;
  });
  return get(client, id);
}

/**
 * Change a draft. An approved order is locked: `unlockReason` opens it again in
 * the same move, so it is opened by the correction and not by the wish to make
 * one. Whoever closes the form without saving has changed nothing.
 */
async function update(client, { id, patch = {}, lines = null, unlockReason = null, actor = {} }) {
  await atomically(client, async () => {
    if (unlockReason) {
      rules.assertStillLocked(await held(client, id));
      await approval.open(client, { id, reason: unlockReason, actor });
    }
    const before = await held(client, id);
    approval.assertUnlocked(before);
    rules.assertEditable(before);

    // `entity_id: null` is "From the file" on an edit: the same default create
    // applies to a blank, looked up again. Before this a blank was dropped, so
    // switching back to "From the file" kept whatever entity was picked earlier.
    // The file is the one the order will END UP on, when the patch moves it.
    if (patch.entity_id === null) {
      const dossierId = patch.dossier_id !== undefined ? patch.dossier_id : before.dossier_id;
      const brief = dossierId ? await repo.dossierBrief(client, dossierId) : null;
      patch = { ...patch, entity_id: brief ? brief.entity_id || null : null };
    }
    rules.assertSameFile(before, patch);

    // The file it ends up on, when the change moves it.
    await approval.assertFileOpen(client, patch.dossier_id !== undefined ? patch.dossier_id : before.dossier_id);
    if (patch.dossier_id && patch.dossier_id !== before.dossier_id) {
      await assertOnlyOrder(client, { dossierId: patch.dossier_id, except: id });
    }

    const fields = {};
    const copy = [
      "entity_id", "dossier_id", "customs_regime", "customs_regime_other", "service_direction",
      "declared_value", "declared_currency", "insurance_type",
      "surveyor_party", "departure_date", "instructions",
    ];
    for (const k of copy) if (patch[k] !== undefined) fields[k] = patch[k];
    // One the order already has stays, even when it is no longer offered.
    if (fields.customs_regime && fields.customs_regime !== before.customs_regime) {
      customsRegimes.assertOffered(await customsRegimes.list(client), fields.customs_regime);
    }
    // The regime is stated one way or the other, never both (chk_..._regime_stated).
    if (fields.customs_regime) fields.customs_regime_other = null;
    if (fields.customs_regime_other) fields.customs_regime = null;
    // The FX rate is derived from the currency master, never taken from the patch.
    if (patch.declared_currency !== undefined) {
      const fx = await fxToXaf(client, fields.declared_currency || "XAF");
      fields.declared_fx_to_xaf = fx ? fx.rate : 1;
    }
    if (patch.submitted_docs !== undefined) {
      fields.submitted_docs = JSON.stringify(rules.normaliseDocs(patch.submitted_docs));
    }

    const after = Object.keys(fields).length ? await repo.update(client, id, fields) : before;
    if (lines) await replaceLines(client, id, lines);
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/**
 * Kept as its own entry point because the AI action and the print screen both
 * want "tick these boxes" without touching anything else, and because the old
 * `PATCH /:id` did exactly this and callers exist.
 */
async function updateDocs(client, { transitOrderId, submittedDocs, actor = {} }) {
  return update(client, { id: transitOrderId, patch: { submitted_docs: submittedDocs }, actor });
}

/**
 * DRAFT → ISSUED. Allocates the number, freezes the shipment facts, captures
 * the document, and tells the file's timeline.
 *
 * Order matters inside the transaction: completeness and the approval are
 * asserted BEFORE a number is allocated, so a failed issue never burns one.
 *
 * AN ORDER KEEPS ITS NUMBER. One that was opened again to be corrected already
 * has it, and is approved a second time under the same one: the client was
 * told that number, and a second would leave a hole nobody can explain.
 */
async function issue(client, { id, date = null, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "ISSUED");
    await approval.assertFileOpen(client, before.dossier_id);
    rules.assertCanIssue(before, await repo.listLines(client, id));
    approval.assertApproved(before);
    const number = before.ot_number || (await numbering.allocate(client, {
      moduleKey: events.MODULE, entityId: before.entity_id, date: date || null,
    })).number;
    const after = await repo.update(client, id, {
      status: "ISSUED", ot_number: number, issued_at: new Date().toISOString(),
      // DATA 2.4 — `issued_by` is REFERENCES app_user(user_id), and identity is
      // pinned to the LIVE schema while this write may land in SANDBOX. A raw
      // live user id there raises 23503 and takes the whole issue with it, so
      // the id is resolved against the schema being written to (or nulled).
      issued_by: await resolveActorId(client, actor.user_id),
    });
    // 0661 — what this order says about the shipment is now what it said when
    // the client was asked to sign it, whatever the file does next.
    if (before.dossier_id) {
      await shipmentDetails.snapshotOnto(client, {
        table: "transit_order", id, dossierId: before.dossier_id,
      });
    }
    await documents.capture(client, { entityRef: ref(id), docType: "TRANSIT_ORDER", status: "VERIFIED" });
    await emitEvent(client, {
      eventTypeKey: events.ISSUED, moduleKey: events.MODULE, entityRef: ref(id),
      actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.ISSUED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/**
 * When the client signed on paper, from the day somebody read on it. Today is
 * now; an earlier day is its noon, so that it reads as that day everywhere.
 */
async function signedOnPaperAt(client, day, issuedAt) {
  const now = new Date();
  if (!day) return now.toISOString();
  const timeZone = await timezoneOf(client);
  const dayOf = (at) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  const thisDay = dayOf(now);
  rules.assertSignedOn(day, { today: thisDay, issued: issuedAt ? dayOf(issuedAt) : null });
  if (day === thisDay) return now.toISOString();
  const [year, month, date] = day.split("-").map(Number);
  return new Date(zonedWallClockToUtc({ year, month, day: date, hour: 12 }, timeZone)).toISOString();
}

/** ISSUED → SIGNED. The scan is the point; a status without one proves nothing.
 *  `signedAt` is the day the client signed, `YYYY-MM-DD`; today when nobody says. */
async function sign(client, { id, signatureVaultId = null, signedByName = null, signedAt = null, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "SIGNED");
    if (!signatureVaultId && !before.signature_vault_id) {
      throw new AppError("NO_SIGNED_COPY", "Attach the client-signed copy to mark this order signed.", 422);
    }
    const after = await repo.update(client, id, {
      status: "SIGNED",
      signature_vault_id: signatureVaultId || before.signature_vault_id,
      signed_by_name: signedByName || before.signed_by_name,
      signed_at: await signedOnPaperAt(client, signedAt, before.issued_at),
    });
    await emitEvent(client, {
      eventTypeKey: events.SIGNED, moduleKey: events.MODULE, entityRef: ref(id),
      actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.SIGNED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/**
 * ISSUED → SIGNED, because the client signed it online (15754).
 *
 * The last signature of a signing chain used to change nothing here: the order
 * stayed Issued, and its declaration could not be recorded without a scan of a
 * paper nobody had printed. The chain itself is the evidence, so the order
 * names it. An order already signed by hand, or cancelled since, is left alone.
 */
async function signedOnline(client, { id, requestId, signedByName = null, signedAt = null }) {
  return atomically(client, async () => {
    const before = await repo.lockTO(client, id);
    if (!before || before.status !== "ISSUED") return null;
    const after = await repo.update(client, id, {
      status: "SIGNED",
      signature_request_id: requestId,
      signed_by_name: signedByName || before.signed_by_name,
      signed_at: signedAt || new Date().toISOString(),
    });
    await emitEvent(client, {
      eventTypeKey: events.SIGNED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: null,
      payload: { signature_request_id: requestId, online: true },
    });
    await audit(client, {
      actorUserId: null, action: events.SIGNED, moduleKey: events.MODULE, entityRef: ref(id), before, after,
    });
    return after;
  });
}

/**
 * The client declined to sign it online. The order is still the one they were
 * sent, and its page shows their No and their reason (the repository reads
 * both); this tells whoever sent it, so it is corrected today and not found
 * next week. Told once, however often the event is handed over.
 */
async function clientRefused(client, { id, requestId, reason = null }) {
  const order = await repo.getFull(client, id);
  if (!order || order.status !== "ISSUED") return { skipped: "not waiting for the client" };
  const told = { entityRef: ref(id), eventKey: events.REFUSED, requestId };
  if (await repo.refusalTold(client, told)) return { skipped: "told already" };
  await emitEvent(client, {
    eventTypeKey: events.REFUSED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: null, priority: "HIGH",
    payload: { signature_request_id: requestId, reason },
  });
  return tellAsked(client, {
    order, requestId, eventTypeKey: events.REFUSED, priority: "HIGH",
    title: `${order.client_name || "The client"} refused transit order ${order.ref}`,
    body: reason ? `Reason: ${reason}` : null,
    about: { client: order.client_name, reason },
  });
}

/** The client signed it online: whoever asked them may record the declaration. */
async function clientSigned(client, { id, requestId }) {
  const order = await repo.getFull(client, id);
  if (!order || order.status !== "SIGNED") return { skipped: "not signed" };
  return tellAsked(client, {
    order, requestId, eventTypeKey: events.SIGNED,
    title: `${order.client_name || "The client"} signed transit order ${order.ref}`,
    body: "It is signed by both sides. The declaration can be recorded.",
    about: { client: order.client_name },
  });
}

/** The client's answer, to whoever asked for it. Their open page reads itself again. */
async function tellAsked(client, { order, requestId, ...said }) {
  const { notify } = require("../../notification/notification.service");
  const people = await repo.askedBy(client, { id: order.transit_order_id, requestId });
  for (const userId of people) {
    await notify(client, {
      userId, ...said, entityRef: ref(order.transit_order_id), url: `/operations/transit-orders/${order.transit_order_id}`,
      dedupeKey: `${said.eventTypeKey}:${requestId}:${userId}`,
      ctx: { env: client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
    });
  }
  return { told: people.length };
}

/** SIGNED → LODGED, carrying the declaration reference the chain reports on. */
async function lodge(client, { id, declarationRef = null, lodgedAt = null, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "LODGED");
    rules.assertCanLodge(before);
    if (!declarationRef) {
      throw new AppError("VALIDATION_ERROR", "The customs declaration reference is required to record a lodging.", 422, {
        declaration_ref: ["required"],
      });
    }
    const after = await repo.update(client, id, {
      status: "LODGED", declaration_ref: declarationRef, lodged_at: lodgedAt || new Date().toISOString(),
    });
    // The file asks for this number as well: where it is still blank there, it
    // is this one, and nobody types it twice.
    await files.answerFrom(client, { id: before.dossier_id, role: "CUSTOMS_REF", value: declarationRef, actor });
    await emitEvent(client, {
      eventTypeKey: events.LODGED, moduleKey: events.MODULE, entityRef: ref(id),
      actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.LODGED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/**
 * Cancel. A numbered order KEEPS its number — a customs sequence with a reused
 * number is worse than one with a documented gap, and the reason is recorded so
 * the gap explains itself.
 */
async function cancel(client, { id, reason = null, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "CANCELLED");
    if (!reason) {
      throw new AppError("VALIDATION_ERROR", "A cancellation reason is required.", 422, { reason: ["required"] });
    }
    // Nobody is left deciding on an order that is gone.
    await approval.close(client, before);
    const after = await repo.update(client, id, {
      status: "CANCELLED", cancelled_at: new Date().toISOString(), cancel_reason: reason,
    });
    await emitEvent(client, {
      eventTypeKey: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(id),
      actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CANCELLED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/** One entry point for the generic `POST /:id/transition` shape. */
const TRANSITIONS = {
  ISSUED: (client, p) => issue(client, p),
  SIGNED: (client, p) => sign(client, p),
  LODGED: (client, p) => lodge(client, p),
  CANCELLED: (client, p) => cancel(client, p),
};
async function transition(client, { id, to, actor = {}, ...rest }) {
  // `to` is caller-supplied, so look it up as own-property only. A plain object
  // literal still inherits from Object.prototype, and `TRANSITIONS.constructor`
  // (or toString/valueOf/hasOwnProperty) would sail past a truthiness check and
  // then be invoked. The HTTP validator pins `to` to an enum, but this service
  // is exported and must not depend on every caller doing that for it.
  const fn = Object.hasOwn(TRANSITIONS, to) ? TRANSITIONS[to] : null;
  if (typeof fn !== "function") {
    throw new AppError("BAD_STATE", `"${to}" is not a transit-order state that can be moved to.`, 422);
  }
  return fn(client, { id, actor, ...rest });
}

module.exports = {
  create, update, updateDocs, issue, sign, signedOnline, clientRefused, clientSigned, lodge, cancel, transition, signature,
  unlock: approval.unlock, correct,
  submitForApproval: approval.submit, withdrawApproval: approval.withdraw, withdrawApprovalsOnFile: approval.withdrawOnFile,
  get, list, listPaged, summary, docTypes, currencies: currenciesForOrder, prefill,
  /* Exported for the unit tests: the rate an order is stamped with. */
  fxToXaf,
};
