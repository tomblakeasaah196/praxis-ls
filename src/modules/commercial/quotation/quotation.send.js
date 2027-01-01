/**
 * Send, share, revise and expire a quotation
 * (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.4 "Send", "The link", "Revise").
 *
 * ── SEND ───────────────────────────────────────────────────────────────────
 *
 * To (the company's contact by default), Cc, Subject, Message and the PDF
 * attached (one document since 17/12/2026: no Full Proposal). The first send
 * needs the draft's approval (the Quotation chain, CEO first); sending it
 * again does not. In ONE transaction: the quotation is
 * issued (numbered, captured, the request moved to Quoted, the profile pinned,
 * the version it revises withdrawn), a share link is minted that opens until
 * the offer's last valid day, and the next step "Follow up quotation" is set
 * three working days out. Then, once that has committed, the mail leaves
 * through the mail engine on the `quotation.sent` send point.
 *
 * The mail goes AFTER the commit on purpose: a mail that left for a quotation
 * that then rolled back would hand a client a link to nothing. If the mail
 * fails, the quotation stays sent with its link open, the failure is audited
 * and the caller is told in so many words (QUOTATION_MAIL_FAILED); sending
 * again resends it under a fresh link, which retires the one that never
 * arrived. In the TEST environment the engine withholds the mail and the
 * answer says `delivered: false`, never that it was delivered.
 *
 * ── WHO MAY ACCEPT IT (SIG-23) ──────────────────────────────────────────────
 *
 * Only somebody the client told us may sign. When nobody is listed for its
 * quotations, the window asks for one before it leaves, and `signatory` is them;
 * without one it is refused and the quotation stays as it was. A quotation sent
 * before the rule is accepted as it was, until it is sent again.
 *
 * ── FROM WHICH ADDRESS, IN WHICH CONVERSATION (MAIL-1, MAIL-2) ──────────────
 *
 * The sender chooses the mailbox it leaves from; the window opens on the
 * company's sales mailbox when they may send from it. It may answer a
 * conversation of that mailbox: then it is a reply, under that conversation's
 * subject (mail/record-conversations.js). With no mailbox chosen it leaves from
 * the company's outgoing address, as before.
 *
 * ── THE LINK ───────────────────────────────────────────────────────────────
 *
 * 32 random bytes, shown once (in the mail, or to staff on Copy Link) and
 * stored only as a sha256. Minting a new one replaces the old, revoking it.
 *
 * ── REVISE ─────────────────────────────────────────────────────────────────
 *
 * A sent, declined or expired quotation is copied into version + 1 as a
 * DRAFT, lines and sections intact, `supersedes_id` naming it. Sending the
 * new version withdraws the old one (quotation.service `issue`). One open
 * revision at a time.
 */
"use strict";

const crypto = require("crypto");
const repo = require("./quotation.repo");
const rules = require("./quotation.rules");
const events = require("./quotation.events");
const quotationSections = require("./quotation.sections");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { fixRate } = require("../../../shared/finance/quotation-in-francs");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { numberedSubject } = require("@praxis/shared").paperSubjects;
const { companyToday } = require("../../../services/documents/numbering.service");

// Read when used: mail reaches back into the modules that send.
const conversations = () => require("../../mail/mail/record-conversations");
const signatories = require("../../master/party_signatory/party_signatory.service");

const words = () => require("./quotation.mail");
const ref = (id) => "quotation:" + id;
const service = () => require("./quotation.service");
const tokenHash = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const mintToken = () => crypto.randomBytes(32).toString("base64url");

/** Where the public page lives: the tenant's public site, else the host the request came in on. */
async function linkBase(client, origin) {
  // The careers module already resolves the tenant's public site base the way
  // every outsider link must (registry first, then the request's host under
  // /public): one rule for every link a stranger is mailed.
  return require("../../hr/careers/careers.link").careersBase(client, { origin });
}
const linkUrl = (base, token) => (base ? `${base}/q/${encodeURIComponent(token)}` : `/q/${encodeURIComponent(token)}`);


/** Mint (or replace) the link. Inside the caller's transaction. */
async function mint(client, q, { expiresOn = null } = {}) {
  const token = mintToken();
  const until = expiresOn && (!q.valid_until || expiresOn <= rules.isoDay(q.valid_until)) ? expiresOn : q.valid_until;
  const row = await repo.update(client, q.quotation_id, {
    share_token_hash: tokenHash(token),
    share_expires_at: rules.shareExpiry(until),
    share_revoked_at: null,
  });
  return { token, row };
}

/**
 * The next step after a send (§3.4): "Follow up quotation" in three working
 * days, on the company row, for its owner. Only where the row is open and the
 * caller did not turn it off; a refusal from the lead service never fails the
 * send (the quotation went out, the reminder is a courtesy).
 */
async function followUp(client, q, actor) {
  const leadId = q.lead_id || (q.client_id ? await repo.leadOfClient(client, q.client_id) : null);
  if (!leadId) return null;
  const lead = await repo.leadHead(client, leadId);
  if (!lead || lead.status !== "OPEN") return null;
  await client.query("SAVEPOINT quotation_follow_up");
  try {
    await require("../../sales/lead/lead.service").setNextStep(client, {
      id: leadId,
      step: { action: "Follow up quotation", due_at: rules.workingDaysFrom(new Date(), 3).toISOString(), assigned_to: lead.owner_user_id || actor.user_id || null },
      actor,
    });
    await client.query("RELEASE SAVEPOINT quotation_follow_up");
    return leadId;
  } catch (err) {
    await client.query("ROLLBACK TO SAVEPOINT quotation_follow_up");
    if (err instanceof AppError && err.status < 500) return null;
    throw err;
  }
}

/**
 * The covering mail (E2E-47): a formal greeting, what the quotation is for,
 * its total, until when it holds, and the button that opens it. One language,
 * the document's.
 */
async function coveringMail(client, q, { message, url, language, attached }) {
  const [company, asked] = await Promise.all([
    words().companyName(client, q.entity_id),
    words().requested(client, q.quote_request_id, language),
  ]);
  return words().dressed(client, words().covering({
    ...asked, message, url, language, attached,
    number: q.doc_number, title: q.title, currency: q.currency, validUntil: q.valid_until,
    total: q.total_ttc, vat: Number(q.total_ttc || 0) - Number(q.total_ht || 0),
  }), { company });
}

/** The subject names the quotation: its number joins it when not already there (E2E-25, LAN-04). */
const subjectWithNumber = (subject, number) => numberedSubject(subject, number, Object.values(words().TITLES.QUOTATION));

/** Who a conversation about this quotation would be with: the company, its people and its file. */
async function about(client, id) {
  const q = await repo.get(client, id);
  if (!q) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  const who = await require("../../vault/signature_request/signature_request.candidates").counterpartyFor(client, { docType: "QUOTATION", entityRef: ref(id) });
  const contacts = ((who && who.signatories) || []).map((c) => ({ name: c.full_name, email: c.email }));
  return {
    q, contacts,
    refs: [q.client_id && `client:${q.client_id}`, q.lead_id && `lead:${q.lead_id}`, q.dossier_id && `dossier:${q.dossier_id}`].filter(Boolean),
    addresses: contacts.map((c) => c.email),
  };
}

/** What the Send window opens on: the From list, the company's people, the message, and the conversation about this very file. */
async function defaults(client, { id, actor = {}, mail = null }) {
  const { q, contacts, addresses } = await about(client, id);
  return {
    contacts,
    message: { EN: words().introduction("EN"), FR: words().introduction("FR") },
    signatories: await signatories.forSending(client, { docType: "QUOTATION", entityRef: ref(id) }),
    from: await require("../../mail/mail/send-from").choices(client, { mail, actor, sendPoint: "quotation.sent", entityId: q.entity_id || null, prefer: "SALES" }),
    conversation: mail ? {
      suggested: q.dossier_id ? await mail((m) => conversations().suggested(m, { actor, file: `dossier:${q.dossier_id}`, addresses })) : null,
    } : null,
  };
}

/** The conversations of a mailbox it can be sent in: the company's latest, or what a search finds. */
async function conversationsOf(client, { id, q = null, mailbox = null, actor = {}, mail = null }) {
  const { refs, addresses } = await about(client, id);
  if (!mail) return [];
  return mail((m) => conversations().find(m, { actor, q, connectionId: mailbox, refs, addresses }));
}

/**
 * Why a quotation may not leave as a plain email from its document's page, or
 * null. A draft is sent from its own page: that send needs its approval, numbers
 * it and mints the client's link.
 */
async function refusal(client, id) {
  const q = await repo.get(client, id);
  if (!q) return new AppError("NOT_FOUND", "Quotation not found", 404);
  if (q.status === "DRAFT") {
    return new AppError("QUOTATION_NOT_ISSUED", "This quotation is a draft. Send it from its own page, where it gets its number.", 422, { status: q.status });
  }
  return null;
}

/**
 * Send. `input` is the shared `quotation.send` shape. `origin` is the request's
 * host (the link falls back to it); `env` decides the watermark and whether
 * the mail engine withholds the message. `mail` is the way to the sender's
 * mailboxes, null when they may not write from one; `slug` goes with it.
 */
async function send(client, { id, input, actor = {}, origin = null, env = "live", mail = null, slug = null }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  if (!["DRAFT", "SENT"].includes(before.status)) {
    throw new AppError("BAD_STATE", `A ${before.status} quotation cannot be sent`, 422, { status: before.status });
  }
  if (before.superseded_at) throw new AppError("QUOTATION_SUPERSEDED", "A newer version of this quotation has been sent", 409);
  // One document (owner, 17/12/2026): what the client receives is the
  // quotation itself, never a Full Proposal. `output` is kept on the row only.
  const output = "EXTRACT";
  const language = rules.pickLanguage(before, input.language);
  const firstSend = before.status === "DRAFT";
  if (firstSend) rules.assertApprovedToSend(before);
  // Asked before the quotation is numbered: a mailbox or a conversation that is
  // no longer theirs leaves the quotation as it was.
  let into = null;
  if (input.conversation_id || input.from_connection_id) {
    if (!mail) throw new AppError("FORBIDDEN", "You cannot send from this company's mailboxes. Send a new email instead.", 403);
    into = await mail((m) => conversations().open(m, { actor, conversationId: input.conversation_id || null, connectionId: input.from_connection_id || null }));
  }
  const bcc = input.bcc && input.bcc.length ? input.bcc : null;

  const { token, row } = await atomically(client, async () => {
    if (!firstSend && before.valid_until && rules.isoDay(before.valid_until) < (await companyToday(client, before.entity_id))) {
      throw new AppError("QUOTATION_EXPIRED", "This quotation is past its validity. Revise it to send a new offer.", 409);
    }
    // Our signature covers who it is for, its dates and its rate: signed, it goes out again as it is.
    const asItIs = firstSend || Boolean((await service().signature.read(client, id)).ours);
    const listed = await signatories.ensure(client, { docType: "QUOTATION", entityRef: ref(id), named: input.signatory || null, actor });
    let q = firstSend ? await service().issue(client, { before, entityId: input.entity_id || null, actor }) : before;
    // The subject names the quotation (E2E-25): a draft has no number until
    // this send gives it one, so the number joins the subject here.
    // An answer keeps the conversation's: another subject starts a new one.
    const subject = into && into.thread ? into.subject : subjectWithNumber(input.subject, q.doc_number);
    q = await repo.update(client, id, {
      default_output: output,
      sent_to: input.to,
      sent_cc: input.cc && input.cc.length ? input.cc : null,
      sent_subject: subject,
      requires_signatory: Boolean(listed),
      // Sent again, it goes out as the records read today (`issue` did it the first time).
      ...(firstSend ? {} : { sent_at: new Date(), sent_by: await resolveActorId(client, actor.user_id) }),
      ...(asItIs ? {} : {
        valid_until: rules.lapsesOn(q.valid_until, new Date(await companyToday(client, q.entity_id))),
        ...(await require("./quotation.document").asSent(client, q)), ...(await fixRate(client, q)),
      }),
    });
    const minted = await mint(client, q);
    if (firstSend) {
      await emitEvent(client, {
        eventTypeKey: events.SENT, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
        payload: { client_id: q.client_id || null, lead_id: q.lead_id || null, doc_number: q.doc_number || null, total_ttc: Number(q.total_ttc) || 0, currency: q.currency, output },
      });
    }
    if (input.follow_up !== false) await followUp(client, minted.row, actor);
    await audit(client, {
      actorUserId: actor.user_id || null, action: firstSend ? events.SENT : events.MAILED, moduleKey: events.MODULE, entityRef: ref(id),
      after: { to: input.to, cc: input.cc || [], ...(bcc ? { bcc } : {}), ...(into ? { from: into.mailbox } : {}), ...(into && into.thread ? { conversation_id: input.conversation_id } : {}), subject, output, language, share_expires_at: minted.row.share_expires_at },
    });
    return minted;
  });

  // The mail, after the commit (see the header).
  const document = require("./quotation.document");
  const emailSvc = require("../../../services/email.service");
  const url = linkUrl(await linkBase(client, origin), token);
  let attachment = null;
  try {
    const signed = await document.signedFile(client, { id, origin, env });
    const buffer = signed
      ? signed.buffer
      : await require("../../../services/pdf-cache").renderCached((await document.render(client, { id, output, language, origin, env })).html);
    if (buffer && buffer.length) {
      attachment = { filename: `${row.doc_number || "quotation"}-${language.toLowerCase()}.pdf`, content: buffer, contentType: "application/pdf" };
    }
  } catch (err) {
    // The PDF needs headless Chrome, routinely absent on a fresh deploy
    // (doc/PDF_RENDERING_SETUP.md). The mail still carries the link, which
    // opens the same document; losing the attachment beats not sending.
    logger.warn({ err: err && err.message, quotationId: id }, "[quotation] PDF not attached to the send");
  }
  let info;
  try {
    const body = await coveringMail(client, row, { message: input.message, url, language, attached: Boolean(attachment) });
    const subject = row.sent_subject || input.subject;
    info = into ? await mail((m) => conversations().send(m, {
      actor, into, env, slug, sendPoint: "quotation.sent", signed: true,
      message: { to: input.to, cc: input.cc || [], bcc, subject, html: body.html, text: body.text, files: attachment ? [attachment] : [] },
      entityRef: row.client_id ? `client:${row.client_id}` : row.lead_id ? `lead:${row.lead_id}` : null,
    })) : await emailSvc.send(client, {
      to: input.to,
      cc: input.cc && input.cc.length ? input.cc : null,
      bcc,
      subject,
      html: body.html,
      text: body.text,
      attachments: attachment ? [attachment] : null,
      purpose: "DOCUMENTS",
      moduleKey: events.MODULE,
      entityRef: ref(id),
      // §3.5 send points: a tenant who routes quotations from its sales address
      // is obeyed, per corporate entity where one is bound.
      sendPoint: "quotation.sent", entityId: row.entity_id || null,
      actorUserId: actor.user_id || null,
      language: language.toLowerCase(),
    });
  } catch (err) {
    await audit(client, { actorUserId: actor.user_id || null, action: events.MAIL_FAILED, moduleKey: events.MODULE, entityRef: ref(id), after: { to: input.to, error: err && err.message } });
    // A mailbox says why in words of its own ("has reached its daily send limit").
    const plain = into && err instanceof AppError && err.status < 500 ? err.message : null;
    throw new AppError(
      "QUOTATION_MAIL_FAILED",
      plain || "The quotation is sent and its link is open, but the email could not be delivered. Send it again.",
      502,
      { quotation_id: id, status: "SENT", reason: err && err.message ? String(err.message).slice(0, 300) : null },
    );
  }
  const suppressed = Boolean(info && info.suppressed);
  // TEST sends no email and hands out no client link (E2E-28): the answer says
  // so in plain words rather than quoting the engine's reason.
  const isTest = env !== "live";
  return {
    quotation: await service().get(client, id),
    link: isTest ? null : { url, expires_at: row.share_expires_at },
    mail: {
      delivered: !suppressed, suppressed,
      reason: suppressed ? (isTest ? "TEST does not send emails or client links." : info.reason || null) : null,
      attached: Boolean(attachment), to: input.to, cc: input.cc || [],
      from: into ? into.mailbox || null : null,
      conversation: into && into.thread ? { subject: into.subject } : null,
    },
  };
}

/** Copy Link: a fresh link on a sent quotation, shown once. */
async function share(client, { id, expiresOn = null, actor = {}, origin = null }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  if (before.status !== "SENT") throw new AppError("NOT_SENT", "Only a sent quotation can be shared", 422, { status: before.status });
  if (before.superseded_at) throw new AppError("QUOTATION_SUPERSEDED", "A newer version of this quotation has been sent", 409);
  const { token, row } = await atomically(client, async () => {
    const minted = await mint(client, before, { expiresOn });
    await audit(client, { actorUserId: actor.user_id || null, action: events.SHARED, moduleKey: events.MODULE, entityRef: ref(id), after: { share_expires_at: minted.row.share_expires_at } });
    return minted;
  });
  return { url: linkUrl(await linkBase(client, origin), token), path: `/q/${encodeURIComponent(token)}`, expires_at: row.share_expires_at };
}

async function revokeShare(client, { id, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  return atomically(client, async () => {
    const row = await repo.update(client, id, { share_revoked_at: new Date() });
    await emitEvent(client, { eventTypeKey: events.SHARE_REVOKED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.SHARE_REVOKED, moduleKey: events.MODULE, entityRef: ref(id), after: { share_revoked_at: row.share_revoked_at } });
    return service().strip(row);
  });
}

const REVISABLE = ["SENT", "REJECTED", "EXPIRED"];

/** Revise: version + 1 as a DRAFT, lines and sections intact. */
async function revise(client, { id, actor = {} }) {
  const before = await repo.get(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Quotation not found", 404);
  if (!REVISABLE.includes(before.status)) {
    throw new AppError("BAD_STATE", "Only a sent, declined or expired quotation can be revised", 422, { status: before.status });
  }
  const open = await repo.openRevisionOf(client, id);
  if (open) throw new AppError("REVISION_OPEN", "A revision of this quotation is already being drafted", 409, { quotation_id: open });
  const newId = await atomically(client, async () => {
    const version = (await repo.chainVersion(client, id)) + 1;
    const copy = await repo.insert(client, {
      entity_id: before.entity_id, client_id: before.client_id, lead_id: before.lead_id, dossier_id: before.dossier_id,
      costing_id: before.costing_id, currency: before.currency, quote_model: before.quote_model, margin_percent: before.margin_percent,
      valid_until: null, status: "DRAFT", quote_request_id: before.quote_request_id,
      family_order: before.family_order ? JSON.stringify(before.family_order) : null,
      created_from: "REVISION", own_cost_total: before.own_cost_total,
      own_costs: before.own_costs ? JSON.stringify(before.own_costs) : null,
      title: before.title, language: before.language, default_output: before.default_output, template_id: before.template_id,
      version, supersedes_id: id,
      // The worksheet travels; the approval does not: a revision is approved again.
      notes: before.notes || null, terms: before.terms || null, payment_terms_days: before.payment_terms_days ?? null,
      family_billing: JSON.stringify(before.family_billing || {}),
      family_prices: JSON.stringify(before.family_prices || {}),
      family_units: JSON.stringify(before.family_units || {}),
    });
    await service().writeLines(client, copy.quotation_id, await repo.listLines(client, id), { currency: before.currency });
    await quotationSections.write(client, copy.quotation_id, await quotationSections.read(client, id));
    await emitEvent(client, {
      eventTypeKey: events.REVISED, moduleKey: events.MODULE, entityRef: ref(copy.quotation_id), actorUserId: actor.user_id || null,
      payload: { supersedes_id: id, version, lead_id: before.lead_id || null, client_id: before.client_id || null },
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.REVISED, moduleKey: events.MODULE, entityRef: ref(copy.quotation_id), after: { supersedes_id: id, version } });
    return copy.quotation_id;
  });
  return service().get(client, newId);
}

/**
 * The nightly expiry: a SENT offer past its last valid day becomes EXPIRED.
 * The link already refuses to accept it from that day (rules.answerable); this
 * makes the register say so. Each in its own transaction, so one bad row does
 * not hold the rest.
 */
async function expireOverdue(client, { limit = 500 } = {}) {
  const ids = await repo.sentPastValidity(client, limit);
  let expired = 0;
  for (const id of ids) {
    const done = await atomically(client, async () => {
      const { rows } = await client.query(
        "UPDATE quotation SET status = 'EXPIRED' WHERE quotation_id = $1 AND status = 'SENT' AND valid_until < (SELECT company_today()) RETURNING quotation_id, client_id, lead_id, doc_number",
        [id],
      );
      if (!rows[0]) return false;
      await emitEvent(client, { eventTypeKey: events.EXPIRED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: null, payload: { client_id: rows[0].client_id, lead_id: rows[0].lead_id, doc_number: rows[0].doc_number } });
      await audit(client, { actorUserId: null, action: events.EXPIRED, moduleKey: events.MODULE, entityRef: ref(id), after: { reason: "past valid_until" } });
      return true;
    });
    if (done) expired += 1;
  }
  return { expired };
}

module.exports = { subjectWithNumber, refusal, defaults, conversations: conversationsOf, send, share, revokeShare, revise, expireOverdue, tokenHash, mintToken, linkUrl, linkBase, followUp, REVISABLE };
