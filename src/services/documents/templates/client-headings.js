/**
 * CLIENT HEADINGS — what a client document prints instead of the costing's detail.
 *
 * Tenant review "meeting 5" (21 Sep 2026, 01:28:21 → 01:35:46): operations cost
 * a file line by line (customs duties, the clearance fee, the officers'
 * transport to the customs office, a gate pass…) and the client reads one
 * line — "Customs Formalities 500 000". The owner's decisions (PR 2):
 *
 *   * The family comes from the dictionary line's default heading, which the
 *     pricer can override on any document — including a heading made up for
 *     that file (14130).
 *   * PRINT ONLY. The quotation and the invoice keep storing every detailed
 *     line — postings, margins, cash requests, reconciliation and the
 *     quotation → invoice price guard all work per line. Only the printed
 *     document is grouped, and it never carries the detail (no annex).
 *   * ONE LINE PER FAMILY, always (owner, 23/12/2026, QUO-02): also when it
 *     mixes disbursements (no VAT, 4731) with our own fees (VAT, class 7), and
 *     when its fees carry two rates. VAT is still worked out charge by charge:
 *     the VAT column shows what the family's own lines come to, and the taxed
 *     part, the VAT at each rate and what was paid for the client stand under
 *     the total (client-totals.js). Until then such a family printed two lines.
 *   * Small internal charges are simply inside their family's total.
 *
 * WHY HERE AND NOT IN THE DATA. `template.service.loadRecord`'s `data.lines`
 * is also the payload a signature hashes (services/signatures/canonical.js
 * `priceLines`). Grouping it there would change the hash of every document
 * already signed; grouping at render time changes only the paper. The signed
 * commitment stays the detailed lines, which is also the honest thing to sign.
 */
"use strict";

const { printedUnit } = require("@praxis/shared").quotation;

const { clientLabel } = require("@praxis/shared").dictionarySibling;

const OTHER = { key: "OTHER", fr: "Autres Frais", en: "Other Charges", sort: 1000 };

const text = (v) => (v === null || v === undefined ? "" : String(v).trim());

/**
 * The family of one line: its own override, else its catalogue heading, else
 * "Other Charges".
 *
 * An override is stored as text. When that text is the name of a heading in
 * the registry (either language, case-insensitive) it IS that heading — the
 * pricer picked "Port & Terminal Charges" from the list, so it prints in the
 * document's language and in the registry's order. Any other text is a family
 * made up for this file ("DAP Douala–Bangui"), keyed by its text so every line
 * given it lands together.
 */
function resolveHeading(l = {}, registry = []) {
  const custom = text(l.client_heading);
  if (custom) {
    const lc = custom.toLowerCase();
    const hit = (registry || []).find(
      (r) => text(r.fr).toLowerCase() === lc || text(r.en).toLowerCase() === lc || text(r.code).toLowerCase() === lc,
    );
    if (hit) {
      return {
        key: text(hit.code) || `ref:${lc}`,
        fr: text(hit.fr) || text(hit.en),
        en: text(hit.en) || text(hit.fr),
        sort: Number.isFinite(Number(hit.sort)) && hit.sort !== null ? Number(hit.sort) : 900,
      };
    }
    return { key: `custom:${lc}`, fr: custom, en: custom, sort: 500 };
  }
  const fr = text(l.client_heading_fr);
  const en = text(l.client_heading_en);
  if (fr || en) {
    return {
      key: text(l.client_heading_code) || `ref:${(en || fr).toLowerCase()}`,
      fr: fr || en,
      en: en || fr,
      sort: Number.isFinite(Number(l.client_heading_sort)) && l.client_heading_sort !== null ? Number(l.client_heading_sort) : 900,
    };
  }
  return { ...OTHER };
}

/**
 * A {fr, en} pair in the document's one language (never both, LNG-01), as a
 * client reads it: a family made up from a charge's name leaves out the word for
 * how we book it, "(Client Account)".
 */
function inLang(pair, lang) {
  return clientLabel(lang === "fr" ? pair.fr : pair.en);
}

const amountOf = (l) =>
  l.amount !== undefined && l.amount !== null ? Number(l.amount) : Number(l.qty || 1) * Number(l.unit || 0);

/**
 * Detailed lines → one printed line per heading. Input lines are `data.lines`
 * as `loadRecord` builds them, plus `is_disbursement` and the heading fields.
 * `registry` is the CLIENT_HEADING list (`{code, fr, en, sort}`), so an
 * override naming a registry heading prints as that heading.
 * Output is the same shape (`label`, `qty`, `unit`, `tax`, `amount`), so the
 * line table renders it unchanged, with the lines' VAT added up in `vat` when
 * they carry it (vat-amounts.js). `is_disbursement` when every line in it was
 * paid for the client, `tax` the rate when the whole family is taxed at one.
 * `family` is its key and its lines, for `withUnits`; no paper prints it.
 * Ordered by the heading's registry order.
 * Totals are untouched: the sum of the groups IS the sum of the lines.
 *
 * `order` (meeting 6, G2) is the family order THIS document chose — an array
 * of heading keys (a registry code, or "custom:<text>"). Families it names
 * print first, in its order; any it does not name follow in the registry's
 * order. Absent or empty, the registry's order alone — the tenant default set
 * in Financial Dictionary › Settings › Client headings.
 */
function familyRank(order = []) {
  const keys = (Array.isArray(order) ? order : []).map((k) => String(k || "").trim().toLowerCase()).filter(Boolean);
  return (h) => {
    const at = keys.indexOf(String(h.key || "").toLowerCase());
    return at >= 0 ? at : keys.length + 1 + h.sort / 10000;
  };
}

function groupLines(lines = [], lang = "en", registry = [], order = null) {
  const rank = familyRank(order);
  const groups = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const h = resolveHeading(l, registry);
    if (!groups.has(h.key)) groups.set(h.key, { heading: h, amount: 0, vat: null, passed: 0, ours: 0, rates: new Set(), lines: [] });
    const g = groups.get(h.key);
    g.lines.push(l);
    g.amount += amountOf(l);
    if (l.vat !== undefined && l.vat !== null) g.vat = (g.vat || 0) + Number(l.vat);
    if (l.is_disbursement === true) g.passed += 1;
    else {
      g.ours += 1;
      g.rates.add(l.tax === null || l.tax === undefined ? null : Number(l.tax));
    }
  }
  const round2 = (n) => Math.round(n * 100) / 100;
  return [...groups.values()]
    .sort((a, b) =>
      rank(a.heading) - rank(b.heading)
      || inLang(a.heading, lang).localeCompare(inLang(b.heading, lang)))
    .map((g) => {
      const amount = round2(g.amount);
      return {
        label: inLang(g.heading, lang),
        qty: 1,
        unit: amount,
        family: { key: g.heading.key, lines: g.lines },
        tax: !g.passed && g.rates.size === 1 ? [...g.rates][0] : null,
        amount,
        is_disbursement: g.ours === 0,
        ...(g.vat === null ? {} : { vat: round2(g.vat) }),
      };
    });
}

/**
 * The families with how many and at what price for one (owner, 31/12/2026): the
 * quantity typed for the family (`units`, its `family_units`), else the one its
 * lines share, else one. Asked of the amounts as they print, so that a row's
 * quantity times its unit price is always its amount (shared `printedUnit`).
 */
const withUnits = (rows, { units = null, decimals = 2 } = {}) => rows.map(({ family, ...r }) =>
  (family ? { ...r, ...printedUnit(family.lines, r.amount, { typed: (units || {})[family.key] || null, decimals }) } : r));

module.exports = { groupLines, withUnits, resolveHeading, familyRank, OTHER };
