/**
 * Client portal notifications (client portal redesign PR 2, migration 14180).
 *
 * WHAT THE OWNER ASKED FOR: clients told by email and on their phone when
 * something is waiting for them — the team replied, a document is needed, an
 * invoice or a quotation arrived, a shipment reached a stage — so the portal is
 * a place that calls them back, not one they have to remember to visit.
 *
 * TWO HALVES:
 *
 *   · the client's own switches: five topics × email and phone, everything on
 *     except shipment stages by email (see DEFAULTS), and the devices they
 *     allowed notifications on;
 *   · `deliver`, run by the `portal-notify-deliver` job over the rows
 *     `shared/notifications/notify-portal.js` wrote in the transaction of the
 *     change: it reads what is still true about each (a request already
 *     answered, a quotation already accepted is no longer news), decides who at
 *     the client may hear about it, and sends one push and one email per person
 *     for the whole batch.
 *
 * WHO: the people with an effective CLIENT grant at this client, who have used
 * the portal at least once — and, per topic, only those whose access shows it:
 * shipments, documents and quotations are the OPERATIONS side, invoices and
 * payments the BILLING side, the General conversation everybody (the same split
 * as the portal's own tabs).
 *
 * NEVER TWICE: each send is claimed in `portal_notify_sent` before it is made,
 * so a retried job does not repeat what already went out; a failed send gives
 * its claim back. A conversation that keeps moving emails a person at most once
 * an hour — the push is what tells them it is still going.
 *
 * NEVER FROM A SANDBOX: the job only runs on the live schema, and the email
 * service refuses a sandbox connection on its own as well (PRD §5.5).
 */
"use strict";

const repo = require("./portal_notify.repo");
const pushService = require("../../shared/push/push.service");
const emailService = require("../../services/email.service");
const branding = require("../branding/branding.service");
const registry = require("../../services/tenant/registry.service");
const { config } = require("../../config/env");
const requestContext = require("../../config/request-context");
const { logger } = require("../../config/logger");
const storage = require("../../services/storage.service");
const { audit, resolveActorId } = require("../../shared/events/emit");
const { greetingTo, opensWithGreeting } = require("../../shared/text/greeting");
const { kit } = require("../../shared/notifications/mail/format");
const { systemMailHtml, systemMailText, typedText } = require("../../services/mail-layout");
const { AppError } = require("../../utils/errors");
const emailWindow = require("../mail/mail/email-window");
const { heldForOne, outsideLanguage } = require("../../shared/notifications/mail/outside-language");
const { onlyLanguage } = require("../site/site_settings/site_switches");

const MODULE = "MOD-67";
/**
 * The topics a client can be told about. QUOTES (14261) is their quote
 * requests made in the portal: the acknowledgement and the status moves. Since
 * 14261 the database no longer spells this list in a CHECK, so THIS is where
 * an unknown topic is refused: the outbox writer only queues the topics
 * notify-portal maps, `deliver` throws on anything else, and the client's own
 * switches are validated against NOTIFY_TOPICS in the portal validator.
 */
const TOPICS = ["MESSAGES", "REQUESTS", "QUOTES", "BILLING", "PROPOSALS", "SHIPMENTS"];

/** Events that are worth a tap on a phone and not an email (B3: "push only for UNDER_REVIEW"). */
const PUSH_ONLY = new Set(["quote_request.under_review", "quote_request.stage_moved"]);

/**
 * A quote request is told to its client by its STAGE (lean revamp §4.2), in
 * the client's words: NEW reads "received", CONTACTED and MEETING "being
 * reviewed", QUOTED "your quotation is ready", WON "accepted", LOST "closed".
 * The legacy status events still fired while `status` is kept in step name
 * the stage they move to; a stage move, a win and a loss read the row's.
 */
const QUOTE_WORDS = { NEW: "received", CONTACTED: "review", MEETING: "review", QUOTED: "quoted", WON: "won", LOST: "lost" };
const EVENT_STAGE = {
  "quote_request.created": "NEW",
  "quote_request.under_review": "CONTACTED",
  "quote_request.clarification_required": "CONTACTED",
  "quote_request.quoted": "QUOTED",
};
const stageOfEvent = (event, row) => EVENT_STAGE[event] || (row && row.stage) || "CONTACTED";

/**
 * A person with no row gets these. Shipment stages are worth a tap on a phone
 * and not worth an inbox: an importer with forty files on the water would
 * otherwise get forty emails a day. Stored as what is OFF, so a topic added
 * later reaches everybody rather than nobody.
 */
const DEFAULTS = { email_off: ["SHIPMENTS"], push_off: [] };

/** A chat conversation emails the same person at most this often. */
const CHAT_EMAIL_EVERY_MIN = 60;
/** An email lists at most this many things, then "and 3 more". */
const EMAIL_LINES = 8;

const canOps = (scope) => !scope || scope === "ALL" || scope === "OPERATIONS";
const canBilling = (scope) => !scope || scope === "ALL" || scope === "BILLING";

/** May someone with this access hear about this topic (and conversation)? */
function sees(scope, topic, thread = null) {
  if (topic === "MESSAGES") return !thread || thread === "general" || canOps(scope);
  if (topic === "BILLING") return canBilling(scope);
  return canOps(scope);
}

const topicsFor = (scope) => TOPICS.filter((t) => sees(scope, t, t === "MESSAGES" ? "general" : null));

function offLists(row) {
  return {
    email_off: row && Array.isArray(row.email_off) ? row.email_off : DEFAULTS.email_off,
    push_off: row && Array.isArray(row.push_off) ? row.push_off : DEFAULTS.push_off,
  };
}

/* ── the client's own settings ─────────────────────────────────────────── */

/** The switches, for the topics this person's access shows them. */
async function settings(c, { clientId, email, scope }) {
  const row = await repo.setting(c, { clientId, email });
  const off = offLists(row);
  return {
    language: (row && row.language) || null,
    topics: topicsFor(scope).map((topic) => ({
      topic,
      email: !off.email_off.includes(topic),
      push: !off.push_off.includes(topic),
    })),
  };
}

/**
 * Save the switches. A topic this person cannot see keeps whatever it was —
 * their access may widen later, and it should come back as they left it.
 */
async function saveSettings(c, { clientId, email, scope, topics = [], language = null }) {
  const row = await repo.setting(c, { clientId, email });
  const off = offLists(row);
  const visible = new Set(topicsFor(scope));
  const chosen = new Map(topics.filter((t) => visible.has(t.topic)).map((t) => [t.topic, t]));
  const next = (list, channel) =>
    TOPICS.filter((topic) => {
      const pick = chosen.get(topic);
      return pick ? pick[channel] === false : list.includes(topic);
    });
  await repo.saveSetting(c, {
    clientId, email, language,
    emailOff: next(off.email_off, "email"),
    pushOff: next(off.push_off, "push"),
  });
  return settings(c, { clientId, email, scope });
}

/** Push readiness for this person: is it configured here, and on how many devices. */
async function devices(c, { portalUserId }) {
  const publicKey = await pushService.getPublicKey().catch(() => null);
  return {
    push: {
      configured: Boolean(publicKey),
      public_key: publicKey || null,
      devices: await repo.countDevices(c, portalUserId),
    },
  };
}

async function subscribe(c, { portalUserId, subscription, userAgent = null }) {
  const s = subscription || {};
  const keys = s.keys || {};
  if (!s.endpoint || !keys.p256dh || !keys.auth) {
    throw new AppError("INVALID_SUBSCRIPTION", "This device could not be registered for notifications", 422);
  }
  await repo.saveDevice(c, {
    portalUserId, endpoint: s.endpoint, p256dh: keys.p256dh, auth: keys.auth,
    userAgent: userAgent ? String(userAgent).slice(0, 300) : null,
    // Which key the browser subscribed with, so a rotated key prunes it rather
    // than failing in silence (push.service, 12770).
    vapidKeyHash: await pushService.currentKeyFingerprint().catch(() => null),
  });
  return { subscribed: true, devices: await repo.countDevices(c, portalUserId) };
}

/** Learn the language the first time a device is allowed, without touching the switches. */
async function rememberLanguage(c, { clientId, email, language }) {
  if (language !== "en" && language !== "fr") return;
  const row = await repo.setting(c, { clientId, email });
  if (row && row.language) return;
  const off = offLists(row);
  await repo.rememberLanguage(c, { clientId, email, language, emailOff: off.email_off, pushOff: off.push_off });
}

async function unsubscribe(c, { portalUserId, endpoint }) {
  await repo.deleteDevice(c, { portalUserId, endpoint });
  return { unsubscribed: true, devices: await repo.countDevices(c, portalUserId) };
}

/** A real push to this person's own devices, and what happened — the Account screen's "Test". */
async function test(c, { portalUserId, lang = "en", tenantName = "" }) {
  const words = COPY[lang === "fr" ? "fr" : "en"];
  const r = await pushService.sendToPortalUser(c, {
    portal_user_id: portalUserId,
    title: tenantName || words.portal,
    body: words.testBody,
    url: "/portal/account",
    tag: "portal-test",
  });
  return { sent: r.sent || 0, failed: r.failed || 0, devices: r.total || 0, reason: r.reason || null };
}

/* ── the words ─────────────────────────────────────────────────────────── */

const NNBSP = "\u202f";

/**
 * Everything a client reads, in their language. French punctuation takes a
 * narrow no-break space before `:` `;` `!` `?`, which is why the colon is a
 * function of the language and never typed inline.
 */
const COPY = {
  en: {
    colon: ": ",
    portal: "Client portal",
    kind: { IMAGE: "Photo", FILE: "File", VOICE: "Voice note", LOCATION: "Location", TEXT: "Message" },
    and: (n) => `and ${n} more`,
    labels: {
      shipment: "Shipment", document: "Document", due: "Send it before", reason: "Reason", supporting: "Supporting documents",
      stage: "Stage", doneOn: "Done on", route: "Route", from: "From", to: "To", total: "Total",
    },
    messages: {
      subject: (n) => (n === 1 ? "We sent you a message" : `We sent you ${n} messages`),
      from: (who) => `${who} wrote to you`,
      lead: (n, ref) => `You have ${n === 1 ? "a message" : `${n} messages`} from our team${ref ? ` about shipment ${ref}` : ""}.`,
      pushMany: (n) => `${n} new messages`,
      cta: "Reply",
    },
    requests: {
      subject: (n) => (n === 1 ? "We are waiting for something from you" : `We are waiting for ${n} things from you`),
      push: (n) => (n === 1 ? "Please send" : `Please send ${n} things`),
      again: "Please send again",
      question: "Question",
      by: (d) => `by ${d}`,
      one: (name) => `Document needed: ${name}`,
      oneAgain: (name) => `Please send again: ${name}`,
      oneQuestion: "We have a question for you",
      lead: "We need the document below to continue. You can take a photo of it or upload a file in your portal.",
      leadAgain: "We could not accept the document you sent. Please send it again in your portal.",
      leadQuestion: "Please answer the question below in your portal.",
      leadMany: "We need the items below to continue. You can send them in your portal.",
      byReply: "We need the document below to continue. Please reply to this email with it attached.",
      byReplyQuestion: "We need the information below to continue. Please reply to this email with your answer.",
      orPortal: "You can also answer in your portal.",
      cta: "Open my documents",
    },
    billing: {
      subject: (n, t) => (n === 1 ? `${t}: a billing update` : `${t}: ${n} billing updates`),
      pushMany: (n) => `${n} billing updates`,
      invoice: (doc, amount, due) => `New invoice ${doc}, ${amount}${due ? `, due ${due}` : ""}`,
      documents: (doc, n) => `Invoice ${doc}: ${n === 1 ? "1 supporting document" : `${n} supporting documents`} to download`,
      paid: (amount) => `Your payment of ${amount} is confirmed. Thank you.`,
      unpaid: (amount) => `We could not confirm your payment of ${amount}`,
      oneInvoice: (doc) => `Your invoice ${doc}`,
      leadInvoice: "Your invoice is ready. You can read it, download it and tell us about your payment in your portal.",
      due: (d) => `Due ${d}`,
      toDownload: (n) => `${n} to download`,
      oneDocuments: (doc) => `Supporting documents for invoice ${doc}`,
      leadDocuments: "The documents that support this invoice are ready to download in your portal.",
      onePaid: "Your payment is confirmed",
      leadPaid: "Thank you. We have received your payment and recorded it on your account.",
      oneUnpaid: "We could not confirm your payment",
      leadUnpaid: "We could not confirm the payment below. Please check it and send us a new proof in your portal.",
      payment: "Payment",
      leadMany: "Here is what is new on your account.",
      cta: "Open billing",
    },
    quotes: {
      subject: (n, t) => (n === 1 ? `${t}: your quote request` : `${t}: ${n} quote request updates`),
      received: (ref) => `We received your request ${ref}. We will come back to you shortly.`,
      review: (ref) => `We are reviewing your request ${ref}`,
      quoted: (ref) => `Your quotation for ${ref} is ready`,
      won: (ref) => `You accepted our quotation for ${ref}. Thank you.`,
      lost: (ref) => `Your request ${ref} is closed`,
      one: {
        received: "We received your quote request", review: "We are reviewing your request", quoted: "Your quotation is ready",
        won: "Thank you for accepting our quotation", lost: "Your quote request is closed",
      },
      leadMany: "Here is what is new on your quote requests.",
      pushMany: (n) => `${n} quote request updates`,
      cta: "Open my quote requests",
    },
    message: {
      subject: (company, ref, tenant) => (ref ? `${company} · ${ref}` : `Message from ${tenant}`),
      heading: (who) => (who ? `${who} wrote to you` : "A message from our team"),
      files: "Files",
      attached: (n) => (n === 1 ? "1 file attached" : `${n} files attached`),
      linked: "Too large to attach. Open it in your portal.",
      cta: "Open your portal",
    },
    quotations: {
      subject: (n) => (n === 1 ? "We sent you a quotation" : `We sent you ${n} quotations`),
      line: (doc) => `Quotation ${doc || ""}`.trim(),
      one: (doc) => `Your quotation ${doc || ""}`.trim(),
      lead: "We have prepared a quotation for you. You can read it and answer it in your portal.",
      leadMany: "We have prepared the quotations below for you. You can read them and answer them in your portal.",
      validUntil: (d) => `Valid until ${d}`,
      pushMany: (n) => `${n} new quotations`,
      cta: "Review the quotation",
      ctaMany: "Review the quotations",
    },
    shipments: {
      subject: (n, t) => (n === 1 ? `${t}: your shipment moved` : `${t}: ${n} shipment updates`),
      one: "Your shipment has moved forward",
      oneSubject: (ref, stage) => `Shipment ${ref}: ${stage}`,
      lead: "A new stage of your shipment is done.",
      leadMany: "Here is how far your shipments have come.",
      sameSubject: (ref, n) => `Shipment ${ref}: ${n} stages done`,
      leadSame: "These stages of your shipment are done.",
      pushSame: (ref, n) => `${ref}: ${n} stages done`,
      pushMany: (n) => `${n} shipment updates`,
      cta: "Track my shipment",
      ctaMany: "Track my shipments",
    },
    footer: (t) => `You receive this because you have access to the ${t} client portal.`,
    manage: "Choose what you are told about",
    testBody: "Notifications are on for this device.",
  },
  fr: {
    colon: `${NNBSP}: `,
    portal: "Portail client",
    kind: { IMAGE: "Photo", FILE: "Fichier", VOICE: "Message vocal", LOCATION: "Position", TEXT: "Message" },
    and: (n) => `et ${n} de plus`,
    labels: {
      shipment: "Expédition", document: "Document", due: "À envoyer avant le", reason: "Motif", supporting: "Justificatifs",
      stage: "Étape", doneOn: "Terminée le", route: "Trajet", from: "De", to: "Vers", total: "Total TTC",
    },
    messages: {
      subject: (n) => (n === 1 ? "Nous vous avons écrit" : `Nous vous avons envoyé ${n} messages`),
      from: (who) => `${who} vous a écrit`,
      lead: (n, ref) => `Vous avez ${n === 1 ? "un message" : `${n} messages`} de notre équipe${ref ? ` au sujet de l'expédition ${ref}` : ""}.`,
      pushMany: (n) => `${n} nouveaux messages`,
      cta: "Répondre",
    },
    requests: {
      subject: (n) => (n === 1 ? "Nous attendons un élément de votre part" : `Nous attendons ${n} éléments de votre part`),
      push: (n) => (n === 1 ? "À envoyer" : `${n} éléments à envoyer`),
      again: "À renvoyer",
      question: "Question",
      by: (d) => `avant le ${d}`,
      one: (name) => `Document attendu${NNBSP}: ${name}`,
      oneAgain: (name) => `À renvoyer${NNBSP}: ${name}`,
      oneQuestion: "Nous avons une question pour vous",
      lead: "Nous avons besoin du document ci-dessous pour continuer. Vous pouvez le photographier ou le déposer depuis votre portail.",
      leadAgain: "Nous n'avons pas pu accepter le document envoyé. Merci de le renvoyer depuis votre portail.",
      leadQuestion: "Merci de répondre à la question ci-dessous depuis votre portail.",
      leadMany: "Nous avons besoin des éléments ci-dessous pour continuer. Vous pouvez les envoyer depuis votre portail.",
      byReply: "Nous avons besoin du document ci-dessous pour continuer. Merci de répondre à cet e-mail en le joignant.",
      byReplyQuestion: "Nous avons besoin de l'information ci-dessous pour continuer. Merci de répondre à cet e-mail.",
      orPortal: "Vous pouvez aussi répondre depuis votre portail.",
      cta: "Ouvrir mes documents",
    },
    billing: {
      subject: (n, t) => (n === 1 ? `${t}${NNBSP}: facturation` : `${t}${NNBSP}: ${n} mises à jour de facturation`),
      pushMany: (n) => `${n} mises à jour de facturation`,
      invoice: (doc, amount, due) => `Nouvelle facture ${doc}, ${amount}${due ? `, échéance le ${due}` : ""}`,
      documents: (doc, n) => `Facture ${doc}${NNBSP}: ${n === 1 ? "1 justificatif" : `${n} justificatifs`} à télécharger`,
      paid: (amount) => `Votre paiement de ${amount} est confirmé. Merci.`,
      unpaid: (amount) => `Nous n’avons pas pu confirmer votre paiement de ${amount}`,
      oneInvoice: (doc) => `Votre facture ${doc}`,
      leadInvoice: "Votre facture est disponible. Vous pouvez la consulter, la télécharger et nous signaler votre paiement depuis votre portail.",
      due: (d) => `Échéance le ${d}`,
      toDownload: (n) => `${n} à télécharger`,
      oneDocuments: (doc) => `Justificatifs de la facture ${doc}`,
      leadDocuments: "Les justificatifs de cette facture sont prêts à être téléchargés depuis votre portail.",
      onePaid: "Votre paiement est confirmé",
      leadPaid: "Nous vous remercions. Nous avons bien reçu votre paiement et l'avons enregistré sur votre compte.",
      oneUnpaid: "Nous n'avons pas pu confirmer votre paiement",
      leadUnpaid: "Nous n'avons pas pu confirmer le paiement ci-dessous. Merci de le vérifier et de nous envoyer un nouveau justificatif depuis votre portail.",
      payment: "Paiement",
      leadMany: "Voici les nouveautés de votre compte.",
      cta: "Ouvrir la facturation",
    },
    quotes: {
      subject: (n, t) => (n === 1 ? `${t}${NNBSP}: votre demande de devis` : `${t}${NNBSP}: ${n} mises à jour de vos demandes de devis`),
      received: (ref) => `Nous avons bien reçu votre demande ${ref}. Nous revenons vers vous rapidement.`,
      review: (ref) => `Nous étudions votre demande ${ref}`,
      quoted: (ref) => `Votre devis pour ${ref} est prêt`,
      won: (ref) => `Vous avez accepté notre devis pour ${ref}. Merci.`,
      lost: (ref) => `Votre demande ${ref} est clôturée`,
      one: {
        received: "Nous avons bien reçu votre demande de devis", review: "Nous étudions votre demande", quoted: "Votre devis est prêt",
        won: "Merci d'avoir accepté notre devis", lost: "Votre demande de devis est clôturée",
      },
      leadMany: "Voici où en sont vos demandes de devis.",
      pushMany: (n) => `${n} mises à jour de vos demandes de devis`,
      cta: "Ouvrir mes demandes de devis",
    },
    message: {
      subject: (company, ref, tenant) => (ref ? `${company} · ${ref}` : `Message de ${tenant}`),
      heading: (who) => (who ? `${who} vous a écrit` : "Un message de notre équipe"),
      files: "Fichiers",
      attached: (n) => (n === 1 ? "1 fichier joint" : `${n} fichiers joints`),
      linked: "Trop volumineux pour être joint. Ouvrez-le depuis votre portail.",
      cta: "Ouvrir votre portail",
    },
    quotations: {
      subject: (n) => (n === 1 ? "Nous vous avons envoyé un devis" : `Nous vous avons envoyé ${n} devis`),
      line: (doc) => `Devis ${doc || ""}`.trim(),
      one: (doc) => `Votre devis ${doc || ""}`.trim(),
      lead: "Nous avons préparé un devis pour vous. Vous pouvez le consulter et y répondre depuis votre portail.",
      leadMany: "Nous avons préparé les devis ci-dessous pour vous. Vous pouvez les consulter et y répondre depuis votre portail.",
      validUntil: (d) => `Valable jusqu'au ${d}`,
      pushMany: (n) => `${n} nouveaux devis`,
      cta: "Consulter le devis",
      ctaMany: "Consulter les devis",
    },
    shipments: {
      subject: (n, t) => (n === 1 ? `${t}${NNBSP}: votre expédition avance` : `${t}${NNBSP}: ${n} étapes terminées`),
      one: "Votre expédition avance",
      oneSubject: (ref, stage) => `Expédition ${ref}${NNBSP}: ${stage}`,
      lead: "Une nouvelle étape de votre expédition est terminée.",
      leadMany: "Voici où en sont vos expéditions.",
      sameSubject: (ref, n) => `Expédition ${ref}${NNBSP}: ${n} étapes terminées`,
      leadSame: "Ces étapes de votre expédition sont terminées.",
      pushSame: (ref, n) => `${ref}${NNBSP}: ${n} étapes terminées`,
      pushMany: (n) => `${n} étapes terminées`,
      cta: "Suivre mon expédition",
      ctaMany: "Suivre mes expéditions",
    },
    footer: (t) => `Vous recevez ce message car vous avez accès au portail client ${t}.`,
    manage: "Choisir mes notifications",
    testBody: "Les notifications sont activées sur cet appareil.",
  },
};

/** "2026-10-30" → "30/10/2026": a date a person reads is day-first (CLAUDE.md). */
function dmy(value) {
  if (!value) return null;
  const s = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

/** 1250000, "XAF" → "1 250 000 XAF" (fr) / "1,250,000 XAF" (en). */
function money(n, currency, lang) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(currency || "");
  const text = new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 2 }).format(v);
  return `${text} ${currency || ""}`.trim();
}

/** One send point for everything the portal emails about a conversation or a request. */
const SEND_POINT = "portal.notify";
const clean = (email) => String(email || "").trim().toLowerCase();

const clip = (s, n = 140) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** A labelled fact, or nothing when there is nothing to say. */
const fact = (label, value) => (value ? { label, value: String(value) } : null);

/** The journey, drawn large; a file with one end missing has none to draw. */
function routeHero(lang, from, to, note = "") {
  const l = COPY[lang].labels;
  return from && to ? { kind: "route", from: { label: l.from, place: from }, to: { label: l.to, place: to }, note } : null;
}

/* ── what each topic says ──────────────────────────────────────────────── */

/**
 * The rows of one batch, resolved against what is true NOW, or, for MESSAGES,
 * the ids to check per person. `lines(lang)` is what a phone shows; the email
 * says more: `one(lang)` is the whole mail when the batch is about one thing,
 * and `entries(lang)` the list when it is about several.
 */
async function resolve(c, { clientId, topic, rows }) {
  const idsOf = (prefixes) =>
    rows
      .filter((r) => prefixes.some((p) => r.item_ref.startsWith(`${p}:`)))
      .map((r) => r.item_ref.slice(r.item_ref.indexOf(":") + 1));

  if (topic === "MESSAGES") return { messageIds: idsOf(["client_message"]) };

  if (topic === "REQUESTS") {
    const found = await repo.requests(c, { clientId, ids: idsOf(["client_request"]) });
    return {
      found,
      count: found.length,
      lines: (lang) => {
        const w = COPY[lang].requests;
        return found.map((r) => {
          const name = requestName(r, lang);
          const bits = [r.status === "REJECTED" ? `${w.again}${COPY[lang].colon}${name}` : name];
          if (r.dossier_ref) bits.push(r.dossier_ref);
          if (r.status !== "REJECTED" && r.due_on) bits.push(w.by(dmy(r.due_on)));
          if (r.status === "REJECTED" && r.review_note) bits.push(clip(r.review_note, 160));
          return bits.join(" · ");
        });
      },
      push: (lang, lines) => {
        const w = COPY[lang].requests;
        return found.length === 1
          ? found[0].status === "REJECTED" ? lines[0] : `${w.push(1)}${COPY[lang].colon}${lines[0]}`
          : w.push(found.length);
      },
      one: (lang) => {
        if (found.length !== 1) return null;
        const w = COPY[lang].requests;
        const l = COPY[lang].labels;
        const r = found[0];
        const again = r.status === "REJECTED";
        const question = r.kind === "INFO";
        const name = requestName(r, lang);
        return {
          heading: again ? w.oneAgain(name) : question ? w.oneQuestion : w.one(name),
          reference: r.dossier_ref,
          preheader: question ? clip(name) : "",
          lead: [again ? w.leadAgain : question ? w.leadQuestion : w.lead],
          hero: question ? { kind: "quote", text: name } : null,
          facts: [
            question ? null : fact(l.document, name),
            fact(l.shipment, r.dossier_ref),
            again ? fact(l.reason, clip(r.review_note, 400)) : fact(l.due, kit(lang).day(r.due_on, { year: "always" })),
          ],
        };
      },
      entries: (lang) => {
        const w = COPY[lang].requests;
        return found.map((r) => {
          const again = r.status === "REJECTED";
          const name = requestName(r, lang);
          const more = again ? clip(r.review_note, 160) : r.due_on ? w.by(dmy(r.due_on)) : null;
          return { title: again ? w.oneAgain(name) : name, note: [r.dossier_ref, more].filter(Boolean).join(" · ") };
        });
      },
      path: () => "/portal/documents",
    };
  }

  if (topic === "BILLING") {
    const invoiceIds = [...new Set(idsOf(["invoice", "final_invoice"]))];
    const [invoices, proofs] = await Promise.all([
      invoiceIds.length ? repo.invoices(c, { clientId, ids: invoiceIds }) : [],
      repo.proofs(c, { clientId, ids: idsOf(["payment_proof"]) }),
    ]);
    const byId = new Map(invoices.map((i) => [i.invoice_id, i]));
    const byProof = new Map(proofs.map((p) => [p.payment_proof_id, p]));
    // In the order they happened; one line per thing, however many events it had.
    const entries = [];
    const seen = new Set();
    for (const r of rows) {
      const id = r.item_ref.slice(r.item_ref.indexOf(":") + 1);
      const key = `${r.event_key}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (r.event_key === "invoice.posted" && byId.has(id)) entries.push({ kind: "invoice", row: byId.get(id) });
      else if (r.event_key === "invoice_bundle.published" && byId.has(id) && byId.get(id).documents > 0) {
        entries.push({ kind: "documents", row: byId.get(id) });
      } else if (r.event_key.startsWith("payment_proof.") && byProof.has(id)) {
        entries.push({ kind: byProof.get(id).status === "CONFIRMED" ? "paid" : "unpaid", row: byProof.get(id) });
      }
    }
    const invoiceOnly = entries.filter((e) => e.kind === "invoice" || e.kind === "documents");
    const onlyInvoice = invoiceOnly.length === entries.length && new Set(invoiceOnly.map((e) => e.row.invoice_id)).size === 1;
    return {
      count: entries.length,
      lines: (lang) => {
        const w = COPY[lang].billing;
        return entries.map(({ kind, row }) => {
          if (kind === "invoice") return w.invoice(row.doc_number, money(row.total_ttc, row.currency, lang), dmy(row.payment_due_on));
          if (kind === "documents") return w.documents(row.doc_number, row.documents);
          if (kind === "paid") return w.paid(money(row.amount, row.currency, lang));
          const why = row.review_note ? `${COPY[lang].colon}${clip(row.review_note, 160)}` : "";
          return `${w.unpaid(money(row.amount, row.currency, lang))}${why}`;
        });
      },
      push: (lang, lines) => (entries.length === 1 ? lines[0] : COPY[lang].billing.pushMany(entries.length)),
      one: (lang) => {
        // An invoice and its supporting documents in one window are one piece
        // of news about one invoice.
        if (!entries.length || !(entries.length === 1 || onlyInvoice)) return null;
        const w = COPY[lang].billing;
        const l = COPY[lang].labels;
        const { row } = entries[0];
        const has = (kind) => entries.some((e) => e.kind === kind);
        if (has("invoice") || has("documents")) {
          const due = kit(lang).day(row.payment_due_on, { year: "always" });
          return {
            heading: has("invoice") ? w.oneInvoice(row.doc_number) : w.oneDocuments(row.doc_number),
            lead: [has("invoice") ? w.leadInvoice : w.leadDocuments],
            hero: has("invoice") ? { kind: "amount", label: l.total, value: money(row.total_ttc, row.currency, lang), note: due ? w.due(due) : "" } : null,
            facts: [has("documents") ? fact(l.supporting, w.toDownload(row.documents)) : null],
          };
        }
        const paid = has("paid");
        return {
          heading: paid ? w.onePaid : w.oneUnpaid,
          lead: [paid ? w.leadPaid : w.leadUnpaid],
          hero: { kind: "amount", label: w.payment, value: money(row.amount, row.currency, lang) },
          facts: [paid ? null : fact(l.reason, clip(row.review_note, 400))],
        };
      },
      path: () =>
        onlyInvoice && entries.length ? `/portal/billing?invoice=${entries[0].row.invoice_id}` : "/portal/billing",
    };
  }

  if (topic === "QUOTES") {
    const found = await repo.quoteRequests(c, { clientId, ids: [...new Set(idsOf(["quote_request"]))] });
    const byId = new Map(found.map((q) => [q.quote_request_id, q]));
    // One line per event, in the order they happened: "received" and later
    // "quoted" for the same request are two different things to say.
    const entries = [];
    const seen = new Set();
    for (const r of rows) {
      const id = r.item_ref.slice(r.item_ref.indexOf(":") + 1);
      const key = `${r.event_key}:${id}`;
      if (seen.has(key) || !byId.has(id)) continue;
      seen.add(key);
      entries.push({ event: r.event_key, row: byId.get(id) });
    }
    return {
      count: entries.length,
      lines: (lang) => entries.map(({ event, row }) => COPY[lang].quotes[QUOTE_WORDS[stageOfEvent(event, row)] || "review"](row.public_ref || "")),
      push: (lang, lines) => (entries.length === 1 ? lines[0] : COPY[lang].quotes.pushMany(entries.length)),
      one: (lang) => {
        if (entries.length !== 1) return null;
        const w = COPY[lang].quotes;
        const { event, row } = entries[0];
        const says = QUOTE_WORDS[stageOfEvent(event, row)] || "review";
        return {
          heading: w.one[says], reference: row.public_ref, lead: [w[says](row.public_ref || "")],
          hero: routeHero(lang, row.origin_location, row.destination_location),
        };
      },
      path: () => "/portal/requests",
    };
  }

  if (topic === "PROPOSALS") {
    // The offers switch: commercial quotations (meeting 6, PR 4), which since
    // the lean revamp are every offer a client is sent. Each opens on its own
    // page in the portal's Quotations.
    const quotes = await repo.quotations(c, { clientId, ids: idsOf(["quotation"]) });
    const count = quotes.length;
    return {
      count,
      copyKey: "quotations",
      lines: (lang) => quotes.map((q) => COPY[lang].quotations.line(q.doc_number)),
      push: (lang, lines) => (count === 1 ? lines[0] : COPY[lang].quotations.pushMany(count)),
      one: (lang) => {
        if (count !== 1) return null;
        const w = COPY[lang].quotations;
        const [q] = quotes;
        const until = kit(lang).day(q.valid_until, { year: "always" });
        return {
          heading: w.one(q.doc_number), lead: [w.lead],
          hero: Number(q.total_ttc) > 0
            ? { kind: "amount", label: COPY[lang].labels.total, value: money(q.total_ttc, q.currency, lang), note: until ? w.validUntil(until) : "" }
            : null,
        };
      },
      entries: (lang) => quotes.map((q) => {
        const until = kit(lang).day(q.valid_until, { year: "always" });
        return {
          title: COPY[lang].quotations.line(q.doc_number),
          note: [Number(q.total_ttc) > 0 ? money(q.total_ttc, q.currency, lang) : null, until ? COPY[lang].quotations.validUntil(until) : null].filter(Boolean).join(" · "),
        };
      }),
      path: () => (count === 1 ? `/portal/quotations/${quotes[0].quotation_id}` : "/portal/quotations"),
    };
  }

  // SHIPMENTS
  const found = await repo.stages(c, { clientId, ids: idsOf(["milestone_instance"]) });
  const files = new Set(found.map((s) => s.dossier_id));
  return {
    count: found.length,
    lines: (lang) => found.map((s) => `${s.dossier_ref}${COPY[lang].colon}${stageName(s, lang)}`),
    push: (lang, lines) => {
      if (found.length === 1) return lines[0];
      const w = COPY[lang].shipments;
      return files.size === 1 ? w.pushSame(found[0].dossier_ref, found.length) : w.pushMany(found.length);
    },
    // Several stages of ONE shipment: it is named, and never called "your shipments".
    same: (lang) => {
      if (files.size !== 1) return null;
      const w = COPY[lang].shipments;
      return { heading: w.sameSubject(found[0].dossier_ref, found.length), lead: [w.leadSame], cta: w.cta };
    },
    one: (lang) => {
      if (found.length !== 1) return null;
      const w = COPY[lang].shipments;
      const l = COPY[lang].labels;
      const [s] = found;
      return {
        heading: w.one, subject: w.oneSubject(s.dossier_ref, stageName(s, lang)), reference: s.dossier_ref, lead: [w.lead],
        hero: routeHero(lang, s.origin, s.destination),
        facts: [fact(l.stage, stageName(s, lang)), fact(l.doneOn, kit(lang).day(s.completed_at, { year: "always" }))],
      };
    },
    entries: (lang) => found.map((s) => ({
      title: stageName(s, lang),
      note: [s.dossier_ref, kit(lang).day(s.completed_at, { year: "always" })].filter(Boolean).join(" · "),
    })),
    path: () => (files.size === 1 ? `/portal/shipments/${[...files][0]}` : "/portal/shipments"),
  };
}

/** What a client is asked for: the document's name, or the question itself. */
const requestName = (r, lang) =>
  (lang === "fr" ? r.doc_type_fr : r.doc_type_en) || r.doc_type_en || r.title || COPY[lang].requests.question;

const stageName = (s, lang) => (lang === "en" && s.label_en) || s.label;

/** What a team reply says, or what was sent when it has no words. */
function replyWords(m, lang, max) {
  const w = COPY[lang];
  const kind = m.attachment_kind || (m.has_location ? "LOCATION" : "TEXT");
  return clip(m.body, max) || w.kind[kind] || w.kind.TEXT;
}

/** One team reply as a line: "Awa: the truck left". */
function replyLine(m, lang) {
  const what = replyWords(m, lang);
  return m.author ? `${m.author}${COPY[lang].colon}${what}` : what;
}

/* ── the email ─────────────────────────────────────────────────────────── */

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

/**
 * The tenant's name, colour and logo, and the origin a link must point at —
 * the tenant's own public host when it has one, so a link does not open in
 * the staff app installed on the workspace host (registry.publicSurfaceOrigin).
 */
async function context(c, tenant) {
  let brand = {};
  try {
    brand = (await branding.getBranding(c)) || {};
  } catch (err) {
    logger.warn({ err }, "[portal-notify] branding unreadable — sending with the defaults");
  }
  let origin = null;
  try {
    origin = await registry.publicSurfaceOrigin(tenant.tenant_id);
    if (!origin) {
      const ws = await registry.workspaceOrigin(tenant.tenant_id);
      origin = ws && ws.origin;
    }
  } catch (err) {
    logger.warn({ err }, "[portal-notify] host lookup failed — links use the conventional workspace host");
  }
  if (!origin) origin = `https://${tenant.slug}.${config.APP_BASE_DOMAIN}`;
  const logo = brand.logoUrl ? (String(brand.logoUrl).startsWith("/") ? `${origin}${brand.logoUrl}` : String(brand.logoUrl)) : null;
  return {
    name: brand.name || tenant.slug,
    primary: HEX.test(String(brand.primary || "")) ? brand.primary : "#1f2937",
    onPrimary: HEX.test(String(brand.primaryForeground || "")) ? brand.primaryForeground : "#ffffff",
    logo: logo && /^https:\/\//.test(logo) ? logo : null,
    origin,
  };
}

/**
 * THE client email: the frame every email wears (services/mail-layout.js) in
 * the tenant's logo and colour, opened by their first name, with what happened, the one
 * thing it is about, and a button back to the portal. Every email a client gets
 * from the portal is built here: the automatic notices and, since 14261, a team
 * message sent by hand ("Send by email"), which adds `body`, the message itself
 * with its paragraphs kept. One layout, not a second template that drifts.
 *
 * `mail` is what `messageFor` (or the hand-sent message) has to say, as plain
 * text: the frame escapes every word of it. Without a `link` it goes to somebody
 * who has no portal to open, and says nothing of one.
 */
function compose({ ctx, lang, mail, link, body = null, name = null }) {
  const w = COPY[lang];
  // By name when we have it, unless the colleague's own message already greets.
  const greeting = opensWithGreeting(body) ? null : greetingTo(lang, name);
  const words = {
    lang,
    heading: mail.heading,
    reference: mail.reference || "",
    preheader: mail.preheader || "",
    lead: [greeting, typedText(body), ...(mail.lead || [])].filter(Boolean),
    hero: mail.hero || null,
    facts: (mail.facts || []).filter((f) => f && f.value),
    entries: mail.entries && mail.entries.length ? { items: mail.entries, more: mail.more || "" } : null,
    ...(link
      ? { action: { href: link, label: mail.cta }, footer: w.footer(ctx.name), footerLink: { href: `${ctx.origin}/portal/account`, label: w.manage } }
      : {}),
  };
  return { html: systemMailHtml({ ...words, brand: ctx }), text: systemMailText(words) };
}

/* ── delivery ──────────────────────────────────────────────────────────── */

function isOff(person, channel, topic) {
  const off = offLists(person);
  return (channel === "email" ? off.email_off : off.push_off).includes(topic);
}

/** `only`: the one language the admin console allows the portal, else null. */
const languageOf = (person, profile, only) => {
  const l = only || person.language || (profile && profile.preferred_language);
  return l === "fr" ? "fr" : "en";
};

/**
 * One person's message for a batch, or null when there is nothing for them.
 * MESSAGES are per person — only the replies they have not read; everything
 * else is the same batch for everybody who may see it.
 */
async function messageFor(c, { person, topic, thread, batch, lang, ctx, clientId, channel = "push" }) {
  const w = COPY[lang];
  if (topic === "MESSAGES") {
    let unread = batch.messageIds.length
      ? await repo.unreadReplies(c, {
          clientId, thread, portalUserId: person.portal_user_id, since: person.granted_at, ids: batch.messageIds,
        })
      : [];
    // A reply the team already sent this person by hand ("Send by email",
    // 14261) is not news in the next automatic email.
    const byHand = channel === "email"
      ? await repo.manuallySent(c, { email: person.email, ids: unread.map((m) => m.message_id) })
      : new Set();
    if (byHand.size) unread = unread.filter((m) => !byHand.has(m.message_id));
    if (!unread.length) return null;
    const ref = unread[unread.length - 1].dossier_ref || null;
    const last = replyLine(unread[unread.length - 1], lang);
    const only = unread.length === 1 ? unread[0] : null;
    // One message is read where it lands; several are listed, newest last.
    const heading = only && only.author ? w.messages.from(only.author) : w.messages.subject(unread.length);
    return {
      heading,
      reference: ref,
      preheader: last,
      lead: [w.messages.lead(unread.length, ref)],
      hero: only ? { kind: "quote", text: replyWords(only, lang, 600), by: only.author || "" } : null,
      entries: only ? null : unread.slice(-EMAIL_LINES).map((m) => ({ title: replyWords(m, lang), note: m.author || "" })),
      more: unread.length > EMAIL_LINES ? w.and(unread.length - EMAIL_LINES) : null,
      cta: w.messages.cta,
      path: `/portal?chat=${thread || "general"}`,
      pushTitle: ref ? `${ctx.name} · ${ref}` : ctx.name,
      pushBody: only ? last : `${w.messages.pushMany(unread.length)}${w.colon}${last}`,
      urgency: "high",
    };
  }
  if (!batch.count) return null;
  const all = batch.lines(lang);
  // A batch may name its own copy (PROPOSALS reads as quotations).
  const key = batch.copyKey || topic.toLowerCase();
  const one = batch.one ? batch.one(lang) : null;
  const items = one ? null : batch.entries ? batch.entries(lang) : all.map((title) => ({ title }));
  const same = !one && batch.same ? batch.same(lang) : null;
  return {
    preheader: all.slice(0, 2).join(" · "),
    ...(one || {
      heading: same ? same.heading : w[key].subject(all.length, ctx.name),
      lead: same ? same.lead : [w[key].leadMany],
      entries: items.slice(0, EMAIL_LINES),
      more: items.length > EMAIL_LINES ? w.and(items.length - EMAIL_LINES) : null,
    }),
    cta: (same && same.cta) || (!one && w[key].ctaMany) || w[key].cta,
    path: batch.path(),
    pushTitle: ctx.name,
    pushBody: batch.push(lang, all),
    urgency: "normal",
  };
}

/**
 * The rows that would tell somebody by email what an email has just brought
 * them. Sending an invoice with its supporting bills emails the client and
 * shares the same documents here (BIL-05), and so does asking them for
 * something (MAI-40): whoever received it is not written to again a minute
 * later. Everybody else, and every phone, still hears.
 */
const BY_HAND = { "invoice_bundle.published": "emailedPackages", "client_request.created": "emailedRequests" };
async function hadByEmail(c, rows) {
  const idOf = (r) => String(r.item_ref).split(":")[1];
  const sent = {};
  for (const [event, read] of Object.entries(BY_HAND)) {
    const ids = [...new Set(rows.filter((r) => r.event_key === event).map(idOf))];
    if (ids.length) sent[event] = await repo[read](c, ids);
  }
  if (!Object.keys(sent).length) return null;
  return (r, email) => {
    const readers = sent[r.event_key] && sent[r.event_key].get(idOf(r));
    return Boolean(readers && readers.has(clean(email)));
  };
}

/**
 * Send what is waiting for one client, topic (and conversation), on the
 * channels of this stage. Throws after trying everybody when a send failed,
 * so the job is retried; what did go out is claimed and is not repeated.
 */
async function deliver(c, { tenant, clientId, topic, thread = null, stage }) {
  if (!TOPICS.includes(topic)) throw new Error(`portal-notify: unknown topic ${topic}`);
  const channels = stage === "both" ? ["push", "email"] : [stage];
  const out = { pushed: 0, emailed: 0, people: 0, failed: 0, stale: [] };
  let failure = null;

  const everybody = await repo.audience(c, { clientId });
  const people = everybody.filter((p) => sees(p.scope, topic, thread));
  out.people = people.length;
  const profile = await repo.clientProfile(c, clientId);
  const only = await onlyLanguage(c);
  let ctx = null;

  for (const channel of channels) {
    const rows = await repo.waiting(c, { clientId, topic, thread, channel });
    if (!rows.length) continue;
    const lastId = rows[rows.length - 1].outbox_id;
    // A push-only event (a quote request "under review") is marked done on the
    // email channel with the rest of its batch, but never written into one.
    const told = channel === "email" ? rows.filter((r) => !PUSH_ONLY.has(r.event_key)) : rows;
    const batch = await resolve(c, { clientId, topic, rows: told });
    const hadIt = channel === "email" ? await hadByEmail(c, told) : null;
    if (people.length) ctx = ctx || (await context(c, tenant));

    for (const person of people) {
      if (isOff(person, channel, topic)) continue;
      if (channel === "push" && !Number(person.devices)) continue;
      const lang = languageOf(person, profile, only);
      const news = hadIt ? told.filter((r) => !hadIt(r, person.email)) : told;
      const theirs = news.length === told.length ? batch : await resolve(c, { clientId, topic, rows: news });
      const msg = await messageFor(c, { person, topic, thread, batch: theirs, lang, ctx, clientId, channel });
      if (!msg) continue;
      const scopeKey = `${channel}:${topic}:${thread || "-"}`;
      if (channel === "email" && topic === "MESSAGES" &&
          (await repo.recentlyTold(c, { email: person.email, channel: "EMAIL", topic, keyPrefix: `${scopeKey}:`, minutes: CHAT_EMAIL_EVERY_MIN }))) {
        continue;
      }
      const claimed = await repo.claim(c, { clientId, email: person.email, channel: channel.toUpperCase(), topic, key: `${scopeKey}:${lastId}` });
      if (!claimed) continue;
      const link = `${ctx.origin}${msg.path}`;
      try {
        if (channel === "push") {
          const r = await pushService.sendToPortalUser(c, {
            portal_user_id: person.portal_user_id,
            title: msg.pushTitle,
            body: msg.pushBody,
            url: msg.path,
            // One notification per conversation or topic on the phone: the
            // newest replaces the last and still alerts.
            tag: `${topic.toLowerCase()}:${thread || "all"}`,
            renotify: true,
            urgency: msg.urgency,
          });
          if (r.failed && !r.sent) throw new Error(`push failed on ${r.failed} device(s)`);
          out.pushed += r.sent ? 1 : 0;
        } else {
          await emailService.send(c, {
            to: person.email,
            subject: msg.subject || [msg.heading, msg.reference].filter(Boolean).join(" · "),
            ...compose({ ctx, lang, mail: msg, link, name: person.full_name }),
            purpose: "NOTIFICATIONS",
            moduleKey: MODULE,
            sendPoint: SEND_POINT,
            language: lang,
            signature: "none",
          });
          out.emailed += 1;
        }
      } catch (err) {
        failure = failure || err;
        out.failed += 1;
        await repo.release(c, claimed).catch((e) => logger.warn({ err: e }, "[portal-notify] claim not released"));
        logger.warn({ err, clientId, topic, channel }, "[portal-notify] a send failed; the job will retry it");
      }
    }
    if (!failure) await repo.markDone(c, { ids: rows.map((r) => r.outbox_id), channel });
  }

  try {
    await repo.sweep(c);
    out.stale = await repo.staleGroups(c);
  } catch (err) {
    logger.warn({ err }, "[portal-notify] housekeeping failed; nothing was lost");
  }
  if (failure) throw failure;
  return out;
}

/* ── the team's view ───────────────────────────────────────────────────── */

/**
 * Who at a client can be reached, and how — for staff (and the AI) asking
 * "will they see this?". Emails and switches only; never an endpoint.
 */
async function staffReach(c, { clientId }) {
  const people = await repo.audience(c, { clientId });
  return people.map((p) => {
    const off = offLists(p);
    const topics = topicsFor(p.scope);
    return {
      email: p.email,
      full_name: p.full_name || null,
      access_scope: p.scope,
      devices: Number(p.devices) || 0,
      email_topics: topics.filter((t) => !off.email_off.includes(t)),
      push_topics: topics.filter((t) => !off.push_off.includes(t)),
    };
  });
}

/**
 * Who at a client hears about something new under this topic: they have signed
 * in at least once, their access shows it, and the email or a phone is on. An
 * empty list means nobody is told, whatever is written in the portal, and a
 * screen that says "sent" would be saying so of nothing (31/12/2026).
 */
async function toldOf(c, { clientId, topic }) {
  return (await staffReach(c, { clientId }))
    .filter((p) => p.email_topics.includes(topic) || (p.devices > 0 && p.push_topics.includes(topic)))
    .map((p) => ({ name: p.full_name, email: p.email }));
}

/* ── "Send by email" on a team message (tenant review 29 Sep 2026, D8) ──── */

/** What a mail server reliably takes; past this a file goes as a portal link. */
const MAIL_ATTACH_MAX_BYTES = 15 * 1024 * 1024;

const isExpired = (p, now = Date.now()) => !!p.expires_at && Date.parse(p.expires_at) <= now;

/**
 * Who at the client may receive a team message by hand: everyone with an
 * active, unexpired grant who can see that conversation (a Billing-only
 * colleague has General only), whose login is not DISABLED. Unlike the
 * automatic sender, someone who switched message emails off or has not signed
 * in yet IS here — a deliberate send is the team writing to them — but a
 * removed grant or a disabled login never is.
 */
function sendable(people, thread) {
  return people.filter((p) => sees(p.scope, "MESSAGES", thread) && !isExpired(p) && p.status !== "DISABLED");
}

async function recipientsFor(c, { messageId }) {
  const m = await repo.teamMessage(c, { messageId });
  if (!m || m.direction !== "STAFF") throw new AppError("NOT_FOUND", "That team message was not found", 404);
  const thread = m.dossier_id ? String(m.dossier_id) : "general";
  const people = sendable(await repo.reachList(c, { clientId: m.client_id }), thread);
  return {
    message: m,
    thread,
    recipients: people.map((p) => ({
      email: p.email,
      full_name: p.full_name || null,
      signed_in: !!p.last_login_at,
      emails_off: offLists(p).email_off.includes("MESSAGES"),
      language: p.language || null,
    })),
  };
}

/** What the client's language and name make of a message's own subject. */
const messageSubject = ({ lang, profile, ctx, ref }) =>
  COPY[lang].message.subject(profile && profile.name ? profile.name : ctx.name, ref, ctx.name);

/** The assistant's path has no request tenant on hand; the ambient context does. */
async function tenantOf(tenant) {
  const where = tenant || (await registry.resolveBySlug(requestContext.getTenant()));
  if (!where) throw new AppError("TENANT_REQUIRED", "The workspace could not be resolved", 500);
  return where;
}

/** What "Send by Email" opens on (MAI-40): who may receive it, and the top of the window. `send` is `sendContext(req)`. */
async function messageWindow(c, { messageId, tenant = null, send }) {
  const { message: m, thread, recipients } = await recipientsFor(c, { messageId });
  const profile = await repo.clientProfile(c, m.client_id);
  const ctx = await context(c, await tenantOf(tenant));
  const refs = [m.dossier_id ? `dossier:${m.dossier_id}` : null, `client:${m.client_id}`].filter(Boolean);
  return {
    recipients,
    thread,
    email: {
      refs,
      subject: messageSubject({ lang: languageOf({}, profile, await onlyLanguage(c)), profile, ctx, ref: m.dossier_ref }),
      ...(await emailWindow.opening(c, {
        ctx: send, sendPoint: SEND_POINT, purpose: "NOTIFICATIONS", file: refs[0], addresses: recipients.map((r) => r.email),
      })),
    },
  };
}

/** Everybody on the same email: a conversation, or people in copy, who would otherwise get it once per person. */
const onOneEmail = (window) =>
  Boolean(window && ((window.into && window.into.thread) || ((window.choice && window.choice.cc) || []).length || ((window.choice && window.choice.bcc) || []).length));

/**
 * Email one team message NOW, whatever the automatic rules say (D8): the
 * tenant's layout (`compose`, the one every portal email uses), "<company> ·
 * <shipment ref>" or "Message from <tenant>" as the subject, the message
 * itself with the shipment and route it is about, its files attached (a portal
 * link for what will not fit), the sender's own signature
 * (`signature: "auto"` with the sender as actor), a reply-to that reaches the
 * sender, and a button back to the conversation.
 *
 * ONCE PER CLICK. Each recipient is claimed in `portal_notify_sent` under the
 * request's own key before the send, so a double click or a retried request
 * finds the claim taken and sends nothing again; a failed send gives its claim
 * back. The claim IS the record on the message ("Emailed to … by …"), and the
 * send is in the audit ledger. NEVER FROM TEST: refused here, and the email
 * service suppresses a sandbox connection on its own as well.
 *
 * `window` is what the sender chose (email-window.js): the mailbox, the people
 * in copy, the conversation. One email each, in each one's language, until
 * somebody is in copy or it goes into a conversation: then it is one email to
 * them all, in the client's language.
 */
async function emailTeamMessage(c, { messageId, recipients = [], requestKey, actor = {}, tenant = null, env = "live", window = null }) {
  if (env === "sandbox" || (c && c[Symbol.for("praxis.conn.env")] === "sandbox")) {
    throw new AppError("SANDBOX_NO_EMAIL", "Nothing is emailed from TEST. Switch to LIVE to send this to the client.", 409);
  }
  if (!requestKey) throw new AppError("VALIDATION_ERROR", "request_key is required", 422);
  const { message: m, thread, recipients: allowed } = await recipientsFor(c, { messageId });
  const byEmail = new Map(allowed.map((r) => [clean(r.email), r]));
  const wanted = [...new Set(recipients.map(clean))];
  const refused = wanted.filter((e) => !byEmail.has(e));
  if (refused.length) {
    throw new AppError(
      "RECIPIENT_NOT_ALLOWED",
      `${refused.join(", ")} cannot receive this conversation. Only the client's portal users who can see it can receive it.`,
      422,
      { recipients: refused },
    );
  }

  const ctx = await context(c, await tenantOf(tenant));
  const profile = await repo.clientProfile(c, m.client_id);
  const route = [m.origin, m.destination].filter(Boolean).join(" → ") || null;
  const link = `${ctx.origin}/portal?chat=${thread}`;

  // The files, read once for everybody: attached while they fit, linked after.
  const attachments = [];
  const linked = [];
  let total = 0;
  for (const a of m.attachments || []) {
    const name = a.file_name || a.original_name || "attachment";
    const size = Number(a.byte_size) || 0;
    if (size && total + size <= MAIL_ATTACH_MAX_BYTES) {
      try {
        const content = await storage.get(a.storage_path);
        attachments.push({ filename: name, content, contentType: a.mime_type || undefined });
        total += content.length;
        continue;
      } catch (err) {
        logger.warn({ err, attachmentId: a.attachment_id }, "[portal-notify] attachment unreadable — sent as a portal link instead");
      }
    }
    linked.push(name);
  }

  const sentBy = await resolveActorId(c, actor.user_id);
  const only = await onlyLanguage(c);
  const out = { emailed: [], already: [], failed: [] };
  let refusal = null;
  for (const group of onOneEmail(window) ? [wanted] : wanted.map((email) => [email])) {
    const claims = [];
    const to = [];
    for (const email of group) {
      const claim = await repo.claimManual(c, { clientId: m.client_id, email, messageId, requestKey, sentBy });
      if (claim) {
        claims.push(claim);
        to.push(email);
      } else out.already.push(email);
    }
    if (!to.length) continue;
    const person = to.length === 1 ? byEmail.get(to[0]) : {};
    const lang = languageOf(person, profile, only);
    const w = COPY[lang].message;
    const l = COPY[lang].labels;
    const mail = {
      heading: w.heading(m.author_name),
      reference: m.dossier_ref,
      preheader: clip(m.body),
      facts: [
        fact(l.shipment, m.dossier_ref),
        fact(l.route, route),
        fact(w.files, attachments.length ? w.attached(attachments.length) : null),
      ],
      entries: linked.map((title) => ({ title, note: w.linked })),
      cta: w.cta,
    };
    try {
      const sent = await emailWindow.post(c, {
        ...window,
        sendPoint: SEND_POINT,
        about: `client:${m.client_id}`,
        signed: true,
        email: {
          to: to.length === 1 ? to[0] : to,
          subject: messageSubject({ lang, profile, ctx, ref: m.dossier_ref }),
          ...compose({ ctx, lang, mail, link, body: m.body || "", name: person.full_name }),
          files: attachments,
        },
        // From a mailbox an answer comes back to it by itself.
        through: {
          replyTo: m.author_email || undefined,
          purpose: "NOTIFICATIONS",
          moduleKey: MODULE,
          entityRef: `client_message:${messageId}`,
          actorUserId: actor.user_id || null,
          signature: "auto",
          language: lang,
        },
      }, { email: emailService });
      if (sent.suppressed) throw new AppError("SANDBOX_NO_EMAIL", "Nothing is emailed from TEST.", 409);
      out.emailed.push(...to);
    } catch (err) {
      for (const claim of claims) {
        await repo.release(c, claim).catch((e) => logger.warn({ err: e }, "[portal-notify] manual claim not released"));
      }
      logger.warn({ err, messageId }, "[portal-notify] a deliberate message email failed");
      // The mailbox's own answer ("sign in again"), which the sender can act on.
      if (window && window.into && err instanceof AppError) refusal = err;
      out.failed.push(...to);
    }
  }

  if (out.emailed.length) {
    await audit(c, {
      actorUserId: sentBy,
      action: "client_message.emailed",
      moduleKey: MODULE,
      entityRef: `client_message:${messageId}`,
      after: { client_id: m.client_id, recipients: out.emailed, attachments: attachments.length, linked: linked.length },
    });
  }
  if (!out.emailed.length && out.failed.length) {
    throw refusal || new AppError("EMAIL_FAILED", "The email could not be sent. Try again in a moment.", 502, { failed: out.failed });
  }
  return { ...out, delivery: (await messageDelivery(c, { clientId: m.client_id, thread, messages: [m] }))[messageId] || null };
}

/* ── "Ask the Client", by email (MAI-40) ───────────────────────────────── */

/** The language of whoever is asked (`to`; the client's while nobody is chosen), and the subject the window opens on. */
async function askWords(c, { clientId, to = null }) {
  const language = (await onlyLanguage(c)) || outsideLanguage(await heldForOne(c, { clientId, email: to }));
  return { language, subject: COPY[language].requests.subject(1) };
}

/**
 * The email of one request, in the language of whoever it goes to: what is asked for, how to
 * answer it by replying, and the portal only for somebody who can open it there.
 */
async function askEmail(c, { clientId, requestId, to, tenant = null }) {
  const { language: lang, subject } = await askWords(c, { clientId, to });
  const ctx = await context(c, await tenantOf(tenant));
  const batch = await resolve(c, { clientId, topic: "REQUESTS", rows: [{ item_ref: `client_request:${requestId}` }] });
  const person = (await repo.reachList(c, { clientId })).find((p) => clean(p.email) === clean(to) && p.status !== "DISABLED" && !isExpired(p) && sees(p.scope, "REQUESTS"));
  const w = COPY[lang].requests;
  const [request] = batch.found;
  const question = request.kind === "INFO";
  const mail = {
    ...batch.one(lang),
    lead: [question ? w.byReplyQuestion : w.byReply, person ? w.orPortal : null, typedText(request.note)].filter(Boolean),
    cta: w.cta,
  };
  return {
    language: lang,
    message: { subject, ...compose({ ctx, lang, mail, link: person ? `${ctx.origin}${batch.path()}` : null, name: person && person.full_name }) },
  };
}

/** Whoever holds a request by email already is not written to about it by the sender above. */
const emailedRequests = (c, { clientId, requestIds, emails }) =>
  repo.claimRequests(c, { clientId, requestIds, emails: [...new Set(emails.map(clean))].filter(Boolean) });

/* ── what each team message's email did (D8 / B5) ──────────────────────── */

/** Past this an email pass that never ran is a failure, not "on its way". */
const STALE_MINUTES = 30;

/**
 * Per TEAM message, per person at the client: was it emailed, read in the
 * portal so no email was needed, or not emailed — and why. Read from what the
 * portal sender already records (`portal_notify_outbox`, `portal_notify_sent`,
 * the read cursors); nothing new is logged to answer it.
 *
 *   EMAILED          an automatic email covered it, or someone sent it by hand
 *   READ             they read it in the portal before any email was due
 *   PENDING          the email pass has not run yet (10–20 minutes after)
 *   NEVER_SIGNED_IN  the automatic sender only writes to people who have used the portal
 *   SWITCHED_OFF     they turned message emails off
 *   ALREADY_TOLD     emailed about this conversation within the hour already
 *   FAILED           the pass ran out of retries
 *   NOT_EMAILED      none of the above can be shown (the trail is older than a month)
 */
async function messageDelivery(c, { clientId, thread, messages = [] }) {
  const team = messages.filter((m) => m && m.direction === "STAFF");
  if (!team.length) return {};
  const people = sendable(await repo.reachList(c, { clientId }), thread);
  const ids = team.map((m) => String(m.message_id));
  const outbox = await repo.messageOutbox(c, { clientId, messageIds: ids });
  const outboxOf = new Map(outbox.map((o) => [o.item_ref.slice(o.item_ref.indexOf(":") + 1), o]));
  const since = team.reduce((min, m) => (Date.parse(m.created_at) < min ? Date.parse(m.created_at) : min), Date.now());
  const sent = await repo.threadEmails(c, { clientId, thread, since: new Date(since).toISOString() });
  const cursors = new Map((await repo.threadCursors(c, { clientId, thread })).map((r) => [r.portal_user_id, r.last_read_at]));
  const now = Date.now();

  const out = {};
  for (const m of team) {
    const id = String(m.message_id);
    const at = Date.parse(m.created_at);
    const box = outboxOf.get(id) || null;
    out[id] = people.map((p) => {
      const email = String(p.email).toLowerCase();
      const base = { email: p.email, name: p.full_name || null };
      const mine = sent.filter((r) => String(r.email).toLowerCase() === email);
      const byHand = mine.find((r) => r.message_id && String(r.message_id) === id);
      if (byHand) return { ...base, state: "EMAILED", at: byHand.sent_at, by: byHand.sent_by_name || null, manual: true };
      const auto = box
        ? mine.find((r) => !r.message_id && Number(String(r.dedupe_key).split(":").pop()) >= Number(box.outbox_id)
            && Date.parse(r.sent_at) >= at)
        : null;
      if (auto) return { ...base, state: "EMAILED", at: auto.sent_at, by: null, manual: false };
      const readAt = p.portal_user_id ? cursors.get(p.portal_user_id) : null;
      if (readAt && Date.parse(readAt) >= at) return { ...base, state: "READ", at: readAt };
      if (!p.last_login_at) return { ...base, state: "NEVER_SIGNED_IN" };
      if (offLists(p).email_off.includes("MESSAGES")) return { ...base, state: "SWITCHED_OFF" };
      if (!box) return { ...base, state: "NOT_EMAILED" };
      if (!box.email_done_at) {
        return { ...base, state: now - Date.parse(box.created_at) > STALE_MINUTES * 60_000 ? "FAILED" : "PENDING" };
      }
      const earlier = mine.some((r) => !r.message_id && Date.parse(r.sent_at) < at
        && at - Date.parse(r.sent_at) < CHAT_EMAIL_EVERY_MIN * 60_000);
      return { ...base, state: earlier ? "ALREADY_TOLD" : "NOT_EMAILED" };
    });
  }
  return out;
}

module.exports = {
  SEND_POINT, askWords, askEmail, emailedRequests, emailTeamMessage, recipientsFor, messageWindow, messageDelivery, compose, context, sendable, PUSH_ONLY, QUOTE_WORDS, stageOfEvent,
  settings, saveSettings, devices, subscribe, unsubscribe, rememberLanguage, test,
  deliver, staffReach, toldOf,
  sees, topicsFor, TOPICS, DEFAULTS, COPY,
};
