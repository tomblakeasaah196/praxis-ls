"use strict";
/**
 * Closing an operations file (MOD-29, 15758).
 *
 * Owner, 23/12/2026: a file could be opened and completed in three clicks with
 * nothing done on it. Closing now looks at the whole file first, says what is
 * still open, and asks why it is being closed all the same.
 *
 *   WHO     Operations completes a file whose milestones are all done. With one
 *           left, and to cancel a file, it takes the right to approve (the CEO).
 *   WHY     A reason is needed as soon as anything at all is still open, and to
 *           cancel. It is kept on the file, with what was open.
 *   WITH IT Every open task and coming event on the file is closed too, and no
 *           order or note of it waits for an approval any more.
 *
 * `check` is what the window shows and what `settle` decides on, so nobody can
 * be told one thing and refused another. It is read again inside the closing
 * itself: the file is held by then, and what the window showed may have moved.
 *
 * What a reader may not see of the money is said in one general line and never
 * by name or amount. It counts all the same: a reason is needed either way.
 */
const repo = require("./operations_file.closing.repo");
const events = require("./operations_file.events");
const milestones = require("../milestone/milestone.service");
const { leftToDo } = require("../milestone/milestone.rules");
const { fileClosing } = require("@praxis/shared");
const { resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const fileWork = require("../../dashboard/workspace/file-closed");
const linkedEvents = require("../../dashboard/workspace/linked-events");

/** Which module a line of money is read under: who may see it named. */
const MONEY_MODULE = Object.freeze({
  NO_FINAL_INVOICE: "MOD-51",
  INVOICE_NOT_ISSUED: "MOD-51",
  INVOICE_UNPAID: "MOD-51",
  ADVANCE_LEFT: "MOD-50",
  CASH_WAITING: "MOD-49",
  CASH_NOT_JUSTIFIED: "MOD-49",
  SUPPLIER_UNPAID: "MOD-61",
  PURCHASE_ORDER_OPEN: "MOD-60",
  COSTS_NOT_RECONCILED: "MOD-76",
});
const MONEY_MODULES = Object.freeze([...new Set(Object.values(MONEY_MODULE))]);

const PAPER_KIND = {
  transit_order: { DRAFT: "TRANSIT_ORDER_NOT_ISSUED", ISSUED: "TRANSIT_ORDER_NOT_SIGNED", SIGNED: "NO_DECLARATION" },
  delivery_note: { DRAFT: "DELIVERY_NOTE_NOT_ISSUED", ISSUED: "DELIVERY_NOTE_NOT_SIGNED" },
};
const ISSUED = new Set(["ISSUED_LOCKED", "APPROVED_LOCKED", "POSTED_LOCKED"]);
const CASH_PAID = new Set(["DISBURSED", "CLOSED_SHORT"]);

const stageOf = (s) => ({
  milestone_instance_id: s.milestone_instance_id, code: s.code, label_fr: s.label_fr || s.label, label_en: s.label_en || null, status: s.status,
});
const money = (n) => Math.round(Number(n || 0) * 100) / 100;

/** The orders and notes that are not finished, and the goods still to go. */
async function openPapers(client, dossierId, stages, rows) {
  const out = rows.map((p) => ({ kind: PAPER_KIND[p.paper][p.status], id: p.id, ref: p.ref || null }));
  const delivers = stages.some((s) => s.auto_advance_on_event === "delivery_note.delivered") || (await repo.hasDeliveryNote(client, dossierId));
  if (delivers) {
    // Required here: the delivery notes read this file's service.
    const { containerised, delivered, total } = await require("../delivery_note/delivery_note.service").progress(client, { dossierId });
    if (containerised && delivered < total) out.push({ kind: "GOODS_LEFT", delivered, total });
  }
  return out;
}

/** The costs, advances and invoices that are not settled. */
async function openMoney(client, dossierId, { completing }) {
  const invoices = await repo.invoices(client, dossierId);
  const advances = await repo.advances(client, dossierId);
  const cash = await repo.cashRequests(client, dossierId);
  const suppliers = await repo.supplierInvoices(client, dossierId);
  const orders = await repo.purchaseOrders(client, dossierId);
  const reconcile = await repo.costsToReconcile(client, dossierId);
  const line = (kind, rows, amount = (r) => r.amount) => (rows.length
    ? [{ kind, records: rows.map((r) => ({ id: r.id, ref: r.ref || null, amount: money(amount(r)), currency: r.currency || null })) }]
    : []);
  return [
    ...(completing && !invoices.length ? [{ kind: "NO_FINAL_INVOICE", records: [] }] : []),
    ...line("INVOICE_NOT_ISSUED", invoices.filter((i) => !ISSUED.has(i.status)), (i) => i.total),
    ...line("INVOICE_UNPAID", invoices.filter((i) => ISSUED.has(i.status) && money(i.balance) > 0), (i) => i.balance),
    ...line("ADVANCE_LEFT", advances),
    ...line("CASH_WAITING", cash.filter((c) => !CASH_PAID.has(c.status))),
    ...line("CASH_NOT_JUSTIFIED", cash.filter((c) => CASH_PAID.has(c.status)), (c) => c.disbursed_amount || c.amount),
    ...line("SUPPLIER_UNPAID", suppliers),
    ...line("PURCHASE_ORDER_OPEN", orders),
    ...(reconcile ? [{ kind: "COSTS_NOT_RECONCILED", records: [] }] : []),
  ];
}

/**
 * Everything still open on a file, and what closing it takes.
 *
 * @param to         COMPLETED or CANCELLED
 * @param mayApprove may this person close a file that is not finished?
 * @param readable   the money modules this person may read, or null for all
 */
async function check(client, { file, to, mayApprove = false, readable = null }) {
  const id = file.dossier_id;
  const completing = to === "COMPLETED";
  const stages = await milestones.chain(client, id);
  const open = leftToDo(stages);
  const rows = await repo.papers(client, id);
  const papers = await openPapers(client, id, stages, rows);
  const allMoney = await openMoney(client, id, { completing });
  const { tasks, events: diary } = await fileWork.openOnFile(client, id);
  const queries = await repo.openQueries(client, id);

  // A cancelled job owes nobody its documents, and an optional milestone that
  // was never done asks for none.
  const documents = completing
    ? stages.filter((s) => s.required_document && !s.document && (s.status === "DONE" || !s.is_optional)).map((s) => ({
      ...s.required_document, stage: stageOf(s), reason: s.evidence_missing_reason || null,
    }))
    : [];
  const mayRead = (m) => !readable || readable.includes(MONEY_MODULE[m.kind]);
  const unfinished = !stages.length || open.length > 0;
  const anythingOpen = unfinished || documents.length + papers.length + allMoney.length + tasks + diary > 0;
  const needsApproval = !completing || unfinished;
  return {
    to,
    needs_reason: !completing || anythingOpen,
    needs_approval: needsApproval,
    may_close: !needsApproval || mayApprove,
    milestones: { total: stages.length, open: open.map(stageOf) },
    documents,
    papers,
    money: allMoney.filter(mayRead),
    money_hidden: allMoney.some((m) => !mayRead(m)),
    tasks, events: diary, queries,
    approvals: rows.filter((p) => p.approval_state === "PENDING").length,
  };
}

const approvalNeeded = (to) => new AppError("APPROVAL_NEEDED", to === "CANCELLED"
  ? "Only the CEO, or somebody given that right, can cancel a file."
  : "Some milestones are not done. Only the CEO, or somebody given that right, can complete this file before they are.", 403);

/**
 * Close the file's work, and answer with what to write on it. Called with the
 * file held, inside the transaction that closes it. Null for a draft: nothing
 * was ever done on one, so there is nothing to look at or to say.
 */
async function settle(client, { file, to, reason, mayApprove, actor = {} }) {
  if (file.status === "DRAFT") {
    if (!mayApprove) throw approvalNeeded(to);
    return null;
  }
  const found = await check(client, { file, to, mayApprove });
  if (!found.may_close) throw approvalNeeded(to);
  const why = fileClosing.isReason(reason) ? String(reason).trim() : null;
  if (found.needs_reason && !why) {
    throw new AppError("REASON_REQUIRED", to === "CANCELLED"
      ? "Say why this file is being cancelled."
      : "This file still has something open. Say why it is being completed.", 422, { reason: ["required"] });
  }
  if (to === "COMPLETED") await milestones.completeWithFile(client, { dossierId: file.dossier_id, actor });
  const closed = await fileWork.closeOnFile(client, { dossierId: file.dossier_id, actor });
  for (const papers of [require("../transit_order/transit_order.service"), require("../delivery_note/delivery_note.service")]) {
    await papers.withdrawApprovalsOnFile(client, { dossierId: file.dossier_id, actor });
  }
  return {
    people: closed.people,
    reason: why,
    fields: {
      closed_at: new Date().toISOString(),
      closed_by: await resolveActorId(client, actor.user_id),
      closed_by_name: actor.display_name || actor.email || null,
      closing_reason: why,
      // What was open, for whoever opens this file next year. No amounts, and
      // no word of which money: not everybody who reads the file may know.
      closed_with: JSON.stringify({
        milestones: found.milestones.open.map(({ code, label_fr, label_en }) => ({ code, label_fr, label_en })),
        milestones_total: found.milestones.total,
        documents: found.documents.map(({ code, name_en, name_fr, stage, reason: missing }) => ({
          code, name_en, name_fr, stage: { label_fr: stage.label_fr, label_en: stage.label_en }, reason: missing,
        })),
        papers: found.papers.map(({ kind, ref = null }) => ({ kind, ref })),
        money: found.money.length,
        tasks: closed.tasks, events: closed.events, approvals: found.approvals, queries: found.queries,
      }),
    },
  };
}

/** Tell the people whose work was closed with the file, and the two it belongs
 *  to. Never whoever closed it. After the file is saved, and never throws. */
async function tell(client, { file, to, people, reason, actor = {} }) {
  const who = new Map([[file.owner_ops_id, null], [file.owner_sales_id, null], ...people].filter(([id]) => id));
  const cancelled = to === "CANCELLED";
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  for (const [userId, mine] of who) {
    const parts = mine
      ? [mine.tasks && plural(mine.tasks, "task", "tasks"), mine.events && plural(mine.events, "event", "events")].filter(Boolean)
      : [];
    await linkedEvents.tell(client, {
      userIds: [userId],
      actorId: actor.user_id || null,
      eventTypeKey: events.CLOSED,
      title: cancelled ? `File ${file.ref} was cancelled` : `File ${file.ref} was completed`,
      body: parts.length ? `${parts.join(" and ")} closed with it.` : "Nothing more can be changed on it.",
      entityRef: `dossier:${file.dossier_id}`,
      dedupe: `dossier.closed:${file.dossier_id}`,
      about: {
        variant: cancelled ? "cancelled" : "completed",
        file: file.ref,
        note: reason,
        facts: [
          ...(mine && mine.tasks ? [[["Tasks closed with it", "Tâches closes avec lui"], String(mine.tasks)]] : []),
          ...(mine && mine.events ? [[["Events closed with it", "Événements clos avec lui"], String(mine.events)]] : []),
        ],
      },
    });
  }
}

module.exports = { check, settle, tell, MONEY_MODULES };
