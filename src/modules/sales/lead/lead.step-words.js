/**
 * The next steps Praxis writes by itself, in English and in French (LED-10).
 *
 * A next step is a task with one title, stored once. The ones a person types
 * stay as they were typed. The ones the app writes ("Follow up the costing for
 * SQ-2026-0042") were stored in English and read in English by a colleague
 * working in French. This file is the one list of those sentences: the lead
 * service writes them from here, and `middleware/reader-steps.js` says them in
 * the reader's language as an answer leaves.
 *
 * STORED IN ENGLISH, RECOGNISED IN BOTH. A person who opens Change on a French
 * screen and only moves the date saves the French sentence back. It is still
 * the app's own sentence, so an English colleague reads it in English.
 *
 * ONLY THE EXACT SENTENCE. A request is named by its reference, one word with a
 * digit in it, so "Follow up the costing for the Douala job", which somebody
 * typed, is nobody's to translate. The reference and the client's reason are
 * kept as they are.
 *
 * ADDING ONE: add it here with its French, and write it with `write()`.
 * tests/unit/lead-step-words.test.js fails for a step written anywhere else.
 */
"use strict";
const { lead: shape } = require("@praxis/shared");

/**
 * `{what}` is the request and `{company}` the company as it is written on its
 * record; a sentence with `reason` may end with the client's own words; a
 * `general` one is about the company, not about a request.
 */
const STEPS = {
  // Proposed by the forms (client: lib/lead-api.ts), kept or changed by the person.
  CALL_BACK: { en: shape.DEFAULT_NEXT_STEP_ACTION, fr: "Rappeler", general: true },
  // Given to every company that had none by migration 14515.
  FOLLOW_UP: { en: "Follow up", fr: "Relancer", general: true },
  ANSWER_WEBSITE: { en: "Answer website request", fr: "Répondre à la demande du site web" },
  ANSWER_PORTAL: { en: "Answer portal request", fr: "Répondre à la demande du portail" },
  ANSWER: { en: "Answer request", fr: "Répondre à la demande" },
  // The same, naming who is waiting (LED-09): what a request that arrives is given now.
  ANSWER_WEBSITE_FROM: { en: "Answer the website request from {company}", fr: "Répondre à la demande du site web de {company}" },
  ANSWER_PORTAL_FROM: { en: "Answer the portal request from {company}", fr: "Répondre à la demande du portail de {company}" },
  ANSWER_FROM: { en: "Answer the request from {company}", fr: "Répondre à la demande de {company}" },
  // Once it was answered, two working days later.
  ANSWERED: { en: "Follow up after answering {company}", fr: "Relancer {company} après notre réponse", general: true },
  // An enquiry raised as a lead (sales/inbound_intake).
  ENQUIRY: { en: "Follow up enquiry", fr: "Donner suite à la demande de renseignements", general: true },
  COSTING_REQUESTED: { en: "Follow up the costing for {what}", fr: "Relancer le chiffrage de {what}" },
  COSTING_READY: { en: "Send the quotation for {what}", fr: "Envoyer le devis de {what}" },
  QUOTED: { en: "Follow up the quotation for {what}", fr: "Relancer le devis de {what}" },
  // Set by the quotation's Send (commercial/quotation/quotation.send.js).
  QUOTATION_SENT: { en: "Follow up quotation", fr: "Relancer le devis" },
  REFUSED: { en: "Follow up the refusal of {what}", fr: "Donner suite au refus de {what}", reason: true },
  MAKE_CLIENT: { en: "Make the client from {what}", fr: "Créer le client à partir de {what}" },
  LOST: { en: "Decide what is next after losing {what}", fr: "Décider de la suite après la perte de {what}" },
  NEXT_REQUEST: { en: "Work the next open request", fr: "Traiter la prochaine demande ouverte" },
};

/** What stands in for a request with no reference, and how each language puts the reason. */
const NO_REF = { en: "the request", fr: "la demande" };
const NO_NAME = { en: "this company", fr: "cette société" };
const BEFORE_REASON = { en: ": ", fr: " : " };

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The one sentence, in one language. */
function sentence(key, { what = null, reason = null, company = null } = {}, lang = "en") {
  const step = STEPS[key];
  if (!step) throw new Error(`lead.step-words: "${key}" is not a next step`);
  // A function, so a "$&" in a company's name is its name and not a pattern.
  const said = step[lang].replace("{what}", () => what || NO_REF[lang]).replace("{company}", () => company || NO_NAME[lang]);
  return step.reason && reason ? `${said}${BEFORE_REASON[lang]}${reason}` : said;
}

/** The sentence as it is stored: English, the language every reader's is made from. */
const write = (key, facts) => sentence(key, facts, "en");

const READERS = Object.entries(STEPS).flatMap(([key, step]) =>
  ["en", "fr"].map((lang) => ({
    key,
    lang,
    pattern: new RegExp(
      `^${escaped(step[lang])
        .replace("\\{what\\}", `(?<what>${escaped(NO_REF[lang])}|[^\\s:]*\\d[^\\s:]*)`)
        .replace("\\{company\\}", "(?<company>.+)")}` +
        `${step.reason ? `(?:${escaped(BEFORE_REASON[lang])}(?<reason>.+))?` : ""}$`,
      "s",
    ),
  })),
);

/** The automatic step a title is, with its request and reason, or null for a person's own words. */
function read(title) {
  if (typeof title !== "string") return null;
  for (const { key, lang, pattern } of READERS) {
    const m = pattern.exec(title);
    if (!m) continue;
    const { what = null, reason = null, company = null } = m.groups || {};
    return { key, what: what === NO_REF[lang] ? null : what, reason, company: company === NO_NAME[lang] ? null : company };
  }
  return null;
}

/** A title in the reader's language. Anything a person typed comes back as it is. */
function say(title, lang) {
  const step = read(title);
  return step ? sentence(step.key, step, lang === "fr" ? "fr" : "en") : title;
}

module.exports = { STEPS, write, read, say };
