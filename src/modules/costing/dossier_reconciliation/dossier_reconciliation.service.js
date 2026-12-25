/**
 * Budget Reconciliation (MOD-76) — what an operations file actually cost, per
 * budget line, evidenced, and the cash returned to the vault.
 *
 * The third leg of budget → cash → actual. The costing is the budget
 * (12766–12774), the cash request draws it down (12771), and this says what was
 * really spent against each drawn line.
 *
 *   OPEN ──submit──> SUBMITTED ──settle──> SETTLED
 *     ↑                   │                   │
 *     └──── reject ───────┘                   │
 *     └──── the costing was amended, or more cash went out (reopen) ──┘
 *
 * ONE ROW PER FILE, FOR EVER (owner decision Q6). It does not close; it settles,
 * and re-opens when the facts move. Prepared by Operations, settled by Finance,
 * and the MD is told rather than asked.
 *
 * ── READS NEVER WRITE ───────────────────────────────────────────────────────
 *
 * There is no "draft it" step and no create endpoint. `sheetFor` renders every
 * budget line on the file's approved costing whether or not this module has ever
 * stored anything, and the header row is created lazily by the first WRITE. So a
 * person with only `view` never causes an insert, a GET stays idempotent, and
 * the header is exactly as sparse as the lines are.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./dossier_reconciliation.repo");
const rules = require("./dossier_reconciliation.rules");
const events = require("./dossier_reconciliation.events");
const costRepo = require("../cost_tracking/cost_tracking.repo");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { getSetting } = require("../../../shared/config/settings");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { accountFor } = require("../../../shared/config/finance-accounts");
const { inputVatAccounts } = require("../../../shared/finance/input-vat");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const costTracking = require("../cost_tracking/cost_tracking.service");
const regie = require("../regie/regie.service");
const journalEntry = require("../../finance/journal_entry/journal_entry.service");
const crypto = require("crypto");

const { variance, quotedForSheet } = require("./dossier_reconciliation.variance");

const MODULE = events.MODULE;
const decisions = require("../../../services/workflow/decisions");
const ref = (id) => "dossier_reconciliation:" + id;

/* ═══════════════════ Unaccounted spend (guide §8.1) ══════════════════════ */

/**
 * What the five orchestration handlers post — a cost on the file the approved
 * costing does not carry. Owner decision (17/09/2026, option B): the entry
 * posts (the ledger must record what happened), lands in this tray, and the
 * file cannot be submitted until each entry is mapped to a budget line or the
 * costing is amended to carry the spend.
 */
const UNACCOUNTED_LABEL = {
  procurement: "Supplier invoice",
  fuel: "Fuel",
  handling: "Warehouse handling",
  maintenance: "Maintenance",
  driver_labour: "Driver labour",
};

/**
 * One tray row, as the sheet reads it.
 *
 * `source_hint` is DERIVED, not a column — `cost_entry` has neither a
 * source_hint nor a currency column, and inventing either would fail the
 * query-columns gate and lie about the ledger. The hint is composed from the
 * columns that do exist: the category that posted it, the source_ref the
 * handler stamped for idempotency (0463), and the journal link when there is
 * one. The journal entry's own details (date, description) are fetched
 * LAZILY, on tray expand — never on the sheet GET.
 *
 * The currency is deliberately NOT per row: `cost_entry.amount` is booked in
 * the ledger's currency and the sheet's single currency lives on the header.
 */
function unaccountedView(r) {
  const short = (x) => String(x).slice(0, 8);
  const label = UNACCOUNTED_LABEL[r.category] || String(r.category || "cost").replace(/_/g, " ");
  let hint = label;
  if (r.source_ref) hint += ` · ${short(String(r.source_ref).replace(/^[a-z_]+:/, ""))}`;
  else if (r.entry_id) hint += ` · journal ${short(r.entry_id)}`;
  return {
    cost_entry_id: r.cost_entry_id,
    amount: Number(r.amount),
    category: r.category || null,
    spent_on: r.spent_on || null,
    created_at: r.created_at,
    source_hint: hint,
  };
}

/* ═══════════════════════════ Reading the sheet ═══════════════════════════ */

/**
 * The sheet for an operations file: header, grid, totals, grades, documents.
 *
 * The grid comes from `costing_line` (see the repo's header), so a costing
 * amended five minutes ago is already reflected and a line nobody has touched
 * still renders. Nothing here writes.
 */
async function sheetFor(client, { dossierId }) {
  if (!dossierId) throw new AppError("VALIDATION_ERROR", "dossier_id is required", 422);

  const [header, costing, setting] = await Promise.all([
    repo.forDossier(client, dossierId),
    repo.approvedCosting(client, dossierId),
    getSetting(client, "finance", "reconciliation", null),
  ]);
  const allowance = rules.allowanceFrom(setting || {});

  // No approved costing means no budget, and owner decision Q11 is that no
  // spend happens on an operations file without one. So the sheet does not
  // improvise a grid — it says what is missing and points at the costing.
  // The unaccounted tray still rides along: spend posted without a costing to
  // carry it is exactly what §8.1 exists to surface, and it is more visible
  // on the sheet that says "there is no budget", not less.
  if (!costing || costing.status !== "APPROVED_LOCKED") {
    const unaccounted = (await repo.unaccountedFor(client, { dossierId })).map(unaccountedView);
    return {
      dossier_id: dossierId,
      reconciliation_id: header ? header.reconciliation_id : null,
      status: header ? header.status : "OPEN",
      costing: costing || null,
      can_reconcile: false,
      blocked_reason: costing
        ? `The file's costing (${costing.doc_number || costing.costing_id}) is ${costing.status} — a budget has to be approved before what was spent against it can be reconciled.`
        : "This file has no costing yet. The costing is the budget, so there is nothing to reconcile against.",
      lines: [],
      documents: [],
      unaccounted,
      allowance,
      ...rules.summarise([]),
    };
  }

  const rows = await repo.gridFor(client, {
    dossierId,
    reconciliationId: header ? header.reconciliation_id : null,
  });
  const lines = rows.map((r) => rules.lineView(r, allowance));

  const [documents, settlements] = header
    ? await Promise.all([repo.documentsFor(client, header.reconciliation_id), repo.settlements(client, header.reconciliation_id)])
    : [[], []];
  // Independent of the header: spend posted without anything recorded on the
  // sheet is the case the tray matters most. One indexed read (13830) — about
  // nothing when the tray is empty.
  const unaccounted = (await repo.unaccountedFor(client, { dossierId })).map(unaccountedView);

  // Group the documents onto their lines so the grid, the line modal and the
  // file's 360 all read one shape.
  const byLine = new Map();
  for (const d of documents) {
    if (!byLine.has(d.costing_line_id)) byLine.set(d.costing_line_id, []);
    byLine.get(d.costing_line_id).push(d);
  }
  for (const l of lines) l.documents = byLine.get(l.costing_line_id) || [];

  // The price the file was sold at, from its accepted quotation. Read live, not
  // off the header: `dossier_reconciliation.quoted_ht` has had no writer since
  // 13801, so every sheet answered "Did the file make money?" with "no accepted
  // quotation" whatever the client had signed.
  const quotedHt = await quotedForSheet(client, {
    dossierId, rateToXaf: header ? header.exchange_rate_to_xaf : costing.exchange_rate_to_xaf,
  });
  const summary = rules.summarise(lines, { quotedHt });

  return {
    dossier_id: dossierId,
    reconciliation_id: header ? header.reconciliation_id : null,
    status: header ? header.status : "OPEN",
    revision: header ? header.revision : 1,
    currency: header ? header.currency : costing.currency,
    exchange_rate_to_xaf: header ? Number(header.exchange_rate_to_xaf) : Number(costing.exchange_rate_to_xaf),
    submitted_by: header ? header.submitted_by : null,
    submitted_at: header ? header.submitted_at : null,
    settled_by: header ? header.settled_by : null,
    settled_at: header ? header.settled_at : null,
    returned_total: header ? Number(header.returned_total) : 0,
    reject_reason: header ? header.reject_reason : null,
    reopened_reason: header ? header.reopened_reason : null,
    costing,
    can_reconcile: true,
    blocked_reason: null,
    lines,
    documents,
    settlements,
    unaccounted,
    allowance,
    blockers: rules.submissionBlockers(lines),
    ...summary,
  };
}

const get = (client, id) => repo.get(client, id).then((row) => {
  if (!row) throw new AppError("NOT_FOUND", "Reconciliation not found", 404);
  return sheetFor(client, { dossierId: row.dossier_id });
});

/* ═════════════════════════ Writing a line ════════════════════════════════ */

/**
 * The header, created on demand by the first write. `open` upserts against
 * `uq_reconciliation_one_per_dossier`, so two people typing at once get the
 * same row rather than one of them getting a 23505.
 */
async function ensureOpen(client, { dossierId, actor = {} }) {
  const existing = await repo.forDossier(client, dossierId);
  if (existing) return existing;
  const costing = await repo.approvedCosting(client, dossierId);
  if (!costing || costing.status !== "APPROVED_LOCKED") {
    throw new AppError(
      "NO_APPROVED_COSTING",
      "This file has no approved costing, so there is no budget to reconcile against. Approve the costing first. Owner decision Q11: no spend on an operations file without one.",
      422,
      { dossier_id: dossierId, costing_id: costing ? costing.costing_id : null, costing_status: costing ? costing.status : null },
    );
  }
  const opened = await repo.open(client, {
    dossierId,
    actorUserId: actor.user_id || null,
    currency: costing.currency,
    rate: costing.exchange_rate_to_xaf,
  });
  // Belt and braces. `open` inserts ON CONFLICT DO NOTHING and falls back to a
  // SELECT, so the only way here is a row that was deleted between the two —
  // and every caller downstream reads `.status` off this.
  if (!opened) throw new AppError("CONFLICT", "The reconciliation could not be opened. Try again", 409);
  return opened;
}

/** A sheet may only be edited while it is OPEN. SUBMITTED is on Finance's desk
 *  and SETTLED is accounted for; in both cases the figures must not shift under
 *  the person looking at them. */
function assertEditable(header) {
  if (header.status !== "OPEN") {
    throw new AppError(
      "BAD_STATE",
      header.status === "SUBMITTED"
        ? "This reconciliation is with Finance. Ask them to send it back before changing it."
        : "This reconciliation has been settled. It re-opens on its own when the costing changes or more cash goes out.",
      422,
      { status: header.status },
    );
  }
}

/**
 * Record what was actually spent against one budget line (Q2, Q7).
 *
 * `fields` distinguishes ABSENT from NULL: a payload that omits `spent_on` is
 * not a payload that clears it, and the repo's COALESCE upsert cannot express
 * the difference on its own — so explicit nulls are collected and cleared in a
 * second statement.
 *
 * `actual_source` is decided here rather than trusted from the caller. Typing
 * the same number the grid already showed is CONFIRMED; typing a different one
 * is OVERRIDDEN. Both are a real act, and neither is the same as DERIVED, which
 * means nobody has looked yet.
 */
async function patchLine(client, { dossierId, costingLineId, fields = {}, actor = {}, ip = null }) {
  const header = await ensureOpen(client, { dossierId, actor });
  assertEditable(header);

  const onFile = await repo.costingLineOnDossier(client, { dossierId, costingLineId });
  if (!onFile) {
    throw new AppError("NOT_FOUND", "That budget line is not on this file's approved costing", 404);
  }

  const write = {};
  const clear = [];
  for (const key of ["actual_ttc", "spent_on", "variance_reason", "returned_amount"]) {
    if (!(key in fields)) continue;
    if (fields[key] === null || fields[key] === "") clear.push(key);
    else write[key] = fields[key];
  }
  const decimals = await decimalsOf(client, header.currency);
  for (const key of ["actual_ttc", "returned_amount"]) {
    if (key in write) write[key] = round(write[key], decimals);
  }
  if (!Object.keys(write).length && !clear.length) {
    throw new AppError("VALIDATION_ERROR", "Nothing to change", 422);
  }

  if ("actual_ttc" in write) {
    // What the grid was showing before this edit — the derived pre-fill, or
    // whatever was stored. Comparing against it is what makes "I agree" and
    // "no, it was this" different facts.
    const rows = await repo.gridFor(client, { dossierId, reconciliationId: header.reconciliation_id });
    const before = rows.find((r) => r.costing_line_id === costingLineId);
    const shown = before ? rules.lineView(before).actual_ttc : 0;
    write.actual_source = write.actual_ttc === shown ? "CONFIRMED" : "OVERRIDDEN";
  }

  // A reason typed straight onto one line leaves any group it was part of: it
  // is now this line's own sentence, not the shared one. This has to go through
  // `clear` — the upsert COALESCEs, so passing null there means "keep", which
  // is the opposite of what is meant.
  if ("variance_reason" in write && !clear.includes("reason_group_id")) clear.push("reason_group_id");

  await client.query("BEGIN");
  try {
    if (Object.keys(write).length) {
      await repo.upsertLine(client, {
        reconciliationId: header.reconciliation_id,
        costingLineId,
        fields: {
          actual_ttc: write.actual_ttc ?? null,
          actual_source: write.actual_source ?? null,
          spent_on: write.spent_on ?? null,
          variance_reason: write.variance_reason ?? null,
          reason_group_id: null,
          returned_amount: write.returned_amount ?? null,
        },
        actorUserId: actor.user_id || null,
      });
    }
    if (clear.length) {
      await repo.clearLineFields(client, {
        reconciliationId: header.reconciliation_id,
        costingLineId,
        fields: clear,
      });
    }
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.LINE_RECORDED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id),
      after: { costing_line_id: costingLineId, ...write, cleared: clear }, ip,
    });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  return sheetFor(client, { dossierId });
}

/**
 * One reason, several lines (Q12).
 *
 * "If there was a delay in customs due to network and the containers stayed in
 * the port one more day we can have four lines affected — demurrage, port
 * storage, probably yard occupancy and probably another line. So we pick these
 * lines from a UI and it applies at once."
 *
 * The shared `reason_group_id` is what makes this honest: the statement and the
 * audit can say "one reason, four lines" rather than printing four identical
 * sentences and implying four independent judgements.
 */
async function applyReason(client, { dossierId, reason, costingLineIds = [], actor = {}, ip = null }) {
  const text = String(reason || "").trim();
  if (text.length < 3) throw new AppError("VALIDATION_ERROR", "A reason needs some words in it", 422);
  if (!costingLineIds.length) throw new AppError("VALIDATION_ERROR", "Pick at least one line", 422);

  const header = await ensureOpen(client, { dossierId, actor });
  assertEditable(header);

  for (const id of costingLineIds) {
    if (!(await repo.costingLineOnDossier(client, { dossierId, costingLineId: id }))) {
      throw new AppError("NOT_FOUND", "One of those budget lines is not on this file's approved costing", 404, { costing_line_id: id });
    }
  }

  const groupId = crypto.randomUUID();
  await client.query("BEGIN");
  try {
    await repo.applyReasonToLines(client, {
      reconciliationId: header.reconciliation_id,
      costingLineIds, reason: text.slice(0, 2000), groupId,
      actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.LINE_RECORDED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id),
      after: { reason_group_id: groupId, lines: costingLineIds.length, reason: text.slice(0, 2000) }, ip,
    });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  return sheetFor(client, { dossierId });
}

/**
 * Map one unaccounted spend entry to a budget line (guide §8.1, owner
 * decision B — 17/09/2026).
 *
 * The entry has already posted — the ledger records what happened, and that
 * is option B's premise, so there is nothing to refuse here. What it owes is
 * a HOME: a line on the file's approved costing, so settlement can post the
 * delta against it and the tray clears. The other route out — amending the
 * costing to carry the spend — needs no endpoint at all: the re-open hook
 * then handles the rest.
 *
 * Refuses on a sheet that is not OPEN, the same rule as every other write on
 * this module. A SETTLED sheet has no editor: it re-opens on its own when the
 * facts move, and the mapping happens once it is back on Operations' desk —
 * re-open semantics, never a silent mutation under Finance.
 */
async function mapUnaccounted(client, { dossierId, costEntryId, costingLineId, actor = {}, ip = null }) {
  const header = await repo.forDossier(client, dossierId);
  if (header && header.status !== "OPEN") {
    throw new AppError(
      "BAD_STATE",
      header.status === "SETTLED"
        ? "This reconciliation is settled. It re-opens on its own when the costing changes or more cash goes out. Map the spend once it is back on Operations' desk."
        : "This reconciliation is with Finance. Ask them to send it back before mapping spend onto it.",
      422,
      { status: header.status },
    );
  }
  if (!(await repo.costingLineOnDossier(client, { dossierId, costingLineId }))) {
    throw new AppError("NOT_FOUND", "That budget line is not on this file's approved costing", 404, { costing_line_id: costingLineId });
  }
  const mapped = await repo.mapUnaccountedEntry(client, { costEntryId, costingLineId, dossierId });
  if (!mapped) {
    throw new AppError("NOT_FOUND", "That cost entry is not on this file, or it has already been mapped", 404, { cost_entry_id: costEntryId });
  }
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.UNACCOUNTED_MAPPED, moduleKey: MODULE,
    entityRef: ref(header ? header.reconciliation_id : "dossier:" + dossierId),
    before: { costing_line_id: null },
    after: { cost_entry_id: costEntryId, costing_line_id: costingLineId },
    ip,
  });
  return sheetFor(client, { dossierId });
}

/**
 * One tray row's detail — the journal link, fetched LAZILY (the tray's own
 * GET, hit when a row is expanded). The sheet GET never pays for this: the
 * tray rides on every read, and the common case is an empty tray.
 */
async function unaccountedEntryFor(client, { dossierId, costEntryId }) {
  const row = await repo.unaccountedEntry(client, { dossierId, costEntryId });
  if (!row) {
    throw new AppError("NOT_FOUND", "That cost entry is not unaccounted on this file", 404, { cost_entry_id: costEntryId });
  }
  return {
    ...unaccountedView(row),
    journal: row.entry_id
      ? { entry_id: row.entry_id, entry_date: row.entry_date || null, description: row.description || null, status: row.status || null }
      : null,
  };
}

/* ═══════════════════════════ Documents ═══════════════════════════════════ */

/**
 * Attach a vault document as proof for one budget line (Q8).
 *
 * MANY per line, deliberately: evidence arrives in rounds. The document itself
 * is uploaded through the vault first (so it is hashed, typed and findable from
 * the file's 360), and this records that it proves THIS line.
 */
async function attachDocument(client, { dossierId, costingLineId, docId, note = null, actor = {}, ip = null }) {
  const header = await ensureOpen(client, { dossierId, actor });
  assertEditable(header);
  if (!(await repo.costingLineOnDossier(client, { dossierId, costingLineId }))) {
    throw new AppError("NOT_FOUND", "That budget line is not on this file's approved costing", 404);
  }

  await client.query("BEGIN");
  try {
    // The line row may not exist yet — a person can attach the receipt before
    // typing the amount, and that order is not wrong.
    let line = await repo.lineFor(client, { reconciliationId: header.reconciliation_id, costingLineId });
    if (!line) {
      line = await repo.upsertLine(client, {
        reconciliationId: header.reconciliation_id, costingLineId,
        fields: { actual_ttc: null, actual_source: null, spent_on: null, variance_reason: null, reason_group_id: null, returned_amount: null },
        actorUserId: actor.user_id || null,
      });
    }
    await repo.attachDocument(client, { lineId: line.line_id, docId, note, actorUserId: actor.user_id || null });
    await emitEvent(client, {
      eventTypeKey: events.PROOF_ATTACHED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id), actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.PROOF_ATTACHED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id), after: { costing_line_id: costingLineId, doc_id: docId }, ip,
    });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  return sheetFor(client, { dossierId });
}

/** Detach a document from a line. The vault row survives — evidence is not
 *  destroyed because somebody filed it against the wrong line. */
async function detachDocument(client, { dossierId, costingLineId, docId, actor = {}, ip = null }) {
  const header = await repo.forDossier(client, dossierId);
  if (!header) throw new AppError("NOT_FOUND", "Reconciliation not found", 404);
  assertEditable(header);
  const line = await repo.lineFor(client, { reconciliationId: header.reconciliation_id, costingLineId });
  if (!line) throw new AppError("NOT_FOUND", "Nothing is attached to that line", 404);
  const removed = await repo.detachDocument(client, { lineId: line.line_id, docId });
  if (!removed) throw new AppError("NOT_FOUND", "That document is not attached to this line", 404);
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.PROOF_ATTACHED, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id), before: { costing_line_id: costingLineId, doc_id: docId }, ip,
  });
  return sheetFor(client, { dossierId });
}

/* ═══════════════════════════ The chain ═══════════════════════════════════ */

/**
 * Operations hands the sheet to Finance.
 *
 * BOTH gates fire here and report TOGETHER (Q10, Q12). A person missing three
 * receipts and two reasons is told that once — handing them a 422 five times in
 * a row is how a control becomes something people learn to click through.
 */
async function submit(client, { dossierId, note = null, actor = {}, ip = null }) {
  const header = await repo.forDossier(client, dossierId);
  if (!header) throw new AppError("NOT_FOUND", "Nothing has been recorded on this file yet", 404);
  assertEditable(header);

  const sheet = await sheetFor(client, { dossierId });
  if (!sheet.lines.length) {
    throw new AppError("EMPTY_RECONCILIATION", "This file's costing has no lines to reconcile", 422);
  }
  // §8.1, owner decision (option B): spend the costing does not carry cannot
  // go to Finance unexplained. Every unmapped entry is named in ONE list —
  // the one-list rule, §5 — rather than one 422 per entry, and the message
  // says both routes out: map it to a line, or carry it in the costing.
  if (sheet.unaccounted.length) {
    throw new AppError(
      "UNACCOUNTED_SPEND",
      `${sheet.unaccounted.length} cost(s) posted on this file are not on its approved costing. Map each one to a budget line, or add it to the costing and re-approve.`,
      422,
      { unaccounted: sheet.unaccounted },
    );
  }
  if (sheet.blockers.length) {
    const reasons = sheet.blockers.filter((b) => b.kind === "REASON").length;
    const proofs = sheet.blockers.filter((b) => b.kind === "PROOF").length;
    const parts = [];
    if (reasons) parts.push(`${reasons} line(s) are over budget and need a reason`);
    if (proofs) parts.push(`${proofs} line(s) need a supporting document`);
    throw new AppError("SUBMISSION_BLOCKED", parts.join("; "), 422, { blockers: sheet.blockers });
  }

  const out = await repo.setStatus(client, header.reconciliation_id, {
    sql: "status = 'SUBMITTED', submitted_by = $2, submitted_at = now(), submitted_note = $3, reject_reason = NULL",
    params: [actor.user_id || null, note ? String(note).slice(0, 2000) : null],
  });
  await emitEvent(client, {
    eventTypeKey: events.SUBMITTED, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id), actorUserId: actor.user_id || null,
    payload: { dossier_id: dossierId },
  });
  // Waiting on Finance to settle it: on the Approvals list and in Awaiting Me
  // for whoever may settle (MOD-76 validate), and they are told.
  await decisions.open(client, {
    entityRef: ref(header.reconciliation_id), moduleKey: MODULE, action: "validate",
    label: "Budget reconciliation", requestedBy: actor.user_id || null,
    url: `/costing/reconciliation?dossier=${dossierId}`,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.SUBMITTED, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id),
    before: { status: header.status }, after: { status: out.status, actual_ttc: sheet.totals.actual_ttc }, ip,
  });
  return sheetFor(client, { dossierId });
}

/** Finance sends it back. Straight to OPEN with the reason on it — a living
 *  sheet has no REJECTED state to rest in, and 12771's Q15 made the same call
 *  for the cash request. */
async function reject(client, { dossierId, reason, actor = {}, ip = null }) {
  const text = String(reason || "").trim();
  if (text.length < 3) throw new AppError("REASON_REQUIRED", "Say what is wrong with the figures: the preparer gets this verbatim", 422);
  const header = await repo.forDossier(client, dossierId);
  if (!header) throw new AppError("NOT_FOUND", "Reconciliation not found", 404);
  if (header.status !== "SUBMITTED") throw new AppError("BAD_STATE", `Cannot send back a ${header.status} reconciliation`, 422);

  const out = await repo.setStatus(client, header.reconciliation_id, {
    sql: "status = 'OPEN', rejected_by = $2, rejected_at = now(), reject_reason = $3",
    params: [actor.user_id || null, text.slice(0, 2000)],
  });
  await emitEvent(client, {
    eventTypeKey: events.REJECTED, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id), actorUserId: actor.user_id || null,
    payload: { dossier_id: dossierId },
  });
  await decisions.settle(client, ref(header.reconciliation_id), { approved: false, actor, note: text });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REJECTED, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id), before: { status: header.status }, after: { status: out.status, reason: text }, ip,
  });
  return sheetFor(client, { dossierId });
}

/**
 * Finance settles: posts the actuals, returns the cash, stamps the file, and
 * tells the MD (owner decisions Q3, Q6, Q14, Q18).
 *
 * ── WHAT HAPPENS INSIDE THIS TRANSACTION ────────────────────────────────────
 *
 *  1. Returned amounts are written onto the lines they name.
 *  2. For each line where the settled actual_ttc differs from what the ledger
 *     already holds (posted_ttc), one cost_entry is written for the DELTA —
 *     never the gross — dated spent_on. Negative deltas post as REVERSING
 *     entries (positive amount, Cr expense / Dr treasury) because
 *     chk_cost_entry_amount_nonneg (0497) forbids negatives.
 *  3. Per funding régie advance: RECEIPT retirement for the actual spend and
 *     CASH_RETURN for the returned cash, through regie.retireCore (which does
 *     NOT open its own transaction — the point is that a refused retirement
 *     rolls the whole settlement back). Deltas against the advance's CURRENT
 *     justified_amount / returned_amount: a holder may have handed cash back
 *     at the window already (owner safeguard 1), and a second settlement after
 *     re-open must not double-retire (owner safeguard 2).
 *  4. DISBURSED cash requests whose advances are now fully retired flip to
 *     JUSTIFIED.
 *  5. Stamp the file, record the settlement history, emit settled + audit.
 *
 * The MD is informed, not asked (Q6, Q18). No second approval.
 */
async function settle(client, { dossierId, returned = {}, actor = {}, ip = null }) {
  const header = await repo.forDossier(client, dossierId);
  if (!header) throw new AppError("NOT_FOUND", "Reconciliation not found", 404);
  if (header.status !== "SUBMITTED") throw new AppError("BAD_STATE", `Cannot settle a ${header.status} reconciliation`, 422);
  // Maker-checker. The previous implementation refused self-validation and it
  // was right to; the legacy allowed Operations to validate its own submission
  // (`api/ocr/validate.php` granted OPERATIONS) and that is the hole.
  // The CEO may settle what they submitted (APR-01), logged as an override.
  {
    const { makerCheck } = require("../../../services/workflow/maker-checker");
    await makerCheck(client, {
      actor, makerId: header.submitted_by, entityRef: `dossier:${dossierId}`, moduleKey: "MOD-76",
      code: "SELF_SETTLE", message: "You submitted this reconciliation, so someone else must settle it", status: 422,
      what: "file reconciliation",
    });
  }

  const lineReturns = Object.entries(returned || {});
  const decimals = await decimalsOf(client, header.currency);
  const regiePol = await regie.policy(client);
  const entityId = await repo.dossierEntityId(client, { dossierId });

  await client.query("BEGIN");
  try {
    // ── 1. Write returned amounts onto the lines they name ────────────────
    for (const [costingLineId, amount] of lineReturns) {
      if (!(await repo.costingLineOnDossier(client, { dossierId, costingLineId }))) {
        throw new AppError("NOT_FOUND", "A returned amount names a budget line that is not on this file", 404, { costing_line_id: costingLineId });
      }
      await repo.upsertLine(client, {
        reconciliationId: header.reconciliation_id, costingLineId,
        fields: {
          actual_ttc: null, actual_source: null, spent_on: null,
          variance_reason: null, reason_group_id: null,
          returned_amount: round(amount, decimals),
        },
        actorUserId: actor.user_id || null,
      });
    }

    const sheet = await sheetFor(client, { dossierId });

    // ── 2. Post the actuals — DELTA, never gross (Q3, guide §4.4 step 2) ──
    //
    // Walk every line. For each, decide the TTC delta the sheet implies, strip
    // it to HT using the line's own VAT ratio, and post a forward or reversing
    // entry through recordCostInner. If spent_on is in a closed period we
    // refuse with PERIOD_CLOSED, naming the period, the line and the earliest
    // open date (guide §4.3).
    for (const l of sheet.lines) {
      // actual_ttc is TTC (the grid); cost_entry.amount is HT (the ledger).
      // Ratio = net/(net+vat) strips the line's own VAT — works for both
      // service lines (rate_percent) and débours (upstream_vat_amount is folded
      // into the `vat` figure). If net+vat is 0 there is nothing to convert.
      const grossTtc = Number(l.budget_ttc) || 0;
      const net = Number(l.net) || 0;
      const ratio = grossTtc > 0 && net > 0 ? net / grossTtc : 1;
      const actualTtc = Number(l.actual_ttc) || 0;
      const spentOn = l.spent_on || null;

      // The line's already-posted HT, taken from the grid.
      const postedHt = Number(l.posted_ht) || 0;
      const targetHt = round(actualTtc * ratio, decimals);
      const deltaHt = rules.round2(targetHt - postedHt);

      if (Math.abs(deltaHt) < 0.005) continue; // no-op: the ledger already agrees

      if (!spentOn) {
        throw new AppError("SPENT_ON_REQUIRED", `Line "${l.label}" needs a spent date: say when the money left`, 422, { costing_line_id: l.costing_line_id, label: l.label });
      }

      // Check the period BEFORE posting: offer the user a concrete alternative
      // (earliest open date) rather than surfacing a raw journal-entry error.
      // We preflight here because journal_entry.buildAndInsert throws
      // PERIOD_NOT_OPEN and cannot name the offending line by itself (guide §4.3).
      const period = await journalEntry.getPeriodForDate(client, { entityId, date: spentOn });
      if (!period) {
        throw new AppError("NO_PERIOD", `No accounting period covers ${spentOn} (line "${l.label}")`, 422, { costing_line_id: l.costing_line_id, label: l.label, spent_on: spentOn });
      }
      if (period.status !== "OPEN") {
        const earliest = await journalEntry.earliestOpenPeriod(client, { entityId, onOrAfter: spentOn });
        throw new AppError("PERIOD_CLOSED",
          `Period ${period.code} (${period.status}) covers ${spentOn} on line "${l.label}". Pick the next open date or ask Finance to reopen.`,
          422,
          {
            costing_line_id: l.costing_line_id, label: l.label,
            spent_on: spentOn, period_code: period.code, period_status: period.status,
            earliest_open_date: earliest ? earliest.starts_on : null,
          });
      }

      // Forward or reversing ACTUAL. Analytic only since 15530: the ledger
      // side of a file's spend is the payment request that paid it (a direct
      // payment posted it at disbursement) or the receipt retired from the
      // advance below (step 3). This used to post Dr expense / Cr bank here as
      // well, so an advance-funded cost left the bank twice (audit, §1.4).
      // chk_cost_entry_amount_nonneg (0497) forbids negative amounts, so a
      // negative delta is a positive `reconciliation_reversal` row that the
      // signed posted_ht read subtracts (POSTED_HT_SIGNED_SQL in the repo).
      if (deltaHt > 0) {
        await costTracking.recordCostInner(client, {
          dossierId,
          dictionaryItemId: l.dictionary_item_id || null,
          amount: deltaHt,
          category: "reconciliation",
          entityId,
          entryDate: spentOn,
          sourceDocRef: ref(header.reconciliation_id) + ":settle",
          proofVaultId: null, // proofs live on the line documents
          costingLineId: l.costing_line_id,
          spentOn,
          actor, ip,
        });
      } else {
        await costRepo.insertCostEntry(client, {
          dossier_id: dossierId, dictionary_item_id: l.dictionary_item_id || null,
          category: "reconciliation_reversal",
          amount: rules.round2(-deltaHt),
          entry_id: null,
          source_ref: ref(header.reconciliation_id) + ":settle:reverse",
          proof_vault_id: null,
          costing_line_id: l.costing_line_id,
          spent_on: spentOn,
        });
      }
    }

    // ── 3. Régie retirements (Q6, Q14, guide §7.2) ────────────────────────
    //
    // DELTA, NEVER GROSS (owner safeguards 1 & 2). Read each advance's CURRENT
    // justified_amount / returned_amount and post only the difference between
    // those and what the sheet now accounts for. Two cases this guards:
    //   1. the holder already returned cash at the window (CASH_RETURN leg
    //      exists), so we must not post a second one;
    //   2. the sheet was re-opened after settlement and is being settled
    //      again — previously-posted retirements must not double-post.
    //
    // The sheet is one reconciliation per file (Q6), but there may be MULTIPLE
    // funding advances against it if cash went out in tranches. Apportionment
    // rule: total actual_ttc retires receipts pro-rata to how much each advance
    // issued; total returned_ttc retires cash-returns pro-rata. Any remainder
    // after rounding goes onto the last advance — the same discipline
    // cash_request.closeBalance uses for settled_amount.
    //
    // If retireCore refuses (OVER_RETIRED, PROOF_REQUIRED, …) the whole
    // settlement rolls back rather than leaving a settled sheet over an open
    // advance.

    const advances = await repo.fundingAdvancesForDossier(client, { dossierId });
    if (advances.length) {
      const totalActual = sheet.totals.actual_ttc;
      const totalReturned = sheet.totals.returned;
      const totalIssued = advances.reduce((s, a) => s + (Number(a.amount) || 0), 0);

      // Per-advance share. Array parallel to `advances`. Last advance absorbs
      // rounding to make shares sum to exactly totalActual/totalReturned.
      function apportion(total) {
        if (totalIssued <= 0) return advances.map(() => 0);
        const shares = [];
        let running = 0;
        for (let i = 0; i < advances.length; i += 1) {
          if (i === advances.length - 1) {
            shares.push(rules.round2(total - running));
          } else {
            const s = round(total * (Number(advances[i].amount) || 0) / totalIssued, decimals);
            shares.push(s);
            running += s;
          }
        }
        return shares;
      }
      const receiptShares = apportion(totalActual);
      const returnShares = apportion(totalReturned);

      // Each receipt debits the accounts the file's lines settle (15530).
      const disb = await accountFor(client, "disbursement");
      const lineAccounts = new Map();
      for (const l of sheet.lines) {
        if (!(Number(l.actual_ttc) > 0)) continue;
        const acct = l.is_disbursement ? disb : await costRepo.purchaseRuleAccount(client, l.dictionary_item_id);
        if (!acct) {
          throw new AppError("NO_EXPENSE_ACCOUNT", `No expense account maps to "${l.label}". Map a purchase rule for its item in the dictionary.`, 422, { costing_line_id: l.costing_line_id });
        }
        lineAccounts.set(l.costing_line_id, acct);
      }
      const accountOf = (l) => lineAccounts.get(l.costing_line_id);

      // First proof for RECEIPT retirements that demand one: any document on
      // the sheet (policy.requireProofForReceipt).
      const anyDoc = sheet.documents && sheet.documents.length ? sheet.documents[0].doc_id : null;
      // Use the earliest spent_on as the accounting date for régie legs when
      // the retirement covers the whole file; that date is when money left the
      // holder's hands.
      const advanceEntryDate = await repo.earliestSpentOn(client, { dossierId, reconciliationId: header.reconciliation_id }) || new Date().toISOString().slice(0, 10);
      // By charge alone: the code on a costing line is the VAT we charge the client.
      const vatAccounts = await inputVatAccounts(client, sheet.lines.map((l) => ({ dictionary_item_id: l.dictionary_item_id })), { onDate: advanceEntryDate });
      const lineVatAccounts = new Map(sheet.lines.map((l, i) => [l.costing_line_id, vatAccounts[i]]));
      const vatAccountOf = (l) => lineVatAccounts.get(l.costing_line_id);

      for (let i = 0; i < advances.length; i += 1) {
        const adv = advances[i];
        const openAmount = rules.round2(Number(adv.amount) - Number(adv.justified_amount) - Number(adv.returned_amount));
        // Receipt delta for this advance.
        const receiptTarget = Math.max(0, receiptShares[i]);
        const receiptDelta = rules.round2(Math.min(receiptTarget - Number(adv.justified_amount), openAmount));
        // Cash-return delta.
        const returnTarget = Math.max(0, returnShares[i]);
        const returnDelta = rules.round2(Math.min(returnTarget - Number(adv.returned_amount), openAmount - receiptDelta));

        // A re-settle can only ADD to what an advance has retired. If the sheet
        // now accounts for LESS against this advance than is already retired —
        // a downward correction after a prior settlement — there is no leg to
        // post: retireCore has NO un-retire path (assertRetirable refuses
        // amount <= 0, and retirementLines only ever posts Dr expense / Cr 581).
        // The old code silently skipped the negative delta, which left 581
        // over-retired and the advance's justified/returned totals standing
        // above the truth — so the cost-entry reversal posted above (which DOES
        // correct downward) and the régie legs here would disagree, and the
        // 581 = 0 invariant the settlement is meant to guarantee would not hold.
        // Refuse and roll the whole settlement back; Finance corrects the
        // advance directly (query it — KB §6.8 step 5) before settling lower.
        const receiptShort = rules.round2(receiptTarget - Number(adv.justified_amount));
        const returnShort = rules.round2(returnTarget - Number(adv.returned_amount));
        if (receiptShort < -0.005 || returnShort < -0.005) {
          throw new AppError(
            "REGIE_OVER_RETIRED",
            `Settling this file lower would leave régie advance ${adv.cash_request_ref || adv.regie_advance_id} over-retired: it already holds ${rules.round2(Number(adv.justified_amount))} justified and ${rules.round2(Number(adv.returned_amount))} returned, but the sheet now accounts for only ${rules.round2(receiptTarget)} spent and ${rules.round2(returnTarget)} returned against it. A régie retirement cannot be un-posted automatically. Query the advance and adjust it before settling the file lower.`,
            422,
            {
              regie_advance_id: adv.regie_advance_id,
              cash_request_ref: adv.cash_request_ref || null,
              justified_amount: rules.round2(Number(adv.justified_amount)),
              returned_amount: rules.round2(Number(adv.returned_amount)),
              receipt_target: rules.round2(receiptTarget),
              return_target: rules.round2(returnTarget),
            },
          );
        }

        // RECEIPT leg (Dr 4731 / Cr 581) — per dossier, per KB §8.2.
        if (receiptDelta > 0.005) {
          // enforce proof on the régie policy only if the sheet has a doc — if
          // the submit gates already enforced proof on every line that needed
          // it, this will exist; if the policy allows no-proof receipts we
          // pass null and retireCore accepts it.
          await regie.retireCore(client, {
            advanceId: adv.regie_advance_id,
            kind: "RECEIPT",
            dossierId,
            amount: receiptDelta,
            debitLines: rules.receiptSplit({ lines: sheet.lines, amount: receiptDelta, accountOf, vatAccountOf, dossierId, decimals }),
            proofVaultId: anyDoc,
            memo: `Settlement of reconciliation ${header.reconciliation_id} (${adv.cash_request_ref || adv.cash_request_id})`,
            entityId, entryDate: advanceEntryDate,
            sourceDocRef: ref(header.reconciliation_id),
            actor, ip, policy: regiePol,
          });
        }
        // CASH_RETURN leg (Dr <the box> / Cr 581): the cash goes back to the
        // account it was paid from, whose own ledger account is debited
        // (15530: the 571 grouping is not postable on a fresh chart).
        if (returnDelta > 0.005) {
          const { rows: [from] } = await client.query(
            "SELECT ta.treasury_account_id, ta.coa_code FROM cash_request_payment p "
              + "JOIN treasury_account ta ON ta.treasury_account_id = p.treasury_account_id "
              + "WHERE p.regie_advance_id = $1 LIMIT 1",
            [adv.regie_advance_id],
          );
          await regie.retireCore(client, {
            advanceId: adv.regie_advance_id,
            kind: "CASH_RETURN",
            debitAccount: from ? from.coa_code : null,
            treasuryAccountId: from ? from.treasury_account_id : null,
            dossierId: null, // cash return is not analytical per KB
            amount: returnDelta,
            proofVaultId: null,
            memo: `Cash returned at settlement of ${header.reconciliation_id} (${adv.cash_request_ref || adv.cash_request_id})`,
            entityId, entryDate: advanceEntryDate,
            sourceDocRef: ref(header.reconciliation_id),
            actor, ip, policy: regiePol,
          });
        }
      }
    }

    // ── 4. Flip funding cash requests whose advances are now JUSTIFIED ────
    const crs = await repo.disbursedCashRequests(client, { dossierId });
    for (const cr of crs) {
      if (!cr.regie_advance_id) {
        // No linked advance (bank, MoMo, cheque); mark JUSTIFIED outright —
        // there is no régie balance holding them open. Guard on status so we
        // do not touch requests already past this state.
        await client.query(
          "UPDATE cash_request SET status = 'JUSTIFIED' WHERE cash_request_id = $1 AND status IN ('DISBURSED','PARTIALLY_DISBURSED')",
          [cr.cash_request_id],
        );
        continue;
      }
      // Read the advance fresh (after retirements above) and flip only when
      // its open balance is zero.
      const { rows: [advNow] } = await client.query(
        "SELECT amount, justified_amount, returned_amount FROM regie_advance WHERE regie_advance_id = $1",
        [cr.regie_advance_id],
      );
      if (advNow) {
        const open = rules.round2(Number(advNow.amount) - Number(advNow.justified_amount) - Number(advNow.returned_amount));
        if (open <= 0.005) {
          await client.query(
            "UPDATE cash_request SET status = 'JUSTIFIED' WHERE cash_request_id = $1 AND status IN ('DISBURSED','PARTIALLY_DISBURSED')",
            [cr.cash_request_id],
          );
        }
      }
    }

    // ── 5. Stamp, history, events ─────────────────────────────────────────
    const settledByActor = await resolveActorId(client, actor.user_id || null);
    const out = await repo.setStatus(client, header.reconciliation_id, {
      sql: "status = 'SETTLED', settled_by = $2, settled_at = now(), returned_total = $3, ocr_amount = $4",
      params: [settledByActor, sheet.totals.returned, sheet.totals.actual_ttc],
    });
    await repo.insertSettlement(client, {
      reconciliation_id: header.reconciliation_id,
      revision: header.revision,
      budget_ttc: sheet.totals.budget_ttc,
      disbursed_ttc: sheet.totals.disbursed,
      actual_ttc: sheet.totals.actual_ttc,
      returned_ttc: sheet.totals.returned,
      settled_by: settledByActor,
    });
    await repo.stampDossier(client, {
      dossierId, reconciliationId: header.reconciliation_id,
      amount: out.ocr_amount, status: "SETTLED",
    });

    // Tell the MD (Q6, Q18). `reconciliation.settled` is FYI, not an approval:
    // recipients are MOD-76 permission-holders + anyone holding ROOT/CEO (who
    // sees everything). The onEvent fan-out in shared/notifications/notify-events.js
    // targets MOD-76 view holders; the MD, as the person to whom Finance
    // reports, is among them by virtue of their grant.
    await decisions.settle(client, ref(header.reconciliation_id), { approved: true, actor });
    await emitEvent(client, {
      eventTypeKey: events.SETTLED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id), actorUserId: actor.user_id || null,
      payload: { dossier_id: dossierId, amount_xaf: sheet.totals.actual_ttc, returned_ttc: sheet.totals.returned },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.SETTLED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id),
      before: { status: header.status },
      after: {
        status: out.status, revision: header.revision,
        actual_ttc: sheet.totals.actual_ttc, returned: sheet.totals.returned,
        outstanding: sheet.totals.outstanding,
        // Posted deltas are recorded above; the audit captures the outcome so
        // a reader can confirm the 581 = 0 invariant.
        delta_posted: true,
      }, ip,
    });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  /* THE STATEMENT, made of the round that just closed (Q19/PR 3) — AFTER the
   * commit, always. A hiccup in the paper must not roll back the posting
   * (ERROR_HANDLING: a class-F mutation commits first; a consequence of it
   * is best-effort, warned about, and a refused render leaves the sheet
   * settled and the settlement row's statement_doc_id NULL — the next export
   * or send simply renders again). */
  try {
    await require("./dossier_reconciliation.statement").statementForSettlement(client, { dossierId, actor });
  } catch (statementErr) {
    // @silent:consequence — a render failure after a committed settle must
    // warn, never fail the settle; recovering it is one click on Export.
    logger.warn({ err: statementErr, dossierId }, "[reconciliation] settled; statement render failed (recoverable on next export)");
  }

  return sheetFor(client, { dossierId });
}

/**
 * Spend across the life of the file — the Full view's third chart (PR 3).
 *
 * A separate endpoint from sheetFor on purpose: the sheet is the sheet,
 * read on every line edit; the timeline is a drawer projection, read when
 * somebody opens the picture. Folding the two would make every line edit
 * pay for a projection nobody looked at.
 */
async function timeline(client, { dossierId }) {
  const sheet = await sheetFor(client, { dossierId });
  if (!sheet.can_reconcile) return { days: [], budget_ttc: 0, currency: sheet.currency || "XAF", grades: null };
  const days = await repo.spendTimeline(client, { dossierId });
  return {
    days: days.map((d) => ({ day: String(d.day).slice(0, 10), actual_ttc: Number(d.actual_ttc) || 0 })),
    budget_ttc: sheet.totals.budget_ttc,
    currency: sheet.currency || "XAF",
    // The grades ride along because the drawer shows them anyway — three
    // labelled verdicts, never one number claiming to be the file (Q17).
    grades: sheet.grades,
  };
}

/**
 * THE INVOICE GATE (Q18, owner decision: WARN by default).
 *
 * One setting, two behaviours, both reading the same key the admin page
 * edits — finance / reconciliation / block_final_invoice (seeded false):
 *   · `true` — settled-or-nothing: drafting a final invoice against an
 *     unreconciled file fails with RECONCILIATION_UNSETTLED, naming the
 *     status in plain words.
 *   · anything else — the draft goes through, but loudly: an event notifies
 *     the people who CAN settle (the MOD-76 `validate` audience) and the
 *     audit line is stamped, so "the warning was silent" is never a finding
 *     an auditor can make.
 */
async function invoiceGateFor(client, { dossierId, actor = {}, once = true }) {
  const header = await repo.forDossier(client, dossierId);
  const status = header ? header.status : "OPEN";
  if (status === "SETTLED") return { gated: false, status, warned: false };
  const setting = await getSetting(client, "finance", "reconciliation", null);
  if (setting && setting.block_final_invoice === true) {
    throw new AppError(
      "RECONCILIATION_UNSETTLED",
      `This file's reconciliation is ${status === "SUBMITTED" ? "submitted and awaiting settlement" : "still open"}. Settle it before issuing the final invoice, or switch off block_final_invoice in Settings → Finance.`,
      422,
      { status, setting: "finance.reconciliation.block_final_invoice" },
    );
  }
  // WARN. The audit stamps every passage; the notification fires at the
  // act of drafting (invoice === null at the caller) — a per-edit warning on
  // every lines patch would teach people to ignore exactly the person the
  // owner wants to read it (Q18).
  // A file nobody has started to reconcile has no reconciliation yet: the notice
  // is about the file.
  const entityRef = header ? ref(header.reconciliation_id) : `dossier:${dossierId}`;
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.SETTLEMENT_DUE, moduleKey: MODULE,
    entityRef,
    after: { status, gated: "warn" },
  });
  if (once) {
    await emitEvent(client, {
      eventTypeKey: events.SETTLEMENT_DUE, moduleKey: MODULE,
      actorUserId: actor.user_id || null,
      entityRef,
      payload: { dossier_id: dossierId, status },
    });
  }
  return { gated: "warned", status, warned: once };
}

/**
 * Re-open a settled sheet because the facts moved (Q6) — the costing was
 * amended, or more cash went out against it.
 *
 * The sheet itself needs no rebuilding: the grid is projected from
 * `costing_line`, so a new budget line is already there and every typed value
 * on the lines that did not change is untouched. All this does is bump the
 * revision and put the sheet back on Operations' desk.
 *
 * PR 2 wires the callers — `costing.setStatus` on APPROVE, and disbursement.
 * Exported now so the state machine is whole and testable rather than having a
 * one-way door in it.
 */
async function reopen(client, { dossierId, reason, actor = {} }) {
  const header = await repo.forDossier(client, dossierId);
  if (!header || header.status !== "SETTLED") return null;
  const out = await repo.setStatus(client, header.reconciliation_id, {
    sql: "status = 'OPEN', revision = revision + 1, reopened_reason = $2, submitted_by = NULL, submitted_at = NULL",
    params: [String(reason || "").slice(0, 500) || "The file's budget or its cash changed"],
  });
  await repo.stampDossier(client, {
    dossierId, reconciliationId: header.reconciliation_id,
    amount: header.ocr_amount, status: "OPEN",
  });
  await emitEvent(client, {
    eventTypeKey: events.REOPENED, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id), actorUserId: actor.user_id || null,
    payload: { dossier_id: dossierId },
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REOPENED, moduleKey: MODULE,
    entityRef: ref(header.reconciliation_id),
    before: { status: header.status, revision: header.revision },
    after: { status: out.status, revision: out.revision, reason: out.reopened_reason },
  });
  return out;
}

/* ══════════════════ What a person still owes (Q10) ═══════════════════════ */

/**
 * Receipts owed — "Cash to account for".
 *
 * Keyed on the person who physically took the tranche
 * (`cash_request_payment.received_by`, 12771 §3), not on the dossier, because
 * the obligation belongs to a person and follows them across every file they
 * have drawn cash on.
 */
async function receiptsOwed(client, { userId = null } = {}) {
  const rows = await repo.receiptsOwed(client, { userId });
  const total = rows.reduce((s, r) => s + (Number(r.claimed_ttc) || 0), 0);
  return { count: rows.length, total_ttc: rules.round2(total), items: rows };
}

module.exports = {
  sheetFor, get,
  patchLine, applyReason, attachDocument, detachDocument,
  submit, reject, settle, reopen,
  receiptsOwed,
  timeline, variance, invoiceGateFor,
  mapUnaccounted, unaccountedEntryFor,
};
