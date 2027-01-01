/**
 * The papers of what has already happened: money received, goods in, a count, a
 * trip, a repair (SIG-08, owner decisions, 29/12/2026: "Build an approval chain
 * for all of them so they get submitted and are approved too", and "what already
 * happened counts at once. Only the paper waits for its approver, and prints as
 * not approved until then").
 *
 * The record is untouched by any of this: the money is in the books and the
 * goods are in, whatever becomes of the approval. Three things follow from that.
 *
 *   ask        its own service calls it once the thing has happened. It can fail
 *              without the record failing with it.
 *   standing   read from the approvals themselves. No column says it a second
 *              time, so the two never disagree.
 *   entity_ref the paper's own name, `payment_receipt:<id>`, the one its
 *              signature goes by: what the approver opens is what they sign.
 *
 * Each has its chain on Approval Chains, one step for the CEO to begin with
 * (migration 16113). Switched off there, the paper asks nobody and prints as it
 * did before.
 *
 * A record finished before this was never asked for. It prints as it did, and
 * its page offers to send it for approval.
 */
"use strict";

const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const executor = require("../../../services/workflow/executor");
const onApproved = require("../../../services/workflow/on-approved");
const rules = require("../../../services/signatures/paper-rules");
const { isolated } = require("../../hr/payroll/payslip.seal");

/**
 * By document type:
 *   chain   the event its chain hangs on.
 *   module  whose record it is.
 *   row     `stage`: DONE once it has happened, OPEN while it is under way, and
 *           nothing for a draft or one that was cancelled, which say so
 *           themselves. `amount` in francs, for a chain with a threshold.
 */
const PAPERS = new Map(Object.entries({
  PAYMENT_RECEIPT: {
    chain: "payment_receipt.submitted", module: "MOD-52",
    row: "SELECT CASE WHEN status <> 'DRAFT' THEN 'DONE' END AS stage, amount FROM payment_receipt WHERE receipt_id = $1",
  },
  PROFORMA_ADVANCE: {
    chain: "proforma_advance.submitted", module: "MOD-50",
    row: "SELECT 'DONE' AS stage, amount FROM advance WHERE advance_id = $1",
  },
  GOODS_RECEIVED: {
    chain: "goods_received.submitted", module: "MOD-61",
    row: "SELECT 'DONE' AS stage, NULL::numeric AS amount FROM goods_received_note WHERE grn_id = $1",
  },
  GRN: {
    chain: "grn.submitted", module: "MOD-33",
    row: "SELECT CASE WHEN qa_status IN ('PASSED', 'REJECTED') THEN 'DONE' ELSE 'OPEN' END AS stage, NULL::numeric AS amount FROM grn_inbound WHERE grn_inbound_id = $1",
  },
  CYCLE_COUNT_SHEET: {
    chain: "cycle_count_sheet.submitted", module: "MOD-38",
    row: "SELECT 'DONE' AS stage, NULL::numeric AS amount FROM cycle_count WHERE cycle_count_id = $1",
  },
  TRIP_SHEET: {
    chain: "trip_sheet.submitted", module: "MOD-42",
    row: "SELECT CASE status WHEN 'RETURNED' THEN 'DONE' WHEN 'CANCELLED' THEN NULL ELSE 'OPEN' END AS stage, NULL::numeric AS amount FROM fleet_dispatch WHERE fleet_dispatch_id = $1",
  },
  WORK_ORDER: {
    chain: "work_order.submitted", module: "MOD-41",
    row: "SELECT CASE status WHEN 'DONE' THEN 'DONE' WHEN 'CANCELLED' THEN NULL ELSE 'OPEN' END AS stage, cost AS amount FROM work_order WHERE work_order_id = $1",
  },
}));

/** The states in which the paper is not approved: it says so, is not signed and is not sent. */
const UNAPPROVED = new Set(["OPEN", "WAITING", "REFUSED"]);
const isUnapproved = (approval) => Boolean(approval) && UNAPPROVED.has(approval.state);

const refOf = rules.refOf;
const one = async (client, sql, params) => (await client.query(sql, params)).rows[0] || null;

/** The last word on this paper: a step that waits, or how the last round ended. A round withdrawn says nothing. */
const lastTask = (client, ref) => one(client, `
  SELECT t.status, t.note, t.acted_at AS at, COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name) AS by
    FROM approval_task t
    LEFT JOIN person_seen u ON u.user_id = t.acted_by
    LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
   WHERE t.entity_ref = $1 AND t.status <> 'CANCELLED'
   ORDER BY (t.status = 'PENDING') DESC, t.created_at DESC, t.acted_at DESC NULLS LAST
   LIMIT 1`, [ref]);

/** Would the company's chain decide this one today, for this amount? */
async function asksFor(client, paper, amount) {
  const decides = await executor.chainDecides(client, paper.chain);
  return decides(amount === null || amount === undefined ? null : Number(amount));
}

async function read(client, docType, id) {
  const paper = PAPERS.get(docType);
  const record = paper && await one(client, paper.row, [id]);
  if (!record) return { paper: paper || null, record: null, approval: null };
  const answer = (state, more = {}) => ({ paper, record, approval: state ? { state, ...more } : null });
  if (!record.stage) return answer(null);

  const last = await lastTask(client, refOf(docType, id));
  if (last && last.status === "PENDING") return answer("WAITING");
  if (last && last.status !== "REJECTED") return answer("APPROVED", { by: last.by, at: last.at });
  // Whoever switches a chain off asks for no approval any more, on this one either.
  if (!(await asksFor(client, paper, record.amount))) return answer(null);
  if (last) return answer("REFUSED", { by: last.by, at: last.at, note: last.note || null });
  return answer(record.stage === "OPEN" ? "OPEN" : "UNSENT");
}

/**
 * Where the approval of this paper stands, or null when it needs none:
 *   OPEN      the trip, the repair or the check is still under way.
 *   WAITING   sent, and not decided yet.
 *   REFUSED   with the reason in `note`.
 *   APPROVED  `by`, `at`.
 *   UNSENT    finished, and nobody was ever asked: it was made before this.
 */
const standing = async (client, docType, id) => (await read(client, docType, id)).approval;

/** Finished, and approved or in need of no approval: whoever can sign may sign it on its page. */
async function mayBeSigned(client, docType, id) {
  const { record, approval } = await read(client, docType, id);
  return Boolean(record && record.stage === "DONE") && (!approval || approval.state === "APPROVED");
}

const start = (client, { docType, paper, record, id, actor }) => executor.start(client, {
  eventTypeKey: paper.chain, entityRef: refOf(docType, id),
  amountXaf: record.amount === null ? null : Number(record.amount), actorUserId: actor.user_id || null,
});

/**
 * It has happened: its paper goes for approval. Asked once. One that was refused
 * waits for somebody to correct it and send it again (`askAgain`).
 *
 * Never the reason a payment or a delivery is not recorded: a failure here is
 * logged, and the paper's page offers to send it.
 */
async function ask(client, { docType, id, actor = {} }) {
  try {
    await atomically(client, () => isolated(client, async () => {
      const { paper, record, approval } = await read(client, docType, id);
      if (approval && approval.state === "UNSENT") await start(client, { docType, paper, record, id, actor });
    }));
  } catch (err) {
    /* @silent:storage the record stands without its approval, and its page offers to send it. */
    logger.error({ err, entity_ref: refOf(docType, id) }, "[fact-papers] recorded, but its paper could not be sent for approval");
  }
}

const NO = {
  OPEN: ["PAPER_NOT_FINISHED", "This is still under way. Its paper goes for approval once it is finished."],
  WAITING: ["PAPER_AWAITING_APPROVAL", "This paper is already waiting for approval."],
  APPROVED: ["PAPER_ALREADY_APPROVED", "This paper is already approved."],
};

/** Somebody sends it: after a refusal, or one that was made before papers were approved. */
async function askAgain(client, { docType, id, actor = {} }) {
  if (!PAPERS.has(docType)) throw new AppError("NOT_APPROVED_THIS_WAY", "This kind of paper is not sent for approval from here.", 422);
  return atomically(client, async () => {
    await require("./signed_paper.repo").lock(client, refOf(docType, id));
    const { paper, record, approval } = await read(client, docType, id);
    if (!record) throw new AppError("NOT_FOUND", "Record not found", 404);
    if (!approval) throw new AppError("PAPER_NEEDS_NO_APPROVAL", "Nobody has to approve this paper.", 409);
    if (NO[approval.state]) throw new AppError(...NO[approval.state], 409);
    await start(client, { docType, paper, record, id, actor });
    await audit(client, { actorUserId: actor.user_id || null, action: paper.chain, moduleKey: paper.module, entityRef: refOf(docType, id) });
    return standing(client, docType, id);
  });
}

/**
 * May what this paper prints still be corrected? Not while its approver has it,
 * nor once it is approved or signed. Refused, or never sent, it may.
 */
async function assertChangeable(client, docType, id) {
  await require("./signed_paper.service").assertEditable(client, docType, id);
  const last = await lastTask(client, refOf(docType, id));
  if (!last || last.status === "REJECTED") return;
  if (last.status === "PENDING") {
    throw new AppError("PAPER_AWAITING_APPROVAL", "This is waiting for approval, so it cannot be changed. Its approver can refuse it with the reason, then it can be corrected and sent again.", 409);
  }
  throw new AppError("PAPER_ALREADY_APPROVED", "This is approved, so it cannot be changed.", 409);
}

/**
 * A module's own update and delete, for a record whose paper has an approver.
 * An update that finishes it (a quality check typed with the rest of the form)
 * sends the paper, as its own button does.
 */
const changes = (docType, { update, archive }) => ({
  update: (client, args) => atomically(client, async () => {
    await assertChangeable(client, docType, args.id);
    const { record } = await read(client, docType, args.id);
    const row = await update(client, args);
    if (row && record && record.stage === "OPEN") await ask(client, { docType, id: args.id, actor: args.actor });
    return row;
  }),
  archive: async (client, args) => {
    await assertChangeable(client, docType, args.id);
    return archive(client, args);
  },
});

/** Its record as the paper prints it, with where its approval stands. */
async function onto(client, docType, id, record) {
  if (!record || !PAPERS.has(docType)) return record;
  const approval = await standing(client, docType, id);
  // Never asked for: it prints as it did.
  if (!approval || approval.state === "UNSENT") return record;
  const approved = approval.state === "APPROVED" ? { approved_by_name: approval.by, approved_at: approval.at } : {};
  return { ...record, data: { ...record.data, approval: { state: approval.state }, ...approved } };
}

/** What the decision itself writes on the paper (`onto`). */
const DECIDED = new Set(["approval", "approved_by_name", "approved_at"]);

/**
 * The paper as its approver reads it, whatever has been decided since. They
 * confirm it is them while it still waits, and that is checked once the
 * decision is written: what the decision itself says is no change to the paper.
 */
function beforeItsApproval(docType, data) {
  return PAPERS.has(docType) ? Object.fromEntries(Object.entries(data).filter(([key]) => !DECIDED.has(key))) : data;
}

/** Why it is not signed, nor sent, while its approver has not answered. Null when nothing stands in the way. */
const refusal = (approval) => (isUnapproved(approval)
  ? new AppError("PAPER_NOT_APPROVED", "This paper is not approved yet.", 409, { state: approval.state })
  : null);

// The record counted the day it happened: the decision is about its paper alone.
for (const docType of PAPERS.keys()) {
  onApproved.register(docType.toLowerCase(), async () => ({ paper: docType }), { atomic: true });
}

module.exports = { PAPERS, lastTask, isUnapproved, standing, mayBeSigned, ask, askAgain, assertChangeable, changes, onto, beforeItsApproval, refusal };
