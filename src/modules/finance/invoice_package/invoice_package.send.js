/**
 * Send to Client: the invoice and its supporting bills, once they are approved
 * (BIL-05, owner decision, 28/12/2026: "Once approved then Option A. Email and
 * portal").
 *
 * ── ONE PRESS, BOTH PLACES ──────────────────────────────────────────────────
 *
 *   1. Read, on the invoice as it stands: approved, and unchanged since.
 *   2. The PDF is made. No database connection is held meanwhile.
 *   3. One transaction: still the same? The exact file is kept in the library.
 *   4. The email leaves, on the send point `invoice.issued`.
 *   5. The same documents are shared on the client's portal, and what was sent
 *      is written down: which documents, when, by whom.
 *
 * The file is kept before the email on purpose: nothing leaves this company that
 * it cannot show again. When the email fails nothing is shared, the kept copy is
 * set aside, and the sender is told in so many words.
 *
 * ── TOO HEAVY FOR AN EMAIL ──────────────────────────────────────────────────
 *
 * Most mailboxes refuse 25 MB, and an attachment travels a third larger than it
 * is. Above ATTACH_BYTES the email carries a private link instead, for LINK_DAYS.
 * A company whose private links are off is told how heavy the file is.
 *
 * TEST makes the same file, keeps it and records it, and sends nothing.
 *
 * ── FROM WHICH ADDRESS, IN WHICH CONVERSATION ──────────────────────────────
 *
 * As the papers of an operations file (operations/_shared/paper-send.js): `mail`
 * is the way to the sender's mailbox, null for one who may not write from it.
 */
"use strict";

const packages = require("./invoice_package.service");
const repo = require("./invoice_package.repo");
const rules = require("./invoice_package.rules");
const events = require("./invoice_package.events");
const paper = require("./invoice_package.pdf");
const words = require("./invoice_package.mail");
const { atomically } = require("../../../shared/db/tx");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { mailBrand } = require("../../../services/mail-brand");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

// Read when used: each of these reaches back into the modules.
const vault = () => require("../../vault/document_vault/document_vault.service");
const candidates = () => require("../../vault/signature_request/signature_request.candidates");
const conversations = () => require("../../mail/mail/record-conversations");
const sendFrom = () => require("../../mail/mail/send-from");
const links = () => require("../../mail/triage/secure-link.service");
const bundles = () => require("../../portal/invoice_bundle.service");
const portalPeople = () => require("../../portal/portal_notify.repo");
const verify = () => require("../../../services/signatures/verify-link");

/** A quarter under what a mailbox takes: an attachment is written a third longer to travel. */
const ATTACH_BYTES = 18 * 1024 * 1024;
const LINK_DAYS = 60;

const upper = (language) => (String(language || "").toLowerCase().startsWith("fr") ? "FR" : "EN");
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const conflict = (code, message, details) => new AppError(code, message, 409, details);

/** Why it may not leave yet, by where it stands. */
const NOT_YET = {
  DRAFT: "This invoice is a draft. Send it for approval with its supporting bills: once approved, it can go to the client.",
  WITH_INVOICE: "This invoice is still waiting for approval. It can go to the client once it is approved.",
  TO_APPROVE: "These supporting bills are not approved yet. Send them for approval first.",
  PENDING: "These supporting bills are waiting for approval. They can go to the client once they are approved.",
  REJECTED: "These supporting bills were sent back. Change them, then send them for approval again.",
  CLOSED: "This invoice was cancelled, so it can no longer be sent.",
};
function assertApproved(stage) {
  if (stage !== "APPROVED") throw conflict("PACKAGE_NOT_APPROVED", NOT_YET[stage] || NOT_YET.TO_APPROVE, { stage });
}

const people = (client, id) => candidates().counterpartyFor(client, { docType: "FINAL_INVOICE", entityRef: `final_invoice:${id}` });
/** Who a conversation about it would be with: the client, its people and its file. */
const about = (inv, who) => ({
  refs: [who && who.party_id && `client:${who.party_id}`, inv.dossier_id && `dossier:${inv.dossier_id}`].filter(Boolean),
  addresses: ((who && who.signatories) || []).map((c) => c.email),
});

/** The client's portal page of this invoice, when `email` can sign in to it. */
async function portalPage(client, { inv, email, origin }) {
  if (!inv.client_id) return null;
  const readers = await portalPeople().audience(client, { clientId: inv.client_id });
  if (!readers.some((p) => same(p.email, email))) return null;
  const base = (await verify().publicSiteOrigin(client)) || origin;
  return base ? `${base}/portal/billing?invoice=${inv.invoice_id}` : null;
}

/**
 * The language the package leaves in when nobody picked one: the rule every
 * paper sent to a client follows (signature_request.language). `contact` is who
 * it goes to, when we know them.
 */
const languageOf = (client, { invoiceId, contact = null }) =>
  require("../../vault/signature_request/signature_request.language").settle(client, {
    docType: "FINAL_INVOICE", entityRef: `final_invoice:${invoiceId}`, party: contact && { language: contact.language },
  });

/** What the Send window opens on. */
async function defaults(client, { invoiceId, actor = {}, mail = null }) {
  const { inv, back, stage } = await packages.read(client, invoiceId);
  const who = await people(client, invoiceId);
  const contacts = ((who && who.signatories) || []).map((c) => ({ name: c.full_name, email: c.email, role: c.party_role, language: c.language ? upper(c.language) : null }));
  const [last] = await repo.sends(client, invoiceId);
  const to = (last && last.sent_to) || (contacts[0] && contacts[0].email) || "";
  const theirs = contacts.find((c) => same(c.email, to));
  const settled = await languageOf(client, { invoiceId, contact: theirs });
  const language = upper(settled.language);
  const { subjectStyle } = await mailBrand(client);
  const subject = (lang) => words.subjectFor({ number: inv.doc_number, language: lang, style: subjectStyle });
  const documents = packages.tickedDocs(back).length;
  const opening = (lang) => words.openingFor({ documents, language: lang });
  const on = await repo.switches(client);
  return {
    stage, may_send: stage === "APPROVED", why_not: stage === "APPROVED" ? null : NOT_YET[stage] || NOT_YET.TO_APPROVE,
    to, cc: (last && last.sent_cc) || [], contacts,
    client_name: (who && who.party_name) || inv.client_name || null,
    language, languages: settled.fixed ? [language] : ["EN", "FR"],
    subject: { EN: subject("en"), FR: subject("fr") },
    // What the message box opens on, in each language (DEL-14).
    message: { EN: opening("en"), FR: opening("fr") },
    documents,
    on_portal: on.portal,
    from: await sendFrom().choices(client, { mail, actor, sendPoint: "invoice.issued", entityId: inv.entity_id || null }),
    conversation: mail ? {
      suggested: await mail((m) => conversations().suggested(m, {
        actor, file: inv.dossier_id ? `dossier:${inv.dossier_id}` : null, addresses: contacts.map((c) => c.email),
      })),
    } : null,
  };
}

/** The conversations of a mailbox it can be sent in: the client's latest, or what a search finds. */
async function conversationsOf(client, { invoiceId, q = null, mailbox = null, actor = {}, mail = null }) {
  const inv = await repo.invoice(client, invoiceId);
  if (!inv) throw new AppError("NOT_FOUND", "Final invoice not found", 404);
  if (!mail) return [];
  const whose = about(inv, await people(client, invoiceId));
  return mail((m) => conversations().find(m, { actor, q, connectionId: mailbox, ...whose }));
}

/** The language picked in the window, unless the company allows one only; the rule's when nobody picked. */
async function chosen(client, { invoiceId, language = null, to = null }) {
  const who = !language && to ? await people(client, invoiceId) : null;
  const contact = ((who && who.signatories) || []).find((c) => same(c.email, to)) || null;
  const settled = await languageOf(client, { invoiceId, contact });
  return settled.fixed || (language ? upper(language).toLowerCase() : settled.language);
}

/**
 * The package as it would leave today, for a person to read first. `run` lends a
 * connection for one piece of work; `release` gives the request's back before
 * the files are opened.
 */
async function preview(run, { invoiceId, language = null, origin = null, env = "live", slug = null, release = () => {} }) {
  const plan = await run(async (c) => paper.gather(c, {
    at: await packages.read(c, invoiceId), language: await chosen(c, { invoiceId, language }), origin, env,
  }));
  release();
  return paper.bind(plan, { slug });
}

const record = (client, { invoiceId, actor, action, after }) =>
  audit(client, { actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef: packages.ref(invoiceId), after });

/** The kept copy of a package nobody received: set aside, and its link closed. */
async function setAside(client, { doc, link, actor }) {
  try {
    if (link) await links().revoke(client, link.id);
    await vault().archiveDocument(client, { id: doc.doc_id, actor });
  } catch (err) {
    logger.error({ err, doc_id: doc.doc_id }, "[invoice-package] the copy of a package that was not sent could not be set aside");
  }
}

/**
 * The same documents on the client's portal. The email has left by now: a
 * portal that did not take them is said to the sender, and never undoes the
 * record of what was sent.
 */
async function share(run, { invoiceId, documents, doc, actor }) {
  try {
    await run((c) => bundles().publish(c, { invoiceId, docIds: documents.map((d) => d.doc_id), packageDocId: doc.doc_id, actor }));
    return true;
  } catch (err) {
    logger.error({ err, entity_ref: packages.ref(invoiceId) }, "[invoice-package] an emailed package could not be shared on the client portal");
    return false;
  }
}

/**
 * Send. `input` is the shared `invoicePackage.send`. `run` and `release` are as
 * for `preview`: no connection is held while the PDF is made.
 */
async function send(run, { invoiceId, input, actor = {}, origin = null, env = "live", mail = null, slug = null, release = () => {} }) {
  const live = env !== "sandbox";
  // Asked before anything is made: a conversation that is no longer theirs costs nobody a minute.
  let into = null;
  if (input.conversation_id || input.from_connection_id) {
    if (!mail) throw new AppError("FORBIDDEN", "You cannot send from this company's mailboxes. Send a new email instead.", 403);
    into = await mail((m) => conversations().open(m, { actor, conversationId: input.conversation_id || null, connectionId: input.from_connection_id || null }));
  }

  const { at, plan, on } = await run(async (c) => {
    const read = await packages.read(c, invoiceId);
    assertApproved(read.stage);
    packages.assertComplete(rules.blockersOf(read.back));
    const language = await chosen(c, { invoiceId, language: input.language, to: input.to });
    return { at: read, plan: await paper.gather(c, { at: read, language, origin, env }), on: await repo.switches(c) };
  });
  const { inv } = at;
  release();
  const file = await paper.bind(plan, { slug });
  const heavy = file.pdf.length > ATTACH_BYTES;
  if (heavy && !on.links) {
    throw new AppError(
      "PACKAGE_TOO_HEAVY_TO_EMAIL",
      `This package weighs ${paper.megabytes(file.pdf.length)}, more than an email can carry, and private links are switched off for this company. Leave a document out, or upload a lighter scan.`,
      413, { bytes: file.pdf.length, limit: ATTACH_BYTES },
    );
  }

  const { doc, link, letter, company, who } = await run((c) => atomically(c, async () => {
    const now = await packages.read(c, invoiceId, { lock: true });
    assertApproved(now.stage);
    if (now.print !== at.print) throw conflict("PACKAGE_CHANGED", "The supporting bills changed while the package was being made. Read them again, then send.");
    const kept = await vault().createDocument(c, {
      file: { buffer: file.pdf, mimetype: "application/pdf" }, originalName: file.filename, title: file.filename.replace(/\.pdf$/i, ""), docType: paper.DOC,
      entityRef: packages.ref(invoiceId), dossierId: inv.dossier_id, clientId: inv.client_id, exact: true, maxBytes: paper.LIMITS.bytes * 2, slug, actor,
    });
    // TEST hands out no link to anybody outside: the row says it was withheld.
    const opened = heavy && live ? await links().mint(c, {
      targetKind: "VAULT_DOC", targetRef: kept.doc_id, entityRef: packages.ref(invoiceId), label: file.filename, days: LINK_DAYS,
    }, actor) : null;
    const portal = on.portal ? await portalPage(c, { inv, email: input.to, origin }) : null;
    return {
      doc: kept,
      link: opened ? { id: opened.secure_link_id, url: `${origin}/s/${opened.token}`, until: opened.expires_at } : null,
      letter: words.covering({
        invoice: { number: inv.doc_number, total: inv.total_ttc, currency: inv.currency, due_on: inv.payment_due_on, file_ref: inv.dossier_ref },
        documents: plan.docs.length, language: plan.language, message: input.message, portal,
        link: opened ? { url: `${origin}/s/${opened.token}`, until: opened.expires_at } : null,
      }),
      company: await require("../../commercial/quotation/quotation.mail").companyName(c, inv.entity_id),
      who: into ? await people(c, invoiceId) : null,
    };
  }));

  const subject = into && into.thread ? into.subject : words.numbered(input.subject, inv.doc_number);
  const cc = input.cc && input.cc.length ? input.cc : null;
  const bcc = input.bcc && input.bcc.length ? input.bcc : null;
  const attachment = heavy ? [] : [{ filename: file.filename, content: file.pdf, contentType: "application/pdf" }];
  let info;
  try {
    const body = await run((c) => require("../../operations/_shared/paper-mail").dressed(c, letter, { company }));
    info = into ? await mail((m) => conversations().send(m, {
      actor, into, env, slug, sendPoint: "invoice.issued", signed: !into.thread, companyId: inv.entity_id || null,
      message: { to: input.to, cc, bcc, subject, html: body.html, text: body.text, files: attachment },
      entityRef: who && who.party_id ? `client:${who.party_id}` : null,
    })) : await run((c) => require("../../../services/email.service").send(c, {
      to: input.to, cc, bcc, subject, html: body.html, text: body.text, attachments: attachment.length ? attachment : null,
      purpose: "BILLING", moduleKey: events.MODULE, entityRef: packages.ref(invoiceId), documentVaultId: doc.doc_id,
      sendPoint: "invoice.issued", entityId: inv.entity_id || null, actorUserId: actor.user_id || null, language: plan.language,
    }));
  } catch (err) {
    logger.error({ err, entity_ref: packages.ref(invoiceId) }, "[invoice-package] the package did not reach the client");
    const why = err && err.message ? String(err.message).slice(0, 300) : null;
    await run(async (c) => {
      await setAside(c, { doc, link, actor });
      await record(c, { invoiceId, actor, action: events.MAIL_FAILED, after: { to: input.to, error: why } });
    });
    // A mailbox says why in words of its own ("has reached its daily send limit").
    const plain = into && err instanceof AppError && err.status < 500 ? err.message : null;
    throw new AppError("PACKAGE_MAIL_FAILED", plain || "The email could not be delivered, so nothing was sent or shared. Send it again.", 502, { reason: why });
  }

  const withheld = Boolean(info && info.suppressed);
  const documents = paper.documentsIn(plan);
  const shared = on.portal && Boolean(inv.client_id) && await share(run, { invoiceId, documents, doc, actor });
  await run((c) => atomically(c, async () => {
    await repo.recordSend(c, {
      invoice_id: invoiceId, package_doc_id: doc.doc_id, sent_to: input.to, sent_cc: cc || [], sent_subject: subject, sent_at: new Date(),
      // Identity is pinned to LIVE while this row may be TEST's (DATA 2.4).
      sent_by: await resolveActorId(c, actor.user_id),
      language: plan.language, carried_by: heavy ? "LINK" : "ATTACHED", on_portal: shared, withheld, documents,
    });
    await emitEvent(c, {
      eventTypeKey: events.SENT, moduleKey: events.MODULE, entityRef: packages.ref(invoiceId), actorUserId: actor.user_id || null,
      payload: { client_id: inv.client_id, documents: documents.length, language: plan.language },
    });
    await record(c, {
      invoiceId, actor, action: events.SENT,
      after: { to: input.to, cc: cc || [], ...(bcc ? { bcc } : {}), subject, language: plan.language, documents: documents.length, pages: file.pages, carried_by: heavy ? "LINK" : "ATTACHED", on_portal: shared, package_doc_id: doc.doc_id, ...(into ? { from: into.mailbox } : {}) },
    });
  }));

  return {
    package: await run((c) => packages.view(c, { invoiceId })),
    mail: {
      delivered: !withheld, suppressed: withheld, reason: withheld ? "TEST does not send emails or client links." : null,
      to: input.to, cc: cc || [], from: into ? into.mailbox || null : null, link: heavy, on_portal: shared, portal_failed: on.portal && Boolean(inv.client_id) && !shared,
      documents: documents.length, pages: file.pages,
      conversation: into && into.thread ? { subject, mailbox: into.mailbox || null } : null,
    },
  };
}

/** The exact file a client was sent. */
async function sentFile(client, { invoiceId, sendId }) {
  const row = await repo.send(client, { invoiceId, sendId });
  if (!row || !row.package_doc_id) throw new AppError("NOT_FOUND", "That file is not available", 404);
  const { doc, buffer } = await vault().fetchBytes(client, row.package_doc_id);
  return { buffer, filename: doc.original_name || "invoice.pdf" };
}

module.exports = { defaults, conversations: conversationsOf, preview, send, sentFile, ATTACH_BYTES };
