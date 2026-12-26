/**
 * What a task Praxis gives out says about its record, in English and in French
 * (LED-09, owner decision 23/12/2026: "a proper description").
 *
 * What to do comes first, then who is waiting and what they asked for, one fact
 * per line. Built from `task.auto_facts`:
 *
 *   company, contact, phone, email, number   as they are on the record
 *   service: { en, fr }, route
 *   lines: [{ en: [label, value], fr: [label, value] }]   everything else known
 *   note                                     what they wrote, in their own words
 *
 * STORED IN ENGLISH, READ IN BOTH. `task.description` holds the English text, so
 * search, exports and the task's own form read it. `middleware/reader-steps.js`
 * says it in French to a French reader for as long as nobody has rewritten it:
 * a description somebody edited is theirs and stays as they left it.
 *
 * A fact nobody gave is left out, never printed as a blank.
 */
"use strict";

const TODO = {
  LEAD_NEW: {
    en: "A new request has come in. Call or write to them, then log what you did on the lead. This task closes by itself once they are answered.",
    fr: "Une nouvelle demande est arrivée. Appelez ou écrivez au contact, puis notez ce que vous avez fait sur le prospect. Cette tâche se ferme toute seule une fois la réponse donnée.",
  },
  ENQUIRY: {
    en: "A message has come in from the website. Read it and answer it from General Enquiries. This task closes by itself once your answer is sent.",
    fr: "Un message est arrivé du site web. Lisez-le et répondez-y dans « Demandes de contact ». Cette tâche se ferme toute seule une fois votre réponse envoyée.",
  },
  QUOTATION_ACCEPTED: {
    en: "The deal is won and the file is open. Complete what is missing on it. This task closes by itself once nothing is missing.",
    fr: "L'affaire est gagnée et le dossier est ouvert. Complétez ce qui manque. Cette tâche se ferme toute seule quand il ne manque plus rien.",
  },
  PAYMENT_PROOF: {
    en: "The client says they have paid. Check that the money has arrived, then confirm or refuse the payment. This task closes by itself once you have.",
    fr: "Le client indique avoir payé. Vérifiez que l'argent est bien arrivé, puis confirmez ou refusez le paiement. Cette tâche se ferme alors toute seule.",
  },
  CLIENT_DOCUMENT: {
    en: "The client sent something for you to check. Open it, then accept it or send it back with the reason. This task closes by itself once you have.",
    fr: "Le client a envoyé un élément à vérifier. Ouvrez-le, puis acceptez-le ou renvoyez-le avec le motif. Cette tâche se ferme alors toute seule.",
  },
};

const LABELS = {
  company: { en: "Company", fr: "Société" },
  contact: { en: "Contact", fr: "Contact" },
  phone: { en: "Phone", fr: "Téléphone" },
  email: { en: "Email", fr: "E-mail" },
  number: { en: "Reference", fr: "Référence" },
  service: { en: "Service", fr: "Service" },
  route: { en: "Route", fr: "Trajet" },
  note: { en: "In their words", fr: "Leur message" },
};

const COLON = { en: ": ", fr: "\u00a0: " };
const NOTE_MAX = 700;

const has = (v) => v !== null && v !== undefined && String(v).trim() !== "";

/** The whole description in one language, or null for a task that has none of these words. */
function describe(kind, facts, language) {
  const lang = language === "fr" ? "fr" : "en";
  if (!TODO[kind]) return null;
  const f = facts || {};
  const line = (label, value) => (has(value) ? `${label}${COLON[lang]}${String(value).trim()}` : null);
  const own = (key) => line(LABELS[key][lang], f[key] && typeof f[key] === "object" ? f[key][lang] || f[key].en : f[key]);
  const note = has(f.note) ? String(f.note).trim() : null;
  const lines = [
    own("company"), f.contact === f.company ? null : own("contact"), own("phone"), own("email"),
    own("number"), own("service"), own("route"),
    ...(f.lines || []).map((l) => (l[lang] ? line(l[lang][0], l[lang][1]) : null)),
    note ? line(LABELS.note[lang], note.length > NOTE_MAX ? `${note.slice(0, NOTE_MAX).trimEnd()}…` : note) : null,
  ].filter(Boolean);
  return [TODO[kind][lang], lines.join("\n")].filter(Boolean).join("\n\n");
}

/**
 * For the reader's middleware: a task's description, while it is still the one
 * Praxis wrote. The two are compared as stored, whichever language it was
 * saved back in.
 */
const wordsFor = (kind, facts) => ({
  read: (text) => typeof text === "string" && (text === describe(kind, facts, "en") || text === describe(kind, facts, "fr")),
  say(text, lang) {
    return this.read(text) ? describe(kind, facts, lang) : text;
  },
});

module.exports = { TODO, describe, wordsFor };
