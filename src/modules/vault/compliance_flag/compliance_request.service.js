/**
 * Request, chase, approve and send back: asking a client or supplier for its
 * documents, from a Compliance Flags card or from "Request from Client" on a
 * client's Documents tab. One window, one engine (31/12/2026).
 *
 * WHY IT IS AN EMAIL
 *
 * The Documents tab used to ask through the PORTAL alone, and the portal tells
 * only people at the client who have signed in at least once, so a new client's
 * request reached nobody while the screen said it was sent; and a supplier has
 * no portal at all. This is an EMAIL, sent from a mailbox the tenant connected,
 * to whoever the person picks (a contact on file or any address typed). For a
 * client it ALSO opens the portal requests, so a client who prefers the portal
 * finds them there.
 *
 * WHAT CAN BE ASKED FOR
 *
 * Any active document type of the party, missing or not (a newer copy, a paper
 * nobody requires), and papers that have no type, described. So whether a
 * request is answered is not read off the flags alone: see `outstanding`.
 *
 * THE REPLY COMES BACK TO THE CARD
 *
 * Every email sent for a request (the first and each chase) keeps its
 * Message-ID on the request. When the mailbox syncs, a reply that references
 * one of them is recognised (compliance_request.intake) and each attachment on
 * it becomes a SUGGESTION on the card, matched to the document it most likely
 * is. Nothing is filed until a person approves it there; approving files it as
 * a verified party document, through the same path the 360 and the portal
 * accept use, and the party's flags move in the same request.
 *
 * TWO SCHEMAS
 *
 * Mail lives in identity storage (always LIVE); the request, the flags and the
 * party live in the request's schema (LIVE or TEST). So each action runs its
 * steps on the right one, in order: prepare AND SAVE on the tenant schema,
 * queue the email on the identity one, record what it went out as on the
 * tenant schema. Saving first means a request that cannot be saved has sent
 * nothing, and a queue that fails takes the saved row back. A TEST send is held in the
 * sandbox sink by the outbox and delivered to nobody, exactly like a send from
 * Smart Comms in TEST.
 */
"use strict";

const repo = require("./compliance_request.repo");
const flagRepo = require("./compliance_flag.repo");
const labels = require("./compliance_flag.labels");
const mail = require("./compliance_request.mail");
const events = require("./compliance_flag.events");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { outsideLanguage } = require("../../../shared/notifications/mail/outside-language");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const decisions = require("../../../services/workflow/decisions");
const { clientPortal } = require("@praxis/shared");
const { logger } = require("../../../config/logger");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");

const outbox = () => require("../../mail/mail/outbox.service");
const mailRepo = () => require("../../mail/mail/mail.repo");
const conversations = () => require("../../mail/mail/record-conversations");
const mailboxes = () => require("../../mail/mail/mailbox.service");
const portalService = () => require("../../portal/portal_client.service");
const portalRepo = () => require("../../portal/portal_client.repo");
const portalNotify = () => require("../../portal/portal_notify.service");
const paperLanguage = () => require("../../../services/documents/paper-language");
const partyCompliance = () => require("../../master/compliance/compliance.service");
const nested = () => require("../../master/_shared/nested");

const KINDS = new Set(["client", "supplier"]);
const appliesTo = (type, kind) => type.applies_to === "BOTH" || type.applies_to === kind.toUpperCase();

function assertKind(kind) {
  if (!KINDS.has(kind)) throw new AppError("BAD_PARTY_KIND", "Documents can be requested from a client or a supplier", 422);
}

async function loadParty(c, kind, partyId) {
  assertKind(kind);
  const party = await repo.party(c, kind, partyId);
  if (!party) throw new AppError("NOT_FOUND", `That ${kind} was not found`, 404);
  return party;
}

const partyName = (p) => p.name || p.legal_name || "your company";

/** Whom a party can be written to: its contacts with an email, then its own address. */
async function contactsOf(c, kind, party) {
  const people = await repo.contacts(c, kind, party.party_id);
  if (party.email && !people.some((p) => String(p.email).toLowerCase() === String(party.email).toLowerCase())) {
    people.push({ contact_id: null, name: partyName(party), title: null, email: party.email, is_primary: people.length === 0, language: null });
  }
  return people;
}

/** The same, for another window that writes to them. */
const addressesOf = async (c, { kind, partyId }) =>
  (await contactsOf(c, kind, await loadParty(c, kind, partyId))).map((p) => ({ name: p.name, email: p.email, role: p.title }));

/** The document flags open on a party, each with its type resolved. */
async function gapsOf(c, entityRef) {
  const types = await flagRepo.documentTypes(c);
  const byId = new Map(types.map((t) => [t.document_type_id, t]));
  const byName = new Map(types.map((t) => [t.name, t]));
  const out = new Map();
  for (const f of await repo.documentGaps(c, entityRef)) {
    const type = (f.document_type_id && byId.get(f.document_type_id)) || byName.get(labels.documentNameFrom(f.message));
    if (!type || out.has(type.document_type_id)) continue;
    out.set(type.document_type_id, { ...type, problem: labels.present(f, { documentName: type.name }).problem });
  }
  return { gaps: [...out.values()], types, byId };
}

/**
 * What a request is still waiting for: the types with nothing filed since it
 * was made, and the described papers nobody has filed. A type still flagged is
 * waited for whatever was filed (the copy that came in has expired, say).
 */
async function outstanding(c, req) {
  const ids = req.document_type_ids || [];
  const others = req.other_documents || [];
  const { gaps, byId } = await gapsOf(c, req.entity_ref);
  const flagged = new Set(gaps.map((g) => g.document_type_id));
  const settled = await repo.settledSince(c, { kind: req.party_kind, partyId: req.party_id, entityRef: req.entity_ref, ids, since: req.created_at });
  const types = ids.filter((id) => flagged.has(id) || !settled.has(id)).map((id) => byId.get(id)).filter(Boolean);
  let described = others;
  if (others.length && req.party_kind === "client") {
    const open = await repo.describedStillOpen(c, req.client_request_ids || []);
    described = others.filter((title) => open.includes(title));
  } else if (others.length) {
    described = others.slice(await repo.filedAsOther(c, req.request_id));
  }
  return { types, others: described, names: [...types.map((t) => t.name), ...described] };
}

/** A request with nothing left to answer, and no file waiting to be looked at, closes itself. */
async function closeIfDone(c, requestId) {
  const req = await repo.requestById(c, requestId);
  if (!req || req.status === "CLOSED" || (await repo.hasPending(c, requestId))) return;
  if (!(await outstanding(c, req)).names.length) await repo.closeRequest(c, requestId);
}

/**
 * What the Request dialog opens with: every document type this party can be
 * asked for, the ones in question first (`problem` says what is wrong; one
 * already asked for, or on file and good, is marked), its contacts with an
 * email, the language to write in, and the default words in both languages.
 * For a client also who the portal would tell, for somebody with no mailbox.
 */
async function options(c, { kind, partyId }) {
  const party = await loadParty(c, kind, partyId);
  const entityRef = `${kind}:${partyId}`;
  const { gaps, types } = await gapsOf(c, entityRef);
  const asked = new Set((await repo.openRequestsFor(c, [entityRef])).flatMap((r) => r.document_type_ids || []));
  if (kind === "client") for (const id of await portalRepo().openRequestTypes(c, partyId)) asked.add(id);
  const held = new Map((await repo.onFile(c, kind, partyId)).map((d) => [d.document_type_id, d]));
  const inQuestion = new Set(gaps.map((g) => g.document_type_id));
  const rest = types
    .filter((t) => t.is_active !== false && t.code !== "OTHER" && appliesTo(t, kind) && !inQuestion.has(t.document_type_id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const offered = (t) => {
    const d = held.get(t.document_type_id);
    return {
      document_type_id: t.document_type_id, name: t.name, problem: t.problem || null, requested: asked.has(t.document_type_id),
      in_question: inQuestion.has(t.document_type_id),
      on_file: d ? { until: d.expires_on || null, verified: d.verification_status === "VERIFIED" } : null,
    };
  };
  const people = await contactsOf(c, kind, party);
  const only = await paperLanguage().fixedInFamily(c, "BUSINESS");
  const language = outsideLanguage(only, people[0] && people[0].language, party.preferred_language);
  return {
    party: { kind, party_id: partyId, name: partyName(party) },
    language,
    documents: [...gaps, ...rest].map(offered),
    contacts: people,
    portal_people: kind === "client" ? await portalNotify().toldOf(c, { clientId: partyId, topic: "REQUESTS" }) : [],
    defaults: Object.fromEntries(["en", "fr"].map((l) => [l, { subject: mail.WORDS[l].subject(partyName(party)), intro: mail.defaultIntro(l) }])),
  };
}

/** The mailboxes this person may send from (identity side). */
const senderMailboxes = async (c, actor) =>
  (await mailboxes().listForUser(c, actor.user_id))
    .filter((m) => m.status !== "ARCHIVED" && m.access_role !== "VIEWER")
    .map((m) => ({ email_connection_id: m.email_connection_id, email_address: m.email_address, display_name: m.display_name, kind: m.kind, is_default: m.is_default }));

/** Step 1 of Request (tenant schema): check it, and write the email. */
async function prepareRequest(c, { kind, partyId, input }) {
  const language = (await paperLanguage().fixedInFamily(c, "BUSINESS")) || input.language;
  const party = await loadParty(c, kind, partyId);
  const types = await repo.documentTypesByIds(c, input.document_type_ids);
  const bad = input.document_type_ids.filter((id) => !types.some((t) => t.document_type_id === id && appliesTo(t, kind)));
  if (bad.length) throw new AppError("BAD_DOC_TYPE", `Pick ${kind} document types from the list`, 422, { document_type_ids: bad });
  const ordered = input.document_type_ids.map((id) => types.find((t) => t.document_type_id === id));
  const others = input.others || [];
  const portal = kind === "client" && (await repo.clientHasPortalUsers(c, partyId));
  const email = mail.requestEmail({
    partyName: partyName(party), documents: [...ordered.map((t) => t.name), ...others], language,
    intro: input.intro, subject: input.subject, portal, dueOn: input.due_on || null,
  });
  return { party, kind, partyId, entityRef: `${kind}:${partyId}`, types: ordered, others, email, language };
}

/** Step 2, shared by request, chase and send-back (identity schema): queue the email. */
async function queueEmail(c, actor, { connectionId, to, cc = [], bcc = [], email, env, slug, reply = null, conversationId = null, sendPoint }) {
  const conn = await mailRepo().getConnection(c, connectionId);
  if (!conn) throw new AppError("NOT_FOUND", "That mailbox is no longer connected", 404);
  const thread = reply ? await repo.sentThread(c, reply.messageIds) : null;
  const queued = await outbox().send(c, actor, {
    connectionId, to, cc, ...(bcc.length ? { bcc } : {}), subject: email.subject, html: email.html, text: email.text,
    environment: env, slug, sendPoint,
    ...(reply ? {
      in_reply_to: reply.messageIds[reply.messageIds.length - 1],
      references: reply.messageIds,
      email_thread_id: thread ? thread.email_thread_id : null,
    } : {}),
    // Attached to a conversation: the outbox answers its newest message.
    ...(conversationId ? { email_thread_id: conversationId } : {}),
  });
  return { ...queued, from_address: conn.email_address };
}

/**
 * Step 1b of Request (tenant schema): SAVE the request, before any email is
 * queued. A request that cannot be saved must not have sent anything (DOC-07:
 * in TEST the save failed on a mailbox foreign key AFTER the email was queued).
 * The Message-ID and the sending address are filled in by `recordRequest`
 * once the outbox has them.
 */
async function saveRequest(c, { plan, input, actor }) {
  const requestedBy = await resolveActorId(c, actor.user_id);
  return repo.insertRequest(c, {
    entity_ref: plan.entityRef, party_kind: plan.kind, party_id: plan.partyId,
    document_type_ids: plan.types.map((t) => t.document_type_id),
    email_connection_id: input.connection_id, from_address: null,
    to_addresses: input.to, cc_addresses: input.cc || [], subject: plan.email.subject, language: plan.language,
    note: input.intro || null, message_ids: [], client_request_ids: [], requested_by: requestedBy,
    other_documents: plan.others || [], due_on: input.due_on || null,
  });
}

/**
 * Step 3 of Request (tenant schema), once the email is queued: open the
 * portal requests, record what the email went out as, and say so. One
 * transaction, so a failure leaves the saved row as it was for the caller to
 * take back.
 */
async function recordRequest(c, { plan, requestId, input, queued, actor }) {
  return atomically(c, async () => {
    let clientRequestIds = [];
    if (plan.kind === "client") {
      // The portal half, for a client who prefers to upload there. A type
      // already open in the portal is not asked twice (that endpoint refuses it).
      const open = await portalRepo().openRequestTypes(c, plan.partyId);
      const items = [
        ...plan.types.filter((t) => !open.has(t.document_type_id)).map((t) => ({ document_type_id: t.document_type_id })),
        ...(plan.others || []).map((other) => ({ other })),
      ];
      if (items.length) {
        const rows = await portalService().requestDocuments(c, { clientId: plan.partyId, items, dueOn: input.due_on || null, actor });
        clientRequestIds = rows.map((r) => r.client_request_id);
        // This email is how they hear of it, not a second one from the portal.
        await portalNotify().emailedRequests(c, { clientId: plan.partyId, requestIds: clientRequestIds, emails: [...input.to, ...(input.cc || [])] });
      }
    }
    await repo.recordFirstSend(c, requestId, {
      fromAddress: queued.from_address, messageId: queued.message_id_header || null, clientRequestIds,
    });
    await audit(c, {
      actorUserId: actor.user_id || null, action: events.DOCS_REQUESTED, moduleKey: events.MODULE, entityRef: plan.entityRef,
      after: { request_id: requestId, documents: [...plan.types.map((t) => t.name), ...(plan.others || [])], to: input.to, from: queued.from_address },
    });
    await emitEvent(c, {
      eventTypeKey: events.DOCS_REQUESTED, moduleKey: events.MODULE, entityRef: plan.entityRef, actorUserId: actor.user_id || null,
      payload: { request_id: requestId, documents: plan.types.length + (plan.others || []).length },
    });
    return { request_id: requestId, release_at: queued.release_at, undo_seconds: queued.undo_seconds, test_mode: !!queued.test_mode, portal_requests: clientRequestIds.length };
  });
}

/**
 * Take back an email that was queued for a step whose record could not be
 * written. It is still in its undo window (the outbox holds every send for
 * it), so cancelling means it never leaves, and the person can simply try
 * again rather than the client receiving two.
 */
async function unqueue(db, actor, queued) {
  if (!queued || !queued.email_send_queue_id) return;
  await db.identityDb((c) => outbox().cancel(c, actor, queued.email_send_queue_id)).catch((err) =>
    logger.warn({ err: err && err.message, email_send_queue_id: queued.email_send_queue_id }, "[compliance] queued email could not be taken back"));
}

/**
 * Request on a card. `db` is `{ tenantDb, identityDb }` from the request, so
 * each step runs on its own schema (see the header). The ORDER is the point:
 * save, then queue, then record. Nothing is queued for a request that could
 * not be saved, and a request whose email could not be queued is taken back.
 */
async function request(db, { kind, partyId, input: asked, actor, env, slug }) {
  // In a conversation the subject is the conversation's: another one would start
  // a new one. Asked first, so a conversation that is not theirs saves nothing.
  const into = asked.conversation_id
    ? await db.identityDb((c) => conversations().open(c, { actor, conversationId: asked.conversation_id, connectionId: asked.connection_id }))
    : null;
  const input = into ? { ...asked, subject: into.subject, bcc: [] } : asked;
  const plan = await db.tenantDb(async (c) => {
    const p = await prepareRequest(c, { kind, partyId, input });
    const saved = await saveRequest(c, { plan: p, input, actor });
    return { ...p, requestId: saved.request_id };
  });
  const takeBack = () => db.tenantDb((c) => repo.deleteUnsentRequest(c, plan.requestId)).catch((err) =>
    logger.warn({ err: err && err.message, request_id: plan.requestId }, "[compliance] unsent request could not be removed"));

  let queued;
  try {
    queued = await db.identityDb((c) => queueEmail(c, actor, {
      connectionId: input.connection_id, to: input.to, cc: input.cc, bcc: input.bcc, conversationId: input.conversation_id, email: plan.email, env, slug, sendPoint: "compliance.request",
    }));
  } catch (err) {
    await takeBack();
    throw err;
  }
  try {
    return await db.tenantDb((c) => recordRequest(c, { plan, requestId: plan.requestId, input, queued, actor }));
  } catch (err) {
    await unqueue(db, actor, queued);
    await takeBack();
    throw err;
  }
}

/**
 * Once a day for a request, whoever presses (MAI-41, 31/12/2026): counted from
 * the last email that left about it, the request itself included.
 */
const CHASE_EVERY_HOURS = 24;

/** The moment a request may be chased again, or null when it may be now. */
function nextChaseAt(last, now = new Date()) {
  if (!last) return null;
  const at = new Date(new Date(last).getTime() + CHASE_EVERY_HOURS * 3600000);
  return at > now ? at : null;
}

/** 409, with the day it can be done again. */
async function chasedRecently(c, last) {
  const timeZone = await timezoneOf(c);
  const moment = (at) => new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(at)).replace(",", "");
  return new AppError(
    "CHASED_RECENTLY",
    `They were last written to about this on ${moment(last)}. You can chase them again from ${moment(nextChaseAt(last))}.`,
    409,
  );
}

/** A request that can be chased, what is still outstanding on it, and whether it can be answered in the portal. */
async function toChase(c, requestId) {
  const req = await repo.requestById(c, requestId);
  if (!req || req.status === "CLOSED") throw new AppError("NOT_FOUND", "That request is closed", 404);
  if (nextChaseAt(req.last_sent_at)) throw await chasedRecently(c, req.last_sent_at);
  const { names } = await outstanding(c, req);
  if (!names.length) throw new AppError("NOTHING_OUTSTANDING", "Everything this request asked for is on file", 409);
  return { req, names, portal: req.party_kind === "client" && (await repo.clientHasPortalUsers(c, req.party_id)) };
}

/**
 * What the Chase Again window opens with (MAI-40): the request's own people,
 * mailbox and conversation, and the words, ready to send. A mailbox this person
 * may not send from is not proposed: they write from their own.
 */
async function chaseOptions(db, { requestId, actor }) {
  const { req, names, portal, contacts } = await db.tenantDb(async (c) => {
    const found = await toChase(c, requestId);
    const party = await loadParty(c, found.req.party_kind, found.req.party_id);
    return { ...found, contacts: await contactsOf(c, found.req.party_kind, party) };
  });
  const { boxes, conversation } = await db.identityDb(async (c) => {
    const thread = await repo.sentThread(c, req.message_ids);
    return {
      boxes: await senderMailboxes(c, actor),
      conversation: thread ? await conversations().one(c, { actor, conversationId: thread.email_thread_id }) : null,
    };
  });
  const own = [boxes.find((m) => m.email_connection_id === req.email_connection_id), boxes.find((m) => m.is_default), boxes[0]].find(Boolean);
  return {
    request_id: requestId, party: { kind: req.party_kind, party_id: req.party_id },
    to: req.to_addresses || [], cc: req.cc_addresses || [], contacts,
    mailboxes: boxes, mailbox: own ? own.email_connection_id : null, conversation,
    subject: mail.reSubject(req.subject), message: mail.defaultChase({ language: req.language, documents: names, portal }),
  };
}

/**
 * Chase again for what is still outstanding: in the same conversation and to the
 * same people, or as the window says.
 *
 * Nothing is written before the queue here (the request already exists), so
 * the order is check, queue, record; a record that fails takes the queued
 * chase back, so a retry does not send the client two.
 */
async function chase(db, { requestId, input = {}, actor, env, slug }) {
  // Asked first, as for a request: a conversation that is not theirs sends nothing.
  const into = input.conversation_id
    ? await db.identityDb((c) => conversations().open(c, { actor, conversationId: input.conversation_id, connectionId: input.connection_id }))
    : null;
  const plan = await db.tenantDb(async (c) => {
    const { req, names, portal } = await toChase(c, requestId);
    const connectionId = (into && into.connectionId) || input.connection_id || req.email_connection_id;
    if (!connectionId) throw new AppError("NO_MAILBOX", "The mailbox this request was sent from is no longer connected", 409);
    const email = mail.chaseEmail({ subject: req.subject, documents: names, language: req.language, message: input.message, portal });
    const subject = into ? into.subject : input.subject;
    return {
      req, connectionId, email: subject ? { ...email, subject } : email,
      // From its own mailbox and under its own subject it answers the request.
      reply: !into && !input.subject && connectionId === req.email_connection_id ? { messageIds: req.message_ids } : null,
    };
  });
  const queued = await db.identityDb((c) => queueEmail(c, actor, {
    connectionId: plan.connectionId, to: input.to || plan.req.to_addresses, cc: input.cc || plan.req.cc_addresses, bcc: into ? [] : input.bcc,
    email: plan.email, env, slug, reply: plan.reply, conversationId: input.conversation_id, sendPoint: "compliance.chase",
  }));
  try {
    return await db.tenantDb((c) => atomically(c, async () => {
      const first = await repo.addSent(c, requestId, { messageId: queued.message_id_header || null, chase: true, after: plan.req.chase_count });
      if (!first) throw await chasedRecently(c, new Date());
      await audit(c, { actorUserId: actor.user_id || null, action: "compliance.documents_chased", moduleKey: events.MODULE, entityRef: plan.req.entity_ref, after: { request_id: requestId } });
      return { request_id: requestId, release_at: queued.release_at, undo_seconds: queued.undo_seconds, test_mode: !!queued.test_mode };
    }));
  } catch (err) {
    await unqueue(db, actor, queued);
    throw err;
  }
}

/**
 * Approve a file that came back: it is filed as the party's VERIFIED document
 * of the type picked (the suggestion, or what the person changed it to), the
 * vault copy is verified, a portal request for the same document is closed,
 * and the party's flags are recomputed in the same request.
 */
async function approve(c, { receivedId, input, actor }) {
  const got = await repo.receivedById(c, receivedId);
  if (!got) throw new AppError("NOT_FOUND", "That file was not found", 404);
  if (got.status !== "PENDING") throw new AppError("ALREADY_DECIDED", "This file has already been dealt with", 409);
  const [type] = await repo.documentTypesByIds(c, [input.document_type_id]);
  if (!type || !appliesTo(type, got.party_kind)) throw new AppError("BAD_DOC_TYPE", `Pick a ${got.party_kind} document type from the list`, 422);
  const missing = clientPortal.missingAcceptFields(type, input.document);
  if (missing.length) {
    throw new AppError(
      "ACCEPT_FIELDS_REQUIRED",
      `${type.name} is filed with its ${missing.map((k) => (k === "expires_on" ? "expiry date" : "issuing authority")).join(" and ")}`,
      422,
      Object.fromEntries(missing.map((k) => [`document.${k}`, ["Required for this document type"]])),
    );
  }
  const reviewer = await resolveActorId(c, actor.user_id);
  return atomically(c, async () => {
    const filed = await nested().fileVerifiedDocument(c, {
      kind: got.party_kind, parentId: got.party_id, documentTypeId: type.document_type_id, vaultId: got.vault_id,
      fields: clientPortal.acceptFieldsFor(type).asks ? input.document || {} : {},
      actor: { ...actor, user_id: reviewer },
    });
    await repo.verifyVault(c, { vaultId: got.vault_id, partyKind: got.party_kind, partyId: got.party_id, verifiedBy: reviewer });
    await repo.decideReceived(c, receivedId, { status: "APPROVED", documentTypeId: type.document_type_id, filedDocumentId: filed.document_id, decidedBy: reviewer });
    await decisions.settle(c, `compliance_received:${receivedId}`, { approved: true, actor, notifyRequester: false });
    if (got.party_kind === "client") await repo.closePortalRequestsFor(c, { clientId: got.party_id, documentTypeId: type.document_type_id, reviewedBy: reviewer, clientRequestIds: got.client_request_ids || [] });
    await partyCompliance().sync(c, { kind: got.party_kind, partyId: got.party_id });
    await closeIfDone(c, got.request_id);
    await audit(c, {
      actorUserId: actor.user_id || null, action: events.DOC_APPROVED, moduleKey: events.MODULE, entityRef: got.entity_ref,
      after: { received_id: receivedId, document_type_id: type.document_type_id, document_id: filed.document_id, file: got.filename },
    });
    return { received_id: receivedId, document_id: filed.document_id, document_name: type.name };
  });
}

/** Send a file back, with the reason, as a reply in the same conversation. */
async function sendBack(db, { receivedId, input, actor, env, slug }) {
  const plan = await db.tenantDb(async (c) => {
    const got = await repo.receivedById(c, receivedId);
    if (!got) throw new AppError("NOT_FOUND", "That file was not found", 404);
    if (got.status !== "PENDING") throw new AppError("ALREADY_DECIDED", "This file has already been dealt with", 409);
    const req = await repo.requestById(c, got.request_id);
    if (!req.email_connection_id) throw new AppError("NO_MAILBOX", "The mailbox this request was sent from is no longer connected", 409);
    return { got, req, email: mail.sendBackEmail({ subject: req.subject, filename: got.filename || "the file", reason: input.reason, language: req.language }) };
  });
  // To the person who sent the file, and whoever the request went to.
  const to = [...new Set([plan.got.from_address, ...(plan.req.to_addresses || [])].filter(Boolean).map((a) => String(a).toLowerCase()))];
  const queued = await db.identityDb((c) => queueEmail(c, actor, {
    connectionId: plan.req.email_connection_id, to, cc: plan.req.cc_addresses, email: plan.email, env, slug,
    reply: { messageIds: plan.req.message_ids }, sendPoint: "compliance.send_back",
  }));
  try {
    return await db.tenantDb((c) => atomically(c, async () => {
      const decidedBy = await resolveActorId(c, actor.user_id);
      await repo.decideReceived(c, receivedId, { status: "SENT_BACK", note: input.reason, decidedBy });
      await decisions.settle(c, `compliance_received:${receivedId}`, { approved: false, actor, note: input.reason, notifyRequester: false });
      if (queued.message_id_header) await repo.addSent(c, plan.req.request_id, { messageId: queued.message_id_header });
      await audit(c, {
        actorUserId: actor.user_id || null, action: events.DOC_SENT_BACK, moduleKey: events.MODULE, entityRef: plan.got.entity_ref,
        after: { received_id: receivedId, file: plan.got.filename, reason: input.reason },
      });
      return { received_id: receivedId, release_at: queued.release_at, undo_seconds: queued.undo_seconds, test_mode: !!queued.test_mode };
    }));
  } catch (err) {
    // Still PENDING on the card: the reason must not reach the sender twice.
    await unqueue(db, actor, queued);
    throw err;
  }
}

module.exports = {
  options, addressesOf, outstanding, senderMailboxes, prepareRequest, saveRequest, recordRequest, request,
  chaseOptions, chase, nextChaseAt, approve, sendBack, closeIfDone,
};
