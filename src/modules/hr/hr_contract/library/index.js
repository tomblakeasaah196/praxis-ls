"use strict";

/**
 * The contract engine: which wording a contract uses, and what it says once
 * the values are in.
 *
 * ── THREE LAYERS OF WORDING ────────────────────────────────────────────────
 *
 *   1. STANDARD. The seeded text in this directory, one per kind and language,
 *      versioned with the code. Never edited at runtime.
 *   2. THE TENANT'S. Their own copy of a kind in a language, edited on the
 *      Contracts Configure page and stored in `hr_contract_template`. Only an
 *      override: deleting it ("Restore Standard") puts the standard back.
 *   3. THE CONTRACT'S. Copied from 2 (or 1) when the contract is created, into
 *      `hr_contract.clauses`, and edited on the contract itself. Changing the
 *      tenant's template next month does not rewrite a contract drafted today.
 *
 * Whatever a layer holds, a STATUTORY clause of the standard is always there:
 * a saved list that lacks one (because it was saved before the clause became
 * statutory, or edited by hand) gets it back in its standard position, and it
 * cannot be switched off. Its wording can still be changed, and the review
 * says so.
 */
const { clause } = require("./clause");
const employment = require("./employment");
const internship = require("./internship");
const consultancy = require("./consultancy");
const amendment = require("./amendment");
const letters = require("./letters");
const { resolve, BY_KEY, snapshot, catalog, wholeMonths, isoOf } = require("./fields");
const merge = require("./merge");
const md = require("./markdown");

/** Bumped whenever a standard text changes, so a contract records which one it was drafted from. */
const LIBRARY_VERSION = 1;

const L = (en, fr) => ({ en, fr });

/**
 * Every kind of document the engine draws.
 *
 * `layout` decides the page: a CONTRACT has parties and numbered articles, a
 * LETTER a salutation and headed paragraphs, a CERTIFICATE neither.
 * `party` names the other side in the body: the Employee, the Intern, the
 * Consultant. Defined terms are bold where the wording uses them.
 */
const KINDS = {
  EMPLOYMENT: {
    layout: "contract",
    party: L("Employee", "Salarié"),
    title: (v) => (v.end_on && v.end_on.raw
      ? L("Fixed-Term Employment Contract", "Contrat de travail à durée déterminée")
      : L("Permanent Employment Contract", "Contrat de travail à durée indéterminée")),
    clauses: employment.CLAUSES,
    acceptance: employment.ACCEPTANCE,
    required: ["job_title", "effective_on", "gross_salary"],
  },
  INTERNSHIP: {
    layout: "contract",
    party: L("Intern", "Stagiaire"),
    title: () => L("Internship Agreement", "Convention de stage"),
    clauses: internship.CLAUSES,
    acceptance: internship.ACCEPTANCE,
    required: ["job_title", "effective_on", "end_on"],
  },
  CONSULTANCY: {
    layout: "contract",
    party: L("Consultant", "Prestataire"),
    title: () => L("Consultancy Services Agreement", "Contrat de prestation de services"),
    clauses: consultancy.CLAUSES,
    acceptance: consultancy.ACCEPTANCE,
    required: ["effective_on", "gross_salary"],
  },
  AMENDMENT: {
    layout: "contract",
    party: L("Employee", "Salarié"),
    title: () => L("Amendment to the Employment Contract", "Avenant au contrat de travail"),
    clauses: amendment.CLAUSES,
    acceptance: amendment.ACCEPTANCE,
    required: ["effective_on"],
  },
  OFFER_LETTER: {
    layout: "letter",
    party: L("Employee", "Salarié"),
    title: () => L("Offer of Employment", "Offre d'emploi"),
    clauses: letters.OFFER_LETTER,
    acceptance: letters.ACCEPTANCE.OFFER_LETTER,
    salutation: letters.SALUTATION.OFFER_LETTER,
    signOff: letters.SIGN_OFF.OFFER_LETTER,
    required: ["job_title", "effective_on", "gross_salary"],
  },
  CONFIRMATION: {
    layout: "certificate",
    party: L("Employee", "Salarié"),
    title: () => L("Certificate of Employment", "Attestation de travail"),
    clauses: letters.CONFIRMATION,
    acceptance: null,
    required: ["job_title", "effective_on"],
  },
  TERMINATION: {
    layout: "letter",
    party: L("Employee", "Salarié"),
    title: () => L("Notice of Termination", "Notification de rupture"),
    clauses: letters.TERMINATION,
    acceptance: letters.ACCEPTANCE.TERMINATION,
    salutation: letters.SALUTATION.TERMINATION,
    signOff: letters.SIGN_OFF.TERMINATION,
    required: ["end_on"],
  },
};

const KIND_KEYS = Object.keys(KINDS);
/** The kinds a person drafts on the Contracts page, in the order the picker lists them. */
const DRAFTABLE = ["EMPLOYMENT", "INTERNSHIP", "CONSULTANCY", "AMENDMENT", "OFFER_LETTER", "CONFIRMATION", "TERMINATION"];

const lang2 = (lang) => (lang === "fr" ? "fr" : "en");

/** One language of a seeded clause, in the stored shape. */
function oneLanguage(c, lang) {
  const l = lang2(lang);
  return {
    key: c.key,
    title: c.title[l],
    body: c.body[l],
    statutory: c.statutory,
    enabled: c.enabled,
    term: c.term,
    requires: c.requires,
  };
}

/** The standard wording of a kind in a language. */
function standard(kind, lang) {
  const k = KINDS[kind] || KINDS.EMPLOYMENT;
  const l = lang2(lang);
  return {
    kind,
    language: l,
    version: LIBRARY_VERSION,
    clauses: k.clauses.map((c) => oneLanguage(c, l)),
    acceptance: k.acceptance ? k.acceptance[l] : null,
  };
}

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();

/**
 * A stored clause list, made safe to use.
 *
 * Accepts what the tenant table and `hr_contract.clauses` hold, keeps their
 * order and wording, takes `statutory`, `term` and `requires` from the
 * standard (a stored copy cannot promote or demote itself), and puts back any
 * statutory clause the list lacks. Drops anything without a body.
 */
function normalise(stored, kind, lang) {
  const std = standard(kind, lang);
  const byKey = new Map(std.clauses.map((c) => [c.key, c]));
  const list = Array.isArray(stored) ? stored : null;
  if (!list) return std.clauses.map((c) => ({ ...c, custom: false }));

  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const key = String(raw.key || "").trim().slice(0, 60);
    if (!key || seen.has(key)) continue;
    const base = byKey.get(key);
    const body = String(raw.body ?? (base ? base.body : "")).trim();
    const title = String(raw.title ?? (base ? base.title : "")).trim().slice(0, 160);
    if (!body) continue;
    seen.add(key);
    out.push({
      key,
      title,
      body,
      statutory: base ? base.statutory : false,
      enabled: base && base.statutory ? true : raw.enabled !== false,
      term: base ? base.term : (["fixed", "indefinite"].includes(raw.term) ? raw.term : "any"),
      requires: base ? base.requires : [],
      custom: !base,
    });
  }
  // A statutory clause the stored list lost goes back where the standard has it.
  std.clauses.forEach((c, i) => {
    if (!c.statutory || seen.has(c.key)) return;
    const after = std.clauses.slice(0, i).reverse().find((p) => seen.has(p.key));
    const at = after ? out.findIndex((x) => x.key === after.key) + 1 : 0;
    out.splice(at, 0, { ...c, custom: false });
    seen.add(c.key);
  });
  return out;
}

/** Has this clause's wording moved from the standard? */
function changedFromStandard(c, kind, lang) {
  const std = standard(kind, lang).clauses.find((s) => s.key === c.key);
  if (!std) return Boolean(c.custom);
  return norm(std.body) !== norm(c.body) || norm(std.title) !== norm(c.title);
}

/**
 * The wording a NEW contract starts from: the tenant's own if they have one
 * for this kind and language, else the standard.
 */
function seed(kind, lang, tenantRow) {
  if (tenantRow && Array.isArray(tenantRow.clauses)) {
    return {
      clauses: normalise(tenantRow.clauses, kind, lang),
      acceptance: tenantRow.acceptance || standard(kind, lang).acceptance,
      version: tenantRow.version || 1,
      source: "tenant",
    };
  }
  const s = standard(kind, lang);
  return { clauses: normalise(null, kind, lang), acceptance: s.acceptance, version: LIBRARY_VERSION, source: "standard" };
}

/**
 * A contract drafted before the engine: its `body_md` cut at `##` into
 * clauses, so it renders in the new layout without anyone retyping it.
 */
function fromLegacy(bodyMd) {
  const text = String(bodyMd || "").replace(/\r\n/g, "\n").trim();
  if (!text) return [];
  const parts = text.split(/^##\s+/m).map((p) => p.trim()).filter(Boolean);
  return parts.map((p, i) => {
    const nl = p.indexOf("\n");
    const title = (nl === -1 ? p : p.slice(0, nl)).trim();
    const body = nl === -1 ? "" : p.slice(nl + 1).trim();
    return { key: `legacy_${i + 1}`, title, body, statutory: false, enabled: true, term: "any", requires: [], custom: true };
  }).filter((c) => c.body);
}

/** The defined term for the other party, as a body would bold it. */
function partyName(kind, lang) {
  return (KINDS[kind] || KINDS.EMPLOYMENT).party[lang2(lang)];
}

/**
 * The document, composed: what the PDF template and the live preview draw.
 *
 * `ctx` is the engine context (see fields.resolve), `clauses` and `acceptance`
 * the contract's own wording. Returns the articles as HTML, plus what the
 * review needs to know about the merge.
 */
function compose({ kind, lang, ctx, clauses, acceptance, mode = "final" }) {
  const l = lang2(lang);
  const def = KINDS[kind] || KINDS.EMPLOYMENT;
  const values = resolve(ctx, l);
  const printed = (clauses || []).filter((c) => merge.applies(c, values));
  const opts = { lang: l, mode };

  const used = new Set();
  const articles = printed.map((c, i) => {
    for (const t of merge.tokens(c.body)) used.add(t);
    for (const t of merge.tokens(c.title)) used.add(t);
    return {
      key: c.key,
      number: i + 1,
      title: c.title ? merge.renderHtml(c.title, values, opts).replace(/^<p>|<\/p>$/g, "") : "",
      html: merge.renderHtml(c.body, values, opts),
      markdown: merge.renderMarkdown(c.body, values, opts),
      plainTitle: c.title ? merge.renderMarkdown(c.title, values, opts) : "",
    };
  });

  const extra = (text) => {
    if (!text) return null;
    for (const t of merge.tokens(text)) used.add(t);
    return merge.renderHtml(text, values, opts).replace(/^<p>|<\/p>$/g, "");
  };

  const title = def.title(values)[l];
  return {
    kind,
    language: l,
    layout: def.layout,
    title,
    party: def.party[l],
    values,
    articles,
    acceptance: extra(acceptance),
    salutation: def.salutation ? extra(def.salutation[l]) : null,
    signOff: def.signOff ? extra(def.signOff[l]) : null,
    used: [...used],
  };
}

/** `body_md`, the merged text as markdown: what search, the AI and the signature payload read. */
function toBodyMd(doc) {
  return doc.articles.map((a) => (a.plainTitle ? `## ${a.plainTitle}\n\n${a.markdown}` : a.markdown)).join("\n\n");
}

/** The fields the parties block prints for this layout, whether or not the wording names them. */
const PARTY_FIELDS = {
  contract: ["company_name", "representative_name", "employee_name"],
  letter: ["company_name", "representative_name", "employee_name"],
  certificate: ["company_name", "representative_name", "employee_name"],
};

/**
 * What is wrong with this contract, before anyone signs it.
 *
 * `error` blocks Issue: a blank the document would print, a field name the
 * engine does not know, a term the kind cannot exist without. `warning` is a
 * term the parties set that the law or the collective agreement may not
 * allow, reported and never corrected. `info` is something a reviewer wants to
 * know, like a statutory clause whose wording was changed.
 */
function review(doc, { clauses = [], kind } = {}) {
  const out = [];
  const add = (level, code, message, field) => out.push({ level, code, message, ...(field ? { field } : {}) });
  const v = doc.values;
  const def = KINDS[kind] || KINDS.EMPLOYMENT;
  const lang = doc.language;
  const has = (k) => v[k] && v[k].raw !== null && v[k].raw !== undefined && v[k].raw !== "";

  const needed = new Set([...PARTY_FIELDS[def.layout], ...def.required, ...doc.used]);
  for (const key of needed) {
    if (!BY_KEY.has(key)) {
      add("error", "unknown_field", `{${key}} is not a field this contract knows. Correct the name or remove it.`, key);
      continue;
    }
    if (!has(key)) {
      const label = BY_KEY.get(key).label.en;
      add("error", "missing_field", `${label} is empty.`, key);
    }
  }

  if (kind === "EMPLOYMENT" || kind === "INTERNSHIP" || kind === "CONSULTANCY") {
    if (has("effective_on") && has("end_on") && String(v.end_on.raw) < String(v.effective_on.raw)) {
      add("error", "end_before_start", "The end date is before the start date.", "end_on");
    }
  }

  if (kind === "EMPLOYMENT") {
    if (has("effective_on") && has("end_on")) {
      const days = (Date.parse(`${isoOf(v.end_on.raw)}T00:00:00Z`) - Date.parse(`${isoOf(v.effective_on.raw)}T00:00:00Z`)) / 86400000;
      const months = wholeMonths(v.effective_on.raw, v.end_on.raw) || days / 30.4375;
      if (months > 24) {
        add("warning", "fixed_term_too_long", `This fixed term runs about ${Math.round(months)} months. A fixed-term contract may not exceed 24 months, renewal included; beyond that it is treated as indefinite.`, "end_on");
      }
    }
    if (has("probation")) {
      const p = v.probation.raw;
      const months = p.unit === "months" ? Number(p.amount) : Number(p.amount) / 30.4375;
      if (months > 6) add("warning", "probation_too_long", "The probationary period exceeds 6 months, renewal included.", "probation");
    }
    if (has("weekly_hours") && Number(v.weekly_hours.raw) > 40) {
      add("warning", "hours_above_statutory", `${v.weekly_hours.text} hours a week is above the statutory 40. The excess is overtime.`, "weekly_hours");
    }
    if (!has("company_cnps")) add("warning", "no_employer_cnps", "No employer CNPS number. Add it to the company's Registrations, as type CNPS.", "company_cnps");
    if (!has("id_number")) add("warning", "no_identity", "No identity document for the employee. The parties block will print without it.", "id_number");
    if (!has("professional_category")) add("warning", "no_category", "No classification. Notice and leave are both read off it.", "professional_category");
    const nc = clauses.find((c) => c.key === "non_compete" && c.enabled !== false);
    if (nc && has("non_compete_months") && Number(v.non_compete_months.raw) > 12) {
      add("warning", "non_compete_too_long", "A non-compete longer than 12 months is unlikely to be enforced.", "non_compete_months");
    }
  }

  if (kind === "CONSULTANCY" && (has("probation") || doc.used.includes("weekly_hours"))) {
    add("warning", "consultant_like_employee", "This agreement names working hours or a probation, which suggests employment. A consultant set hours and a probation can be requalified as an employee.");
  }

  for (const c of clauses) {
    if (c.statutory && changedFromStandard(c, kind, lang)) {
      add("info", "statutory_changed", `${c.title}: the wording differs from the standard. Have it reviewed before issuing.`);
    }
  }
  return out;
}

const blocking = (items) => items.filter((i) => i.level === "error");

/**
 * A saved clause list from the editor, validated. Bodies and titles are
 * capped, keys are slugs, and anything malformed is dropped rather than
 * stored: this ends up in a signed document.
 */
function clean(list) {
  if (!Array.isArray(list)) return null;
  return list.slice(0, 80).map((c, i) => ({
    key: String((c && c.key) || `custom_${i + 1}`).toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 60),
    title: String((c && c.title) || "").slice(0, 160),
    body: String((c && c.body) || "").slice(0, 12000),
    enabled: !(c && c.enabled === false),
    ...(c && ["fixed", "indefinite"].includes(c.term) ? { term: c.term } : {}),
  })).filter((c) => c.body.trim());
}

/** Plain text of a composed document, for the signature payload. */
function plainArticles(doc) {
  return doc.articles.map((a) => ({ title: a.plainTitle, text: md.toText(a.markdown) }));
}

module.exports = {
  LIBRARY_VERSION,
  KINDS,
  KIND_KEYS,
  DRAFTABLE,
  clause,
  standard,
  normalise,
  seed,
  fromLegacy,
  changedFromStandard,
  compose,
  toBodyMd,
  review,
  blocking,
  clean,
  partyName,
  plainArticles,
  snapshot,
  catalog,
  resolve,
};
