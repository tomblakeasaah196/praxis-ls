"use strict";
/**
 * Learning, the reference texts of the Library (doc/DOCUMENT_LIBRARY.md §12): official texts a
 * company's people read, ours for every company and each company's own.
 *
 *   TOPICS       what a text is about; the Learning tab is sorted by it, in
 *                this order
 *   BLOCS        regions that are not one country; a region is one of these or
 *                an ISO country code
 *   LANGUAGES    the language of ONE file: French, English, or both in it
 *   RIGHTS       why we may share a text with every company (asked of ours only)
 *   missing      what still stands between an edition and its publication
 *   languagesOf  the languages an edition can be read in
 *   fileFor      the file a reader is given for their language
 *   mayMove      which Library documents can become reference documents
 *   COLOURS      the colours of a highlight
 *   pageLink     the address of one page of a text; with `words`, they are looked
 *                for on it, so the page opens with them lit
 *
 * No zod here, so a screen that only reads carries none. What may be SENT is
 * schemas/reference.js, which hands these on too.
 */
const countries = require("../data/countries");

const TOPICS = Object.freeze([
  { key: "customs", en: "Customs", fr: "Douane" },
  { key: "accounting-tax", en: "Accounting and Tax", fr: "Comptabilité et fiscalité" },
  { key: "transport-trade", en: "Transport and Trade", fr: "Transport et commerce" },
  { key: "labour", en: "Labour Law", fr: "Droit du travail" },
  { key: "business", en: "Business Law", fr: "Droit des affaires" },
  { key: "other", en: "Other Texts", fr: "Autres textes" },
]);

const BLOCS = Object.freeze([
  { code: "INTL", en: "International", fr: "International" },
  // Not "AU": that is Australia, and a region is a bloc or a country in one column.
  { code: "AFUN", en: "African Union", fr: "Union africaine" },
  { code: "OHADA", en: "OHADA", fr: "OHADA" },
  { code: "CEMAC", en: "CEMAC", fr: "CEMAC" },
  { code: "ECOWAS", en: "ECOWAS", fr: "CEDEAO" },
  { code: "UEMOA", en: "WAEMU", fr: "UEMOA" },
  { code: "EU", en: "European Union", fr: "Union européenne" },
]);
const BLOC_CODES = Object.freeze(BLOCS.map((b) => b.code));

const LANGUAGES = Object.freeze(["fr", "en", "both"]);
const RIGHTS = Object.freeze(["official", "permission"]);
const COLOURS = Object.freeze(["yellow", "green", "blue", "pink"]);
/** One highlight: this many characters, on this many lines or boxes of a table. */
const HIGHLIGHT_WORDS = 2000;
const HIGHLIGHT_AREAS = 400;

/** One PDF, in the console and in a company (owner, 29/12/2026). The rest of the Library stays at 25 MB. */
const MAX_BYTES = 50 * 1024 * 1024;

const topicName = (key, lang) => {
  const t = TOPICS.find((x) => x.key === key) || TOPICS[TOPICS.length - 1];
  return lang === "fr" ? t.fr : t.en;
};

const isRegion = (code) => BLOC_CODES.includes(code) || Boolean(countries.byCode(code));

/** "CEMAC", "Cameroon" or "Cameroun": a region as this reader calls it. */
function regionName(code, lang) {
  const bloc = BLOCS.find((b) => b.code === code);
  if (bloc) return lang === "fr" ? bloc.fr : bloc.en;
  return countries.nameIn(code, lang);
}

/** The files an edition would be read in once published: a new file takes the place of the live one in its language. */
function afterPublish(files) {
  const next = files.filter((f) => !f.live);
  return [...next, ...files.filter((f) => f.live && !next.some((n) => n.language === f.language))];
}

/**
 * What is missing before an edition may be published, as codes the two screens
 * put into words. `ours`: a text shared with every company also needs its
 * edition, its date and our right to share it.
 */
function missing(ed, { ours = false } = {}) {
  const out = [];
  const files = afterPublish(ed.files || []);
  if (ours && !ed.label) out.push("label");
  if (ours && !ed.text_date) out.push("text_date");
  if (!files.length) out.push("file");
  if (files.some((f) => f.words_state === "reading")) out.push("reading");
  // A file that asks for a password is one nobody could open.
  if (files.some((f) => f.words_state === "locked")) out.push("locked");
  if (files.some((f) => !f.language)) out.push("language");
  if (files.some((f) => !f.source_name)) out.push("source");
  if (ours && files.some((f) => !f.right_to_share)) out.push("right");
  if (ours && files.some((f) => f.right_to_share === "permission" && !f.permission_note)) out.push("permission");
  if (files.length > 1 && files.some((f) => f.language === "both")) out.push("both_alone");
  if (new Set(files.map((f) => f.language)).size < files.length) out.push("twice");
  return out;
}

const languagesOf = (files) => {
  const has = (l) => (files || []).some((f) => f.language === l || f.language === "both");
  return ["fr", "en"].filter(has);
};

/** The file in the reader's language, else the one there is. */
const fileFor = (files, lang) =>
  (files || []).find((f) => f.language === lang) || (files || []).find((f) => f.language === "both") || (files || [])[0] || null;

/**
 * May this Library document be made a reference document, which everyone in the
 * company then reads? Only a PDF filed on the Library itself: never a paper of a
 * client, a supplier, a person or a file, never a legal record, never signed.
 * `row` is a Library row as the API lists it.
 */
function mayMove(row) {
  const personal = /^(PAYSLIP|EMPLOYMENT_CONTRACT|SALARY_ADVANCE_AGREEMENT|PAYROLL_|LEAVE_|CV$|CANDIDATE_|EMPLOYEE_|EMP_)/.test(row.doc_type || "");
  return row.content_type === "application/pdf" && row.category === "business" && row.remove_kind === "library" && !personal
    && !(row.ref_id || row.dossier_id || row.client_ref || row.supplier_ref || row.subject_employee || row.corporate_entity_id)
    && !(row.signed || row.legal_record || row.replaced || row.trashed_at) && row.status !== "ARCHIVED";
}

/** Enough of a sentence to find it by, and short enough for an address. */
const LIT_WORDS = 160;

function pageLink({ document_id: doc, file_id: file, page, words }) {
  const lit = words && (words.length <= LIT_WORDS ? words : words.slice(0, LIT_WORDS).replace(/\s+\S*$/, ""));
  return `/library/learning?focus=${doc}&read=${file}&page=${page}${lit ? `&find=${encodeURIComponent(lit)}` : ""}`;
}

// Named exports: see schemas/common.js.
exports.TOPICS = TOPICS;
exports.BLOCS = BLOCS;
exports.LANGUAGES = LANGUAGES;
exports.RIGHTS = RIGHTS;
exports.COLOURS = COLOURS;
exports.HIGHLIGHT_WORDS = HIGHLIGHT_WORDS;
exports.HIGHLIGHT_AREAS = HIGHLIGHT_AREAS;
exports.MAX_BYTES = MAX_BYTES;
exports.isRegion = isRegion;
exports.topicName = topicName;
exports.regionName = regionName;
exports.missing = missing;
exports.languagesOf = languagesOf;
exports.fileFor = fileFor;
exports.mayMove = mayMove;
exports.pageLink = pageLink;
