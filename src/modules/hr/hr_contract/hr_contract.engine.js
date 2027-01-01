"use strict";

/**
 * The contract engine, joined to the database (14830).
 *
 * `library/` is pure: wording, fields, merge, review, with no I/O, so every
 * rule in it is tested without a database. This file is the other half: it
 * loads what a contract's fields read from (the employee file, the entity, its
 * representative, the tenant's defaults), picks the wording (the contract's
 * own, the tenant's template, or the standard), and hands the result to the
 * one renderer the PDF, the live preview and the signature payload all share.
 *
 * Nothing here renders HTML for a page. The page is
 * services/documents/templates/employment-contract.js, reached through the
 * document-template service so the contract gets the tenant's letterhead, the
 * seals and the verify block exactly as every other issued document does.
 */
const crypto = require("crypto");
const lib = require("./library");
const merge = require("./library/merge");
const { isoOf } = require("./library/fields");
const repo = require("./hr_contract.repo");
const { getSection, putSetting } = require("../../../shared/config/settings");
const { AppError } = require("../../../utils/errors");
const { companyToday } = require("../../../services/documents/numbering.service");

/** The settings section the tenant's contract defaults live in. */
const SETTINGS_SECTION = "hr_contract";

/**
 * The keys of that section the Configure page edits, and nothing else.
 *
 * The employer's CNPS number and the place of signature are no longer here
 * (EMP-03): one company-wide value is wrong for a group whose entities are in
 * two countries. CNPS is a registration of the entity (kind CNPS) and the
 * place of signature is its registered office's town; contracts read both per
 * entity (`entity-facts.js`).
 */
const CONFIG_KEYS = ["collective_agreement", "terms"];

const hasText = (p) => Boolean(p && (typeof p === "string" ? p.trim() : (String(p.en || "").trim() || String(p.fr || "").trim())));

/**
 * The collective agreement that governs ONE entity's contracts.
 *
 * Stored as `{ by_entity: { <entity_id>: { en, fr } } }`. A value saved
 * before EMP-03 was one `{ en, fr }` pair for the whole company; it still
 * answers for an entity that has none of its own, so nothing printed changes
 * until HR sets each entity.
 */
function agreementFor(value, entityId) {
  if (!value) return null;
  if (typeof value === "string") return value;
  const own = value.by_entity && entityId ? value.by_entity[String(entityId)] : null;
  if (hasText(own)) return own;
  return hasText(value) && (value.en !== undefined || value.fr !== undefined) ? { en: value.en || "", fr: value.fr || "" } : null;
}

/** The tenant's defaults for one entity, every one optional. Never throws on a malformed row. */
function tenantConfig(section = {}, entityId = null) {
  const s = section || {};
  const terms = (s.terms && typeof s.terms === "object") ? s.terms : {};
  const positive = (v) => (Number(v) > 0 ? Number(v) : null);
  return {
    collective_agreement: agreementFor(s.collective_agreement, entityId),
    weekly_hours: positive(terms.weekly_hours),
    leave_days_per_month: positive(terms.leave_days_per_month),
  };
}

const langOf = (row, fallback = "en") => (row && (row.language === "fr" || row.language === "en") ? row.language : fallback);

/**
 * What a contract's fields read from. One round trip per record, sequential on
 * one client: this runs inside a request's transaction.
 */
async function contextFor(client, row) {
  const employee = (await repo.employeeFacts(client, row.employee_id)) || {};
  const entityId = row.entity_id || employee.entity_id || null;
  const entity = (await repo.entityFacts(client, entityId)) || {};
  const representative = await repo.representative(client, entity.entity_id || entityId);
  const tenantDefaults = tenantConfig(await getSection(client, SETTINGS_SECTION), entity.entity_id || entityId);
  const amended = row.amends_contract_id ? await repo.findById(client, row.amends_contract_id) : null;
  return {
    contract: row,
    employee,
    entity,
    representative,
    config: tenantDefaults,
    amended,
    entityId: entity.entity_id || entityId,
    today: await companyToday(client, entity.entity_id || entityId),
    issued_on: row.fields_frozen_at ? isoOf(row.fields_frozen_at) : null,
    currency: row.salary_currency || employee.salary_currency || "XAF",
  };
}

/**
 * The wording a contract renders with.
 *
 * Its own clauses when it has them. A contract drafted before the engine has
 * only `body_md`: that is read as clauses, minus the old "Parties" article,
 * which the new layout prints as its parties block.
 */
function wording(row) {
  const lang = langOf(row);
  const kind = row.kind || "EMPLOYMENT";
  if (Array.isArray(row.clauses)) {
    return {
      clauses: lib.normalise(row.clauses, kind, lang),
      acceptance: row.acceptance === null || row.acceptance === undefined ? lib.standard(kind, lang).acceptance : row.acceptance,
      legacy: false,
    };
  }
  const legacy = lib.fromLegacy(row.body_md).filter((c, i) => !(i === 0 && /^parties$/i.test(c.title)));
  if (legacy.length) return { clauses: legacy, acceptance: lib.standard(kind, lang).acceptance, legacy: true };
  return { clauses: lib.normalise(null, kind, lang), acceptance: lib.standard(kind, lang).acceptance, legacy: false };
}

/** The wording a new contract of this kind starts from. */
async function seedFor(client, kind, lang) {
  const tpl = await repo.templateFor(client, kind, lang);
  const s = lib.seed(kind, lang, tpl);
  return {
    clauses: s.clauses.map(stored),
    acceptance: s.acceptance,
    template_version: s.version,
    template_source: s.source,
  };
}

/** A clause as it is stored: the editable parts only. Flags come back from the standard on read. */
function stored(c) {
  const out = { key: c.key, title: c.title, body: c.body, enabled: c.enabled !== false };
  if (c.custom && c.term && c.term !== "any") out.term = c.term;
  return out;
}

/** Unsaved editor state layered over the stored row, for the live preview. */
const OVERRIDABLE = [
  "fields", "clauses", "acceptance", "language", "job_title", "gross_salary", "salary_currency",
  "effective_on", "end_on", "place_of_work", "professional_category", "notice_days",
  "probation_months", "probation_days",
];

function withOverride(row, override) {
  if (!override) return row;
  const next = { ...row };
  for (const key of OVERRIDABLE) {
    if (override[key] !== undefined) next[key] = override[key];
  }
  if (Array.isArray(override.clauses)) next.clauses = lib.clean(override.clauses);
  return next;
}

/**
 * The document, composed, with its review. `mode` is `draft` for the editor's
 * preview (blanks as clickable labels) or `final` for the PDF.
 */
function compose(ctx, row, { mode = "final" } = {}) {
  const kind = row.kind || "EMPLOYMENT";
  const lang = langOf(row, ctx.entity && ctx.entity.default_language === "fr" ? "fr" : "en");
  const { clauses, acceptance, legacy } = wording(row);
  const doc = lib.compose({ kind, lang, ctx: { ...ctx, contract: row }, clauses, acceptance, mode });
  const review = withFixes(lib.review(doc, { clauses, kind }), ctx.entityId || (ctx.entity && ctx.entity.entity_id));
  return { doc, review, clauses, acceptance, legacy, kind, lang };
}

/**
 * Where a missing company fact is entered (EMP-02). A contract no longer
 * keeps its own copy of the company's numbers, so "RCCM is empty" has to say
 * where the RCCM goes: the entity's tab, named as its `?tab=` value.
 */
const FIX_TAB = {
  company_rccm: "Identity & registrations",
  company_niu: "Identity & registrations",
  company_cnps: "Identity & registrations",
  company_address: "Contacts & addresses",
  signing_place: "Contacts & addresses",
  representative_name: "People & shareholding",
  representative_title: "People & shareholding",
};

function withFixes(review, entityId) {
  if (!entityId) return review;
  return review.map((r) => (r.field && FIX_TAB[r.field]
    ? { ...r, fix: { entity_id: String(entityId), tab: FIX_TAB[r.field] } }
    : r));
}

/** One field as inline HTML, for the closing line and the letter's date. */
function inlineField(doc, key, mode) {
  return merge.renderHtml(`{${key}}`, doc.values, { lang: doc.language, mode }).replace(/^<p>|<\/p>$/g, "");
}

/** The digest of the merged wording, which the signature payload carries. */
function textDigest(doc) {
  const text = `${lib.toBodyMd(doc)}\n\n${stripTags(doc.acceptance || "")}`;
  return crypto.createHash("sha256").update(text).digest("hex");
}

const stripTags = (html) => String(html || "").replace(/<[^>]+>/g, "");

/** A composed sentence as words, for a screen that shows text: no tags, and an apostrophe is one again. */
const plainText = (html) => stripTags(html)
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/** The shape the page template draws from (employment-contract.js), and the signature payload hashes. */
function templateData(composed, row, mode) {
  const { doc } = composed;
  const v = doc.values;
  const text = (key) => (v[key] && v[key].text) || null;
  const def = lib.KINDS[composed.kind] || lib.KINDS.EMPLOYMENT;
  const lang = doc.language;
  const partyTitle = {
    Employee: { en: "The Employee", fr: "Le Salarié" },
    Salarié: { en: "The Employee", fr: "Le Salarié" },
    Intern: { en: "The Intern", fr: "Le Stagiaire" },
    Stagiaire: { en: "The Intern", fr: "Le Stagiaire" },
    Consultant: { en: "The Consultant", fr: "Le Prestataire" },
    Prestataire: { en: "The Consultant", fr: "Le Prestataire" },
  }[doc.party] || { en: "The Employee", fr: "Le Salarié" };
  return {
    number: row.doc_number || null,
    status: row.status,
    draft: row.status === "DRAFT",
    kind: composed.kind,
    language: lang,
    layout: def.layout,
    title: doc.title,
    party: doc.party,
    party_title: partyTitle[lang],
    parties: {
      company_name: text("company_name"),
      company_legal_form: text("company_legal_form"),
      company_rccm: text("company_rccm"),
      company_niu: text("company_niu"),
      company_cnps: text("company_cnps"),
      company_address: text("company_address"),
      representative_name: text("representative_name"),
      representative_title: text("representative_title"),
      employee_name: text("employee_name"),
      birth_date: text("birth_date"),
      birth_place: text("birth_place"),
      nationality: text("nationality"),
      residence: text("residence"),
      id_number: text("id_number"),
      family_status: text("family_status"),
      employee_phone: text("employee_phone"),
      employee_email: text("employee_email"),
      bank_account: composed.kind === "CONSULTANCY" ? null : text("bank_account"),
      employee_cnps: composed.kind === "CONSULTANCY" ? null : text("employee_cnps"),
      staff_no: text("staff_no"),
    },
    articles: doc.articles.map((a) => ({ number: a.number, title: a.title, html: a.html, plain_title: a.plainTitle })),
    acceptance: doc.acceptance,
    salutation: doc.salutation,
    signOff: doc.signOff,
    closing: { place: inlineField(doc, "signing_place", mode), date: inlineField(doc, "contract_date", mode) },
    // The agreed terms as raw values, for the signature payload.
    terms: {
      job_title: v.job_title ? v.job_title.raw : null,
      effective_on: v.effective_on ? v.effective_on.raw : null,
      end_on: v.end_on ? v.end_on.raw : null,
      gross_salary: v.gross_salary ? v.gross_salary.raw : null,
      probation: v.probation ? v.probation.text : null,
      notice_days: v.notice ? v.notice.raw : null,
    },
    text_sha256: textDigest(doc),
    // The v1 signature payload's field names, kept so a contract signed under
    // v1 recomputes the same digest (canonical.js EMPLOYMENT_CONTRACT v1).
    job_title: v.job_title ? v.job_title.raw : null,
    gross_salary: v.gross_salary ? v.gross_salary.raw : null,
    party_name: text("employee_name"),
    signed_on: row.signed_on || null,
    signed_vault_id: row.pdf_vault_id || null,
    currency: row.salary_currency || "XAF",
  };
}

/** The data the document-template service renders an EMPLOYMENT_CONTRACT from. */
async function documentData(client, id, { mode = "final", override = null } = {}) {
  const row = await repo.findById(client, id);
  if (!row) return null;
  const base = await withSeededLanguage(client, row, override);
  const ctx = await contextFor(client, base);
  const composed = compose(ctx, base, { mode });
  return { entity_id: ctx.entityId, data: templateData(composed, base, mode), composed, ctx, row: base };
}

/**
 * A language switch in the editor reseeds the wording in the new language,
 * unless the caller sent the wording too.
 */
async function withSeededLanguage(client, row, override) {
  const next = withOverride(row, override);
  if (override && override.language && override.language !== row.language && !Array.isArray(override.clauses)) {
    const seeded = await seedFor(client, next.kind, override.language);
    next.clauses = seeded.clauses;
    next.acceptance = seeded.acceptance;
  }
  return next;
}

/** Which fields the editor's Details panel shows for this contract. */
const PERSON_FIELDS = {
  contract: ["employee_name", "birth_date", "birth_place", "nationality", "residence", "id_number", "family_status", "employee_phone", "employee_email", "bank_account", "employee_cnps", "staff_no"],
  letter: ["employee_name", "residence"],
  certificate: ["employee_name"],
};
const COMPANY_FIELDS = ["company_name", "company_legal_form", "company_rccm", "company_niu", "company_address", "company_cnps", "representative_name", "representative_title", "signing_place", "contract_date"];

function shownFields(composed) {
  const def = lib.KINDS[composed.kind] || lib.KINDS.EMPLOYMENT;
  const keys = new Set([...COMPANY_FIELDS, ...(PERSON_FIELDS[def.layout] || []), ...def.required, ...composed.doc.used]);
  if (composed.kind === "CONSULTANCY") { keys.delete("bank_account"); keys.delete("employee_cnps"); }
  return [...keys];
}

/** Every field's resolved value, with where it came from, for the editor. */
function fieldStates(composed, row) {
  const typed = (row.fields && typeof row.fields === "object") ? row.fields : {};
  const shown = new Set(shownFields(composed));
  return Object.entries(composed.doc.values).map(([key, v]) => ({
    key,
    raw: v.raw,
    text: v.text,
    source: v.source,
    typed: Object.prototype.hasOwnProperty.call(typed, key) && !row.fields_frozen_at,
    editable: v.editable,
    shown: shown.has(key),
  }));
}

/** The clauses as the editor shows them: with whether each moved from the standard. */
function clauseStates(composed) {
  const std = lib.standard(composed.kind, composed.lang);
  const byKey = new Map(std.clauses.map((c) => [c.key, c]));
  return composed.clauses.map((c) => {
    const s = byKey.get(c.key);
    return {
      key: c.key,
      title: c.title,
      body: c.body,
      enabled: c.enabled !== false,
      statutory: c.statutory,
      term: c.term,
      requires: c.requires,
      custom: Boolean(c.custom),
      applies: merge.applies(c, composed.doc.values),
      changed: lib.changedFromStandard(c, composed.kind, composed.lang),
      standard: s ? { title: s.title, body: s.body } : null,
    };
  });
}

/** Everything the contract editor opens on, in one read. */
async function workspace(client, id) {
  const loaded = await documentData(client, id, { mode: "draft" });
  if (!loaded) return null;
  const { composed, row, ctx } = loaded;
  const std = lib.standard(composed.kind, composed.lang);
  return {
    // Whose it is, as their file has it: the page and the printed file are named after the person.
    contract: { ...row, employee_name: ctx.employee.full_name || null },
    kind: composed.kind,
    language: composed.lang,
    layout: (lib.KINDS[composed.kind] || lib.KINDS.EMPLOYMENT).layout,
    title: composed.doc.title,
    editable: row.status === "DRAFT",
    frozen: Boolean(row.fields_frozen_at),
    legacy: composed.legacy,
    fields: fieldStates(composed, row),
    catalog: lib.catalog(),
    clauses: clauseStates(composed),
    acceptance: composed.acceptance,
    standard_acceptance: std.acceptance,
    review: composed.review,
    template_source: row.template_source || null,
    template_version: row.template_version || null,
  };
}

/**
 * Freeze a contract at ISSUE: every value resolved one last time into
 * `fields`, the merged text into `body_md`. Refuses while the review has an
 * error: a contract with a blank in it is not issued.
 */
async function freeze(client, row) {
  const ctx = await contextFor(client, row);
  const composed = compose(ctx, row, { mode: "final" });
  const errors = lib.blocking(composed.review);
  if (errors.length) {
    throw new AppError(
      "CONTRACT_INCOMPLETE",
      `This contract cannot be issued yet: ${errors.map((e) => e.message).join(" ")}`,
      422,
      { review: errors },
    );
  }
  const values = lib.snapshot(composed.doc.values);
  values.contract_date = ctx.today;
  return {
    fields: values,
    fields_frozen_at: new Date().toISOString(),
    clauses: composed.legacy ? row.clauses : composed.clauses.map(stored),
    acceptance: composed.acceptance,
    body_md: lib.toBodyMd(composed.doc),
    title: composed.doc.title,
    language: composed.lang,
  };
}

/* ── the tenant's templates ─────────────────────────────────────────────── */

/** What the invented people below do, and where, in the language of the wording. */
const SAMPLE_JOB = {
  en: {
    job: "Quay Supervisor", intern: "Logistics Intern", department: "Operations", manager: "Operations Manager",
    place: "the Company's head office in Douala", category: "Category 8, Grade A", before: "Category 7, Grade B",
  },
  fr: {
    job: "Chef de quai", intern: "Stagiaire en logistique", department: "Opérations", manager: "Responsable des opérations",
    place: "Douala, au siège de la Société", category: "Catégorie 8, échelon A", before: "Catégorie 7, échelon B",
  },
};
const sampleTitle = (kind, lang) => (kind === "INTERNSHIP" ? SAMPLE_JOB[lang].intern : SAMPLE_JOB[lang].job);

/**
 * The invented people a template is previewed with. Never a real employee:
 * the Configure page is seen by whoever may edit wording, who may not be
 * allowed to read anybody's salary.
 */
function sampleEmployee(kind, lang) {
  return {
    full_name: "Jean Mballa",
    job_title: sampleTitle(kind, lang),
    department: SAMPLE_JOB[lang].department,
    base_salary: kind === "INTERNSHIP" ? 75000 : 450000,
    salary_currency: "XAF",
    civility: "MR",
    gender: "MALE",
    date_of_birth: "1990-03-12",
    place_of_birth: "Douala",
    nationality: "CM",
    marital_status: "MARRIED",
    dependent_children: 2,
    id_document_type: "CNI",
    id_document_number: "112233445",
    phone_mobile: "+237 6 70 00 00 00",
    email: "jean.mballa@example.com",
    residence_address: "Bonamoussadi",
    residence_city: "Douala",
    cnps_number: "CM-0000000",
    staff_no: "EMP-001",
    place_of_work: SAMPLE_JOB[lang].place,
    probation_months: 3,
    manager_job_title: SAMPLE_JOB[lang].manager,
    manager_name: "Paul Ekwalla",
  };
}

const SAMPLE_FIELDS = {
  duties: {
    en: "- Supervising the loading and unloading of vessels on the quay,\n- Checking that cargo matches the manifest and recording discrepancies,\n- Leading the quay team and allocating its daily tasks,\n- Reporting every incident to the Operations Manager.",
    fr: "- Superviser le chargement et le déchargement des navires à quai,\n- Vérifier la conformité de la marchandise au manifeste et consigner les écarts,\n- Encadrer l'équipe de quai et répartir ses tâches quotidiennes,\n- Rendre compte de tout incident au Responsable des opérations.",
  },
  objectives: {
    en: "- Learning how an import file is opened and followed,\n- Taking part in customs clearance under supervision,\n- Writing a report on the quay operations.",
    fr: "- Apprendre l'ouverture et le suivi d'un dossier import,\n- Participer au dédouanement sous supervision,\n- Rédiger un rapport sur les opérations de quai.",
  },
  scope: {
    en: "- Reviewing the warehouse safety procedures,\n- Training the team leaders on the revised procedures,\n- Delivering a written audit report.",
    fr: "- Revoir les procédures de sécurité de l'entrepôt,\n- Former les chefs d'équipe aux procédures révisées,\n- Remettre un rapport d'audit écrit.",
  },
  termination_reason: {
    en: "End of the fixed term agreed in your contract.",
    fr: "Arrivée du terme convenu dans votre contrat.",
  },
};

/** A contract row made of sample values, for the template preview. */
function sampleRow(kind, lang, { clauses, acceptance, today }) {
  const fields = {};
  for (const [k, v] of Object.entries(SAMPLE_FIELDS)) fields[k] = v[lang];
  fields.other_changes = lang === "fr" ? "- **Horaires**\u00a0: du lundi au vendredi" : "- **Working days**: Monday to Friday";
  const fixed = kind === "INTERNSHIP" || kind === "TERMINATION";
  return {
    hr_contract_id: null,
    kind,
    language: lang,
    status: "DRAFT",
    doc_number: null,
    job_title: sampleTitle(kind, lang),
    gross_salary: kind === "INTERNSHIP" ? 75000 : kind === "AMENDMENT" ? 520000 : 450000,
    salary_currency: "XAF",
    // Somebody whose work is certified has been here a while.
    effective_on: kind === "CONFIRMATION" ? addMonthsIso(today, -24) : today,
    end_on: fixed ? addMonthsIso(today, 6) : null,
    place_of_work: SAMPLE_JOB[lang].place,
    professional_category: SAMPLE_JOB[lang].category,
    probation_months: kind === "EMPLOYMENT" || kind === "OFFER_LETTER" ? 3 : null,
    notice_days: 30,
    fields,
    clauses,
    acceptance,
  };
}

function addMonthsIso(iso, months) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** A template's wording rendered against the sample, with its review. */
async function templatePreviewData(client, { kind, language, clauses, acceptance }) {
  const lang = language === "fr" ? "fr" : "en";
  const entity = (await repo.entityFacts(client, null)) || {};
  const representative = await repo.representative(client, entity.entity_id);
  const tenantDefaults = tenantConfig(await getSection(client, SETTINGS_SECTION), entity.entity_id);
  const today = await companyToday(client, entity.entity_id);
  const row = sampleRow(kind, lang, { clauses: lib.clean(clauses) || null, acceptance, today });
  const ctx = {
    contract: row,
    employee: sampleEmployee(kind, lang),
    entity,
    representative,
    config: tenantDefaults,
    amended: kind === "AMENDMENT"
      ? { doc_number: "CTR-2025-0042", effective_on: "2025-06-16", signed_on: "2025-06-10", job_title: SAMPLE_JOB[lang].job, gross_salary: 450000, place_of_work: row.place_of_work, professional_category: SAMPLE_JOB[lang].before, notice_days: 30, end_on: null }
      : null,
    entityId: entity.entity_id || null,
    today,
    issued_on: null,
    currency: "XAF",
  };
  const composed = compose(ctx, row, { mode: "draft" });
  // A blank here is the sample's or the entity's, not the wording's: the
  // template is judged on what it can get wrong itself, an unknown token or a
  // statutory clause reworded.
  const review = composed.review.filter((r) => r.code !== "missing_field");
  return { entity_id: ctx.entityId, data: templateData(composed, row, "draft"), composed, review };
}

/** The template list the Configure page opens on: every kind in both languages. */
async function templates(client) {
  const custom = await repo.listTemplates(client);
  const byKey = new Map(custom.map((t) => [`${t.kind}:${t.language}`, t]));
  const out = [];
  for (const kind of lib.DRAFTABLE) {
    for (const language of ["en", "fr"]) {
      const t = byKey.get(`${kind}:${language}`);
      out.push({
        kind,
        language,
        title: (kind === "EMPLOYMENT" ? { en: "Employment Contract", fr: "Contrat de travail" } : lib.KINDS[kind].title({}))[language],
        customised: Boolean(t),
        version: t ? t.version : null,
        updated_at: t ? t.updated_at : null,
        updated_by_name: t ? t.updated_by_name : null,
      });
    }
  }
  return out;
}

/** One template, as the Configure editor opens it. */
async function template(client, kind, language) {
  const lang = language === "fr" ? "fr" : "en";
  const tpl = await repo.templateFor(client, kind, lang);
  const s = lib.seed(kind, lang, tpl);
  const std = lib.standard(kind, lang);
  const preview = await templatePreviewData(client, { kind, language: lang, clauses: s.clauses, acceptance: s.acceptance });
  return {
    kind,
    language: lang,
    customised: Boolean(tpl),
    version: tpl ? tpl.version : null,
    clauses: clauseStates({ ...preview.composed, clauses: lib.normalise(s.clauses, kind, lang) }),
    acceptance: s.acceptance,
    standard_acceptance: std.acceptance,
    catalog: lib.catalog(),
    review: preview.review,
  };
}

/** Save a template. Unknown tokens are refused here, not discovered on a contract. */
async function saveTemplate(client, { kind, language, clauses, acceptance, actor }) {
  const lang = language === "fr" ? "fr" : "en";
  const cleaned = lib.clean(clauses);
  if (!cleaned || !cleaned.length) throw new AppError("VALIDATION_ERROR", "A template needs at least one clause", 422);
  const preview = await templatePreviewData(client, { kind, language: lang, clauses: cleaned, acceptance });
  const unknown = preview.review.filter((r) => r.code === "unknown_field");
  if (unknown.length) {
    throw new AppError("VALIDATION_ERROR", unknown.map((u) => u.message).join(" "), 422, { review: unknown });
  }
  const normalised = lib.normalise(cleaned, kind, lang).map(stored);
  return repo.saveTemplate(client, { kind, language: lang, clauses: normalised, acceptance, userId: actor && actor.user_id });
}

/* ── the tenant's defaults ──────────────────────────────────────────────── */

/** The active entities a contract can be with, for the per-entity agreement. */
async function activeEntities(client) {
  const { rows } = await client.query(
    "SELECT entity_id, legal_name FROM corporate_entity WHERE is_active ORDER BY created_at",
  );
  return rows;
}

async function config(client) {
  const section = await getSection(client, SETTINGS_SECTION);
  const c = tenantConfig(section);
  const asPair = (v) => (v && typeof v === "object" ? { en: v.en || "", fr: v.fr || "" } : { en: v || "", fr: v || "" });
  return {
    // One agreement per entity (EMP-03). An entity with none of its own shows
    // the company-wide value saved before, so a save keeps what prints today.
    entities: (await activeEntities(client)).map((e) => ({
      entity_id: e.entity_id,
      legal_name: e.legal_name,
      collective_agreement: asPair(agreementFor(section && section.collective_agreement, e.entity_id)),
    })),
    weekly_hours: c.weekly_hours,
    leave_days_per_month: c.leave_days_per_month,
  };
}

async function saveConfig(client, input, actor) {
  const blank = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const pair = (p) => ({ en: blank(p && p.en), fr: blank(p && p.fr) });
  const known = new Set((await activeEntities(client)).map((e) => String(e.entity_id)));
  const byEntity = {};
  for (const row of Array.isArray(input.entities) ? input.entities : []) {
    if (row && known.has(String(row.entity_id))) byEntity[String(row.entity_id)] = pair(row.collective_agreement);
  }
  const writes = [
    ["collective_agreement", { by_entity: byEntity }],
    ["terms", {
      weekly_hours: Number(input.weekly_hours) > 0 ? Number(input.weekly_hours) : null,
      leave_days_per_month: Number(input.leave_days_per_month) > 0 ? Number(input.leave_days_per_month) : null,
    }],
  ];
  for (const [key, value] of writes) {
    if (!CONFIG_KEYS.includes(key)) continue;
    await putSetting(client, { section: SETTINGS_SECTION, key, value, actor });
  }
  return config(client);
}

module.exports = {
  SETTINGS_SECTION,
  tenantConfig,
  agreementFor,
  contextFor,
  wording,
  seedFor,
  stored,
  compose,
  templateData,
  plainText,
  documentData,
  workspace,
  fieldStates,
  clauseStates,
  freeze,
  templates,
  template,
  templatePreviewData,
  saveTemplate,
  config,
  saveConfig,
  withOverride,
};
