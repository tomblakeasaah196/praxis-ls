"use strict";
/**
 * The subject of every email about a paper (LAN-04; owner decision D8,
 * doc/YEAR_END_REVIEW_ENGINEERING_GUIDE.md section 9).
 *
 * Subjects were written in six places, each in its own way, so a client who
 * received four papers read four kinds of subject. One builder takes the kind
 * of paper, its number and what is asked of the reader, and writes it in the
 * style the company picked in Settings, Appearance:
 *
 *   SLASHES       Transit order // ABC-TRO-2027-0001 // Signature required
 *   SENTENCE      Transit order ABC-TRO-2027-0001: signature required
 *   ACTION_FIRST  [Signature required] Transit order ABC-TRO-2027-0001
 *
 * A company that has not picked has SLASHES (owner, 26/12/2026). What is not
 * known is left out, with its separator: a paper that asks for nothing ends
 * after its number, and a draft has no number yet.
 *
 * Emails that are not about a paper (a sign-in code, an alert, a message to a
 * candidate) say what they are in their own words and do not come here.
 *
 * Pure, no requires: the server's emails, the windows that suggest a subject
 * and the examples in Settings read the same answer.
 */

const SUBJECT_STYLES = Object.freeze(["SLASHES", "SENTENCE", "ACTION_FIRST"]);
const DEFAULT_SUBJECT_STYLE = "SLASHES";

/** What a paper asks of its reader, as it reads inside a sentence. */
const ASKS = Object.freeze({
  SIGN: { en: "signature required", fr: "signature requise" },
  SIGN_REMINDER: { en: "reminder, signature required", fr: "rappel, signature requise" },
  SIGN_AGAIN: { en: "please send the signed copy again", fr: "merci de renvoyer la copie signée" },
  SIGNING_CODE: { en: "your signing code", fr: "votre code de signature" },
  REFUSAL_CODE: { en: "your code to refuse", fr: "votre code pour refuser" },
  COPY_CODE: { en: "your code to send the signed copy", fr: "votre code pour envoyer la copie signée" },
  SIGNED_COPY: { en: "signed copy", fr: "copie signée" },
  ANSWER: { en: "answer requested", fr: "réponse attendue" },
  ACCEPTED: { en: "accepted, thank you", fr: "accepté, merci" },
  RECEIVED: { en: "received, thank you", fr: "bien reçue, merci" },
  CONFIRM_RECEIPT: { en: "please confirm receipt", fr: "merci de confirmer la réception" },
});

const langOf = (v) => (String(v || "").trim().toLowerCase().startsWith("fr") ? "fr" : "en");
/** On one line: a subject is a mail header, and a typed title may hold a line break. */
const clean = (v) => String(v === null || v === undefined ? "" : v).replace(/\s+/g, " ").trim();
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The company's style. Anything that is not one of the three is the default. */
const subjectStyle = (value) => (SUBJECT_STYLES.includes(value) ? value : DEFAULT_SUBJECT_STYLE);

/**
 * @param {object} o
 *   paper     the kind of paper, in the email's language ("Transit order")
 *   number    its number, or whatever names it (a payslip's month); may be missing
 *   ask       a key of ASKS, or nothing
 *   language  "en" or "fr", the paper's
 *   style     the company's choice
 */
function paperSubject({ paper, number = null, ask = null, language = "en", style = null }) {
  const lang = langOf(language);
  const title = clean(paper);
  // A title somebody typed may already carry the number.
  const no = title.includes(clean(number)) ? "" : clean(number);
  const asked = ask && ASKS[ask] ? ASKS[ask][lang] : "";
  const named = [title, no].filter(Boolean).join(" ");
  switch (subjectStyle(style)) {
    case "SENTENCE":
      return asked ? `${named}${lang === "fr" ? " : " : ": "}${asked}` : named;
    case "ACTION_FIRST":
      return asked ? `[${capital(asked)}] ${named}` : named;
    default:
      return [title, no, asked && capital(asked)].filter(Boolean).join(" // ");
  }
}

/** The same subject in each of the three styles: "was this already sent?" must
 *  not depend on a style the company changed in between. */
const everySubject = (o) => SUBJECT_STYLES.map((style) => paperSubject({ ...o, style }));

/**
 * The subject as it leaves, naming the paper. A draft is given its number by
 * the send, after its subject was suggested or typed: the number takes its
 * place after the kind of paper, and closes the line when the sender wrote a
 * subject of their own.
 *
 * `papers` is what this kind of paper is called in each language.
 */
function numberedSubject(subject, number, papers = []) {
  const s = clean(subject);
  const no = clean(number);
  if (!no || s.includes(no)) return s;
  const action = /^\[[^\]]*\] /.exec(s);
  const lead = action ? action[0] : "";
  const rest = s.slice(lead.length);
  for (const paper of papers.map(clean).filter(Boolean)) {
    if (!rest.startsWith(paper)) continue;
    const after = rest.slice(paper.length);
    if (after.startsWith(" // ")) return `${lead}${paper} // ${no}${after}`;
    if (after === "" || /^( ?:|,)/.test(after)) return `${lead}${paper} ${no}${after}`;
  }
  return `${s} (${no})`;
}

module.exports = { SUBJECT_STYLES, DEFAULT_SUBJECT_STYLE, ASKS, subjectStyle, paperSubject, everySubject, numberedSubject };
