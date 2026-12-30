/**
 * What the law makes a company print on its business letters. PURE.
 *
 * GERMANY, § 35a GmbHG (MAI-38). Every business letter to a named recipient, in
 * any form, emails included, shows the legal form, the seat, the register court,
 * the register number, and every managing director with the family name and at
 * least one first name written out. It covers the GmbH and its variants, the UG
 * (haftungsbeschränkt) among them. An AG or a KG answers to another law that
 * asks for other facts, so it is not handled here.
 *
 * It is not a block of the signature template: nobody switches it off, and it is
 * text under the signature, never only inside the picture.
 *
 * THE SHARE CAPITAL IS LEFT OUT ON PURPOSE. A letter that mentions it must also
 * state the contributions still unpaid (§ 35a (1) sentence 2).
 *
 * WHICH COMPANY is decided from its country and its legal form, never from its
 * name or its tenant.
 */
"use strict";

const text = (v) => String(v === null || v === undefined ? "" : v).replace(/\s+/g, " ").trim();
const code = (v) => text(v).toUpperCase();

/** ISO 20275 codes of the forms § 35a GmbHG covers (packages/shared/data/legal-forms.js). */
const COVERED = { "2HBR": "GmbH", SCE1: "gGmbH", "63KS": "UG" };

const LIMITED = /mbh\b|g\.\s?m\.\s?b\.\s?h|beschr(?:ä|ae|a)nkter haftung/i;
const ENTREPRENEUR = /\bug\b|unternehmergesellschaft/i;
/** "GmbH & Co. KG", "OHG mbH", "PartG mbB": partnerships, whatever else their name holds. */
const PARTNERSHIP = /&|\bco\b|\bkga?a?\b|\bohg\b|\bpartg/i;

const isGerman = (entity) => {
  const e = entity || {};
  return code(e.country_code) === "DE" || code(e.incorporation_country) === "DE";
};

/** "GmbH", "gGmbH" or "UG" for a company this law covers, else null. */
function formOf(entity) {
  const e = entity || {};
  if (!isGerman(e)) return null;
  const typed = text(e.legal_form);
  if (e.legal_form_code) return COVERED[code(e.legal_form_code)] || null;
  if (!typed || PARTNERSHIP.test(typed)) return null;
  if (ENTREPRENEUR.test(typed)) return "UG";
  if (!LIMITED.test(typed)) return null;
  return /^ggmbh\b|gemeinn/i.test(typed) ? "gGmbH" : "GmbH";
}

/** The registered name, with its legal form when the name does not already end on it. */
function nameWithForm(legalName, form) {
  const name = text(legalName);
  if (!name) return null;
  if (form === "UG") {
    // § 5a GmbHG: a UG says "(haftungsbeschränkt)" in full, never shortened.
    if (/haftungsbeschr/i.test(name)) return name;
    return ENTREPRENEUR.test(name) ? `${name} (haftungsbeschränkt)` : `${name} UG (haftungsbeschränkt)`;
  }
  return LIMITED.test(name) ? name : `${name} ${form}`;
}

/* ── The register ─────────────────────────────────────────────────────────── */

const REGISTER_KINDS = new Set(["HRB", "HANDELSREGISTER", "REGISTER", "COMMERCIALREGISTER", "TRADEREGISTER"]);
const HRB = /^hr\s*b\b[\s:.]*|^hrb(?=\d)/i;

/** The commercial register row among a company's registrations, or null. A GmbH is always in part B. */
function registerRow(registrations = []) {
  return (registrations || []).find((r) => {
    if (!r || (r.country_code && code(r.country_code) !== "DE")) return false;
    return REGISTER_KINDS.has(code(r.kind).replace(/[^A-Z]/g, "")) || HRB.test(text(r.number));
  }) || null;
}

function registerNumber(row) {
  const number = text(row && row.number).replace(HRB, "");
  return number ? `HRB ${number}` : null;
}

/** The court as it is called. A register court is always an Amtsgericht, so a bare town gets the word. */
function registerCourt(row) {
  const typed = text(row && row.issuing_authority);
  const named = /amtsgerichts?\s+(.+)$/i.exec(typed);
  if (named) return `Amtsgericht ${named[1]}`;
  const town = typed.replace(/^(?:registergericht|register court|handelsregister)\b[\s:,]*/i, "");
  if (!town) return null;
  return /gericht|court|tribunal/i.test(town) ? town : `Amtsgericht ${town}`;
}

/* ── The managing directors ───────────────────────────────────────────────── */

const TITLES = /^(?:herrn?|frau|mr|mrs|ms|mme|m|dr|prof|dipl|ing|med|jur|rer|nat|pol|phil|h\.?c)\.?$/i;
/** The small words of a family name. In small letters only: Ben, Van and Al are first names. */
const PARTICLES = new Set(["von", "van", "vom", "zu", "zum", "zur", "der", "den", "de", "du", "di", "da", "del", "la", "le", "el", "al", "ben", "bin"]);

/**
 * Is a first name written out beside the family name? "Anna Muster" is.
 * "A. Muster", "A.-M. Muster", "Th. Muster" and "Dr. Muster" are not.
 */
function hasWrittenFirstName(fullName) {
  const words = text(fullName).split(/[\s,]+/).filter(Boolean)
    .filter((w) => !w.split("-").every((part) => TITLES.test(part)) || /^m$/i.test(w));
  const written = words.filter((w) => !PARTICLES.has(w)
    && w.split("-").some((part) => !part.endsWith(".") && /\p{L}{2,}/u.test(part)));
  return written.length >= 2;
}

/**
 * The facts to print, or null for a company this law does not cover.
 *
 * @param {object} entity          the company's row, with its `registrations`
 * @param {object} facts
 * @param {string|null} facts.seat         the town of the registered office
 * @param {string|null} facts.seat_id      that address's row
 * @param {{name:string,person_id:string|null}[]} facts.directors
 *        `person_id` only where the reader may see that person: it is for a link
 */
function particulars(entity, { seat = null, seat_id: seatId = null, directors = [] } = {}) {
  const form = formOf(entity);
  if (!form) return null;
  const row = registerRow(entity.registrations);
  const people = [];
  for (const d of directors || []) {
    const name = text(d && d.name);
    if (name && !people.some((p) => p.name.toLowerCase() === name.toLowerCase())) people.push({ name, person_id: d.person_id || null });
  }
  return {
    form,
    name: nameWithForm(entity.legal_name, form),
    seat: text(seat) || null,
    seat_id: seatId,
    court: registerCourt(row),
    number: registerNumber(row),
    register_id: (row && row.registration_id) || null,
    directors: people,
  };
}

/* ── The line ─────────────────────────────────────────────────────────────── */

const WORDS = {
  de: { colon: ": ", seat: "Sitz", court: "Registergericht", number: "Handelsregister", one: "Geschäftsführer", many: "Geschäftsführer" },
  en: { colon: ": ", seat: "Registered office", court: "Register court", number: "Commercial register", one: "Managing director", many: "Managing directors" },
  fr: { colon: "\u00a0: ", seat: "Siège social", court: "Tribunal du registre", number: "Registre du commerce", one: "Gérant", many: "Gérants" },
};

/** The printed line. What is missing is left out: the email still leaves, and `missing` says so. */
function line(p, lang = "en") {
  if (!p) return null;
  const w = WORDS[lang] || WORDS.en;
  const said = (label, value) => (value ? `${label}${w.colon}${value}` : null);
  return [
    p.name,
    said(w.seat, p.seat),
    said(w.court, p.court),
    said(w.number, p.number),
    said(p.directors.length > 1 ? w.many : w.one, p.directors.map((d) => d.name).join(", ")),
  ].filter(Boolean).join(" · ") || null;
}

/** Which facts are missing, as keys of `signature.gaps` SOURCES. */
function missing(p) {
  if (!p) return [];
  return [
    !p.seat && "register_seat",
    !p.court && "register_court",
    !p.number && "register_number",
    !p.directors.length && "directors",
    p.directors.some((d) => !hasWrittenFirstName(d.name)) && "director_first_name",
  ].filter(Boolean);
}

/**
 * What `signature.gaps` needs: the missing facts and the rows that hold them.
 * Null for a company of another country. A German company whose legal form is
 * blank is told so, because without it nobody can say which law applies.
 */
function toFix(entity) {
  if (!isGerman(entity)) return null;
  const p = entity.statutory;
  if (!p) return text(entity.legal_form) ? null : { missing: ["legal_form"] };
  const short = p.directors.filter((d) => !hasWrittenFirstName(d.name));
  return {
    missing: missing(p),
    seat_id: p.seat_id,
    register_id: p.register_id,
    director_id: (short.find((d) => d.person_id) || {}).person_id || null,
  };
}

/** Does this text already carry every fact? A signature Outlook put there may. */
function isIn(p, body) {
  if (!p) return false;
  const flat = (v) => text(String(v || "").replace(/&nbsp;|\u00a0/gi, " ")).toLowerCase();
  const all = flat(body);
  return [p.name, p.seat, p.court, p.number, ...p.directors.map((d) => d.name)]
    .filter(Boolean).every((v) => all.includes(flat(v)));
}

module.exports = { isGerman, formOf, nameWithForm, registerRow, hasWrittenFirstName, particulars, line, missing, toFix, isIn };
