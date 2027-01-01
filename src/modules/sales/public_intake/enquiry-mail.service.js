"use strict";

/**
 * The two emails a website message causes.
 *
 * Both wear the letterhead every email wears (services/mail-layout.js). The
 * inbox copy is in the company's language; the acknowledgement in the language
 * the visitor read the site in.
 *
 *   1. THE INBOX COPY, to the tenant's website inbox (Settings › Website ›
 *      Messages; SmartLS: info@smartlsgroup.com). Reply-To is the visitor, so
 *      answering the email answers them. The reference is in the subject, so a
 *      thread can be found by it. Attachments travel inside the email when they
 *      fit (`ATTACHMENTS_INLINE_BYTES`), and as expiring signed links otherwise.
 *   2. THE ACKNOWLEDGEMENT, to the visitor, quoting their reference. Reply-To is
 *      the inbox, so a reply to it reaches the same people.
 *
 * ── WHICH MAILBOX SENDS THEM ─────────────────────────────────────────────
 *
 * The website sender mailbox when one is complete (host, From and password;
 * SmartLS: support@smartlsgroup.com through smtppro.zoho.com:465), through its
 * own transport. Otherwise the tenant's ordinary mail chain, through the send
 * points `site.enquiry.notify` and `site.enquiry.ack` (14620), which ends at the
 * Praxis system sender. Either way every attempt is written to email_send_log.
 *
 * ── NEVER TWICE, NEVER LOST ──────────────────────────────────────────────
 *
 * This runs in the worker, after the message has committed: SMTP with 20 MB of
 * attachments can take longer than a visitor should wait, and a mail failure
 * must never cost the message, which is already safe in the database and in
 * the in-app notification. Each email stamps its own column when it leaves
 * (`inbox_notified_at`, `visitor_acked_at`), and a retry sends only what has not
 * left, so a job retried after the inbox copy went out does not send it again.
 * The last failure is kept in `mail_error` for the desk.
 */

const repo = require("../inbound_intake/inbound_intake.repo");
const settings = require("./website-messages.settings");
const links = require("./attachment-link");
const vault = require("../../vault/document_vault/document_vault.service");
const emailService = require("../../../services/email.service");
const emailRepo = require("../../../services/email.repo");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand, contextOrigin } = require("../../../services/mail-brand");
const { organisationLanguage } = require("../../../shared/notifications/mail/language");
const { outsideLanguage } = require("../../../shared/notifications/mail/outside-language");
const origin = require("../../mail/mail/origin");
const { mapSmtpError, isSmtpError } = require("../../mail/mail/smtp-error.map");
const { smtpTimeouts } = require("../../../shared/mail/smtp-timeouts");
const { formalGreeting } = require("../../../shared/text/greeting");
const { config } = require("../../../config/env");
const { websiteMessages, entityRoute: { urlFor } } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { onlyLanguage } = require("../../site/site_settings/site_switches");

/** What the message is about, as the contact form offered it. */
const TYPE_LABEL = {
  GENERAL_ENQUIRY: ["A shipment or a quote", "Une expédition ou un devis"],
  PARTNERSHIP: ["Agency or vendor partnership", "Un partenariat"],
  CAREERS: ["A job application", "Une candidature"],
  MEDIA: ["Press or media", "La presse"],
};

/** "12.0 MB", "12,0 Mo": a file's weight in the reader's language. */
const size = (n, lang) => {
  const big = n >= 1024 * 1024;
  const figure = big ? (n / (1024 * 1024)).toFixed(1) : String(Math.max(1, Math.round(n / 1024)));
  return lang === "fr" ? `${figure.replace(".", ",")}\u00a0${big ? "Mo" : "Ko"}` : `${figure} ${big ? "MB" : "KB"}`;
};

/** Where the desk opens it: the list with this enquiry in view, when the screen can. */
const enquiryPath = (id) => urlFor(`contact_enquiry:${id}`) || "/sales/enquiries";

/** Header-safe: one line, no angle brackets or quotes a display name could break out with. */
const oneLine = (v, max = 120) => String(v || "").replace(/[\r\n<>"]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/* ── composing ──────────────────────────────────────────────────────────── */

const NBSP = "\u00a0";
const langOf = (language) => (String(language || "").toLowerCase().startsWith("fr") ? "fr" : "en");

/** The words as they leave: the company's letterhead, and the same as plain text. */
const dressed = ({ subject, ...mail }, brand) => ({
  subject, html: systemMailHtml({ ...mail, brand }), text: systemMailText(mail),
});

/**
 * The inbox copy. Pure: everything it needs is passed in, so the tests can read
 * the subject, the headers and both bodies without a mail server.
 *
 * It is worked from, not only read: the message is shown whole, the visitor's
 * address and number can be pressed, a reply answers them, and the button opens
 * the enquiry where the answer is recorded.
 */
function composeInbox({ row, attachments, mode, linkFor, siteOrigin, tenantName, language = "en", workspace = null, brand = null }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const colon = fr ? `${NBSP}:` : ":";
  const name = oneLine(row.name);
  const who = name || oneLine(row.email) || (fr ? "un visiteur" : "a visitor");
  const company = oneLine(row.company_name);
  const phone = oneLine(row.phone, 60);
  const ref = row.public_ref || row.contact_enquiry_id;
  const page = row.origin_page ? `${siteOrigin || ""}${row.origin_page}` : null;
  const files = attachments.map((a) => ({
    title: `${a.original_name || (fr ? "Pièce jointe" : "Attachment")} (${size(a.byte_size, lang)})`,
    href: mode === "link" ? linkFor(a) : null,
  }));
  const type = TYPE_LABEL[row.enquiry_type];
  const days = websiteMessages.ATTACHMENT_LINK_DAYS;

  return dressed({
    lang,
    subject: fr
      ? `Message du site web ${ref}${colon} ${who}${company ? `, ${company}` : ""}`
      : `Website message ${ref} from ${who}${company ? `, ${company}` : ""}`,
    heading: fr ? `${name || "Un visiteur"} vous a écrit depuis le site web` : `${name || "A visitor"} wrote to you from the website`,
    reference: ref,
    preheader: oneLine(row.message, 140),
    lead: [
      fr
        ? "Un visiteur a rempli le formulaire de contact de votre site web. Voici son message."
        : "A visitor filled in the contact form on your website. Here is their message.",
    ],
    hero: { kind: "quote", text: String(row.message || "").trim(), by: [name, company].filter(Boolean).join(", ") },
    facts: [
      { label: "Email", value: row.email, href: row.email ? `mailto:${row.email}` : undefined },
      { label: fr ? "Téléphone" : "Phone", value: phone, href: phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : undefined },
      { label: fr ? "Entreprise" : "Company", value: company },
      { label: fr ? "Sujet" : "Topic", value: type && type[fr ? 1 : 0] },
      { label: fr ? "Objet" : "Subject", value: oneLine(row.subject, 255) },
      { label: fr ? "Écrit sur la page" : "Written on", value: page, href: page && /^https?:/.test(page) ? page : undefined },
    ].filter((f) => f.value),
    entries: files.length ? {
      title: `${fr ? "Pièces jointes" : "Attachments"} (${files.length})`,
      items: files,
      more: mode === "link"
        ? (fr
          ? `Les fichiers sont trop volumineux pour être joints. Chaque lien ci-dessus en ouvre un pendant ${days} jours.`
          : `The files are too large to attach, so each link above opens one of them for ${days} days.`)
        : (fr ? "Joints à cet e-mail." : "Attached to this email."),
    } : null,
    action: workspace
      ? { href: `${workspace}${enquiryPath(row.contact_enquiry_id)}`, label: fr ? "Ouvrir la demande" : "Open the Enquiry" }
      : null,
    notes: [
      row.email
        ? (fr ? `Répondez à cet e-mail pour écrire directement à ${who}.` : `Reply to this email to answer ${who} directly.`)
        : phone
          ? (fr ? "Le visiteur n'a pas laissé d'adresse e-mail. Appelez-le au numéro ci-dessus." : "The visitor left no email address. Call them on the number above.")
          : (fr ? `Le visiteur n'a laissé ni adresse e-mail ni numéro${colon} il n'attend pas de réponse.` : "The visitor left no email address and no phone number, so there is nobody to answer."),
    ],
  }, brand || { name: tenantName });
}

/**
 * The visitor's acknowledgement. Pure, for the same reason. It never repeats
 * what they wrote: anybody can type anybody's address into a public form, and a
 * stranger's words must not leave under the company's letterhead.
 */
function composeAck({ row, tenantName, language = "en", brand = null }) {
  const lang = langOf(language);
  const fr = lang === "fr";
  const ref = row.public_ref || row.contact_enquiry_id;
  const company = oneLine(tenantName) || (fr ? "nous" : "us");
  return dressed({
    lang,
    subject: fr ? `Nous avons bien reçu votre message, référence ${ref}` : `We have your message, reference ${ref}`,
    heading: fr ? "Nous avons bien reçu votre message" : "We have your message",
    reference: ref,
    preheader: fr ? "Nous vous répondrons à cette adresse." : "We will reply to this address.",
    lead: [
      formalGreeting(lang),
      fr
        ? `Nous vous remercions de votre message à ${company}. Nous l'avons bien reçu et vous répondrons à cette adresse.`
        : `Thank you for writing to ${company}. We have received your message and will reply to this address.`,
    ],
    facts: [{ label: fr ? "Votre référence" : "Your reference", value: ref }],
    notes: [fr
      ? "Merci de rappeler cette référence si vous nous contactez au sujet de ce message."
      : "Please quote this reference if you contact us about this message."],
  }, brand || { name: tenantName });
}

/** The tenant's display name from its branding, or "" (never throws). */
async function brandName(client) {
  try {
    const branding = require("../../branding/branding.service");
    const b = await branding.getBranding(client);
    return (b && typeof b.name === "string" && b.name.trim()) || "";
  } catch {
    // @silent:storage a missing name must not stop the email; the copy reads "the company"
    return "";
  }
}

/* ── sending ────────────────────────────────────────────────────────────── */

function transportFor(mailbox) {
  const nodemailer = require("nodemailer");
  return nodemailer.createTransport({
    host: mailbox.host,
    port: mailbox.port,
    secure: mailbox.secure,
    auth: { user: mailbox.user, pass: mailbox.pass },
    ...smtpTimeouts("send"),
    ...(config.MAIL_HELO_NAME ? { name: config.MAIL_HELO_NAME } : {}),
  });
}

/**
 * Send one email through the website mailbox when there is one, else the
 * tenant's mail chain. `tx` is the injectable transport for the tests.
 */
async function sendVia(client, { mailbox, to, cc = null, bcc = null, replyTo, subject, text, html, attachments = [], sendPoint, entityRef, tenantSlug }, tx = null) {
  const copies = { ...(cc ? { cc } : {}), ...(bcc ? { bcc } : {}) };
  if (!mailbox) {
    const out = await emailService.send(client, {
      to, ...copies, replyTo, subject, text, html, attachments,
      purpose: "SUPPORT", moduleKey: "MOD-25", entityRef, sendPoint, tenantSlug, signature: "none",
    }, tx);
    if (out && out.suppressed) throw new Error(`not sent: ${out.reason}`);
    return { via: "tenant", messageId: (out && out.messageId) || null };
  }
  const from = mailbox.from_name ? `"${oneLine(mailbox.from_name)}" <${mailbox.from_address}>` : mailbox.from_address;
  const payload = {
    from, to, ...copies, subject, text, html,
    ...(replyTo ? { replyTo } : {}),
    ...(attachments.length ? { attachments } : {}),
    messageId: origin.generateMessageId(mailbox.from_address),
    headers: origin.buildOriginHeaders({ tenantSlug, sendPoint }),
  };
  const log = { email_identity_id: null, to_address: Array.isArray(to) ? to.join(", ") : to, subject, entity_ref: entityRef || null, document_vault_id: null };
  try {
    const info = await (tx || transportFor(mailbox)).sendMail(payload);
    await emailRepo.recordSend(client, { ...log, status: "SENT", provider_message_id: (info && info.messageId) || null, error: null })
      .catch(() => { /* @silent:storage the log is best-effort and never masks a sent message */ });
    return { via: "website", messageId: (info && info.messageId) || null };
  } catch (err) {
    await emailRepo.recordSend(client, { ...log, status: "FAILED", provider_message_id: null, error: err && err.message })
      .catch(() => { /* @silent:storage the log is best-effort; the original error is the one worth raising */ });
    throw err;
  }
}

/** The files themselves, or links to them, and which it was. */
async function attachmentsFor(client, { row, attachments, slug }) {
  const total = attachments.reduce((n, a) => n + Number(a.byte_size || 0), 0);
  if (!attachments.length) return { mode: "none", files: [] };
  if (total <= websiteMessages.ATTACHMENTS_INLINE_BYTES) {
    const files = [];
    for (const a of attachments) {
      const { buffer } = await vault.fetchBytes(client, a.doc_id);
      files.push({ filename: a.original_name || "attachment", content: buffer, contentType: a.content_type });
    }
    return { mode: "attach", files };
  }
  return {
    mode: "link",
    files: [],
    linkFor: (a) => links.sign({ slug, enquiryId: row.contact_enquiry_id, docId: a.doc_id }),
  };
}

/**
 * Deliver both emails for one message. Throws when either failed, after
 * recording what did go out, so the worker retries only the rest.
 */
async function deliverEnquiry(client, { enquiryId, slug, tenantName, siteOrigin, language = null }, tx = null) {
  // The request's tenant meta does not always carry a display name; the
  // tenant's own branding does (Settings › Branding).
  if (!tenantName) tenantName = await brandName(client);
  const row = await repo.getEnquiry(client, enquiryId);
  if (!row) return { skipped: "not_found" };
  const delivery = await settings.delivery(client);
  const mailbox = await settings.senderMailbox(client);
  const entityRef = "contact_enquiry:" + enquiryId;
  const failures = [];
  const out = { inbox: null, ack: null };
  const workspace = await contextOrigin();
  const look = await mailBrand(client, { origin: workspace });
  const brand = { ...look, name: tenantName || look.name };
  const company = await organisationLanguage(client);

  if (!row.inbox_notified_at && delivery.inbox) {
    try {
      const attachments = await repo.listAttachments(client, enquiryId);
      const att = await attachmentsFor(client, { row, attachments, slug });
      const linkBase = `${siteOrigin || ""}/api/tenant/public/intake/attachments/`;
      const mail = composeInbox({
        row, attachments, mode: att.mode, siteOrigin, tenantName, language: company, workspace, brand,
        linkFor: (a) => linkBase + encodeURIComponent(att.linkFor(a)),
      });
      await sendVia(client, {
        mailbox, to: delivery.inbox, replyTo: row.email || undefined, ...mail,
        attachments: att.files, sendPoint: "site.enquiry.notify", entityRef, tenantSlug: slug,
      }, tx);
      await repo.markDelivery(client, enquiryId, { inbox: true });
      out.inbox = "sent";
    } catch (err) {
      failures.push(`inbox: ${err && err.message}`);
      out.inbox = "failed";
    }
  } else {
    out.inbox = row.inbox_notified_at ? "already" : "no_inbox";
  }

  if (!row.visitor_acked_at && row.email) {
    try {
      const mail = composeAck({ row, tenantName, language: outsideLanguage(await onlyLanguage(client), language), brand });
      await sendVia(client, {
        mailbox, to: row.email, replyTo: delivery.inbox || undefined, ...mail,
        sendPoint: "site.enquiry.ack", entityRef, tenantSlug: slug,
      }, tx);
      await repo.markDelivery(client, enquiryId, { ack: true });
      out.ack = "sent";
    } catch (err) {
      failures.push(`acknowledgement: ${err && err.message}`);
      out.ack = "failed";
    }
  } else {
    out.ack = row.visitor_acked_at ? "already" : "no_email";
  }

  await repo.markDelivery(client, enquiryId, { error: failures.length ? failures.join("; ") : null });
  if (failures.length) {
    const err = new Error("website message mail failed: " + failures.join("; "));
    err.delivery = out;
    throw err;
  }
  return out;
}

/** Settings › Website › Messages › Send Test. */
async function sendTest(client, { tenantName = "" } = {}, tx = null) {
  const delivery = await settings.delivery(client);
  if (!delivery.inbox) {
    throw new AppError("NO_WEBSITE_INBOX", "Enter the website inbox and save it before sending a test", 422, { inbox: ["required for a test"] });
  }
  const mailbox = await settings.senderMailbox(client);
  const look = await mailBrand(client);
  const lang = await organisationLanguage(client);
  const fr = lang === "fr";
  const mail = dressed({
    lang,
    subject: fr ? "Message de test des réglages de votre site web" : "Test message from your website settings",
    heading: fr ? "Votre boîte de réception du site web fonctionne" : "Your website inbox works",
    lead: [fr
      ? "Ceci est un test. Les messages que les visiteurs envoient depuis le site web arriveront à cette adresse, comme celui-ci."
      : "This is a test. Messages that visitors send from the website will arrive at this address like this one."],
    facts: [
      { label: fr ? "Boîte de réception" : "Inbox", value: delivery.inbox },
      ...(mailbox ? [{ label: fr ? "Envoyé depuis" : "Sent from", value: mailbox.from_address }] : []),
    ],
  }, { ...look, name: tenantName || look.name });
  try {
    await sendVia(client, {
      mailbox, to: delivery.inbox, ...mail,
      sendPoint: "site.enquiry.notify", entityRef: "setting:website_messages.delivery",
    }, tx);
  } catch (err) {
    if (isSmtpError(err)) throw mapSmtpError(err, { separateSmtpCredentials: true });
    logger.warn({ err: { message: err && err.message } }, "[website-mail] test send failed");
    throw new AppError("SMTP_SEND_FAILED", "The test message could not be sent: " + String((err && err.message) || "unknown error").slice(0, 200), 502);
  }
  return { sent: true, to: delivery.inbox, from: mailbox ? mailbox.from_address : null };
}

module.exports = { deliverEnquiry, sendTest, composeInbox, composeAck, sendVia, attachmentsFor, TYPE_LABEL };
