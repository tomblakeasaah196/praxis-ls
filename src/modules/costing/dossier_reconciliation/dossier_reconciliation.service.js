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
const bills = require("../../procurement/supplier_invoice/supplier_invoice.repo");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { moneyText } = require("../../../shared/text/figures");
const { dayFirst } = require("../../../shared/date/day-first");
const { atomically } = require("../../../shared/db/tx");
const { companyToday } = require("../../../services/documents/numbering.service");
const { SETTLED_CATEGORY, REVERSAL_CATEGORY } = require("../../../shared/finance/cost-entry-sql");
const costTracking = require("../cost_tracking/cost_tracking.service");
const proofObligations = require("../../../services/compliance/proof-obligation.service");
const regie = require("../regie/regie.service");
const journalEntry = require("../../finance/journal_entry/journal_entry.service");
const crypto = require("crypto");

const { variance, quotedForSheet } = require("./dossier_reconciliation.variance");

const MODULE = events.MODULE;
const decisions = require("../../../services/workflow/decisions");
const ref = (id) => "dossier_reconciliation:" + id;
/** Loaded when used: the signature engine reads the statement back through its template. */
const approverSigns = () => require("../../vault/document_signature/approver-signs");
const signedPaper = () => require("../../vault/document_signature/signed_paper.service");

/* ═══════════════════ Unaccounted spend (guide §8.1) ══════════════════════ */

/**
 * One tray row, as the sheet reads it: a cost on the file the approved costing
 * does not carry. Owner decision (17/09/2026, option B): the entry posts (the
 * ledger must record what happened), lands in this tray, and the file cannot be
 * submitted until each entry is mapped to a budget line or the costing is
 * amended to carry the spend.
 *
 * It says what the cost IS (its charge, the supplier's bill, what recorded it)
 * and leaves the words to the screen, which writes them in the reader's
 * language. It used to answer "Supplier invoice · journal 1a2b3c4d", which names
 * nothing a person can look up. The journal entry's own details (date,
 * description) are fetched LAZILY, on tray expand, never on the sheet GET.
 *
 * The currency is deliberately NOT per row: `cost_entry.amount` is in francs, as
 * the ledger is, whatever the currency of the sheet it waits beside.
 */
function unaccountedView(r) {
  return {
    cost_entry_id: r.cost_entry_id,
    amount: Number(r.amount),
    category: r.category || null,
    spent_on: r.spent_on || null,
    created_at: r.created_at,
    dictionary_item_id: r.dictionary_item_id || null,
    item_code: r.item_code || null,
    item_label_en: r.item_label_en || null,
    item_label_fr: r.item_label_fr || null,
    supplier_invoice_id: r.supplier_invoice_id || null,
    bill_number: r.bill_number || null,
    supplier_name: r.supplier_name || null,
    document_ref: r.document_ref || null,
  };
}

/* ═══════════════════════════ Reading the sheet ═══════════════════════════ */

/**
 * Was cash spent out of an advance that no paper on the sheet can justify (KB
 * §6.8)? Asked while Operations still has the sheet: Finance met the refusal at
 * the very end, when settling. What a holder already declared with its receipt
 * needs no other.
 */
async function cashWithoutReceipt(client, { lines, requests }) {
  const spent = lines.reduce((s, l) => s + rules.spentFromAdvance(l), 0);
  if (!requests.length || !(spent - requests.reduce((s, r) => s + r.justified, 0) > 0.005)) return false;
  return (await regie.policy(client)).requireProofForReceipt;
}

/** What the sheet says less of than the books hold, with the two figures. Word for word the screen's own: one French for both. */
const underBooksWords = (u, money) =>
  `${money(u.justified)} of payment request ${u.cash_request_ref} is already justified in the books, and this sheet now accounts for ${money(u.accounted)} of it.`;
/** And the two ways out there are: a till that holds more than the books is put right by its count. */
const waysOut = (u, money) =>
  "What is in the books cannot be taken back here. "
  + `If the ${money(u.missing)} missing was spent on another line, add it there. If it came back in cash, put the amount back on its line and hand the cash to Finance: it goes into the books with the next cash count of the till.`;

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
  // In the currency of the sheet: the header's, or its costing's before anybody opened it.
  const allowance = rules.allowanceFrom(setting || {}, (header || costing || {}).exchange_rate_to_xaf);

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
      nothing_paid: false,
      blocked_reason: costing
        ? "This file's costing is not approved yet. The costing is the budget: what was spent is compared with it once it is approved."
        : "This file has no costing yet. The costing is the budget, so there is nothing to reconcile against.",
      lines: [],
      documents: [],
      unaccounted,
      allowance,
      ...rules.summarise([]),
    };
  }

  const rows = await repo.gridFor(client, { dossierId });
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
    d.name = rules.proofName(d);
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
  const summary = rules.summarise(lines, { quotedHt, sent: !!header && header.status !== "OPEN" });
  const settledAlready = !!header && header.status === "SETTLED";
  const requests = settledAlready && documents.length ? [] : await repo.cashRequestsForDossier(client, { dossierId });
  const receiptMissing = !documents.length && await cashWithoutReceipt(client, { lines, requests });
  const underBooks = settledAlready ? [] : rules.underBooks(lines, requests);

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
    // A sheet somebody started stays open (owner, 31/12/2026).
    nothing_paid: !header && !(await repo.moneyMoved(client, dossierId)),
    lines,
    documents,
    settlements,
    unaccounted,
    allowance,
    receipt_missing: receiptMissing,
    under_books: underBooks,
    blockers: rules.submissionBlockers(lines, { receiptMissing, underBooks }),
    ...summary,
  };
}

const get = (client, id) => repo.get(client, id).then((row) => {
  if (!row) throw new AppError("NOT_FOUND", "Reconciliation not found", 404);
  return sheetFor(client, { dossierId: row.dossier_id });
});

/* ═════════════════════════ Writing a line ════════════════════════════════ */

/** Before any money left, there is nothing to reconcile: said once, here and on the page. */
const assertSomethingPaid = async (client, dossierId) => {
  if (await repo.moneyMoved(client, dossierId)) return;
  throw new AppError("NOTHING_PAID_YET", "Cash has not yet been disbursed for this file, so you cannot reconcile.", 422, { dossier_id: dossierId });
};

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
      "This file has no approved costing, so there is no budget to reconcile against. Have its costing approved first.",
      422,
      { dossier_id: dossierId, costing_id: costing ? costing.costing_id : null, costing_status: costing ? costing.status : null },
    );
  }
  await assertSomethingPaid(client, dossierId);
  const opened = await repo.open(client, {
    dossierId,
    actorUserId: actor.user_id || null,
    currency: costing.currency,
    rate: costing.exchange_rate_to_xaf,
  });
  // Belt and braces. `open` inserts ON CONFLICT DO NOTHING and falls back to a
  // SELECT, so the only way here is a row that was deleted between the two —
  // and every caller downstream reads `.status` off this.
  if (!opened) throw new AppError("CONFLICT", "The reconciliation could not be opened. Try again.", 409);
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
        : "This reconciliation is settled. It reopens by itself when the costing changes or more cash goes out.",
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
 * One day for every line that cost something (CST-31): most of a file is paid in
 * one go, and the day was typed line by line. A day given to one line before is
 * replaced, as the screen says before it asks.
 */
async function sameDay(client, { dossierId, spentOn, actor = {}, ip = null }) {
  const header = await ensureOpen(client, { dossierId, actor });
  assertEditable(header);
  const rows = await repo.gridFor(client, { dossierId, reconciliationId: header.reconciliation_id });
  const costingLineIds = rows.filter((r) => rules.lineView(r).actual_ttc > 0).map((r) => r.costing_line_id);
  if (!costingLineIds.length) {
    throw new AppError("NOTHING_SPENT", "No line has a cost yet. Type what was spent first.", 422);
  }
  await client.query("BEGIN");
  try {
    await repo.setDayOnLines(client, {
      reconciliationId: header.reconciliation_id, costingLineIds, spentOn, actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.LINE_RECORDED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id), after: { spent_on: spentOn, lines: costingLineIds.length }, ip,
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
  if (text.length < 3) throw new AppError("VALIDATION_ERROR", "Write the reason in a few words", 422);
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
        ? "This reconciliation is settled. It reopens by itself when the costing changes or more cash goes out."
        : "This reconciliation is with Finance. Ask them to send it back before changing it.",
      422,
      { status: header.status },
    );
  }
  if (!(await repo.costingLineOnDossier(client, { dossierId, costingLineId }))) {
    throw new AppError("NOT_FOUND", "That budget line is not on this file's approved costing", 404, { costing_line_id: costingLineId });
  }
  const lineNow = async () => {
    const rows = await repo.gridFor(client, { dossierId, reconciliationId: header ? header.reconciliation_id : null });
    const row = rows.find((r) => r.costing_line_id === costingLineId);
    return row ? rules.lineView(row) : null;
  };
  await atomically(client, async () => {
    const before = await lineNow();
    const mapped = await repo.mapUnaccountedEntry(client, { costEntryId, costingLineId, dossierId });
    if (!mapped) {
      throw new AppError("NOT_FOUND", "This cost is not on the file, or it is already on a budget line", 404, { cost_entry_id: costEntryId });
    }
    // What somebody typed on the line stands while it can hold this cost: they
    // may have counted it already. Below what is now recorded there, it cannot
    // have been counted, and settling would take the cost off the file again.
    const line = await lineNow();
    const typed = !!line && line.actual_source !== "DERIVED";
    const added = typed && line.actual_ttc < line.recorded_ttc ? rules.round2(line.recorded_ttc - (before ? before.recorded_ttc : 0)) : 0;
    if (added > 0) {
      await repo.upsertLine(client, {
        reconciliationId: header.reconciliation_id, costingLineId,
        fields: {
          actual_ttc: rules.round2(line.actual_ttc + added), actual_source: "OVERRIDDEN",
          spent_on: null, variance_reason: null, reason_group_id: null, returned_amount: null,
        },
        actorUserId: actor.user_id || null,
      });
    }
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.UNACCOUNTED_MAPPED, moduleKey: MODULE,
      entityRef: ref(header ? header.reconciliation_id : "dossier:" + dossierId),
      before: { costing_line_id: null },
      after: { cost_entry_id: costEntryId, costing_line_id: costingLineId, ...(added > 0 ? { added_to_actual: added } : {}) },
      ip,
    });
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
    throw new AppError("NOT_FOUND", "This cost is not waiting for a budget line", 404, { cost_entry_id: costEntryId });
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
/**
 * A supplier's invoice attached as the proof of a line (INV-61): whose it is, its
 * number and the VAT it shows for this line. Refused when it is owed in Payables
 * already, or proves what was paid on another file: it would be paid twice. The
 * same invoice may prove several lines of this file.
 */
async function invoiceOf(client, { dossierId, invoice, amount }) {
  if (!invoice) return null;
  const supplier = await bills.supplierNamed(client, invoice.supplier_id);
  if (!supplier) throw new AppError("NOT_FOUND", "Supplier not found", 404, { supplier_id: ["invalid"] });
  if (amount !== null && Number(invoice.vat_amount || 0) >= amount) {
    throw new AppError("VAT_TOO_HIGH", "The VAT is as much as the whole amount of the document. Check both.", 422, { vat_amount: ["invalid"] });
  }
  const numbered = { supplier_id: invoice.supplier_id, supplier_ref: invoice.supplier_ref, invoice_date: invoice.invoice_date || null };
  const owed = await bills.sameNumber(client, numbered);
  if (owed) {
    throw new AppError(
      "INVOICE_IN_PAYABLES",
      `Invoice ${owed.supplier_ref} from ${supplier.name} is already in Payables${owed.doc_number ? `, as ${owed.doc_number}` : ""}. It is paid from there, so it is not the proof of this payment.`,
      409,
      { supplier_invoice_id: owed.supplier_invoice_id },
    );
  }
  const proof = await bills.proofNumbered(client, numbered, { exceptFile: dossierId });
  if (proof) {
    throw new AppError("INVOICE_ON_OTHER_FILE", `Invoice ${proof.supplier_ref} from ${supplier.name} is already the proof of a payment on file ${proof.file_ref}.`, 409);
  }
  return { ...numbered, vat_amount: invoice.vat_amount || 0 };
}

async function attachDocument(client, { dossierId, costingLineId, docId, note = null, amount = null, invoice = null, actor = {}, ip = null }) {
  const header = await ensureOpen(client, { dossierId, actor });
  assertEditable(header);
  if (!(await repo.costingLineOnDossier(client, { dossierId, costingLineId }))) {
    throw new AppError("NOT_FOUND", "That budget line is not on this file's approved costing", 404);
  }
  const said = await invoiceOf(client, { dossierId, invoice, amount });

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
    await repo.attachDocument(client, { lineId: line.line_id, docId, note, amount, invoice: said, actorUserId: actor.user_id || null });
    await proofObligations.clearForBudgetLine(client, costingLineId);
    await emitEvent(client, {
      eventTypeKey: events.PROOF_ATTACHED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id), actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.PROOF_ATTACHED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id), after: { costing_line_id: costingLineId, doc_id: docId, ...(said || {}) }, ip,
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
  if (!header) {
    await assertSomethingPaid(client, dossierId);
    throw new AppError("NOT_FOUND", "Nothing has been recorded on this file yet", 404);
  }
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
      // Word for word the screen's own: one French for both.
      sheet.unaccounted.length === 1
        ? "1 cost must be put on a budget line, or added to the costing and approved again."
        : `${sheet.unaccounted.length} costs must be put on a budget line, or added to the costing and approved again.`,
      422,
      { unaccounted: sheet.unaccounted },
    );
  }
  if (sheet.blockers.length) {
    const reasons = sheet.blockers.filter((b) => b.kind === "REASON").length;
    const proofs = sheet.blockers.filter((b) => b.kind === "PROOF").length;
    const days = sheet.blockers.filter((b) => b.kind === "DAY").length;
    const receipt = sheet.blockers.some((b) => b.kind === "RECEIPT");
    const parts = [];
    if (reasons) {
      parts.push(reasons === 1 ? "1 line is over budget and needs a reason." : `${reasons} lines are over budget and need a reason.`);
    }
    if (proofs) parts.push(proofs === 1 ? "1 line needs a supporting document." : `${proofs} lines need a supporting document.`);
    if (days) parts.push(days === 1 ? "1 line needs the day its money left." : `${days} lines need the day their money left.`);
    if (receipt) parts.push("Attach at least one receipt for the cash that was spent.");
    const money = (n) => moneyText(n, sheet.currency);
    for (const u of sheet.under_books) parts.push(underBooksWords(u, money), waysOut(u, money));
    throw new AppError("SUBMISSION_BLOCKED", parts.join(" "), 422, { blockers: sheet.blockers });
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
  if (text.length < 3) throw new AppError("REASON_REQUIRED", "Say what is wrong with the figures. Operations reads it as you write it.", 422);
  const header = await repo.forDossier(client, dossierId);
  if (!header) throw new AppError("NOT_FOUND", "Reconciliation not found", 404);
  if (header.status !== "SUBMITTED") throw new AppError("BAD_STATE", "Only a reconciliation that is with Finance can be sent back", 422);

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
 * Close the advances with what the sheet says of their cash: a receipt for what
 * was spent, on the accounts of the lines it paid for, and the cash handed back
 * into the box it came from.
 */
async function settleAdvances(client, { sheet, header, dossierId, entityId, decimals, policy, actor, ip }) {
  const vat = new Map(); // budget line → the VAT these receipts put on its account
  const { requests, too_much_back: tooMuch } = rules.cashByRequest(sheet.lines, await repo.cashRequestsForDossier(client, { dossierId }));
  if (!requests.length) return vat;
  const money = (n) => moneyText(n, sheet.currency);

  // A re-settle can only ADD to what an advance has retired. If the sheet now
  // accounts for LESS than is already retired — a downward correction after a
  // prior settlement — there is no leg to post: retireCore has NO un-retire path
  // (assertRetirable refuses amount <= 0, and retirementLines only ever posts
  // Dr expense / Cr 581). Skipping it silently left 581 over-retired, so refuse
  // and roll the whole settlement back. Operations is told of what was spent on
  // the line and at Submit (`rules.underBooks`); this is for what reached the
  // books since, and for the cash handed back, which is typed here.
  const short = requests.find((r) => r.missing.spent > 0.005 || r.missing.back > 0.005);
  if (short) {
    const said = { spent: rules.round2(short.justified - short.missing.spent), back: rules.round2(short.returned - short.missing.back) };
    throw new AppError(
      "REGIE_OVER_RETIRED",
      short.missing.spent > 0.005
        ? `${underBooksWords({ justified: short.justified, cash_request_ref: short.ref, accounted: said.spent }, money)} Send the sheet back to Operations, who correct the line.`
        : `${money(short.returned)} of payment request ${short.ref} was already handed back, and this sheet now says ${money(said.back)}. Type at least what was already handed back.`,
      422,
      {
        regie_advance_id: short.advances[0].regie_advance_id, cash_request_ref: short.ref || null,
        justified_amount: short.justified, returned_amount: short.returned, receipt_target: said.spent, return_target: said.back,
      },
    );
  }
  if (tooMuch > 0.005) {
    throw new AppError(
      "RETURN_TOO_HIGH",
      `The cash handed back is ${money(tooMuch)} more than what was left. Correct what was handed back, or what was spent.`,
      422,
      { too_much: tooMuch },
    );
  }

  // Each receipt debits the accounts of the lines its cash paid for (15530).
  const spentOn = (l) => requests.some((r) => r.spent.get(l.costing_line_id) > 0);
  const disbursement = await accountFor(client, "disbursement");
  const accounts = new Map();
  for (const l of sheet.lines.filter(spentOn)) {
    const account = l.is_disbursement ? disbursement : await costRepo.purchaseRuleAccount(client, l.dictionary_item_id);
    if (!account) {
      throw new AppError("NO_EXPENSE_ACCOUNT", `"${l.label}" has no expense account. Give its charge a purchase rule in the Financial Dictionary.`, 422, { costing_line_id: l.costing_line_id });
    }
    accounts.set(l.costing_line_id, account);
  }
  // The cash handed back comes in today: the till is counted by day, and it was
  // not there before.
  const today = await companyToday(client, entityId);
  const daysOf = (r) => sheet.lines.filter((l) => r.spent.get(l.costing_line_id) > 0 && l.spent_on).map((l) => String(l.spent_on));
  const [firstDay = today] = requests.flatMap(daysOf).sort();
  // By charge alone: the code on a costing line is the VAT we charge the client.
  const vatAccounts = await inputVatAccounts(client, sheet.lines.map((l) => ({ dictionary_item_id: l.dictionary_item_id })), { onDate: firstDay });
  const vatAccountByLine = new Map(sheet.lines.map((l, i) => [l.costing_line_id, vatAccounts[i]]));
  // The first proof for receipts that demand one: any document on the sheet.
  const proof = sheet.documents && sheet.documents.length ? sheet.documents[0].doc_id : null;

  for (const r of requests) {
    const spentLines = sheet.lines.map((l) => ({
      ...l, actual_ttc: r.spent.get(l.costing_line_id) || 0,
      invoiced_net_share: rules.hasInvoice(l) ? 1 - rules.invoicedVat(l) / Math.max(0.01, l.actual_ttc - l.recorded_ttc) : null,
    }));
    const [receiptDay = today] = daysOf(r).sort();
    for (const { advance: adv, receipt, returned } of rules.overInstalments(r)) {
      const common = { advanceId: adv.regie_advance_id, entityId, sourceDocRef: ref(header.reconciliation_id), actor, ip, policy };
      // RECEIPT leg (Dr the lines' accounts / Cr 581), dated the first day the
      // holder spent, never before their advance was paid.
      if (receipt > 0.005) {
        await regie.retireCore(client, {
          ...common, kind: "RECEIPT", dossierId, amount: receipt, proofVaultId: proof,
          debitLines: rules.receiptSplit({
            lines: spentLines, amount: receipt, dossierId, decimals,
            accountOf: (l) => accounts.get(l.costing_line_id), vatAccountOf: (l) => vatAccountByLine.get(l.costing_line_id),
            onVat: (l, n) => vat.set(l.costing_line_id, rules.round2((vat.get(l.costing_line_id) || 0) + n)),
          }),
          memo: `Settlement of reconciliation ${header.reconciliation_id} (${r.ref || r.cash_request_id})`,
          entryDate: adv.issued_on && String(adv.issued_on) > receiptDay ? String(adv.issued_on) : receiptDay,
        });
      }
      // CASH_RETURN leg (Dr <the box> / Cr 581): the cash goes back to the
      // account it was paid from, whose own ledger account is debited (15530:
      // the 571 grouping is not postable on a fresh chart). Not analytical (KB).
      if (returned > 0.005) {
        const { rows: [from] } = await client.query(
          "SELECT ta.treasury_account_id, ta.coa_code FROM cash_request_payment p "
            + "JOIN treasury_account ta ON ta.treasury_account_id = p.treasury_account_id "
            + "WHERE p.regie_advance_id = $1 LIMIT 1",
          [adv.regie_advance_id],
        );
        await regie.retireCore(client, {
          ...common, kind: "CASH_RETURN", dossierId: null, amount: returned, proofVaultId: null,
          debitAccount: from ? from.coa_code : null, treasuryAccountId: from ? from.treasury_account_id : null,
          memo: `Cash returned at settlement of ${header.reconciliation_id} (${r.ref || r.cash_request_id})`,
          entryDate: today,
        });
      }
    }
  }
  return vat;
}

/**
 * The VAT of the supplier's invoices attached to the lines, deducted whole
 * (INV-61). A payment made straight from an account put the whole amount on the
 * cost: what the invoice shows moves to the VAT account its charge names. The
 * receipts of a cash advance have done it already (`byReceipt`), and a file
 * settled again moves only the difference.
 */
async function recoverVat(client, { sheet, header, dossierId, entityId, inFrancs, byReceipt, journalCode, actor, ip }) {
  const spent = sheet.lines.filter((l) => l.actual_ttc > 0 || l.vat_booked !== null);
  const paid = await repo.vatPaidOn(client, spent.filter(rules.hasInvoice).map((l) => l.costing_line_id));
  const today = await companyToday(client, entityId);
  for (const l of spent) {
    const before = l.vat_booked ?? (l.settled_ttc > 0 ? inFrancs(l.vat_recovered) : 0);
    const booked = rules.round2(before + inFrancs(byReceipt.get(l.costing_line_id) || 0));
    const move = rules.vatToMove({ line: l, due: inFrancs(rules.vatDue(l)), booked, paid: paid.get(l.costing_line_id) || 0 });
    if (move !== 0) {
      const cost = (await repo.paidAccount(client, { dossierId, dictionaryItemId: l.dictionary_item_id })) || (await costRepo.purchaseRuleAccount(client, l.dictionary_item_id));
      if (!cost) {
        throw new AppError("NO_EXPENSE_ACCOUNT", `"${l.label}" has no expense account. Give its charge a purchase rule in the Financial Dictionary.`, 422, { costing_line_id: l.costing_line_id });
      }
      // On the day of the cost, or today when the books have closed that month since.
      const period = l.spent_on ? await journalEntry.getPeriodForDate(client, { entityId, date: l.spent_on }) : null;
      const entryDate = period && period.status === "OPEN" ? l.spent_on : today;
      const [vatAccount] = await inputVatAccounts(client, [{ dictionary_item_id: l.dictionary_item_id }], { onDate: entryDate });
      const [debit, credit] = move > 0 ? ["debit", "credit"] : ["credit", "debit"];
      const line = (account, side, more = {}) => ({ account_code: account, debit: 0, credit: 0, [side]: Math.abs(move), dossier_id: null, ...more });
      await journalEntry.buildAndInsert(client, {
        journalCode, entityId, entryDate, source: "SYSTEM_RULE", validate: true, actor, ip,
        description: `VAT on the supplier's invoice: ${l.label}`,
        sourceDocRef: `${ref(header.reconciliation_id)}:vat:r${header.revision}:${l.costing_line_id}`,
        lines: [line(vatAccount, debit), line(cost, credit, { dossier_id: dossierId, dictionary_item_id: l.dictionary_item_id, is_disbursement: false })],
      });
    }
    await repo.keepVat(client, {
      reconciliationId: header.reconciliation_id, costingLineId: l.costing_line_id,
      recovered: l.is_disbursement ? 0 : rules.vatOnCash(l, await decimalsOf(client, sheet.currency)), booked: rules.round2(booked + move),
    });
  }
}

/**
 * Who would still have cash to account for, were the file settled with what is
 * typed now. Missing cash does not stop a settlement: it stays open on the
 * advance of the person who took it (KB §6.8 step 5), so Finance reads it before
 * they settle, not after (25/12/2026). `unheld` is what no advance answers for:
 * money paid straight from an account, or recorded by hand.
 */
async function settlePreview(client, { dossierId, returned = {} }) {
  const sheet = await sheetFor(client, { dossierId });
  const currency = sheet.currency || "XAF";
  const decimals = await decimalsOf(client, currency);
  const lines = sheet.lines.map((l) => {
    const back = l.costing_line_id in returned ? round(returned[l.costing_line_id], decimals) : l.returned_amount;
    return { ...l, returned_amount: back, outstanding: rules.round2(l.outstanding + l.returned_amount - back) };
  });
  const held = new Map();
  for (const r of rules.cashByRequest(lines, await repo.cashRequestsForDossier(client, { dossierId })).requests) {
    for (const { advance, left } of rules.overInstalments(r)) {
      if (!(left > 0.005)) continue;
      const key = `${r.cash_request_id}:${advance.holder_user_id}`;
      const amount = rules.round2(left + (held.has(key) ? held.get(key).amount : 0));
      held.set(key, { cash_request_id: r.cash_request_id, cash_request_ref: r.ref || null, holder_user_id: advance.holder_user_id, amount });
    }
  }
  const owed = [...held.values()];
  const names = await repo.userNames(client, owed.map((h) => h.holder_user_id));
  const left = rules.notInBooks(lines);
  const open = lines.reduce((s, l) => s + l.outstanding, 0) - owed.reduce((s, h) => s + h.amount, 0);
  return {
    currency,
    held: owed.map((h) => ({ ...h, holder_name: names.get(h.holder_user_id) || null })),
    unheld: Math.max(0, rules.round2(open)),
    spent_above_cash: left.spent_above_cash,
    spent_unpaid: left.spent_unpaid,
  };
}

/**
 * Finance settles: posts the actuals, returns the cash, stamps the file, and
 * tells the MD (owner decisions Q3, Q6, Q14, Q18).
 *
 * ── WHAT HAPPENS INSIDE THIS TRANSACTION ────────────────────────────────────
 *
 *  1. Returned amounts are written onto the lines they name.
 *  2. For each line where the settled actual_ttc differs from what the file
 *     already carries (posted_ttc), one cost_entry is written for the DELTA,
 *     never the gross, dated spent_on. A negative delta is a positive row that
 *     takes the cost back, because chk_cost_entry_amount_nonneg (0497) forbids
 *     negatives.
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
async function settle(client, { dossierId, returned = {}, actor = {}, ip = null, proof = null, marks = null, origin = null, env = "live" }) {
  const header = await repo.forDossier(client, dossierId);
  if (!header) throw new AppError("NOT_FOUND", "Reconciliation not found", 404);
  if (header.status !== "SUBMITTED") throw new AppError("BAD_STATE", "Only a reconciliation that is with Finance can be settled", 422);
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
    // Whoever settles it signs it (SIG-08): said before a figure moves.
    const signing = await approverSigns().confirm(client, ref(header.reconciliation_id), { actor, proof, marks });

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
    // What the file carries is in francs, whatever its costing is in (E2E-95).
    const baseDecimals = await decimalsOf(client, "XAF");
    const inFrancs = (n) => rules.inFrancs(n, sheet.costing.exchange_rate_to_xaf, baseDecimals);

    // ── 2. Post the actuals — DELTA, never gross (Q3, guide §4.4 step 2) ──
    //
    // Walk every line. For each, work out what the file must carry for the TTC
    // the sheet says was spent (`rules.carriedFor`, KB §6.7), and record the
    // difference with what it carries already, forward or taken back. If
    // spent_on is in a closed period we refuse with PERIOD_CLOSED, naming the
    // period, the line and the earliest open date (guide §4.3).
    for (const l of sheet.lines) {
      // The file already carries what the sheet says. A bill of 59,625 francs
      // reads 90.90 on a sheet in euros, and 90.90 euros are 59,626 francs.
      if (l.actual_ttc === l.posted_ttc && rules.sameVat(l, decimals)) continue;
      const spentOn = l.spent_on || null;
      const delta = rules.round2(inFrancs(rules.carriedFor(l, l.actual_ttc, decimals)) - (Number(l.posted) || 0));

      if (Math.abs(delta) < 0.005) continue;
      // One cost per line and per round: a file re-opened and settled again
      // records its new difference, and the same round cannot record twice.
      const settled = `${ref(header.reconciliation_id)}:settle:r${header.revision}:${l.costing_line_id}`;

      if (!spentOn) {
        throw new AppError("SPENT_ON_REQUIRED", `Say on which day the money for "${l.label}" left`, 422, { costing_line_id: l.costing_line_id, label: l.label });
      }

      // Check the period BEFORE posting: offer the user a concrete alternative
      // (earliest open date) rather than surfacing a raw journal-entry error.
      // We preflight here because journal_entry.buildAndInsert throws
      // PERIOD_NOT_OPEN and cannot name the offending line by itself (guide §4.3).
      const period = await journalEntry.getPeriodForDate(client, { entityId, date: spentOn });
      if (!period) {
        throw new AppError("NO_PERIOD", `The books have no month for ${dayFirst(spentOn)}, the day given for "${l.label}"`, 422, { costing_line_id: l.costing_line_id, label: l.label, spent_on: spentOn });
      }
      if (period.status !== "OPEN") {
        const earliest = await journalEntry.earliestOpenPeriod(client, { entityId, onOrAfter: spentOn });
        throw new AppError("PERIOD_CLOSED",
          earliest
            ? `The money for "${l.label}" left on ${dayFirst(spentOn)}, in a month that is closed in the books. Pick a day from ${dayFirst(earliest.starts_on)} on, or have the month reopened.`
            : `The money for "${l.label}" left on ${dayFirst(spentOn)}, in a month that is closed in the books. Have the month reopened first.`,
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
      // signed read subtracts (CARRIED_SQL in the repo).
      if (delta > 0) {
        await costTracking.recordCostInner(client, {
          dossierId,
          dictionaryItemId: l.dictionary_item_id || null,
          amount: delta,
          category: SETTLED_CATEGORY,
          entityId,
          entryDate: spentOn,
          sourceRef: settled,
          proofVaultId: l.documents.length ? l.documents[0].doc_id : null, // the rest stay on the line
          proofOwedBy: null, // Finance settles what somebody else spent
          costingLineId: l.costing_line_id,
          spentOn,
          actor, ip,
        });
      } else {
        await costRepo.insertCostEntry(client, {
          dossier_id: dossierId, dictionary_item_id: l.dictionary_item_id || null,
          category: REVERSAL_CATEGORY,
          amount: rules.round2(-delta),
          entry_id: null,
          source_ref: settled,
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
    // The sheet is one reconciliation per file (Q6), but its cash may have been
    // handed to several people, and in instalments. Each payment request answers
    // for the lines it paid for (`rules.cashByRequest`): shared out over the whole
    // file, one holder was asked for the cash another had not brought back. Within
    // a request the oldest advance closes first.
    //
    // If retireCore refuses (OVER_RETIRED, PROOF_REQUIRED, …) the whole
    // settlement rolls back rather than leaving a settled sheet over an open
    // advance.
    const byReceipt = await settleAdvances(client, { sheet, header, dossierId, entityId, decimals, policy: regiePol, actor, ip });
    await recoverVat(client, { sheet, header, dossierId, entityId, inFrancs, byReceipt, journalCode: regiePol.journals.retire, actor, ip });

    // ── 4. Flip funding cash requests whose advances are now JUSTIFIED ────
    const crs = await repo.disbursedCashRequests(client, { dossierId });
    for (const cr of crs) {
      // Read after the retirements above. A request paid straight from an account
      // (bank, MoMo, cheque) has no advance holding it open.
      if (cr.advance_open) continue;
      await require("../cash_request/cash_request.service").numberIfMissing(client, cr.cash_request_id);
      await repo.closeCashRequest(client, cr.cash_request_id);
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
      payload: {
        dossier_id: dossierId, amount_xaf: inFrancs(sheet.totals.actual_ttc), returned_ttc: sheet.totals.returned,
        currency: sheet.currency, outstanding_ttc: Math.max(0, sheet.totals.outstanding),
      },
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
    // Last, on the statement as it now reads.
    await approverSigns().seal(client, ref(header.reconciliation_id), { actor, signing });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }

  /* THE STATEMENT, made of the round that just closed (Q19/PR 3) — AFTER the
   * commit, always. A hiccup in the paper must not roll back the posting
   * (ERROR_HANDLING: a class-F mutation commits first; a consequence of it
   * is best-effort, warned about, and a refused render leaves the sheet
   * settled and the settlement row's statement_doc_id NULL — the next export
   * or send simply renders again). */
  try {
    await require("./dossier_reconciliation.statement").statementForSettlement(client, { dossierId, actor, origin, env });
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
 * What is still to be done before the file can be invoiced, by where its sheet
 * stands. Without an approved costing there is nothing to reconcile against
 * (Q11): that is then what is missing, and neither Operations nor Finance can
 * do anything about the sheet until it is there (INV-52).
 */
const BEFORE_INVOICE = {
  NO_COSTING: "This file has no costing yet, so its real costs cannot be checked. Make its costing and have it approved. Once its reconciliation is settled, the invoice can be made.",
  COSTING_NOT_APPROVED: "This file's costing is not approved yet, so its real costs cannot be checked. Have it approved first. Once its reconciliation is settled, the invoice can be made.",
  OPEN: "This file's reconciliation is not settled yet. Operations sends it to Finance, and Finance settles it. Then the invoice can be made.",
  SUBMITTED: "This file's reconciliation is with Finance and is not settled yet. Once Finance settles it, the invoice can be made.",
};

/**
 * THE INVOICE GATE: no final invoice on a file whose reconciliation is not
 * settled (owner decision, 28/12/2026: "never"). An invoice bills what the file
 * really cost, with the supplier bills behind it, so it is made once both are
 * checked.
 *
 * It used to warn and let the invoice through, unless a company had turned a
 * setting on (Q18, `block_final_invoice`). There is no setting any more: the
 * value companies still hold is read by nothing.
 */
async function invoiceGateFor(client, { dossierId }) {
  const { why_not: why, ...standing } = await invoiceStanding(client, { dossierId });
  if (why) throw new AppError("RECONCILIATION_UNSETTLED", why, 422, { ...standing, dossier_id: dossierId });
  return { status: standing.status };
}

/**
 * Where the file's sheet stands (OPEN, SUBMITTED or SETTLED), and why it cannot
 * be invoiced yet: null once it can. A file nobody has started to reconcile is
 * OPEN. The New Draft window asks it before anybody types a line.
 *
 * `cause` is what has to be done first, so the screen links there: to the
 * costing (`costing_id`, null when the file has none), or to the sheet.
 */
async function invoiceStanding(client, { dossierId }) {
  const header = await repo.forDossier(client, dossierId);
  const status = header ? header.status : "OPEN";
  if (status === "SETTLED") return { status, why_not: null, cause: null, costing_id: null };
  const costing = await repo.approvedCosting(client, dossierId);
  const missing = !costing ? "NO_COSTING" : costing.status !== "APPROVED_LOCKED" ? "COSTING_NOT_APPROVED" : null;
  return {
    status,
    why_not: BEFORE_INVOICE[missing || status] || BEFORE_INVOICE.OPEN,
    cause: missing || "RECONCILIATION",
    costing_id: costing ? costing.costing_id : null,
  };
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
  // The statement Finance signed was of the round that ends here; the next one is signed when it is settled.
  await signedPaper().end(client, {
    entityRef: `reconciliation_statement:${header.reconciliation_id}`, reason: out.reopened_reason, actor, nextVersion: out.revision,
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
 * have drawn cash on. In francs, each at its own request's rate: one person may
 * hold cash in several currencies, and one total speaks for all of it.
 */
async function receiptsOwed(client, { userId = null } = {}) {
  const decimals = await decimalsOf(client, "XAF");
  const items = (await repo.receiptsOwed(client, { userId }))
    .map(({ exchange_rate_to_xaf: rate, ...r }) => ({ ...r, claimed_ttc: rules.inFrancs(Number(r.claimed_ttc) || 0, rate, decimals) }));
  return { count: items.length, total_ttc: rules.round2(items.reduce((s, r) => s + r.claimed_ttc, 0)), items };
}

/**
 * A bill Finance brought in on an invoice, put on the line of the sheet it
 * proves, so that Operations finds it where they look (BIL-05, owner,
 * 28/12/2026: "upload here directly so ops sees everything clearly").
 *
 * The invoice comes after the sheet is settled, so this is the one thing that
 * still joins a settled sheet. It is evidence and changes no figure: a line
 * keeps its amount, its reason and its day, and one nobody had recorded stays
 * at what it was paid. `itemId` is the charge; of its lines, the first without
 * a document.
 *
 * `amount` is in francs, as the invoice is. Answers the line, or null when the
 * sheet has none for this charge: the document is then on the file alone.
 */
async function fileEvidence(client, { dossierId, itemId, docId, note = null, amount = null, actor = {}, ip = null }) {
  const sheet = await sheetFor(client, { dossierId });
  const theirs = sheet.reconciliation_id ? sheet.lines.filter((l) => l.dictionary_item_id === itemId) : [];
  const line = theirs.find((l) => !l.documents.length) || theirs[0];
  if (!line) return null;
  const by = await resolveActorId(client, actor.user_id);
  const held = line.line_id ? line : await repo.upsertLine(client, {
    reconciliationId: sheet.reconciliation_id, costingLineId: line.costing_line_id, actorUserId: by,
    fields: { actual_ttc: null, actual_source: null, spent_on: null, variance_reason: null, reason_group_id: null, returned_amount: null },
  });
  const rate = Number(sheet.exchange_rate_to_xaf) || 1;
  await repo.attachDocument(client, {
    lineId: held.line_id, docId, note, actorUserId: by,
    amount: amount === null ? null : Math.round((amount / rate) * 100) / 100,
  });
  await proofObligations.clearForBudgetLine(client, line.costing_line_id);
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.PROOF_ATTACHED, moduleKey: MODULE,
    entityRef: ref(sheet.reconciliation_id), after: { costing_line_id: line.costing_line_id, doc_id: docId, from_invoice: true }, ip,
  });
  return line;
}

/** The same bill taken off again, by who brought it in on the invoice: off every line of the file it was put on. */
async function dropEvidence(client, { dossierId, docId, actor = {}, ip = null }) {
  const header = await repo.forDossier(client, dossierId);
  if (!header) return;
  for (const d of (await repo.documentsFor(client, header.reconciliation_id)).filter((x) => x.doc_id === docId)) {
    await repo.detachDocument(client, { lineId: d.line_id, docId });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.PROOF_ATTACHED, moduleKey: MODULE,
      entityRef: ref(header.reconciliation_id), before: { costing_line_id: d.costing_line_id, doc_id: docId, from_invoice: true }, ip,
    });
  }
}

module.exports = {
  sheetFor, get, fileEvidence, dropEvidence,
  patchLine, applyReason, sameDay, attachDocument, detachDocument,
  submit, reject, settlePreview, settle, reopen,
  receiptsOwed,
  timeline, variance, invoiceGateFor, invoiceStanding,
  mapUnaccounted, unaccountedEntryFor,
};
