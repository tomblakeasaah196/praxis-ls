/**
 * Q tickets (MOD-31) — a client's query against a milestone, kept in the system.
 *
 * THE FLOW the kickoff asked for: a client watching their chain on the portal
 * sees something wrong, raises a query against that stage, ops answers in the
 * same thread, and it resolves. The alternative — an email — lives in one
 * person's inbox, is invisible to everyone else on the file, and disappears when
 * they are on leave.
 *
 * RAISING IS SCOPED BY THE SESSION, not by what the caller sends. The portal
 * passes its own `clientId` from the authenticated session and the dossier is
 * checked to belong to it, so no client can attach a ticket to another's file.
 */
"use strict";
const repo = require("./q_ticket.repo");
const events = require("./q_ticket.events");
const notices = require("./q_ticket.notices");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
// Lazy: the portal reads this module for the queries a client raises.
const chat = () => require("../../portal/portal_chat.service");

/** Raise a ticket. `clientId` is present when it comes from the portal. */
async function raise(client, { dossierId, milestoneInstanceId = null, subject, body = null, raisedBy = null, raisedByEmail = null, clientId = null, actor = {} }) {
  if (clientId && !(await repo.dossierBelongsTo(client, { dossierId, clientId }))) {
    // Deliberately the same error a missing file gives: confirming that a
    // dossier exists but belongs to someone else is itself a disclosure.
    throw new AppError("NOT_FOUND", "No such file for this client", 404);
  }

  let milestoneCode = null;
  if (milestoneInstanceId) {
    const { rows } = await client.query(
      "SELECT code, dossier_id FROM milestone_instance WHERE milestone_instance_id = $1",
      [milestoneInstanceId],
    );
    const ms = rows[0];
    if (!ms || ms.dossier_id !== dossierId) {
      throw new AppError("MILESTONE_MISMATCH", "That milestone is not on this file", 422);
    }
    milestoneCode = ms.code;
  }

  const row = await repo.insert(client, {
    dossier_id: dossierId,
    milestone_instance_id: milestoneInstanceId,
    milestone_code: milestoneCode,
    raised_by: raisedBy,
    raised_by_email: raisedByEmail,
    subject,
    body,
    status: "OPEN",
  });

  await emitEvent(client, {
    eventTypeKey: events.RAISED,
    moduleKey: events.MODULE,
    entityRef: "dossier:" + dossierId,
    actorUserId: actor.user_id || null,
    payload: { q_ticket_id: row.q_ticket_id, milestone_code: milestoneCode, subject },
  });
  await audit(client, {
    actorUserId: await resolveActorId(client, actor.user_id),
    action: events.RAISED,
    moduleKey: events.MODULE,
    entityRef: "q_ticket:" + row.q_ticket_id,
    after: row,
  });
  await notices.tellClientWrote(client, { ticket: row, eventTypeKey: events.RAISED, body, actor });
  return row;
}

/** Add to the thread. A client reply reopens a ticket somebody closed too early. */
async function reply(client, { ticketId, body, fromClient = false, internal = false, authorLabel = null, evidenceVaultId = null, clientId = null, actor = {} }) {
  const ticket = await repo.get(client, ticketId);
  if (!ticket) throw new AppError("NOT_FOUND", "Ticket not found", 404);
  if (clientId && !(await repo.dossierBelongsTo(client, { dossierId: ticket.dossier_id, clientId }))) {
    throw new AppError("NOT_FOUND", "Ticket not found", 404);
  }
  // A client cannot post an internal note, whatever the payload says.
  const isInternal = fromClient ? false : !!internal;

  const row = await repo.insertReply(client, {
    q_ticket_id: ticketId,
    body,
    is_from_client: !!fromClient,
    is_internal: isInternal,
    author_user_id: fromClient ? null : await resolveActorId(client, actor.user_id),
    author_label: authorLabel,
    evidence_vault_id: evidenceVaultId,
  });

  // A resolved ticket that the client replies to is not resolved.
  const next = fromClient && ticket.status === "RESOLVED" ? "OPEN" : ticket.status === "OPEN" && !fromClient ? "IN_PROGRESS" : ticket.status;
  if (next !== ticket.status) await repo.setStatus(client, ticketId, next);

  await emitEvent(client, {
    eventTypeKey: events.REPLIED,
    moduleKey: events.MODULE,
    entityRef: "dossier:" + ticket.dossier_id,
    actorUserId: actor.user_id || null,
    payload: { q_ticket_id: ticketId, from_client: !!fromClient, internal: isInternal },
  });
  if (fromClient) await notices.tellClientWrote(client, { ticket, eventTypeKey: events.REPLIED, body });
  else await notices.tellReply(client, { ticket, body, internal: isInternal, actor });
  return row;
}

async function resolve(client, { ticketId, actor = {} }) {
  const ticket = await repo.get(client, ticketId);
  if (!ticket) throw new AppError("NOT_FOUND", "Ticket not found", 404);
  const { rows } = await client.query(
    "UPDATE q_ticket SET status = 'RESOLVED', resolved_at = now(), resolved_by = $2, updated_at = now() " +
      " WHERE q_ticket_id = $1 RETURNING *",
    [ticketId, await resolveActorId(client, actor.user_id)],
  );
  const row = rows[0];
  await emitEvent(client, {
    eventTypeKey: events.RESOLVED,
    moduleKey: events.MODULE,
    entityRef: "dossier:" + ticket.dossier_id,
    actorUserId: actor.user_id || null,
    payload: { q_ticket_id: ticketId },
  });
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: events.RESOLVED,
    moduleKey: events.MODULE,
    entityRef: "q_ticket:" + ticketId,
    before: ticket,
    after: row,
  });
  return row;
}

/** One ticket with its thread. `forClient` strips internal notes, and which
 *  colleague wrote an answer: the client reads the company's reply. */
async function detail(client, { ticketId, clientId = null, forClient = false }) {
  const ticket = await repo.getNamed(client, ticketId);
  if (!ticket) throw new AppError("NOT_FOUND", "Ticket not found", 404);
  if (clientId && !(await repo.dossierBelongsTo(client, { dossierId: ticket.dossier_id, clientId }))) {
    throw new AppError("NOT_FOUND", "Ticket not found", 404);
  }
  const thread = await repo.replies(client, ticketId);
  if (!forClient) return { ticket, replies: thread };
  return {
    ticket,
    replies: thread.filter((r) => !r.is_internal).map(({ author_name: _colleague, ...r }) => r),
  };
}

/** A client's question on a stage, as a row of the same list. */
const asQuery = (q) => ({
  q_ticket_id: null,
  message_id: q.message_id,
  dossier_id: q.dossier_id,
  dossier_ref: q.dossier_ref,
  milestone_instance_id: q.milestone_instance_id,
  milestone_label: q.milestone_label,
  milestone_label_en: q.milestone_label_en,
  milestone_code: q.milestone_code,
  // Off the file: its questions stay, and the row says so.
  stage_off: q.stage_off,
  subject: q.body || "",
  status: q.answered ? "ANSWERED" : "OPEN",
  raised_by: q.raised_by_email,
  created_at: q.created_at,
  // Every message about the stage is a row's last words: the day of the latest is its day.
  changed_at: q.created_at,
});

/**
 * The queue, or everything a file was asked: what a colleague logged, and what the
 * client asked about a stage from the portal. What still waits for us comes first.
 */
async function list(client, q = {}) {
  const tickets = await repo.list(client, q);
  // A question from the portal waits or is answered: no other status is one of its.
  if ((q.status && q.status !== "OPEN") || Number(q.offset) > 0) return tickets;
  const everything = !q.status && (q.include_resolved === true || q.include_resolved === "true");
  const asked = await repo.stageQuestions(client, { dossierId: q.dossier_id || null, answered: everything });
  if (!asked.length) return tickets;
  const rows = [...tickets, ...asked.map(asQuery)];
  // The two kinds are read apart, so what the reader sorts by orders them again
  // together. The tickets' query took the name first, and refuses any it does not know.
  if (q.sort) {
    const by = String(q.sort).replace(/^-/, "");
    const way = String(q.sort).startsWith("-") ? -1 : 1;
    return rows.sort((a, b) => way * (new Date(a[by]) - new Date(b[by])));
  }
  const closed = (r) => r.status === "RESOLVED" || r.status === "ANSWERED";
  return rows.sort((a, b) => closed(a) - closed(b) || new Date(b.created_at) - new Date(a.created_at));
}

/** Whose question it is, or the plain "not there" when nobody asked about that stage. */
async function askedOn(client, { dossierId, milestoneId }) {
  const [question] = await repo.stageQuestions(client, { dossierId, milestoneId });
  if (!question) throw new AppError("NOT_FOUND", "No client has asked about that stage on this file", 404);
  return question;
}

/** The messages about one stage, the client's and ours, and where an answer that is not among them is. */
async function stageThread(client, { dossierId, milestoneId }) {
  const question = await askedOn(client, { dossierId, milestoneId });
  const messages = await chat().stageMessages(client, { clientId: question.client_id, dossierId, milestoneId });
  const last = messages.map((m) => m.direction).lastIndexOf("CLIENT");
  return { ...asQuery(question), messages, answered_elsewhere: question.answered && !messages.slice(last + 1).length };
}

/** Our answer: a message of the shipment's conversation that names the stage, so the client reads it where they asked. */
async function stageReply(client, { dossierId, milestoneId, body, actor = {} }) {
  const question = await askedOn(client, { dossierId, milestoneId });
  return chat().staffSend(client, { clientId: question.client_id, thread: dossierId, body, milestoneId, asked: true, actor });
}

/** Opening the questions is reading them: the client sees "seen", the reader's own bell about them goes. */
async function stageRead(client, { dossierId, milestoneId, actor = {} }) {
  const question = await askedOn(client, { dossierId, milestoneId });
  return chat().staffRead(client, { clientId: question.client_id, thread: dossierId, actor });
}
const listForClient = (client, clientId) => repo.listForClient(client, clientId);

module.exports = { raise, reply, resolve, detail, list, listForClient, stageThread, stageReply, stageRead };
