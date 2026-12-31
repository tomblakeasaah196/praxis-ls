/**
 * The titles Praxis gives a task or a calendar entry by itself, in English and
 * in French (WSP-02). A lead's next steps have their own list, for they are
 * more than titles: sales/lead/lead.step-words.js.
 *
 * STORED IN ENGLISH, RECOGNISED IN BOTH. The module that makes the task writes
 * the title with `write()`; `middleware/reader-steps.js` says it in the
 * reader's language as an answer leaves.
 *
 * WHAT A PERSON TYPED IS NOT TOUCHED. A title is only read on the kind of
 * record it was written for, and its parts have to look like what the app puts
 * there: a reference, a name whose words start with a capital. "Follow up with
 * Awa about the visa" was typed by somebody and stays as it is. So does the
 * title of a candidate whose name was typed in small letters: it stays in
 * English, which is the safe side to be wrong on.
 *
 * ADDING ONE: add it here with its French and write it with `write()`.
 * tests/unit/own-titles.test.js fails for a title built anywhere else.
 */
"use strict";

/** The small words inside a name: "Awa de Souza", "Jan van der Berg". */
const PARTICLE = "(?:d[aeiou]|du|des|dos|del|della|der|den|van|von|la|le|el|al|ben|bin|ep\\.?|née?)";
const NAME = `[\\p{Lu}][\\p{L}\\p{M}.'’-]*`;

/** What each blank may hold, and what stands in it when there is nothing to say. */
const BLANKS = {
  request: { pattern: "[^\\s:]*\\d[^\\s:]*", none: { en: "a request", fr: "une demande" } },
  company: { pattern: "[\\p{Lu}\\p{N}].*" },
  person: { pattern: `${NAME}(?: (?:${NAME}|${PARTICLE}))*` },
  post: { pattern: ".+" },
  // A client or a visitor, written as they are on their record.
  party: { pattern: ".+", none: { en: "a client", fr: "un client" } },
  file: { pattern: "\\S*\\d\\S*" },
  // A text of Learning, as it is named, and "12" or "12-15".
  document: { pattern: ".+" },
  pages: { pattern: "\\d+(?:-\\d+)?" },
};

/** By name, in the order they are tried: the fuller sentence first. */
const TITLES = {
  PRICE_FOR: { on: "costing_request", en: "Price {request} for {company}", fr: "Chiffrer {request} pour {company}" },
  PRICE: { on: "costing_request", en: "Price {request}", fr: "Chiffrer {request}" },
  FOLLOW_UP: { on: "applicant", en: "Follow up with {person}", fr: "Relancer {person}" },
  // The tasks Praxis gives a team (LED-09, team-task.service.js). A lead's are its next steps.
  ENQUIRY: { on: "contact_enquiry", en: "Answer the message from {party}", fr: "Répondre au message de {party}" },
  NEW_FILE: { on: "dossier", en: "Complete the new file {file} for {party}", fr: "Compléter le nouveau dossier {file} de {party}" },
  PAYMENT: { on: "payment_proof", en: "Confirm the payment from {party}", fr: "Confirmer le paiement de {party}" },
  ANSWER: { on: "client_request", en: "Check the answer from {party}", fr: "Vérifier la réponse de {party}" },
  DOCUMENT: { on: "client_request", en: "Check the document from {party}", fr: "Vérifier le document de {party}" },
  // Ask to Read (vault/reference/reference.asks.js): the name of the text is in the language of whoever reads it.
  READ_AGAIN: { on: "reading_request", en: "Read the new edition of {document}", fr: "Lire la nouvelle édition de {document}" },
  READ_PAGES: { on: "reading_request", en: "Read {document}, p. {pages}", fr: "Lire {document}, p. {pages}" },
  READ: { on: "reading_request", en: "Read {document}", fr: "Lire {document}" },
  INTERVIEW_FOR: { on: "applicant", event: true, en: "Interview: {person} for {post}", fr: "Entretien : {person} pour {post}" },
  INTERVIEW: { on: "applicant", event: true, en: "Interview: {person}", fr: "Entretien : {person}" },
};

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BLANK = /\{(\w+)\}/g;

function sentence(key, facts, lang) {
  const title = TITLES[key];
  if (!title) throw new Error(`own-titles: "${key}" is not a title`);
  return title[lang].replace(BLANK, (_, name) => facts[name] || (BLANKS[name].none ? BLANKS[name].none[lang] : ""));
}

/** The title as it is stored: English, the language every reader's is made from. */
const write = (key, facts = {}) => sentence(key, facts, "en").slice(0, 300);

const READERS = Object.entries(TITLES).flatMap(([key, title]) =>
  ["en", "fr"].map((lang) => ({
    key,
    on: title.on,
    event: Boolean(title.event),
    lang,
    pattern: new RegExp(
      `^${escaped(title[lang]).replace(/\\\{(\w+)\\\}/g, (_, name) => {
        const { pattern, none } = BLANKS[name];
        return `(?<${name}>${none ? `${escaped(none[lang])}|` : ""}${pattern})`;
      })}$`,
      "su",
    ),
  })),
);

/** The titles one kind of record can carry, as `{ read, say }`, or null for a record with none. */
function titlesOn(entityType, { event = false } = {}) {
  const readers = READERS.filter((r) => r.on === entityType && r.event === event);
  if (!readers.length) return null;
  const read = (title) => {
    if (typeof title !== "string") return null;
    for (const { key, lang, pattern } of readers) {
      const m = pattern.exec(title);
      if (!m) continue;
      const facts = {};
      for (const [name, value] of Object.entries(m.groups)) {
        const none = BLANKS[name].none;
        if (!none || value !== none[lang]) facts[name] = value;
      }
      return { key, facts };
    }
    return null;
  };
  const say = (title, lang) => {
    const found = read(title);
    return found ? sentence(found.key, found.facts, lang === "fr" ? "fr" : "en") : title;
  };
  return { read, say };
}

/** The same for a title whose record is not at hand (an alert's email): any of them, in `lang`. */
function sayAny(title, lang) {
  for (const on of new Set(READERS.map((r) => r.on))) {
    for (const event of [false, true]) {
      const words = titlesOn(on, { event });
      if (words && words.read(title)) return words.say(title, lang);
    }
  }
  return title;
}

module.exports = { TITLES, write, titlesOn, sayAny };
