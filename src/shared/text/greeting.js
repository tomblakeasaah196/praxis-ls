/**
 * How an email to a client, a prospect or a supplier opens (EML-01).
 *
 * Formal, and the same for everybody: "Dear Sir or Madam," and "Madame,
 * Monsieur,". The company is writing to another company, often to a shared
 * address, and a first name taken from a form was wrong as often as right
 * ("Hello info,"). A colleague, a new hire or a candidate is a person we know:
 * their emails keep the name and do not use this.
 */
"use strict";

const FORMAL = Object.freeze({
  en: "Dear Sir or Madam,",
  fr: "Madame, Monsieur,",
  de: "Sehr geehrte Damen und Herren,",
});

/** The greeting in the reader's language; one we do not write in reads English. */
const formalGreeting = (language) => FORMAL[String(language || "").toLowerCase().slice(0, 2)] || FORMAL.en;

const OPENS = /^\s*(?:hello|hi|dear|good (?:morning|afternoon|evening|day)|bonjour|bonsoir|madame|monsieur|messieurs|mesdames|cher|ch[èe]re|chers|ch[èe]res|sehr geehrte|guten tag)\b/i;

/** Words somebody typed that already greet: they need no second greeting above them. */
const opensWithGreeting = (words) => OPENS.test(String(words || ""));

/**
 * The name a colleague is greeted by. A family name is often written first and
 * in capitals ("NGO Marie Claire"), and "Hello NGO," is nobody's greeting: when
 * a name mixes both styles, the first word that is not in capitals is the first
 * name. Empty when there is no name to use.
 */
function firstNameOf(full) {
  const words = String(full || "").trim().split(/\s+/).filter(Boolean);
  return words.find((w) => w !== w.toUpperCase()) || words[0] || "";
}

module.exports = { formalGreeting, opensWithGreeting, firstNameOf };
