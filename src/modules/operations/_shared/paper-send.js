/**
 * Send to Client, for the papers of an operations file: the transit order and
 * the delivery note (owner decision, 23/12/2026: "then approval chain, then
 * sending via email as we do with quotations").
 *
 * ── THE ORDER IT HAPPENS IN ─────────────────────────────────────────────────
 *
 *   1. One transaction. An approved draft is issued: numbered, its shipment
 *      facts frozen. When the client is asked to sign online, the signing
 *      request is made for them here too.
 *   2. The PDF is printed from the issued paper. No PDF, no email: the paper is
 *      the message.
 *   3. The email leaves, on the paper's own send point.
 *   4. One transaction. The paper records where it went, when, and by whom.
 *
 * The email goes after the first commit on purpose: one that left for a paper
 * that then rolled back would hand the client a number that does not exist.
 * When it fails, the paper stays issued, the failure is audited, a signing link
 * that reached nobody is withdrawn, and the sender is told in so many words.
 * Sending again sends the same paper, as it stands.
 *
 * TEST numbers, prints and records like LIVE and sends nothing; the answer says
 * `delivered: false`, never that it was delivered.
 *
 * ── WE SIGN FIRST ───────────────────────────────────────────────────────────
 *
 * A paper that gives `signature` does not leave before our own signature is on
 * it (owner decision, 26/12/2026): the client receives an order we already
 * stand behind. Its approval puts it there; one that could not be signed then
 * is signed on its page first. A company that does not sign in the app is not
 * held up, and neither is a paper the client has already signed.
 *
 * ── SIGNING ONLINE ──────────────────────────────────────────────────────────
 *
 * A transit order exists to come back signed, so its email can carry the button
 * that signs it. That is the signing chain the order's page starts (Vault,
 * signature requests), with one signatory: the client's contact it is sent to,
 * who must be on file, because the certificate prints where the address came
 * from. A chain somebody else is already part of is left alone. Only somebody
 * listed for this kind of paper signs it (SIG-23): when nobody is, the window
 * asks for one, and `signatory` is them.
 *
 * ── FROM WHICH ADDRESS, IN WHICH CONVERSATION ──────────────────────────────
 *
 * The sender chooses the mailbox it leaves from (MAIL-1); with none chosen it
 * leaves from the company's outgoing address, as it does for a sender who has
 * no mailbox. It may join a conversation of that mailbox already open with the
 * client (TRO-07): then it is a reply, under that conversation's subject.
 * Everything else is the same: the same words, the same PDF, the same button.
 * `mail` is the way to the mailbox, given only to a sender who may use it
 * (paper-request.js); see mail/record-conversations.js.
 *
 * ── FROM ITS DOCUMENT'S PAGE ─────────────────────────────────────────────
 *
 * The page that shows the PDF can email it too, as an ordinary message. It asks
 * `refusal` first: a cancelled paper is refused in the words used here, and a
 * draft is sent from its own page only, where sending gives it its number.
 *
 * ── ONE COPY ────────────────────────────────────────────────────────────────
 *
 * Both papers go out the same way, so the way is written once and each module
 * says what is its own.
 */
"use strict";

const { deliveryProof } = require("@praxis/shared");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const paperLanguage = require("../../../services/documents/paper-language");
const { mailBrand } = require("../../../services/mail-brand");
const { signUrl } = require("../../../services/signatures/sign-link");
const words = require("./paper-mail");
const { OPEN_REQUEST } = require("./paper-signature");

// Read when used: the document engine and the signing chain both reach back
// into the operations modules.
const template = () => require("../../documents/template/template.service");
const signing = () => require("../../vault/signature_request/signature_request.service");
const candidates = () => require("../../vault/signature_request/signature_request.candidates");
const languageFor = (client, asked) => require("../../vault/signature_request/signature_request.language").languageFor(client, asked);
const conversations = () => require("../../mail/mail/record-conversations");
const signatories = () => require("../../master/party_signatory/party_signatory.service");
const sendFrom = () => require("../../mail/mail/send-from");

const upper = (language) => (String(language || "").toLowerCase().startsWith("fr") ? "FR" : "EN");
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

async function externalSigningOn(client) {
  const { rows } = await client.query("SELECT state FROM feature_state WHERE feature_key = 'signatures.external'");
  return Boolean(rows[0] && rows[0].state === "on");
}

/**
 * @param {object} paper
 *   docType    "TRANSIT_ORDER"
 *   prefix     the entity_ref prefix, `transit_order`
 *   name       how a person says it, "transit order"
 *   events     the module's events: MODULE, SENT, MAIL_FAILED
 *   sendPoint  the send point it leaves from
 *   sendable   the states it may be sent in
 *   numberOf   (row) => its number, once it has one
 *   lock       (client, id) => the row, held until the transaction ends
 *   update     (client, id, fields) => the row
 *   issue      (client, { id, actor }) numbers an approved draft, or refuses
 *   read       (client, id) => the paper as its page reads it
 *   data       (client, id) => `{ data }`, what its document prints
 *   draft      what somebody is told who emails a draft from its document's page:
 *              a whole sentence, so that it has a whole one in French
 *   signature  paperSignature(), for a paper we sign before it leaves
 *   unsigned   what the sender is told when we have not: a whole sentence too
 */
function paperSend({ docType, prefix, name, events, sendPoint, sendable, numberOf, lock, update, issue, read, data, draft, signature = null, unsigned = null }) {
  const ref = (id) => `${prefix}:${id}`;
  const noun = name.charAt(0).toUpperCase() + name.slice(1);
  const notFound = () => new AppError("NOT_FOUND", `${noun} not found`, 404);
  const record = (client, { id, actor, action, after }) =>
    audit(client, { actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef: ref(id), after });

  const cancelled = (row) => new AppError("BAD_STATE", `A cancelled ${name} cannot be sent to the client.`, 422, { status: row.status });
  /** An issued paper our own signature is still missing from. */
  const unsignedByUs = async (client, row, id) =>
    (signature && row.status === "ISSUED" && (await signature.awaited(client, id)) ? new AppError("PAPER_NOT_SIGNED_BY_US", unsigned, 422, { status: row.status }) : null);

  /** Why this paper may not leave as a plain email, outside `send`, or null. */
  async function refusal(client, id) {
    const row = await read(client, id);
    if (!row) return notFound();
    if (!sendable.has(row.status)) return cancelled(row);
    if (row.status === "DRAFT") return new AppError("PAPER_NOT_ISSUED", draft, 422, { status: row.status });
    return unsignedByUs(client, row, id);
  }

  /** Is there something left for the client to sign? A note delivered without their signature still waits for it. */
  const toSign = (row) => words.awaitsSignature(docType, row.status, deliveryProof.proofOf(row));

  /** The client on the file and the people we hold there, the main contact first. */
  const people = (client, id) => candidates().counterpartyFor(client, { docType, entityRef: ref(id) });

  /** Who a conversation about this paper would be with: the client, its people and its file. */
  const about = (row, who) => ({
    refs: [who && who.party_id && `client:${who.party_id}`, row.dossier_id && `dossier:${row.dossier_id}`].filter(Boolean),
    addresses: ((who && who.signatories) || []).map((c) => c.email),
  });

  /** The conversations of a mailbox this paper can be sent in: the client's latest, or what a search finds. */
  async function conversationsOf(client, { id, q = null, mailbox = null, actor = {}, mail = null }) {
    const row = await read(client, id);
    if (!row) throw notFound();
    if (!mail) return [];
    const whose = about(row, await people(client, id));
    return mail((m) => conversations().find(m, { actor, q, connectionId: mailbox, ...whose }));
  }

  /**
   * Whether this email may ask for a signature, and what stands in the way when
   * not. `may` is the sender's own right to ask for one (MOD-64, create).
   */
  async function signingOffer(client, { id, row, may }) {
    if (!toSign(row)) return { available: false, reason: "SETTLED", open: [] };
    if (!(await externalSigningOn(client))) return { available: false, reason: "OFF", open: [] };
    if (!may) return { available: false, reason: "NOT_ALLOWED", open: [] };
    const open = (await signing().list(client, { entityRef: ref(id) })).filter((r) => OPEN_REQUEST.has(r.status));
    // Somebody has signed, or somebody else is in it: theirs to finish.
    if (open.some((r) => Number(r.signed_count) > 0 || Number(r.party_count) > 1)) return { available: false, reason: "UNDER_WAY", open };
    return { available: true, reason: null, open };
  }

  /** What the Send to Client dialog opens on. */
  async function defaults(client, { id, may = false, actor = {}, mail = null }) {
    const row = await read(client, id);
    if (!row) throw notFound();
    const who = await people(client, id);
    const contacts = ((who && who.signatories) || []).map((c) => ({
      name: c.full_name, email: c.email, role: c.party_role, language: c.language ? upper(c.language) : null,
    }));
    const to = row.sent_to || (contacts[0] && contacts[0].email) || "";
    const theirs = contacts.find((c) => same(c.email, to));
    const only = await paperLanguage.fixed(client, docType);
    // The person it goes to, the client, then English: never the company's own language for want of a choice.
    const language = (only && upper(only)) || (theirs && theirs.language) || upper(await languageFor(client, { docType, entityRef: ref(id) }));
    const { subjectStyle } = await mailBrand(client);
    const subject = (lang) => words.subjectFor({ docType, status: row.status, proof: deliveryProof.proofOf(row), number: numberOf(row), language: lang, style: subjectStyle });
    const opening = (lang) => words.openingFor({ docType, data: { ...row, proof: deliveryProof.proofOf(row) }, language: lang });
    const offer = await signingOffer(client, { id, row, may });
    return {
      to,
      cc: row.sent_cc || [],
      contacts,
      client_name: (who && who.party_name) || row.client_name || null,
      language,
      languages: only ? [language] : ["EN", "FR"],
      subject: { EN: subject("en"), FR: subject("fr") },
      // What the message box opens on, in each language (DEL-14).
      message: { EN: opening("en"), FR: opening("fr") },
      // Null once nothing is left to sign, so no screen offers it.
      sign_online: toSign(row) ? { available: offer.available, reason: offer.reason } : null,
      signatories: offer.available ? await signatories().forSending(client, { docType, entityRef: ref(id) }) : null,
      from: await sendFrom().choices(client, { mail, actor, sendPoint, entityId: row.entity_id || null }),
      // Null for a sender with no mailbox here: the window offers no conversation.
      conversation: mail ? {
        suggested: await mail((m) => conversations().suggested(m, {
          actor, file: row.dossier_id ? `dossier:${row.dossier_id}` : null, addresses: contacts.map((c) => c.email),
        })),
      } : null,
    };
  }

  /** The signing request behind the button in the email, for the contact it goes to. */
  async function askToSign(client, { id, row, input, language, origin, env, actor, may }) {
    const offer = await signingOffer(client, { id, row, may });
    if (!offer.available) {
      throw new AppError("PAPER_SIGNING_UNAVAILABLE", "The client cannot be asked to sign online right now. Close this window and open it again.", 422, { reason: offer.reason });
    }
    const who = await people(client, id);
    const contact = ((who && who.signatories) || []).find((c) => same(c.email, input.to));
    if (!contact) {
      throw new AppError("VALIDATION_ERROR", "Only a contact of the client can be asked to sign online.", 422, {
        to: ["Choose one of the client's contacts."],
      });
    }
    // Sent again: the first link was shown once and cannot be read back, so it
    // is replaced by the one in this email.
    for (const r of offer.open) await signing().voidRequest(client, { id: r.request_id, reason: "Replaced: the document was sent again.", actor });
    const made = await signing().create(client, {
      entityRef: ref(id), docType, message: input.message || null, actor, language, signatory: input.signatory || null, anyoneListed: true,
      parties: [{ party_kind: "COUNTERPARTY", source: contact.source, source_ref: contact.source_ref, full_name: contact.full_name, party_role: contact.party_role, email: contact.email, language }],
    });
    const { token } = await signing().dispatch(client, { id: made.request_id, actor, language });
    return { requestId: made.request_id, url: await signUrl(client, token, { origin, env }), until: made.expires_at };
  }

  /** Nobody received it: the link is withdrawn, so no request waits on a client who never got it. */
  async function withdrawLink(client, sign, actor) {
    if (!sign) return;
    try {
      await signing().voidRequest(client, { id: sign.requestId, reason: "The email could not be delivered.", actor });
    } catch (err) {
      logger.warn({ err: err && err.message, request_id: sign.requestId }, "[paper-send] an unsent signing link could not be withdrawn");
    }
  }

  /**
   * Send. `input` is the shared `filePaper.send`. `origin` is the host a client
   * reaches this company on; `env` decides the watermark; `may` is whether the
   * sender may ask for a signature; `mail` and `slug` are for a conversation.
   */
  async function send(client, { id, input, actor = {}, origin = null, env = "live", may = false, mail = null, slug = null }) {
    let language = (await paperLanguage.fixed(client, docType)) || (input.language ? input.language.toLowerCase() : null);
    // Asked before anything is made or replaced: a conversation that is no
    // longer theirs costs the client no signing link.
    let into = null;
    if (input.conversation_id || input.from_connection_id) {
      if (!mail) throw new AppError("FORBIDDEN", "You cannot send from this company's mailboxes. Send a new email instead.", 403);
      into = await mail((m) => conversations().open(m, { actor, conversationId: input.conversation_id || null, connectionId: input.from_connection_id || null }));
    }
    const { row, sign } = await atomically(client, async () => {
      let held = await lock(client, id);
      if (!held) throw notFound();
      if (!sendable.has(held.status)) throw cancelled(held);
      if (held.status === "DRAFT") {
        await issue(client, { id, actor });
        held = await lock(client, id);
      }
      const missing = await unsignedByUs(client, held, id);
      if (missing) throw missing;
      if (!language) language = await languageFor(client, { docType, entityRef: ref(id) });
      return {
        row: held,
        sign: input.sign_online ? await askToSign(client, { id, row: held, input, language, origin, env, actor, may }) : null,
      };
    });

    const failed = async (err, code, status, message) => {
      logger.error({ err, entity_ref: ref(id) }, "[paper-send] the document did not reach the client");
      await withdrawLink(client, sign, actor);
      await record(client, { id, actor, action: events.MAIL_FAILED, after: { to: input.to, error: err && err.message ? String(err.message).slice(0, 300) : null } });
      return new AppError(code, message, status, { status: row.status, number: numberOf(row), reason: err && err.message ? String(err.message).slice(0, 300) : null });
    };

    let attachment;
    try {
      const sheet = await template().documentSheet(client, { docType, recordId: id, origin, language, env });
      const content = await template().sheetPdf(sheet);
      if (!content || !content.length) throw new Error("the PDF came out empty");
      attachment = { filename: sheet.filename, content, contentType: "application/pdf" };
    } catch (err) {
      throw await failed(err, "PAPER_PDF_FAILED", 503, `The PDF of this ${name} could not be made, so nothing was emailed. Send it again in a moment.`);
    }

    const { data: printed } = await data(client, id);
    const subject = into && into.thread ? into.subject : words.numbered(input.subject, numberOf(row), docType);
    const cc = input.cc && input.cc.length ? input.cc : null;
    const bcc = input.bcc && input.bcc.length ? input.bcc : null;
    let info;
    try {
      const company = await require("../../commercial/quotation/quotation.mail").companyName(client, row.entity_id);
      const body = await words.dressed(client, words.covering({ docType, data: printed, language, message: input.message, sign }), { company });
      const who = into ? await people(client, id) : null;
      info = into ? await mail((m) => conversations().send(m, {
        actor, into, env, slug, sendPoint, signed: !into.thread, companyId: row.entity_id || null,
        message: { to: input.to, cc, bcc, subject, html: body.html, text: body.text, files: [attachment] },
        entityRef: who && who.party_id ? `client:${who.party_id}` : null,
      })) : await require("../../../services/email.service").send(client, {
        to: input.to, cc, bcc, subject, html: body.html, text: body.text, attachments: [attachment],
        purpose: "DOCUMENTS", moduleKey: events.MODULE, entityRef: ref(id),
        // A tenant who routes its operations papers from their own address is
        // obeyed, per corporate entity where one is bound.
        sendPoint, entityId: row.entity_id || null, actorUserId: actor.user_id || null, language,
      });
    } catch (err) {
      // A mailbox says why in words of its own ("has reached its daily send limit").
      const plain = into && err instanceof AppError && err.status < 500 ? err.message : null;
      throw await failed(err, "PAPER_MAIL_FAILED", 502, plain || `This ${name} is issued, but the email could not be delivered. Send it again.`);
    }

    await atomically(client, async () => {
      await update(client, id, {
        sent_to: input.to, sent_cc: cc, sent_subject: subject, sent_at: new Date(),
        // Identity is pinned to LIVE while this row may be TEST's (DATA 2.4).
        sent_by: await resolveActorId(client, actor.user_id),
      });
      await emitEvent(client, {
        eventTypeKey: events.SENT, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null,
        payload: { language, signature_request_id: sign ? sign.requestId : null },
      });
      await record(client, { id, actor, action: events.SENT, after: { to: input.to, cc: cc || [], ...(bcc ? { bcc } : {}), subject, language, sign_online: Boolean(sign), ...(into ? { from: into.mailbox } : {}), ...(into && into.thread ? { conversation_id: input.conversation_id } : {}) } });
    });

    // TEST sends no email and hands out no client link: said in plain words,
    // rather than quoting the mail engine's reason.
    const withheld = Boolean(info && info.suppressed);
    return {
      record: await read(client, id),
      mail: {
        delivered: !withheld, suppressed: withheld,
        reason: withheld ? "TEST does not send emails or client links." : null,
        to: input.to, cc: cc || [], signing: Boolean(sign), sign_before: sign ? sign.until : null,
        from: into ? into.mailbox || null : null,
        conversation: into && into.thread ? { subject, mailbox: into.mailbox || null } : null,
      },
    };
  }

  return { defaults, conversations: conversationsOf, refusal, send };
}

module.exports = { paperSend };
