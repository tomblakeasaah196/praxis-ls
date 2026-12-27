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
 * ── THREE LAYOUTS, ON THE APPROVED DESIGN (sheet.js) ──────────────────────
 *
 *   contract     "Between the undersigned", the two parties, numbered
 *                articles, "Done at … in two original copies", two signature
 *                boxes. CDI, CDD, internship, consultancy, amendment.
 *   letter       the addressee, the place and date, a salutation, headed
 *                paragraphs, a sign-off. The offer and the notice of
 *                termination.
 *   certificate  the attestation, the place and date, one signature.
 *
 * A contract is as long as what was agreed: it runs over several pages, each
 * opening with the mark, the document's name and its number, and a page is only
 * turned between two paragraphs. Its type may tighten a little to save a page,
 * never down to a table's (FLOOR, and WHOLE for one that then stands on a single
 * page), and the signatures always have the end of the text over them: a page
 * of signatures alone could be put under any other.
 *
 * ── SIGNATURES: ELECTRONIC, WITH THE PAPER WAY KEPT ───────────────────────
 *
 * Each party's box holds that party's seal once they have signed (My
 * Signature, the company seal, the verify QR), and until then is a ruled,
 * empty well the height of a seal: so a contract printed and signed by hand is
 * the same sheet as one signed on screen.
 * The employee's box opens with what they declare by signing, and until they
 * have it says what French practice expects a hand signature to be preceded by
 * ("Read and approved"); an electronic signature carries that formula as its
 * reason instead.
 *
 * ── PAGE NUMBERS AND INITIALS ─────────────────────────────────────────────
 *
 * A sheet nobody can place is a sheet that can be swapped. Every page of a
 * contract carries its number, "Page 2 / 4" and two boxes for the parties'
 * initials.
 */
"use strict";
const k = require("./kit");
const s = require("./sheet");
const { htmlParts } = require("./list-text");
const { COMPANY } = require("./sample-records");

/**
 * The smallest a contract's text is set, against LETTER: eight points over
 * several pages. A short one (an amendment, a letter) goes down to seven and a
 * bit before it takes a second page.
 */
const FLOOR = 0.89;
const WHOLE = 0.8;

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
  initials: L("Initials", "Paraphes"),
  to: L("To", "À l'attention de"),
  date: L("Date", "Date"),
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
const isPersonSeal = (sig) => PERSON_REASONS.has(sig.reasonCode) || sig.party === "EXTERNAL";

/** What only a contract has: a value or a blank the editor's preview can be clicked on, and a rule to complete by hand. */
const styleOf = (cfg) => `
  .fill { background: #FFF4D6; color: #7A5A00; border-bottom: 0.3mm dashed #C99A1E; border-radius: 0.6mm; padding: 0 0.8mm; font-style: italic; font-weight: 600; }
  .fill.unknown { background: #FDE2E1; color: #8E1F17; border-bottom-color: #C4392F; }
  .blank { display: inline-block; min-width: 34mm; border-bottom: 0.25mm solid ${cfg.ink || k.defaults().ink}; height: 1em; vertical-align: baseline; }`;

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

/** The other party: their name, then whatever identity is on file, and how the contract calls them. */
function personBlock(p, partyName, lang) {
  const rows = PERSON_ROWS.map(([key, label]) => {
    if (key !== "birth") return [label, p[key]];
    const at = p.birth_place ? `${lang === "fr" ? " à " : " in "}${p.birth_place}` : "";
    return [label, p.birth_date || p.birth_place ? `${p.birth_date || ""}${at}`.trim() : null];
  });
  const term = lang === "fr" ? `«\u00a0${partyName}\u00a0»` : `“${partyName}”`;
  return s.facts([[partyName, p.employee_name, { span: 2 }], ...rows], {
    label: WORDS.and,
    under: { html: `${pick(WORDS.hereinafter, lang)} <b>${k.esc(term)}</b>, ${pick(WORDS.otherHand, lang)}`, pt: s.LETTER },
  });
}

/** The articles, each under its heading, in parts a page may be turned between. */
function articles(list, lang, { numbered = true } = {}) {
  return (list || []).flatMap((a) => {
    const [first = "", ...rest] = htmlParts(a.html);
    const head = numbered ? { no: `${pick(WORDS.article, lang)} ${a.number}`, html: a.title || "" } : { html: a.title };
    return [{ html: first, ...(numbered || a.title ? { head } : {}) }, ...rest.map((html) => ({ html }))];
  });
}

/** The two signature boxes, or the one for a certificate. */
function signatures(d, lang, { person = true, personTitle = null } = {}) {
  const seals = (Array.isArray(d.seals) ? d.seals : []).filter(Boolean);
  // One QR per page: the company's seal carries it, the person's prints without.
  const mine = seals.filter((sig) => !isPersonSeal(sig));
  const theirs = seals.filter(isPersonSeal).map((sig) => (mine.length ? { ...sig, code: null, qrSvg: null } : sig));
  const p = d.parties || {};
  const company = {
    title: WORDS.forCompany, seals: mine,
    name: mine.length ? null : [p.representative_name, p.representative_title].filter(s.has).join(", "),
  };
  if (!person) return s.sign([company]);
  return s.sign([company, {
    title: personTitle || d.party_title || L("The Employee", "Le Salarié"), seals: theirs,
    says: d.acceptance, hint: theirs.length ? null : WORDS.handwritten, name: theirs.length ? null : p.employee_name,
  }]);
}

function build(d, cfg, entity, verify) {
  const lang = cfg.language === "fr" ? "fr" : "en";
  const w = (pair) => pick(pair, lang);
  const sheet = { ...cfg, watermark: cfg.watermark || (d.draft ? w(L("DRAFT", "PROJET")) : "") };
  const p = d.parties || {};
  const at = d.closing || {};
  const title = d.title || "";
  const letter = { pt: s.LETTER, again: false };
  const done = `${w(WORDS.done)} <b>${at.place || ""}</b>, ${w(WORDS.on)} <b>${at.date || ""}</b>`;

  const layouts = {
    contract: () => [
      s.text(WORDS.between, [{ html: `${companyParagraph(p, lang)} ${w(WORDS.oneHand)}` }], letter),
      personBlock(p, d.party || w(L("Employee", "Salarié")), lang),
      s.text(WORDS.agreed, [...articles(d.articles, lang), { html: `${done}, ${w(WORDS.copies)}`, apart: true }], letter),
      signatures(d, lang),
    ],
    letter: () => [
      s.facts([
        [WORDS.to, p.employee_name, { span: 3, sub: p.residence }],
        [WORDS.date, [at.place, at.date].filter(s.has).join(", "), { html: true }],
      ]),
      s.text(null, [{ html: d.salutation }, ...articles(d.articles, lang, { numbered: false }), { html: d.signOff, apart: true }], letter),
      signatures(d, lang, { personTitle: d.kind === "TERMINATION" ? WORDS.received : `${w(WORDS.acceptedBy)} ${p.employee_name || ""}` }),
    ],
    certificate: () => [
      s.text(null, [...articles(d.articles, lang, { numbered: false }), { html: `${done}.`, apart: true }], letter),
      signatures(d, lang, { person: false }),
    ],
  };

  return s.print({
    title, number: d.number || "", docTitle: `${title} ${d.number || ""}`.trim(), floor: FLOOR, whole: WHOLE, style: styleOf(sheet),
    blocks: (layouts[d.layout] || (d.layout ? layouts.certificate : layouts.contract))(),
    foot: {
      verify, signed: (Array.isArray(d.seals) ? d.seals : []).filter(Boolean).length > 0,
      initials: (d.layout || "contract") === "contract" ? WORDS.initials : null,
    },
  }, sheet, entity);
}

const SAMPLE = {
  number: "CTR-2026-0001",
  status: "DRAFT",
  draft: false,
  kind: "EMPLOYMENT",
  language: "en",
  layout: "contract",
  title: "Permanent Employment Contract",
  party: "Employee",
  party_title: "The Employee",
  parties: {
    company_name: COMPANY,
    company_legal_form: "a private limited company",
    company_rccm: "RC/DLA/2019/B/1234",
    company_niu: "M0123456789A",
    company_address: "12 rue de l'Exemple, Douala",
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
