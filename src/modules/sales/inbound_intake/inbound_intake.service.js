/**
 * Inbound intake (MOD-25) — the contact enquiry desk (F9,
 * doc/SALES_CRM_FEATURES.md), shown as General Enquiries.
 *
 * A message from the website's contact form arrives, gets classified, gets
 * answered, and either closes or becomes a lead. A partnership offer is an
 * enquiry of type PARTNERSHIP: the partnership register was removed in the
 * Sales lean revamp (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md, D10).
 *
 * FOUR THINGS THIS LAYER IS RESPONSIBLE FOR.
 *
 * 1. STATUS IS THE CORRESPONDENCE, AND NOTHING ELSE. Every status move goes
 *    through `transition`, which asserts the move against
 *    `rules.NEXT` — there is no path that writes `status` from a patch body.
 *    The old shape had triage write `TRIAGED` or `CLOSED` directly, which is
 *    both an unguarded free-text status write (Block A forbids porting those)
 *    and the overloaded column F9 exists to unpick.
 *
 * 2. TRIAGE DOES NOT TOUCH THE STATUS. Raising a lead from an enquiry is not an
 *    answer to the person who wrote in. Under the old shape it silently moved
 *    the row out of the unread pile, so an enquiry could be "handled" with
 *    nobody ever replying. Triage now writes `lead_id` and leaves the
 *    correspondence exactly where it was.
 *
 * 3. A REPLY IS SENT, AND THE ATTEMPT SURVIVES ITS OWN FAILURE. `respond` puts
 *    a PENDING row down and COMMITS it before calling the mail engine, then
 *    settles it to SENT or FAILED. So a reply that dies mid-send — process
 *    restart, SMTP timeout with no answer — leaves a visible "we tried" row
 *    instead of nothing, and the operator is not retrying blind. Only a SENT
 *    row moves the enquiry to RESPONDED, which is what makes the Responded tile
 *    mean something.
 *
 *    The dual-write hazard is real and is stated rather than hidden: the mail
 *    is out of our hands the moment nodemailer returns, so a crash between the
 *    send and the settle leaves a PENDING row against a delivered email. That
 *    is why PENDING is a visible state on the screen and not an internal one —
 *    the honest answer to "did this go out" is sometimes "we do not know", and
 *    `email_send_log` (written by email.service on every attempt) is where the
 *    operator settles it.
 *
 * 4. THE KPI TILES PARTITION. `list` folds the GROUP BY through `rules.kpiFrom`
 *    and asserts the tiles sum to TOTAL before the response leaves.
 */
"use strict";
const repo = require("./inbound_intake.repo");
const events = require("./inbound_intake.events");
const rules = require("./inbound_intake.rules");
// The lead is reached through its SERVICE since the lean revamp (PR 2): Raise
// Lead runs the duplicate check and lands on the company's one row
// (`findOrCreateForIntake`). That service joins this transaction through
// `atomically` rather than opening its own, which was the reason the repo was
// used before: a nested BEGIN/COMMIT that committed the outer transaction early.
const leads = require("../lead/lead.service");
const stepWords = require("../lead/lead.step-words");
const ownTitles = require("../../dashboard/workspace/own-titles");
const vault = require("../../vault/document_vault/document_vault.service");
// The website's sending mailbox (Settings › Website › Messages) also answers enquiries.
const websiteSettings = require("../public_intake/website-messages.settings");
const enquiryMail = require("../public_intake/enquiry-mail.service");
const emailService = require("../../../services/email.service");
const emailWindow = require("../../mail/mail/email-window");
const { typedHtml } = require("../../../services/mail-layout");
const { mapSmtpError, isSmtpError } = require("../../mail/mail/smtp-error.map");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { atomically } = require("../../../shared/db/tx");

const ref = (id) => "contact_enquiry:" + id;
const teamTasks = () => require("../../dashboard/workspace/team-task.service");

/** A message left on the website, as against one a colleague writes down here. */
const FROM_WEBSITE = new Set(["WEBSITE", "WEBSITE_MESSAGE"]);

/**
 * "Answer the message from X", for everybody who works on enquiries and the
 * first of them to take it (LED-09). Before the message is announced, so nobody
 * hears of it twice. Closed by the reply, by raising the lead, or by closing it.
 */
const askForAnswer = (client, row) => teamTasks().give(client, {
  kind: "ENQUIRY", entityType: "contact_enquiry", entityId: row.contact_enquiry_id,
  title: ownTitles.write("ENQUIRY", { party: row.name || row.company_name || row.email }),
  facts: {
    ref: ref(row.contact_enquiry_id), company: row.company_name || null, contact: row.name || null,
    phone: row.phone || null, email: row.email || null, number: row.public_ref || null,
    lines: row.subject ? [{ en: ["Subject", row.subject], fr: ["Objet", row.subject] }] : [],
    note: row.message || null,
  },
});
const messageHandled = (client, { id, how, actor }) =>
  teamTasks().closeFor(client, { kind: "ENQUIRY", entityType: "contact_enquiry", entityId: id, how, actor });

/** Rows a CSV export will stream before it tells the caller it truncated. */
const EXPORT_CAP = 10000;

/**
 * Replies go out under the SUPPORT identity, not NOTIFICATIONS.
 *
 * A human wrote this text to a member of the public who wrote to us first, so
 * it must come from an address that accepts a reply. NOTIFICATIONS resolves to
 * the no-reply sender, and answering a contact form from no-reply@ is how the
 * conversation ends.
 */
const MAIL_PURPOSE = "SUPPORT";

/* ─── intake ──────────────────────────────────────────────────────────────── */

async function submitEnquiry(client, { data, actor = {} }) {
  return atomically(client, async () => {
    const row = await repo.insertEnquiry(client, data);
    if (FROM_WEBSITE.has(row.source)) await askForAnswer(client, row);
    await emitEvent(client, {
      eventTypeKey: events.ENQUIRY_CREATED, moduleKey: events.MODULE,
      entityRef: ref(row.contact_enquiry_id), actorUserId: actor.user_id || null,
    });
    return row;
  });
}

/* ─── lifecycle ───────────────────────────────────────────────────────────── */

/**
 * The ONLY path that writes `status`. Guarded, audited, and it names the move
 * it made rather than logging a generic "updated".
 */
async function transition(client, { id, to, actor = {} }) {
  const before = await repo.getEnquiry(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Enquiry not found", 404);
  rules.assertTransition(before.status, to);
  const row = await repo.updEnquiry(client, id, { status: to });
  if (to === "CLOSED") await messageHandled(client, { id, how: "CLOSED", actor });
  const key = events.enquiryTransition(before.status, to);
  await emitEvent(client, { eventTypeKey: key, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: key, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return row;
}

/**
 * Opening the message marks it read — the legacy drawer does this on open and
 * it is the behaviour that makes the "New (unread)" tile mean anything.
 *
 * Idempotent and non-throwing on anything that is not NEW: this fires from a
 * screen opening, and a READ enquiry being opened again is not an error the
 * operator should be shown. Only NEW -> READ is a real move.
 */
async function markRead(client, { id, actor = {} }) {
  const before = await repo.getEnquiry(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Enquiry not found", 404);
  if (before.status !== "NEW") return before;
  return transition(client, { id, to: "READ", actor });
}

/** Notes and classification. Never status, never the triage links — see WRITABLE. */
async function updateEnquiry(client, { id, patch = {}, actor = {} }) {
  const before = await repo.getEnquiry(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Enquiry not found", 404);
  if (rules.isClosed(before.status)) {
    throw new AppError("LOCKED", "Reopen this enquiry before editing it", 422);
  }
  const fields = {};
  for (const k of repo.WRITABLE) if (patch[k] !== undefined) fields[k] = patch[k];
  if (!Object.keys(fields).length) return before;
  const row = await repo.updEnquiry(client, id, fields);
  await audit(client, { actorUserId: actor.user_id || null, action: events.ENQUIRY_UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  return row;
}

/* ─── replying ────────────────────────────────────────────────────────────── */

/**
 * Answer an enquiry by email, and record the attempt.
 *
 * The sequence is deliberate and each step is load-bearing:
 *
 *   1. Validate. No address, no reply — a "responded" enquiry with nowhere to
 *      have sent it would be a lie the tile then counts.
 *   2. Write the attempt PENDING and COMMIT it. This is the record that
 *      survives a crash during the send.
 *   3. Send. `email.service.send` resolves the tenant's own SUPPORT identity,
 *      falls back to the platform sender when the tenant has configured no
 *      SMTP of their own, and writes `email_send_log` either way.
 *   4a. Sent  -> settle the row SENT with the provider message id, and move the
 *       enquiry to RESPONDED (via `transition`, so the move is still guarded).
 *   4b. Failed -> settle the row FAILED with the error, emit the failure event,
 *       and raise the mapped SMTP error. THE STATUS DOES NOT MOVE. An operator
 *       whose reply bounced must still see the enquiry as unanswered.
 */
/* ─── files on a reply (14623) ────────────────────────────────────────────── */

/** All files on one reply together. Base64 grows them by a third in the email,
 *  and most mail servers refuse a message much over 20 MB. */
const REPLY_FILES_MAX_BYTES = 15 * 1024 * 1024;
const REPLY_FILES_MAX = 10;
const STAGED = (id) => `${ref(id)}:reply-staged`;

/**
 * Upload one file for a reply that has not been sent yet. Typed from its bytes
 * (the website's own rules: PDF, images, Word, Excel), stored in the vault
 * under the enquiry's staging reference, and named back to the screen.
 */
async function stageReplyAttachment(client, { id, file, slug = null, actor = {} }) {
  const before = await repo.getEnquiry(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Enquiry not found", 404);
  if (!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length) {
    throw new AppError("BAD_FILE", "Choose a file to attach", 422, { file: ["required"] });
  }
  const attachments = require("../public_intake/attachments");
  const type = attachments.sniffAttachment(file.buffer);
  if (!type) {
    throw new AppError("BAD_FILE_TYPE", "Only PDF, images, Word and Excel files can be attached", 422, {
      file: ["PDF, JPG, PNG, WEBP, HEIC, DOCX or XLSX only"],
    });
  }
  if (file.buffer.length > REPLY_FILES_MAX_BYTES) {
    throw new AppError("FILE_TOO_LARGE", "This file is over 15 MB, the most one reply can carry", 413);
  }
  const name = attachments.cleanName(file.originalname, type);
  const doc = await vault.createDocument(client, {
    file: { buffer: file.buffer, mimetype: type, originalname: name },
    docType: "ENQUIRY_REPLY_ATTACHMENT",
    entityRef: STAGED(id),
    originalName: name,
    maxBytes: REPLY_FILES_MAX_BYTES,
    allowedTypes: require("@praxis/shared").websiteMessages.ATTACHMENT_TYPES,
    sniff: type !== "image/heic",
    slug,
    actor,
  });
  return { doc_id: doc.doc_id, original_name: name, content_type: type, byte_size: file.buffer.length };
}

/**
 * The staged files a reply names, as nodemailer attachments and as the record
 * kept on the reply. Every id must be staged for THIS enquiry.
 */
async function replyFiles(client, id, docIds = []) {
  const ids = [...new Set((docIds || []).map(String))];
  if (!ids.length) return { nodemailer: [], record: [] };
  if (ids.length > REPLY_FILES_MAX) {
    throw new AppError("TOO_MANY_FILES", `At most ${REPLY_FILES_MAX} files on one reply`, 422, { attachment_doc_ids: [`at most ${REPLY_FILES_MAX}`] });
  }
  const rows = await repo.stagedReplyFiles(client, id, ids);
  if (rows.length !== ids.length) {
    throw new AppError("BAD_ATTACHMENT", "A file on this reply is no longer available. Remove it and attach it again", 422, {
      attachment_doc_ids: ["not staged for this enquiry"],
    });
  }
  const nodemailer = [];
  const record = [];
  let total = 0;
  for (const row of rows) {
    const { buffer } = await vault.fetchBytes(client, row.doc_id);
    total += buffer.length;
    if (total > REPLY_FILES_MAX_BYTES) {
      throw new AppError("FILES_TOO_LARGE", "The files on this reply come to more than 15 MB", 413, { attachment_doc_ids: ["15 MB in all"] });
    }
    const ext = String(row.storage_path || "").split(".").pop().toLowerCase();
    const contentType = REPLY_EXT_TYPE[ext] || "application/octet-stream";
    const filename = row.original_name || `attachment.${ext || "bin"}`;
    nodemailer.push({ filename, content: buffer, contentType });
    record.push({ doc_id: row.doc_id, original_name: filename, content_type: contentType, byte_size: buffer.length });
  }
  return { nodemailer, record };
}

const REPLY_EXT_TYPE = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** The subject a reply leaves under. A website message has a reference (14620): quoting it keeps the visitor's thread and the inbox's the same. */
const replySubject = (enquiry) => "Re: " + (enquiry.subject || (enquiry.public_ref ? `your message ${enquiry.public_ref}` : "your enquiry"));

/**
 * What the reply's email window opens on (MAI-40). The visitor hears back from
 * the address that acknowledged them, the website's own when it is set up; a
 * sender who has that mailbox in Praxis sends from it there.
 */
async function replyWindow(client, { id, ctx }) {
  const enquiry = await repo.getEnquiry(client, id);
  if (!enquiry) throw new AppError("NOT_FOUND", "Enquiry not found", 404);
  const opening = await emailWindow.opening(client, {
    ctx, sendPoint: "intake.reply", purpose: MAIL_PURPOSE,
    file: enquiry.lead_id ? `lead:${enquiry.lead_id}` : null, addresses: enquiry.email ? [enquiry.email] : [],
  });
  const website = await websiteSettings.senderMailbox(client);
  if (website) {
    const address = String(website.from_address).toLowerCase();
    const own = opening.from.mailboxes.find((m) => String(m.address).toLowerCase() === address);
    opening.from = { ...opening.from, company: own ? null : website.from_address, selected: own ? own.id : null };
  }
  return { subject: replySubject(enquiry), ...opening };
}

/** `window` is what the sender chose at the top of the reply: the mailbox, the people in copy, the conversation. */
async function respond(client, { id, body, subject = null, attachmentDocIds = [], actor = {}, window = null }) {
  const before = await repo.getEnquiry(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Enquiry not found", 404);
  if (rules.isClosed(before.status)) {
    throw new AppError("LOCKED", "Reopen this enquiry before replying to it", 422);
  }
  if (!before.email) {
    throw new AppError(
      "NO_REPLY_ADDRESS",
      "This enquiry carries no email address. Record the outcome in the notes and close it instead",
      422,
      { email: ["the enquiry was submitted without one"] },
    );
  }
  // Answered once already: another email to the same person moves nothing.
  if (before.status !== "RESPONDED") rules.assertTransition(before.status, "RESPONDED");

  const to = String(before.email);
  const { choice = null, into = null } = window || {};
  const subj = (into && into.thread && into.subject) || (choice && choice.subject) || subject || replySubject(before);
  const copies = { ...(choice && choice.cc ? { cc: choice.cc } : {}), ...(choice && choice.bcc ? { bcc: choice.bcc } : {}) };

  // 14623: files staged for this reply. Loaded and checked BEFORE the attempt
  // row is written, so a refused file costs nothing.
  const files = await replyFiles(client, id, attachmentDocIds);

  // Step 2 — committed on its own, before anything leaves the building.
  const attempt = await repo.insertResponse(client, {
    contact_enquiry_id: id,
    to_address: to,
    subject: subj,
    body,
    created_by_user_id: actor.user_id || null,
  });

  let info;
  try {
    // The website's sending mailbox when it is set up (Settings › Website ›
    // Messages; SmartLS: support@), replies to the website inbox: the visitor
    // hears back from the same company address that acknowledged them, not
    // from the system sender. Otherwise the tenant's own chain, as before.
    const mailbox = into ? null : await websiteSettings.senderMailbox(client);
    if (into) {
      // From their own mailbox, or in a conversation already open: kept in Mail, and signed by whoever writes it.
      info = await emailWindow.post(client, {
        ...window, sendPoint: "intake.reply", about: ref(id), signed: true,
        email: { to, subject: subj, text: body, html: htmlBody(body), files: files.nodemailer },
      });
    } else if (mailbox) {
      const delivery = await websiteSettings.delivery(client);
      info = await enquiryMail.sendVia(client, {
        mailbox, to, ...copies, replyTo: delivery.inbox || undefined,
        subject: subj, text: body, html: htmlBody(body),
        attachments: files.nodemailer, sendPoint: "intake.reply", entityRef: ref(id),
      });
    } else {
      info = await emailService.send(client, {
        to,
        ...copies,
        subject: subj,
        text: body,
        html: htmlBody(body),
        attachments: files.nodemailer,
        purpose: MAIL_PURPOSE,
        moduleKey: events.MODULE,
        entityRef: ref(id),
        // §3.5. A reply to a website enquiry is the first thing a prospect ever
        // receives from us, and it is the send point a tenant most reliably wants
        // on a sales address rather than the generic notifications one.
        sendPoint: "intake.reply",
      });
    }
  } catch (err) {
    await repo.settleResponse(client, attempt.contact_enquiry_response_id, {
      send_status: "FAILED",
      error: (err && err.message) ? String(err.message).slice(0, 2000) : "unknown send failure",
    });
    await emitEvent(client, { eventTypeKey: events.ENQUIRY_RESPONSE_FAILED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.ENQUIRY_RESPONSE_FAILED, moduleKey: events.MODULE, entityRef: ref(id), after: { contact_enquiry_response_id: attempt.contact_enquiry_response_id, error: err && err.message } });
    logger.error({ err, enquiryId: id }, "[enquiry] reply could not be sent");
    // A mapped SMTP error tells the operator WHICH thing to fix (auth, host,
    // recipient refused) instead of surfacing nodemailer's wording.
    throw isSmtpError(err) ? mapSmtpError(err) : new AppError("EMAIL_SEND_FAILED", "The reply could not be sent: " + (err && err.message), 502);
  }

  // 4c. WITHHELD — the environment refused to mail a real prospect (sandbox,
  // PRD §5.5). `send` returns rather than throws for this, so it lands here and
  // not in the catch above, and settling SENT + moving to RESPONDED is precisely
  // the lie step 4b exists to prevent: the desk would show the enquiry answered
  // with a message nobody received. Same treatment as a bounce — the attempt is
  // recorded unsent and THE STATUS DOES NOT MOVE. It is not thrown, because the
  // operator did nothing wrong and there is no SMTP setting for them to fix.
  if (info && info.suppressed) {
    const held = await repo.settleResponse(client, attempt.contact_enquiry_response_id, {
      send_status: "FAILED",
      error: "withheld: " + (info.reason || "suppressed by environment policy") + " — not sent, the enquiry remains unanswered",
    });
    logger.warn({ enquiryId: id, reason: info.reason }, "[enquiry] reply withheld by environment policy");
    return { enquiry: before, response: held, suppressed: true };
  }

  const settled = await repo.settleResponse(client, attempt.contact_enquiry_response_id, {
    send_status: "SENT",
    provider_message_id: (info && (info.messageId || info.message_id)) || null,
    sent_at: new Date().toISOString(),
    attachments: JSON.stringify(files.record),
  });
  // The files now belong to the reply that carried them, not to the staging area.
  if (files.record.length) {
    await repo.refileVault(client, {
      docIds: files.record.map((f) => f.doc_id),
      from: `${ref(id)}:reply-staged`,
      to: `contact_enquiry_response:${attempt.contact_enquiry_response_id}`,
    });
  }

  const row = await repo.updEnquiry(client, id, {
    status: "RESPONDED",
    responded_at: new Date().toISOString(),
    responded_by_user_id: actor.user_id || null,
  });
  await messageHandled(client, { id, how: "EMAILED", actor });
  await emitEvent(client, { eventTypeKey: events.ENQUIRY_RESPONDED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ENQUIRY_RESPONDED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });

  return { enquiry: row, response: settled };
}

/** What the person typed, as a minimal HTML part, empty lines included (MAI-39).
 *  No template, no branding: these are a person's own words, and wrapping them
 *  in a marketing shell misrepresents who is writing. */
const htmlBody = (text) => typedHtml(text, { style: "font-family:Roboto,'Noto Sans',sans-serif;font-size:14px;line-height:1.6" });

/* ─── triage ──────────────────────────────────────────────────────────────── */

/**
 * Route an enquiry into the funnel.
 *
 * `to_lead` keeps the conversion this system has and the legacy does not.
 *
 * `close` is NOT a status write here — it goes through `transition`, so the
 * guard applies, and it is skipped silently when the move is not legal rather
 * than failing the whole triage that already succeeded.
 *
 * Both writes and the status move share ONE transaction.
 */
async function triageEnquiry(client, { id, toLead = false, close = false, actor = {} }) {
  const e = await repo.getEnquiry(client, id);
  if (!e) throw new AppError("NOT_FOUND", "Enquiry not found", 404);

  return atomically(client, async () => {
    const fields = {};
    let leadId = e.lead_id;
    let found = null;

    // Raise Lead (§3.3): the same duplicate check as capture. The enquiry
    // lands on the company already on file, or makes its row, and whoever
    // raised it gets the next step: following it up.
    if (toLead && !leadId) {
      found = await leads.findOrCreateForIntake(client, {
        requester: {
          company: e.company_name || null,
          name: e.name || null,
          email: e.email || null,
          phone: e.phone || null,
          service: e.subject || null,
          details: { from_contact_enquiry: id },
        },
        channel: e.source === "WEBSITE" ? "WEBSITE" : "MANUAL",
        actor,
      });
      leadId = found.lead.lead_id;
      fields.lead_id = leadId;
      await leads.ensureStepBy(client, {
        leadId, action: stepWords.write("ENQUIRY"), dueAt: await leads.answerBy(client),
        assignedTo: actor.user_id || null, actor,
      });
    }

    let row = Object.keys(fields).length ? await repo.updEnquiry(client, id, fields) : e;

    if (fields.lead_id) {
      await messageHandled(client, { id, how: "LEAD_MADE", actor });
      await emitEvent(client, { eventTypeKey: events.ENQUIRY_ROUTED_TO_LEAD, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: "contact_enquiry.triaged", moduleKey: events.MODULE, entityRef: ref(id), before: e, after: { lead_id: leadId, lead_created: Boolean(found && found.created) } });

    // The status move, guarded like every other. Not legal from here (already
    // CLOSED) means there is nothing to do, not that the triage failed.
    if (close && rules.NEXT[row.status] && rules.NEXT[row.status].includes("CLOSED")) {
      row = await transition(client, { id, to: "CLOSED", actor });
    }

    return { enquiry: row, lead_id: leadId, lead_created: Boolean(found && found.created) };
  });
}

/* ─── reads ───────────────────────────────────────────────────────────────── */

/**
 * List + the KPI tiles.
 *
 * The fold lives in `rules.kpiFrom`, which derives one tile per status from the
 * status list itself, and `assertPartitions` proves the tiles add up to TOTAL
 * before the response leaves. The legacy hand-lists four tiles against four
 * statuses and omits READ, so every opened-but-unanswered message is counted
 * into Total and shown in no tile.
 */
/** The tiles in the words every list of the app counts in: `all`, then each status. */
const figuresOf = ({ TOTAL, ...byStatus }) =>
  Object.fromEntries([["all", TOTAL], ...Object.entries(byStatus).map(([status, n]) => [status.toLowerCase(), n])]);

async function listEnquiries(client, q = {}) {
  const { rows, total, kpiRows, limit, offset } = await repo.listEnquiries(client, q);
  const kpi = rules.kpiFrom(kpiRows);
  rules.assertPartitions(kpi);
  return { rows, total, kpi, figures: figuresOf(kpi), limit, offset };
}

async function getEnquiry(client, id) {
  const row = await repo.getEnquiry(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Enquiry not found", 404);
  return {
    ...row,
    responses: await repo.listResponses(client, id),
    // 14620: the files a website visitor attached, in the order sent.
    attachments: await repo.listAttachments(client, id),
  };
}

/**
 * One attached file's bytes, for the desk. Only a file that belongs to THIS
 * message is served, so the enquiry permission that opened the message is the
 * permission that opens its files, and no vault id can be walked from here.
 */
async function attachmentBytes(client, { id, docId }) {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const att = UUID.test(String(docId || "")) ? await repo.attachmentOf(client, id, docId) : null;
  if (!att) throw new AppError("NOT_FOUND", "Attachment not found", 404);
  const { buffer } = await vault.fetchBytes(client, docId);
  return { buffer, filename: att.original_name || "attachment", contentType: att.content_type };
}

/** Every matching row, for the CSV export. `truncated` is reported, never hidden. */
const listEnquiriesForExport = (client, q = {}) => repo.listEnquiriesForExport(client, q, EXPORT_CAP);

module.exports = {
  submitEnquiry, transition, markRead, updateEnquiry, replyWindow, respond, triageEnquiry,
  listEnquiries, getEnquiry, listEnquiriesForExport, attachmentBytes, stageReplyAttachment, replyFiles,
  EXPORT_CAP, MAIL_PURPOSE,
};
