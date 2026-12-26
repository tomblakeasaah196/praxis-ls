/**
 * The Account Opening Form B2B (15620): the pure rules. No client, no query.
 *
 * What an application's tokens are, how its words are chosen (the company's
 * own, else the shipped ones), how its answers read on a sheet, and the
 * lifecycle it may move through. Kept apart from the service so each rule is
 * tested on its own (tests/unit/client-application-rules.test.js).
 */
"use strict";

const crypto = require("crypto");
const { clientApplication: shared } = require("@praxis/shared");

/**
 * TWO REFERENCES, ON PURPOSE.
 *
 *   client_application:<id>  the APPLICATION: its approval chain, its events,
 *                            its audit lines, its papers, its alerts.
 *   account_opening:<id>     the DOCUMENT the applicant signs (the template
 *                            registry names a document by its doc type), so
 *                            the signature, the seal and the stored PDF.
 *
 * They must not be one. The signature programme opens its request in the name
 * of a member of staff (`created_by` is NOT NULL), and the approval chain reads
 * the earliest staff actor on a reference as the person who RAISED it. On one
 * reference, whoever set the form up became the maker of every application and
 * could never approve one. The applicant raised it, and they are not a user,
 * so the application's own reference carries no staff actor until a decision.
 */
const REF = "client_application";
const entityRef = (id) => `${REF}:${id}`;
const DOC_REF = "account_opening";
const docRef = (id) => `${DOC_REF}:${id}`;

/* ── Tokens ──────────────────────────────────────────────────────────────── */

/** A company's general link: public by design, short enough for a QR. */
const newLinkToken = () => crypto.randomBytes(18).toString("base64url");
/** An applicant's private follow-up link: 32 CSPRNG bytes, emailed once. */
const newFollowToken = () => crypto.randomBytes(32).toString("base64url");
const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
/** A token's shape, checked before it reaches a query. */
const LINK_RE = /^[A-Za-z0-9_-]{16,64}$/;
const FOLLOW_RE = /^[A-Za-z0-9_-]{40,64}$/;

/* ── The lifecycle ───────────────────────────────────────────────────────── */

const EDITABLE = new Set(shared.EDITABLE);
/** Which status may follow which, and nothing else. */
const NEXT = {
  AWAITING_SIGNATURE: ["SUBMITTED"],
  SUBMITTED: ["APPROVED", "REJECTED", "RETURNED"],
  RETURNED: ["SUBMITTED"],
  APPROVED: [],
  REJECTED: [],
};
const canMove = (from, to) => (NEXT[from] || []).includes(to);

/* ── Words ───────────────────────────────────────────────────────────────── */

const LANGS = shared.LANGUAGES;
const langOf = (v) => (LANGS.includes(v) ? v : "en");

/** The company's wording for `lang` when it wrote one, else the shipped wording. */
function pick(own, fallback, lang) {
  const l = langOf(lang);
  const mine = own && typeof own === "object" ? own[l] : null;
  return typeof mine === "string" && mine.trim() ? mine.trim() : fallback[l];
}

/** The declaration an applicant from `country` signs, in `lang`. */
const declarationFor = (form, country, lang) => (shared.isEu(country)
  ? pick(form && form.declaration_eu, shared.DEFAULT_DECLARATION_EU, lang)
  : pick(form && form.declaration_other, shared.DEFAULT_DECLARATION_OTHER, lang));

/** The careful line under the payment term, in `lang`. */
const paymentNoteFor = (form, lang) => pick(form && form.payment_note, shared.DEFAULT_PAYMENT_NOTE, lang);

/** SEPA direct debit is offered only by a company with a creditor ID. */
const methodsFor = (form) => shared.PAYMENT_METHODS.filter((m) => m !== "SEPA_DEBIT" || Boolean(form && form.sepa_creditor_id));

/** A country's name in the applicant's language, from the runtime's own data. */
function countryName(code, lang) {
  const c = String(code || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return c;
  try {
    return new Intl.DisplayNames([langOf(lang)], { type: "region" }).of(c) || c;
  } catch {
    // @silent:parse an unknown region code reads as itself, which is still true
    return c;
  }
}

/* ── The form an application was filled on (15750) ───────────────────────── */

const form = shared.form;
const resolvedForm = (row, country) => shared.resolveForm(row && row.layout, country, { sepa: Boolean(row && row.sepa_creditor_id) });

/** What is kept on an application: the form as asked, and the answers to the company's own questions as they read. */
const snapshotOf = (resolved, answers, version) => ({
  version: version || 1, form: resolved, extras: form.frozenAnswers(resolved, answers.extra),
});

/** The standard form as it was before 15750: the ACF joined it later (PPL-07), so nobody is told they left it out. */
const FIRST_FORM = { documents: [{ key: "TAX_COMPLIANCE", off: true }] };
/** The form an application was filled on. One from before 15750 was filled on the standard form of that day. */
const formOf = (app) => (app && app.form_snapshot && app.form_snapshot.form)
  || shared.resolveForm(FIRST_FORM, (app && app.country_code) || (app && app.answers && app.answers.company && app.answers.company.country_code), { sepa: true });
const extrasOf = (app) => (app && app.form_snapshot && Array.isArray(app.form_snapshot.extras) ? app.form_snapshot.extras : []);

/** Which papers the application's form calls for. */
const requiredPapers = (app) => form.requiredDocuments(formOf(app), app.answers || {});

/** "Cameroon, OHADA countries": who an item of the printed form is for. */
const GROUP_NAMES = {
  OHADA: { en: "OHADA countries", fr: "pays OHADA", de: "OHADA-Länder" },
  CEMAC: { en: "CEMAC countries", fr: "pays CEMAC", de: "CEMAC-Länder" },
  EU: { en: "European Union", fr: "Union européenne", de: "Europäische Union" },
};
const countriesLabel = (list, lang) => (Array.isArray(list) ? list : [])
  .map((c) => (GROUP_NAMES[c] ? GROUP_NAMES[c][langOf(lang)] : countryName(c, lang))).join(", ");

/* ── How the answers read ────────────────────────────────────────────────── */

/** "12 rue du Port, 13002 Marseille, France". */
function addressLine(a, lang) {
  if (!a) return "";
  const city = [a.postal_code, a.city].filter(Boolean).join(" ");
  return [a.line1, a.line2, city, countryName(a.country_code, lang)].filter(Boolean).join(", ");
}

/** "Paul Petit, +33 4 91 00 00 01, paul@acme.fr". */
const contactLine = (c) => (c ? [c.name, c.phone, c.email].filter(Boolean).join(", ") : "");

/** An IBAN as a sheet prints it: its country and check digits, and its last four. */
function maskIban(iban) {
  const v = shared.normalizeIban(iban);
  if (!v) return "";
  return `${v.slice(0, 4)} •••• •••• ${v.slice(-4)}`;
}

const digest = (v) => crypto.createHash("sha256").update(String(v || "")).digest("hex");
/** What the signature holds of the bank details: a digest, never the number. */
const bankDigest = (iban, bic) => (iban ? crypto.createHash("sha256").update(`${shared.normalizeIban(iban)}|${String(bic || "").toUpperCase()}`).digest("hex") : "");

/** The applicant's chosen country's labels for the register and tax lines. */
function labelsFor(country, lang) {
  const l = langOf(lang);
  const rules = shared.registerRules(country);
  return {
    register: rules.register.label[l],
    register_authority: rules.register.authority ? rules.register.authority.label[l] : null,
    tax: rules.tax[0].label[l],
  };
}

/**
 * The registration rows a client is filed with: the register number and the
 * tax number, each under the kind its country files it as.
 */
function registrationsOf(answers) {
  const c = answers.company;
  const rules = shared.registerRules(c.country_code);
  const out = [];
  if (c.register && c.register.number) {
    out.push({
      country_code: rules.country,
      kind: shared.kindOf(rules.register, c.register.number),
      number: c.register.number,
      issuing_authority: c.register.authority || null,
    });
  }
  if (c.tax && c.tax.number) {
    out.push({ country_code: rules.country, kind: rules.tax[0].kind, number: c.tax.number, issuing_authority: null });
  }
  return out;
}

/** What the desk is told in the client's notes, so nothing on the form is lost.
 *  In English, as every note the platform writes; the company's own questions in
 *  the words they were asked in, preferring English. */
function clientNotes(app) {
  const a = app.answers;
  const p = a.payment || {};
  const lines = [
    `Account opening ${app.ref}, signed by ${a.signatory.full_name} (${a.signatory.role}).`,
    a.company.legal_form ? `Legal form: ${a.company.legal_form}.` : null,
    p.method ? `Payment method asked for: ${p.method === "OTHER" ? `Other (${p.method_other || ""})` : p.method}.` : null,
    p.terms_days !== undefined && p.terms_days !== null ? `Payment terms asked for: ${p.terms_days} days. A request, not agreed.` : null,
    a.services && a.services.length ? `Services: ${a.services.join(", ")}.` : null,
    a.notes ? `Their notes: ${a.notes}` : null,
    ...extrasOf(app).map((x) => `${form.say(x.label, "en")}: ${form.say(x.shown, "en")}`),
  ];
  return lines.filter(Boolean).join("\n");
}

module.exports = {
  REF, entityRef, DOC_REF, docRef,
  newLinkToken, newFollowToken, hashToken, LINK_RE, FOLLOW_RE,
  EDITABLE, NEXT, canMove,
  LANGS, langOf, pick, declarationFor, paymentNoteFor, methodsFor, countryName,
  resolvedForm, snapshotOf, formOf, extrasOf, requiredPapers, countriesLabel,
  addressLine, contactLine, maskIban, digest, bankDigest, labelsFor, registrationsOf, clientNotes,
};
