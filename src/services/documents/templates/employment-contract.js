/**
 * The employment documents: the contract (CDI, CDD), the internship
 * agreement, the consultancy agreement, the amendment, and the three letters.
 *
 * ── WHAT THIS FILE DRAWS, AND WHAT IT DOES NOT DECIDE ─────────────────────
 *
 * Every word of the body arrives already merged, as HTML, from the contract
 * engine (modules/hr/hr_contract/library). This file decides only the PAGE: the
 * letterhead, the title, who the parties are, how an article is set, where each
 * party signs, and what is printed at the foot of every sheet. So a tenant who
 * rewords a clause in Configure changes the contract and cannot break its
 * layout, and a layout change here cannot change what anybody agreed to.
 *
 * ── THREE LAYOUTS ─────────────────────────────────────────────────────────
 *
 *   contract     "Between the undersigned", the two parties, numbered
 *                articles, "Done at … in two original copies", two signature
 *                boxes. CDI, CDD, internship, consultancy, amendment.
 *   letter       place and date, the addressee, a subject line, a salutation,
 *                headed paragraphs, a sign-off. The offer and the notice of
 *                termination.
 *   certificate  a title, the attestation, the place and date, one signature.
 *
 * ── SIGNATURES: ELECTRONIC, WITH THE PAPER WAY KEPT ───────────────────────
 *
 * Each party's box holds that party's seal once they have signed (My
 * Signature, the company seal, the verify QR), and until then is a ruled,
 * empty well the height of a seal: so a contract printed and signed by hand is
 * the same sheet as one signed on screen, and signing never reflows the page.
 * The employee's well says what French practice expects a hand signature to be
 * preceded by ("Read and approved"); an electronic signature carries that
 * formula as its reason instead.
 *
 * ── PAGE NUMBERS AND INITIALS ─────────────────────────────────────────────
 *
 * A contract runs to several sheets, and a sheet nobody can place is a sheet
 * that can be swapped. Every page carries the document number, "Page n of N"
 * and two boxes for the parties' initials, through the renderer's page footer
 * (`praxis-page-footer`, read by pdf.service). The on-screen preview has no
 * pages and shows none of it.
 */
"use strict";
const k = require("./kit");

const L = (en, fr) => ({ en, fr });
const pick = (pair, lang) => (lang === "fr" ? pair.fr : pair.en);

const WORDS = {
  between: L("Between the undersigned:", "Entre les soussignés :"),
  oneHand: L("on the one hand,", "d'une part,"),
  and: L("And", "Et"),
  otherHand: L("on the other hand,", "d'autre part,"),
  agreed: L("It has been agreed as follows:", "Il a été convenu et arrêté ce qui suit :"),
  article: L("Article", "Article"),
  hereinafter: L("hereinafter referred to as the", "ci-après dénommé(e) le"),
  hereinafterCompany: L("hereinafter referred to as the", "ci-après dénommée la"),
  company: L("Company", "Société"),
  forCompany: L("For the Company", "Pour la Société"),
  representedBy: L("represented by", "représentée par"),
  inCapacity: L("in the capacity of", "en qualité de"),
  authorised: L("duly authorised for the purposes hereof", "dûment habilité(e) aux fins des présentes"),
  rccm: L("registered in the Trade and Companies Register under No.", "immatriculée au Registre du Commerce et du Crédit Mobilier sous le n°"),
  niu: L("taxpayer number", "NIU"),
  cnps: L("CNPS employer No.", "n° employeur CNPS"),
  office: L("whose registered office is at", "dont le siège social est situé"),
  officeFr: "à",
  done: L("Done at", "Fait à"),
  on: L("on", "le"),
  copies: L("in two original copies, one for each party.", "en deux exemplaires originaux, un pour chaque partie."),
  handwritten: L("Signature preceded by the handwritten words “Read and approved”", "Signature précédée de la mention manuscrite « Lu et approuvé »"),
  page: L("Page", "Page"),
  of: L("of", "sur"),
  initials: L("Initials", "Paraphes"),
  subject: L("Subject", "Objet"),
  ref: L("Ref.", "Réf."),
  received: L("Received by the Employee", "Reçu par le salarié"),
  acceptedBy: L("Accepted by", "Acceptation de"),
};

/** The person's identity rows, in the order the seeded contract printed them. */
const PERSON_ROWS = [
  ["birth", L("Born on", "Né(e) le")],
  ["nationality", L("Nationality", "Nationalité")],
  ["residence", L("Residing at", "Domicilié(e) à")],
  ["id_number", L("Identity document", "Pièce d'identité")],
  ["family_status", L("Family status", "Situation de famille")],
  ["employee_phone", L("Phone", "Téléphone")],
  ["employee_email", L("Email", "Courriel")],
  ["bank_account", L("Bank account", "Compte bancaire")],
  ["employee_cnps", L("CNPS No.", "N° CNPS")],
  ["staff_no", L("Staff No.", "Matricule")],
];

/** Which seals belong to the other party. Everything else is the company's. */
const PERSON_REASONS = new Set(["READ_APPROVED", "ACKNOWLEDGED", "ACCEPTED"]);
const isPersonSeal = (s) => PERSON_REASONS.has(s.reasonCode) || s.party === "EXTERNAL";

function style(cfg) {
  const c = { ...k.defaults(), ...cfg };
  const accent = c.accent;
  return `<style>
    .ct { font-size: 9.6pt; line-height: 1.55; color: ${c.ink}; }
    .ct-title { text-align: center; margin: 6mm 0 5mm; }
    .ct-title .t { font-size: 14pt; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; line-height: 1.25; }
    .ct-title .n { font-family: ${c.monoFont}; font-size: 10pt; font-weight: 700; color: ${c.accentInk || accent}; margin-top: 1.2mm; letter-spacing: 0.02em; }
    .ct-title .rule { width: 18mm; height: 0.6mm; background: ${accent}; margin: 3mm auto 0; border-radius: 1mm; }
    .ct-lead { font-weight: 700; margin: 0 0 2mm; }
    .ct-party { margin: 0 0 2mm; text-align: justify; }
    .ct-side { font-style: italic; color: ${c.muted}; margin: 0 0 3mm; }
    .ct-and { font-weight: 700; margin: 0 0 2mm; }
    .ct-person { border: 0.25mm solid ${c.rule}; border-radius: 1.2mm; margin: 0 0 2mm; break-inside: avoid; page-break-inside: avoid; }
    .ct-person .nm { padding: 1.8mm 3mm; border-bottom: 0.25mm solid ${c.rule}; background: ${c.band}; font-weight: 700; }
    .ct-person .grid { display: grid; grid-template-columns: 1fr 1fr; }
    .ct-person .cell { padding: 1.3mm 3mm; border-bottom: 0.25mm solid ${c.rule}; min-width: 0; }
    .ct-person .cell:nth-child(odd) { border-right: 0.25mm solid ${c.rule}; }
    .ct-person .cell.last { border-bottom: 0; }
    .ct-person .k { font-size: 6.6pt; text-transform: uppercase; letter-spacing: 0.08em; color: ${c.muted}; line-height: 1.3; }
    .ct-person .v { font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
    .ct-agreed { font-weight: 700; margin: 4mm 0 1mm; }
    .ct-art { margin-top: 4mm; }
    .ct-art h3 { font-size: 9.8pt; margin: 0 0 1.4mm; display: flex; gap: 2.6mm; align-items: baseline;
                 break-after: avoid; page-break-after: avoid; }
    .ct-art h3 .no { flex: none; font-size: 7.6pt; letter-spacing: 0.14em; text-transform: uppercase; color: ${c.accentInk || accent}; font-weight: 800; }
    .ct-art h3 .tt { font-weight: 700; }
    .ct-txt { text-align: justify; hyphens: auto; }
    .ct-txt p { margin: 0 0 1.6mm; orphans: 3; widows: 3; }
    .ct-txt ol, .ct-txt ul { margin: 0 0 1.6mm; padding-left: 6.5mm; }
    .ct-txt li { margin: 0 0 1mm; padding-left: 0.8mm; }
    .ct-txt ol > li::marker { color: ${c.accentInk || accent}; font-weight: 700; }
    .ct-txt ul > li::marker { color: ${c.accentInk || accent}; }
    .ct-close { margin: 5mm 0 1mm; break-after: avoid; page-break-after: avoid; }
    .ct-sign { break-inside: avoid; page-break-inside: avoid; }
    .ct-sign .who { font-weight: 700; margin-top: 0.6mm; }
    .ct-sign .role { color: ${c.muted}; font-size: 8pt; }
    .ct-sign .acc { font-style: italic; font-size: 8pt; line-height: 1.45; color: ${c.ink}; margin-bottom: 1.2mm; }
    .ct-sign .hand { font-size: 7pt; color: ${c.muted}; }
    .ct-letter-top { display: flex; justify-content: space-between; gap: 8mm; margin: 6mm 0 5mm; }
    .ct-letter-top .to { font-weight: 600; }
    .ct-letter-top .to .ln { font-weight: 400; color: ${c.muted}; }
    .ct-letter-top .when { text-align: right; white-space: nowrap; }
    .ct-subject { font-weight: 700; margin: 0 0 4mm; }
    .ct-subject .n { font-family: ${c.monoFont}; font-weight: 400; color: ${c.muted}; margin-left: 2mm; }
    .ct-salute { margin: 0 0 2.5mm; }
    .ct-para h4 { font-size: 9.4pt; margin: 3mm 0 1mm; break-after: avoid; page-break-after: avoid; }
    .ct-signoff { margin: 4mm 0 2mm; }
    /* The editor's live preview only: never present in a FINAL rendering. */
    .fill { background: #FFF4D6; color: #7A5A00; border-bottom: 0.3mm dashed #C99A1E; border-radius: 0.6mm;
            padding: 0 0.8mm; font-style: italic; font-weight: 600; cursor: pointer; }
    .fill.unknown { background: #FDE2E1; color: #8E1F17; border-bottom-color: #C4392F; }
    .val { border-radius: 0.6mm; cursor: pointer; transition: background-color 120ms ease; }
    .val:hover, .val.focus { background: ${accent}22; box-shadow: 0 0 0 0.6mm ${accent}22; }
    .blank { display: inline-block; min-width: 34mm; border-bottom: 0.25mm solid ${c.ink}; height: 1em; vertical-align: baseline; }
  </style>`;
}

/** The company, as the parties block introduces it. Missing pieces are left out, never blanked. */
function companyParagraph(p, lang) {
  const w = (pair) => pick(pair, lang);
  const parts = [`<b>${k.esc(p.company_name || "")}</b>`];
  if (p.company_legal_form) parts.push(k.esc(p.company_legal_form));
  if (p.company_rccm) parts.push(`${w(WORDS.rccm)} ${k.esc(p.company_rccm)}`);
  if (p.company_niu) parts.push(`${w(WORDS.niu)} ${k.esc(p.company_niu)}`);
  if (p.company_cnps) parts.push(`${w(WORDS.cnps)} ${k.esc(p.company_cnps)}`);
  if (p.company_address) parts.push(lang === "fr" ? `${w(WORDS.office)} ${WORDS.officeFr} ${k.esc(p.company_address)}` : `${w(WORDS.office)} ${k.esc(p.company_address)}`);
  let text = parts.join(", ");
  if (p.representative_name) {
    text += `, ${w(WORDS.representedBy)} <b>${k.esc(p.representative_name)}</b>`;
    if (p.representative_title) text += ` ${w(WORDS.inCapacity)} ${k.esc(p.representative_title)}`;
    text += `, ${w(WORDS.authorised)}`;
  }
  const term = lang === "fr" ? `«\u00A0${w(WORDS.company)}\u00A0»` : `“${w(WORDS.company)}”`;
  text += `, ${w(WORDS.hereinafterCompany)} <b>${term}</b>`;
  return `${text},`;
}

/** The other party: their name, then a ruled grid of whatever identity is on file. */
function personBlock(p, partyName, lang) {
  const rows = PERSON_ROWS
    .map(([key, label]) => {
      if (key === "birth") {
        if (!p.birth_date && !p.birth_place) return null;
        const at = p.birth_place ? `${lang === "fr" ? " à " : " in "}${k.esc(p.birth_place)}` : "";
        return [label, `${k.esc(p.birth_date || "")}${at}`.trim()];
      }
      return p[key] ? [label, k.esc(p[key])] : null;
    })
    .filter(Boolean);
  const cells = rows.map(([label, v], i) => {
    const last = i >= rows.length - (rows.length % 2 === 0 ? 2 : 1);
    return `<div class="cell${last ? " last" : ""}"><div class="k">${pick(label, lang)}</div><div class="v">${v}</div></div>`;
  }).join("");
  const term = lang === "fr" ? `«\u00a0${partyName}\u00a0»` : `“${partyName}”`;
  return `<div class="ct-person"><div class="nm">${k.esc(p.employee_name || "")}</div>${rows.length ? `<div class="grid">${cells}</div>` : ""}</div>`
    + `<p class="ct-party">${pick(WORDS.hereinafter, lang)} <b>${term}</b>,</p>`;
}

/** The articles, numbered, each heading kept with its first lines. */
function articles(list, lang, { numbered = true } = {}) {
  return (list || []).map((a) => {
    const head = numbered
      ? `<h3><span class="no">${pick(WORDS.article, lang)} ${a.number}</span><span class="tt">${a.title || ""}</span></h3>`
      : (a.title ? `<h4>${a.title}</h4>` : "");
    return numbered
      ? `<section class="ct-art">${head}<div class="ct-txt">${a.html}</div></section>`
      : `<section class="ct-para">${head}<div class="ct-txt">${a.html}</div></section>`;
  }).join("");
}

/** The two signature boxes, or the one for a certificate. */
function signatures(d, cfg, lang, { person = true, personTitle = null } = {}) {
  const seals = Array.isArray(d.seals) ? d.seals.filter(Boolean) : [];
  // One QR per page: the company's seal carries it, the person's prints without.
  const mine = seals.filter((s) => !isPersonSeal(s));
  const theirs = seals.filter(isPersonSeal).map((s) => (mine.length ? { ...s, code: null, qrSvg: null } : s));
  const p = d.parties || {};
  const company = {
    title: pick(WORDS.forCompany, lang),
    hint: p.representative_name
      ? `<div class="who">${k.esc(p.representative_name)}</div>${p.representative_title ? `<div class="role">${k.esc(p.representative_title)}</div>` : ""}`
      : "",
    html: k.sealsOrReserve(mine, cfg, { titled: true, narrow: person }),
  };
  if (!person) return `<div class="ct-sign">${k.signStrip([company], cfg)}</div>`;
  const other = {
    title: personTitle || d.party_title || pick(L("The Employee", "Le Salarié"), lang),
    hint: `${d.acceptance ? `<div class="acc">${d.acceptance}</div>` : ""}<div class="who">${k.esc(p.employee_name || "")}</div>`,
    html: k.sealsOrReserve(theirs, cfg, { titled: true, narrow: true }),
    line: theirs.length ? "" : `<span class="hand">${pick(WORDS.handwritten, lang)}</span>`,
  };
  return `<div class="ct-sign">${k.signStrip([company, other], cfg)}</div>`;
}

/** The page footer the renderer repeats on every sheet: number, page n of N, initials. */
function pageFooter(d, cfg, lang) {
  const c = { ...k.defaults(), ...cfg };
  const num = d.number ? k.esc(d.number) : "";
  const box = "display:inline-block;width:9mm;height:5mm;border:0.25mm solid #9AA6B6;border-radius:0.6mm;margin-left:1.5mm;vertical-align:middle;";
  const initials = d.layout === "contract"
    ? `<span>${pick(WORDS.initials, lang)}</span><span style="${box}"></span><span style="${box}"></span>`
    : "";
  return `<div style="width:100%;font-size:7.5px;color:${c.muted};padding:0 ${c.margin_mm}mm;display:flex;justify-content:space-between;align-items:center;font-family:sans-serif;">`
    + `<span>${num}</span>`
    + `<span>${pick(WORDS.page, lang)} <span class="pageNumber"></span> ${pick(WORDS.of, lang)} <span class="totalPages"></span></span>`
    + `<span>${initials}</span></div>`;
}

function build(d, cfg, entity, verify) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  const w = (pair) => pick(pair, lang);
  const draftMark = d.draft ? (lang === "fr" ? "PROJET" : "DRAFT") : "";
  const sheetCfg = { ...cfg, watermark: cfg.watermark || draftMark };
  const p = d.parties || {};
  const seals = Array.isArray(d.seals) ? d.seals : [];
  const layout = d.layout || "contract";
  const title = d.title || "";

  let main = "";
  if (layout === "contract") {
    main = [
      `<div class="ct-title"><div class="t">${k.esc(title)}</div>${d.number ? `<div class="n">${lang === "fr" ? "N°" : "No."}\u00a0${k.esc(d.number)}</div>` : ""}<div class="rule"></div></div>`,
      `<p class="ct-lead">${w(WORDS.between)}</p>`,
      `<p class="ct-party">${companyParagraph(p, lang)}</p>`,
      `<p class="ct-side">${w(WORDS.oneHand)}</p>`,
      `<p class="ct-and">${w(WORDS.and)}</p>`,
      personBlock(p, d.party || w(L("Employee", "Salarié")), lang),
      `<p class="ct-side">${w(WORDS.otherHand)}</p>`,
      `<p class="ct-agreed">${w(WORDS.agreed)}</p>`,
      `<div class="ct-body">${articles(d.articles, lang)}</div>`,
      `<p class="ct-close">${w(WORDS.done)} <b>${d.closing && d.closing.place ? d.closing.place : ""}</b>, ${w(WORDS.on)} <b>${d.closing && d.closing.date ? d.closing.date : ""}</b>, ${w(WORDS.copies)}</p>`,
      signatures(d, sheetCfg, lang, { personTitle: d.party_title }),
    ].join("");
  } else if (layout === "letter") {
    const to = [p.residence].filter(Boolean).map((x) => `<div class="ln">${k.esc(x)}</div>`).join("");
    main = [
      `<div class="ct-letter-top"><div class="to">${k.esc(p.employee_name || "")}${to}</div>`
        + `<div class="when">${d.closing && d.closing.place ? `${d.closing.place}, ` : ""}${d.closing && d.closing.date ? d.closing.date : ""}</div></div>`,
      `<p class="ct-subject">${w(WORDS.subject)}: ${k.esc(title)}${d.number ? `<span class="n">${w(WORDS.ref)} ${k.esc(d.number)}</span>` : ""}</p>`,
      d.salutation ? `<p class="ct-salute">${d.salutation}</p>` : "",
      `<div class="ct-body">${articles(d.articles, lang, { numbered: false })}</div>`,
      d.signOff ? `<p class="ct-signoff">${d.signOff}</p>` : "",
      signatures(d, sheetCfg, lang, {
        personTitle: d.kind === "TERMINATION" ? w(WORDS.received) : `${w(WORDS.acceptedBy)} ${k.esc(p.employee_name || "")}`,
      }),
    ].join("");
  } else {
    main = [
      `<div class="ct-title"><div class="t">${k.esc(title)}</div>${d.number ? `<div class="n">${lang === "fr" ? "N°" : "No."}\u00a0${k.esc(d.number)}</div>` : ""}<div class="rule"></div></div>`,
      `<div class="ct-body">${articles(d.articles, lang, { numbered: false })}</div>`,
      `<p class="ct-close">${w(WORDS.done)} <b>${d.closing && d.closing.place ? d.closing.place : ""}</b>, ${w(WORDS.on)} <b>${d.closing && d.closing.date ? d.closing.date : ""}</b>.</p>`,
      signatures(d, sheetCfg, lang, { person: false }),
    ].join("");
  }

  const body = [
    `<meta name="praxis-page-footer" content="${k.esc(pageFooter(d, cfg, lang))}">`,
    style(sheetCfg),
    k.standardHead(entity, sheetCfg),
    `<div class="ct" lang="${lang}">${main}</div>`,
    // One QR per page: once a seal carries it, the foot does not.
    k.standardFoot(entity, sheetCfg, seals.length ? null : verify, { provenance: title }),
  ].join("");
  return k.shell(`${title} ${d.number || ""}`.trim(), body, sheetCfg);
}

const SAMPLE = {
  number: "SLAS-CTR-2026-0001",
  status: "DRAFT",
  draft: false,
  kind: "EMPLOYMENT",
  language: "en",
  layout: "contract",
  title: "Permanent Employment Contract",
  party: "Employee",
  party_title: "The Employee",
  parties: {
    company_name: "Smart Logistics & Services Ltd",
    company_legal_form: "a private limited company",
    company_rccm: "RC/DLA/2019/B/1234",
    company_niu: "M041900012345A",
    company_address: "Boulevard de la Liberté, Douala",
    representative_name: "Paul Ekwalla",
    representative_title: "Managing Director",
    employee_name: "Jean Mballa",
    birth_date: "12 March 1990",
    birth_place: "Douala",
    nationality: "Cameroonian",
    residence: "Bonamoussadi, Douala",
    family_status: "Married with two children",
    employee_cnps: "CM-88231",
  },
  articles: [
    { number: 1, title: "Employment", html: "<ol><li>The <strong>Company</strong> hires the <strong>Employee</strong> as <strong>Quay Supervisor</strong>.</li></ol>" },
    { number: 2, title: "Nature and Duration of the Contract", html: "<p>This contract is concluded for an indefinite period and takes effect on <strong>23 August 2026</strong>.</p>" },
    { number: 3, title: "Remuneration", html: "<p>The gross monthly salary is set at <strong>850,000 XAF</strong> (eight hundred fifty thousand CFA francs).</p>" },
  ],
  acceptance: "I, the undersigned Jean Mballa, after having read and understood the entire content of this contract, hereby accept employment with the <strong>Company</strong>, subject to all the terms set out above.",
  closing: { place: "Douala", date: "3 December 2026" },
  currency: "XAF",
};

module.exports = {
  docType: "EMPLOYMENT_CONTRACT",
  title: { fr: "Contrat de travail", en: "Employment Contract" },
  module: "hr/hr_contract",
  fields: ["clauses", "parties", "seals", "replace-with-signed"],
  build,
  sampleData: SAMPLE,
};
module.exports.isPersonSeal = isPersonSeal;
module.exports.pageFooter = pageFooter;
