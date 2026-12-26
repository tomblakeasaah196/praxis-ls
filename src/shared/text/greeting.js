/**
 * How an email to a client, a prospect or a supplier opens (EML-01).
 *
 * Formal, and the same for everybody: "Dear Sir or Madam," and "Madame,
 * Monsieur,". The company is writing to another company, often to a shared
 * address, and a first name taken from a form was wrong as often as right
 * ("Hello info,"). A colleague, a new hire or a candidate is a person we know:
 * their emails keep the name and do not use this.
 *
 * Someone with a login to the portal, or who signed an account opening form, is
 * known too: our team or they themselves gave their name, and `greetingTo` says
 * "Dear Peter," (POR-06). With no first name to be sure of, it stays formal.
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

const NAMED = Object.freeze({
  en: (name) => `Dear ${name},`,
  // "Cher" and "Chère" would guess at the person; "Bonjour" does not.
  fr: (name) => `Bonjour ${name},`,
  de: (name) => `Guten Tag ${name},`,
});

const TITLE = /^(?:mr|mrs|ms|miss|mx|dr|prof|sir|madam|m|mme|mlle|me|monsieur|madame|mademoiselle|herr|frau)\.?$/i;

/**
 * The first name to greet a client by, or "" when it cannot be told apart: a
 * name all in capitals ("NDI PETER") says nothing about which word comes first,
 * "J. Ndi" gives only an initial, and an address or a number is not a name.
 */
function clientFirstName(full) {
  const words = String(full || "").trim().split(/\s+/).filter((w) => w && !TITLE.test(w));
  if (!words.length || /^\p{L}\.?$/u.test(words[0]) || words.some((w) => /[\d@]/.test(w))) return "";
  const name = words.find((w) => w !== w.toUpperCase()) || "";
  if (!/^\p{L}[\p{L}\p{M}'’-]+$/u.test(name)) return "";
  return name === name.toLowerCase() ? name[0].toUpperCase() + name.slice(1) : name;
}

/** "Dear Peter," when we know the first name, else the formal greeting. */
function greetingTo(language, fullName) {
  const name = clientFirstName(fullName);
  if (!name) return formalGreeting(language);
  return (NAMED[String(language || "").toLowerCase().slice(0, 2)] || NAMED.en)(name);
}

module.exports = { formalGreeting, greetingTo, clientFirstName, opensWithGreeting, firstNameOf };
