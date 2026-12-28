/**
 * The supporting bills of a final invoice: what they must come to, and where
 * the package stands. Pure: no database, no file is opened here.
 *
 * ── A CHARGE, NOT A LINE ────────────────────────────────────────────────────
 *
 * Bills are matched to the CHARGE (the Financial Dictionary's item). An invoice
 * may bill one charge on two lines, a 20' and a 40' container, and one bill of
 * the carrier covers both. So a charge's lines are added up, and its bills too.
 *
 * ── THE TICK-BACK (owner, 28/12/2026) ───────────────────────────────────────
 *
 *   MATCHED         its bills come to what the client is billed
 *   MISMATCH        they come to another amount: corrected on the invoice or on
 *                   the bill, never explained away
 *   AMOUNT_MISSING  a bill does not say how much of it is for this charge
 *   NO_BILL         nothing proves it
 *   EXPLAINED       nothing proves it, and somebody wrote why
 *   NOT_NEEDED      our own service: the client pays our price, not our cost.
 *                   Or a charge billed at nothing
 *
 * An invoice issued before bills were checked can no longer be corrected. Its
 * reason may therefore also cover bills that come to another amount.
 *
 * ── WHAT IS TICKED BEFORE ANYBODY LOOKS ─────────────────────────────────────
 *
 * The bills of what the client pays back. Never what stands behind our own
 * service, which shows our cost, nor a cost that is not on the invoice, nor a
 * paper this app wrote for ourselves.
 */
"use strict";

const crypto = require("crypto");
const { clientLabel } = require("@praxis/shared").dictionarySibling;
const { POSTED_STATUSES } = require("../../../shared/finance/invoice-owed.sql");
const { resolveHeading, familyRank } = require("../../../services/documents/templates/client-headings");

/** Less than a franc: two currencies converted never differ by more, and no bill does. */
const TOLERANCE = 1;
const ISSUED = new Set(POSTED_STATUSES);
const DRAFTS = new Set(["DRAFT", "SUBMITTED_FOR_VALIDATION"]);
/** What still has to be done to a charge before the invoice goes anywhere. */
const BLOCKING = new Set(["MISMATCH", "AMOUNT_MISSING", "NO_BILL"]);

const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const text = (v) => (v === null || v === undefined ? "" : String(v).trim());
const sum = (list) => Math.round(list.reduce((n, v) => n + Number(v || 0), 0) * 100) / 100;
const keyOf = (item, doc) => `${item}|${doc}`;

/** What the reader of a charge sees: both languages, without the word for how we book it. */
const namesOf = (r) => ({
  label: clientLabel(r.label) || clientLabel(r.item_label_en) || null,
  label_en: clientLabel(r.item_label_en) || clientLabel(r.label) || null,
  label_fr: clientLabel(r.item_label_fr) || clientLabel(r.label) || null,
});

/**
 * The invoice's charges, in the order it prints them. The client's paper says one
 * line per family (client-headings.js), so each charge carries its family: that
 * is the name they look for when they tick a bill back.
 */
function chargesOf(lines = [], { headings = [], order = null } = {}) {
  const found = new Map();
  for (const l of lines) {
    if (!l.dictionary_item_id) continue;
    const id = String(l.dictionary_item_id);
    if (!found.has(id)) found.set(id, { dictionary_item_id: id, ...namesOf(l), family: resolveHeading(l, headings), repaid: l.is_disbursement === true, line_nos: [], amounts: [] });
    const c = found.get(id);
    c.line_nos.push(l.line_no);
    c.amounts.push(Number(l.line_ht));
  }
  const rank = familyRank(order);
  return [...found.values()]
    .map(({ amounts, family, ...c }) => ({ ...c, family, billed: sum(amounts) }))
    // A stable sort: inside a family, the order of the lines.
    .sort((a, b) => rank(a.family) - rank(b.family) || a.family.en.localeCompare(b.family.en));
}

/** What the vault holds of a document today, before it is opened. */
function standingOf(d) {
  if (!d || !d.storage_path) return "MISSING";
  if (d.trashed_at || d.status === "ARCHIVED") return "REMOVED";
  if (String(d.storage_path).startsWith("pending://")) return "MISSING";
  return "ON_FILE";
}

/**
 * What the reconciliation says a document is worth to each charge, in francs.
 *
 * Its own amount, when Operations typed one. Else the line's real cost when it
 * is the only document there: that is what it was brought to prove. Two
 * documents and one amount: nobody knows which, so somebody says it.
 */
function fromSheet(rows = [], { rate = 1 } = {}) {
  const alone = new Map();
  for (const r of rows) alone.set(r.costing_line_id, (alone.get(r.costing_line_id) || 0) + 1);
  const offered = new Map();
  for (const r of rows) {
    const said = num(r.amount) ?? (alone.get(r.costing_line_id) === 1 ? num(r.actual_ttc) : null);
    const francs = said === null ? null : Math.round(said * Number(rate || 1));
    const key = keyOf(r.dictionary_item_id || "", r.doc_id);
    const held = offered.get(key);
    // One receipt on two lines of one charge is worth both.
    if (held) held.amount = held.amount === null || francs === null ? null : held.amount + francs;
    else offered.set(key, { ...r, amount: francs, source: "SHEET", sheet_note: text(r.note) || null });
  }
  return [...offered.values()];
}

/**
 * Every bill this invoice knows of: those its file offers, under what somebody
 * decided about them here, and those that were added here.
 *
 *   offered   from the reconciliation, then the papers of the costs themselves
 *   stored    `invoice_bill`
 *   used      Map `charge|doc` => francs other live invoices already claim of it
 *   untouched nothing was decided on this invoice yet, so ours is only a suggestion
 */
function billsOf({ charges, offered = [], stored = [], used = new Map(), untouched = true, ours = () => false }) {
  const repaid = new Set(charges.filter((c) => c.repaid).map((c) => c.dictionary_item_id));
  const said = new Map(stored.map((r) => [keyOf(r.dictionary_item_id, r.doc_id), r]));
  const proved = new Set(offered.filter((o) => o.source === "SHEET").map((o) => String(o.dictionary_item_id || "")));
  const seen = new Set();
  const bills = [];
  const add = (row, decided) => {
    const item = row.dictionary_item_id ? String(row.dictionary_item_id) : null;
    const elsewhere = used.get(keyOf(item, row.doc_id)) || 0;
    const state = ours(row) ? "OURS" : standingOf(row);
    const left = num(row.amount) === null ? null : Math.max(0, sum([row.amount, -elsewhere]));
    const suggested = untouched && state === "ON_FILE" && repaid.has(item) && !(elsewhere > 0 && !left)
      // The paper of a cost is the same receipt again when the sheet has one.
      && (row.source === "SHEET" || !proved.has(item));
    bills.push({
      doc_id: row.doc_id, dictionary_item_id: item,
      file_name: row.original_name || null, storage_path: row.storage_path || null, content_hash: row.content_hash || null,
      uploaded_at: row.uploaded_at || null, uploaded_by_name: row.uploaded_by_name || null,
      source: row.source, sheet_note: row.sheet_note || null, state,
      amount: decided ? num(decided.amount) : left,
      note: decided ? text(decided.note) || null : null,
      included: state !== "OURS" && Boolean(decided ? decided.included : suggested),
      used_elsewhere: elsewhere,
      // Put on this invoice by hand: the only ones that can be taken off it again.
      removable: Boolean(decided) && (decided.source === "FILE" || decided.source === "UPLOAD"),
      uploaded_here: Boolean(decided) && decided.source === "UPLOAD",
      charge: namesOf(row),
    });
  };
  for (const o of offered) {
    const key = keyOf(o.dictionary_item_id, o.doc_id);
    if (seen.has(key)) continue;
    seen.add(key);
    add(o, said.get(key) || null);
  }
  for (const r of stored) if (!seen.has(keyOf(r.dictionary_item_id, r.doc_id))) add(r, r);
  return bills;
}

/** Where a charge stands. `forgiving`: an invoice issued before its bills were checked. */
function stateOf(charge, bills, reason, { forgiving = false } = {}) {
  if (!charge.repaid || Math.abs(charge.billed) < TOLERANCE) return "NOT_NEEDED";
  const ticked = bills.filter((b) => b.included);
  if (!ticked.length) return text(reason) ? "EXPLAINED" : "NO_BILL";
  const missing = ticked.some((b) => b.amount === null);
  if (!missing && Math.abs(sum([...ticked.map((b) => b.amount), -charge.billed])) < TOLERANCE) return "MATCHED";
  if (forgiving && text(reason)) return "EXPLAINED";
  return missing ? "AMOUNT_MISSING" : "MISMATCH";
}

/**
 * The whole tick-back: every charge with its bills and where it stands, then
 * the documents behind costs this invoice does not bill.
 */
function tickBack({ lines, headings, order, offered, stored, reasons = [], used, untouched, ours, forgiving = false }) {
  const charges = chargesOf(lines, { headings, order });
  const bills = billsOf({ charges, offered, stored, used, untouched, ours });
  const why = new Map(reasons.map((r) => [String(r.dictionary_item_id), r]));
  const known = new Set(charges.map((c) => c.dictionary_item_id));
  // One moved onto a line of the invoice is no longer listed as standing beside it.
  const placed = new Set(bills.filter((b) => known.has(b.dictionary_item_id)).map((b) => b.doc_id));
  const view = charges.map((c) => {
    const own = bills.filter((b) => b.dictionary_item_id === c.dictionary_item_id);
    const given = why.get(c.dictionary_item_id) || null;
    return {
      ...c, bills: own,
      covered: c.repaid ? sum(own.filter((b) => b.included).map((b) => b.amount)) : null,
      reason: given ? given.reason : null, reason_by_name: given ? given.given_by_name || null : null, reason_at: given ? given.given_at || null : null,
      state: stateOf(c, own, given && given.reason, { forgiving }),
    };
  });
  return { charges: view, others: bills.filter((b) => !known.has(b.dictionary_item_id) && !placed.has(b.doc_id)) };
}

/** The ticked bills in the order the client reads them: the invoice's charges, then the rest. A document twice is said twice. */
const ticked = (back) => [...back.charges.flatMap((c) => c.bills), ...back.others].filter((b) => b.included);

/**
 * What stands in the way, one entry per charge or document, worst first. `files`
 * is what opening each document found, by doc_id (OK, MISSING, UNREADABLE,
 * PROTECTED, UNSUPPORTED); one that was not opened is not accused.
 */
function blockersOf(back, files = new Map()) {
  const wrong = back.charges.filter((c) => BLOCKING.has(c.state)).map((c) => ({
    code: c.state, dictionary_item_id: c.dictionary_item_id, label: c.label, label_en: c.label_en, label_fr: c.label_fr, billed: c.billed, covered: c.covered,
  }));
  const seen = new Set();
  const broken = ticked(back).filter((b) => !seen.has(b.doc_id) && seen.add(b.doc_id)).map((b) => {
    const found = b.state === "ON_FILE" ? files.get(b.doc_id) : b.state;
    return found && found !== "OK" ? { code: `FILE_${found}`, doc_id: b.doc_id, file_name: b.file_name } : null;
  }).filter(Boolean);
  return [...wrong, ...broken];
}

/**
 * The fingerprint of what the client would receive: which documents, their very
 * bytes, for how much and with which note, on which charge, and every reason.
 * What was approved is this and nothing else: not the order they stand in.
 */
function printOf(back) {
  const sorted = (rows) => rows.map((r) => JSON.stringify(r)).sort();
  const said = {
    bills: sorted(ticked(back).map((b) => [b.dictionary_item_id, b.doc_id, b.content_hash, b.amount, b.note])),
    reasons: sorted(back.charges.filter((c) => c.state === "EXPLAINED").map((c) => [c.dictionary_item_id, c.reason])),
  };
  return crypto.createHash("sha256").update(JSON.stringify(said)).digest("hex");
}

/**
 * Where the package stands:
 *
 *   DRAFT         its invoice is a draft: the bills are being prepared
 *   WITH_INVOICE  the invoice waits for its approver, who reads both
 *   TO_APPROVE    the invoice is issued and these bills are not what was approved
 *   PENDING       waiting on its own chain
 *   REJECTED      sent back, and unchanged since
 *   APPROVED      it may go to the client
 *   CLOSED        its invoice was cancelled or reversed
 */
function stageOf(status, pkg, print) {
  if (DRAFTS.has(status)) return "DRAFT";
  if (status === "SUBMITTED_FOR_APPROVAL") return "WITH_INVOICE";
  if (!ISSUED.has(status)) return "CLOSED";
  if (!pkg) return "TO_APPROVE";
  if (pkg.approval_state === "PENDING") return "PENDING";
  if (print && print === approvedPrint(pkg)) return "APPROVED";
  if (pkg.approval_state === "REJECTED" && print === pkg.submitted_print) return "REJECTED";
  return "TO_APPROVE";
}

/** What was last approved: on its own chain, else with the invoice. */
const approvedPrint = (pkg) => (pkg.approval_state === "WITH_INVOICE" ? pkg.submitted_print : pkg.approved_print);

/** The stages in which somebody may still change a tick, an amount or a note. */
const isOpen = (stage) => ["DRAFT", "TO_APPROVE", "REJECTED", "APPROVED"].includes(stage);
const isIssued = (status) => ISSUED.has(status);

module.exports = {
  TOLERANCE, BLOCKING, chargesOf, fromSheet, billsOf, stateOf, tickBack, ticked, blockersOf, printOf, stageOf, approvedPrint,
  isOpen, isIssued, standingOf, keyOf, sum,
};
