/**
 * The words of a document request, a chase and a send-back, in the party's
 * language. PURE: no database, no clock beyond what the caller passes.
 *
 * The email is the tenant's own (sent from one of its connected mailboxes,
 * with the sender's signature added by the outbox), so it carries no product
 * branding and names no system. It lists exactly the documents picked, and
 * says how to answer: reply with them attached. That reply is what the
 * mailbox sync recognises and turns into a suggestion on the card.
 */
"use strict";

const { typedHtml, typedText } = require("../../../services/mail-layout");
const { formalGreeting, opensWithGreeting } = require("../../../shared/text/greeting");
const { kit } = require("../../../shared/notifications/mail/format");

const WORDS = {
  en: {
    subject: (name) => `Documents needed: ${name}`,
    greeting: formalGreeting("en"),
    intro: "To keep your file with us complete, we need the following documents:",
    due: (day) => `Please send them by ${day}.`,
    reply: "You can simply reply to this email with the documents attached.",
    portal: "You can also upload them in your client portal.",
    thanks: "Thank you.",
    chaseIntro: "A reminder about the documents we asked for. We are still waiting for:",
    sendBackIntro: (file) => `Thank you for sending ${file}. We cannot accept it as it is:`,
    sendBackAsk: "Could you send a new copy by replying to this email?",
  },
  fr: {
    subject: (name) => `Documents requis : ${name}`,
    greeting: formalGreeting("fr"),
    intro: "Afin de compléter votre dossier, nous avons besoin des documents suivants :",
    due: (day) => `Merci de nous les faire parvenir avant le ${day}.`,
    reply: "Il vous suffit de répondre à cet e-mail en joignant les documents.",
    portal: "Vous pouvez aussi les déposer dans votre portail client.",
    thanks: "Merci.",
    chaseIntro: "Petit rappel concernant les documents demandés. Nous attendons toujours :",
    sendBackIntro: (file) => `Merci pour l'envoi de ${file}. Nous ne pouvons pas l'accepter en l'état :`,
    sendBackAsk: "Pourriez-vous nous en envoyer une nouvelle copie en répondant à cet e-mail ?",
  },
};

const lang = (l) => (String(l || "").toLowerCase().startsWith("fr") ? "fr" : "en");
const words = (l) => WORDS[lang(l)];

const escape = (s) =>
  String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function render(blocks) {
  const html = blocks
    .map((b) => (Array.isArray(b)
      ? `<ul>${b.map((i) => `<li>${escape(i)}</li>`).join("")}</ul>`
      : typedHtml(b, { after: 14 })))
    .join("\n");
  const text = blocks
    .map((b) => (Array.isArray(b) ? b.map((i) => `- ${i}`).join("\n") : b))
    .join("\n\n");
  return { html, text };
}

/** The default intro the dialog opens with, so a person can edit it. */
const defaultIntro = (language) => {
  const w = words(language);
  return `${w.greeting}\n\n${w.intro}`;
};

/** How a request ends: how to answer it, and thanks. */
const closing = (w, portal) => [w.reply, ...(portal ? [w.portal] : []), w.thanks];

/**
 * What the Chase Again window opens on: the WHOLE email, the documents in their
 * place and the closing words after them, so that a line typed at the end is at
 * the end of what the client reads.
 */
const defaultChase = ({ language, documents, portal = false }) => {
  const w = words(language);
  return [w.greeting, w.chaseIntro, documents.map((d) => `- ${d}`).join("\n"), ...closing(w, portal)].join("\n\n");
};

/** "Please send them by 15 January 2027.", when a day was given. */
const dueLine = (language, dueOn) => (dueOn ? [words(language).due(kit(lang(language)).day(dueOn, { year: "always" }))] : []);

/**
 * A request: the intro (as typed, or the default), the list of documents, the
 * day they are wanted by, how to answer, and thanks.
 */
function requestEmail({ partyName, documents, language, intro = null, subject = null, portal = false, dueOn = null }) {
  const w = words(language);
  const blocks = [typedText(intro) || defaultIntro(language), documents.slice(), ...dueLine(language, dueOn), ...closing(w, portal)];
  return { subject: subject || w.subject(partyName), ...render(blocks) };
}

/** A chase, in the same conversation: the text of the window exactly as it was left, else the one it opens on. */
function chaseEmail({ subject, documents, language, message = null, portal = false }) {
  const text = typedText(message) || defaultChase({ language, documents, portal });
  return { subject: reSubject(subject), ...render([...(opensWithGreeting(text) ? [] : [words(language).greeting]), text]) };
}

/** A file sent back, with the reason, in the same conversation. */
function sendBackEmail({ subject, filename, reason, language }) {
  const w = words(language);
  return { subject: reSubject(subject), ...render([w.greeting, w.sendBackIntro(filename), reason, w.sendBackAsk, w.thanks]) };
}

const reSubject = (s) => (/^re:/i.test(String(s || "")) ? s : `Re: ${s || ""}`.trim());

/**
 * Which requested document an attachment most likely is, from its filename.
 *
 * A request for ONE document needs no guessing. Otherwise each type scores by
 * the words of its name and code found in the filename ("RCCM", "NIU",
 * "licence", "fiscale"), and only a clear winner is suggested: a tie is no
 * suggestion, because the person approving will pick, and a confident wrong
 * guess is worse than none.
 */
function suggestType(filename, types) {
  if (!types || !types.length) return null;
  if (types.length === 1) return types[0].document_type_id;
  const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const name = ` ${fold(filename).replace(/[^a-z0-9]+/g, " ")} `;
  const STOP = new Set(["the", "and", "for", "des", "les", "pour", "card", "carte", "certificate", "certificat", "document", "attestation", "copy"]);
  let best = null;
  let bestScore = 0;
  let tie = false;
  for (const t of types) {
    const tokens = new Set(
      `${fold(t.name)} ${fold(t.code).replace(/_/g, " ")}`
        .replace(/[^a-z0-9]+/g, " ")
        .split(" ")
        .filter((w) => w.length >= 3 && !STOP.has(w)),
    );
    let score = 0;
    for (const tok of tokens) if (name.includes(` ${tok} `)) score += 1;
    if (score > bestScore) { best = t.document_type_id; bestScore = score; tie = false; } else if (score && score === bestScore) tie = true;
  }
  return bestScore > 0 && !tie ? best : null;
}

module.exports = { WORDS, lang, defaultIntro, defaultChase, requestEmail, chaseEmail, sendBackEmail, suggestType, reSubject, escape };
