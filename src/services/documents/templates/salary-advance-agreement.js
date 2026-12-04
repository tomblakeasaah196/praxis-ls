/**
 * The salary advance agreement (14810): what an employee signs when they ask
 * for an advance from My HR.
 *
 * ── WHAT THIS PAGE IS FOR ─────────────────────────────────────────────────
 *
 * Code du travail art. 75(1)(c) lets an employer take an advance back from pay
 * only under the employee's own voluntary assignment. This page IS that
 * assignment: the employee's written authorisation for the deduction, with who
 * asks whom for how much, how it comes back, and the employee's signature,
 * confirmed by their fingerprint or face. When HR approves the request, the
 * deduction it creates carries this document as its legal basis and its
 * evidence, so a labour inspector asking "on what authority was this taken?"
 * is handed the employee's own signature.
 *
 * ── ONE LANGUAGE, OR BOTH SIDE BY SIDE (B-09, 3 Dec 2026) ─────────────────
 *
 * The employee reads it in their own language, and nothing on a one-language
 * page is a {fr, en} pair joined by a slash: an agreement whose own heading
 * cannot say which language it is in is the defect the contract template was
 * rebuilt to remove.
 *
 * The owner then asked for a download in English, French, or both side by
 * side. `d.bilingual` is that third printing: two full columns, French on the
 * left as Cameroonian bilingual instruments read, each complete on its own
 * rather than a sheet of slashed labels.
 *
 * Once signed, the language the employee signed in (`d.signed_language`) is
 * the one with legal force. A page printed in the other language says, at the
 * top, that it is a translation and which version was signed, and in the
 * bilingual printing the signed column is marked.
 *
 * ── THE TWO TEXTS SAY THE SAME THING ──────────────────────────────────────
 *
 * Rewritten side by side on 3 Dec 2026 (B-09). The French had been titled and
 * worded as a "reconnaissance", an acknowledgement, which is a different
 * instrument from the English "agreement" and from what article 75 asks for: a
 * written authorisation of the deduction, given voluntarily as an assignment
 * of salary. Its last clause also voided "la présente reconnaissance" where the
 * English voided the agreement. Both now say, clause for clause: I asked for
 * this advance; if granted, I authorise these deductions from my pay; this is
 * my written authorisation, given voluntarily as an assignment under article
 * 75, within the assignable portion; declined or withdrawn, it has no effect.
 * `tests/unit/advance-agreement-language.test.js` holds the two texts against
 * each other.
 *
 * ── WHAT IS HASHED ────────────────────────────────────────────────────────
 *
 * Every figure printed here is in the canonical payload
 * (services/signatures/canonical.js SALARY_ADVANCE_AGREEMENT), so restating
 * the schedule after the employee signed shows on the verification page as an
 * amendment. The clause wording and the language are not data and are not
 * hashed: the same figures signed in English verify against the French copy,
 * which is what makes the translation a faithful copy and not a second
 * agreement.
 */
"use strict";
const k = require("./kit");

const TITLE = { fr: "Accord d'avance sur salaire", en: "Salary Advance Agreement" };

const MONTHS = {
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

/** The labels of one language. One table, so the two columns cannot drift. */
const WORDS = {
  fr: {
    date: "Date",
    employer: "Employeur",
    employee: "Salarié",
    advance: "Montant de l'avance",
    instalments: "Nombre de mensualités",
    monthly: "Mensualité",
    first: "Première retenue",
    last: "Dernière retenue",
    repayment: "Échéancier",
    agreement: "Engagement",
    signature: "Signature du salarié",
    language: "Français",
    signedVersion: "Version signée",
    // "the employee signed the English version"
    translation: (signed) => `Traduction : le salarié a signé la version ${signed === "en" ? "anglaise" : "française"}.`,
  },
  en: {
    date: "Date",
    employer: "Employer",
    employee: "Employee",
    advance: "Advance",
    instalments: "Instalments",
    monthly: "Monthly instalment",
    first: "First deduction",
    last: "Last deduction",
    repayment: "Repayment",
    agreement: "Agreement",
    signature: "Employee's signature",
    language: "English",
    signedVersion: "Signed version",
    translation: (signed) => `Translation: the employee signed the ${signed === "fr" ? "French" : "English"} version.`,
  },
};

/** `2027-01` → "janvier 2027" / "January 2027". A month has no day, so nothing to put first. */
function periodLabel(code, lang) {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return String(code || "");
  return `${MONTHS[lang][m - 1]} ${y}`;
}

/** The clauses, already escaped, in one language. Clause N in French says what
 *  clause N in English says; see the header. */
function clauses(d, lang, cfg) {
  const ccy = d.currency || "XAF";
  const b = (v) => `<b>${k.esc(v)}</b>`;
  const amount = k.money(d.amount, ccy, cfg);
  const each = k.money(d.instalment_amount, ccy, cfg);
  const last = k.money(d.last_instalment_amount, ccy, cfg);
  const n = Number(d.instalments) || 1;
  const first = periodLabel(d.first_period, lang);
  const end = periodLabel(d.last_period, lang);
  const uneven = n > 1 && Number(d.last_instalment_amount) > 0
    && Number(d.last_instalment_amount) !== Number(d.instalment_amount);
  const employer = d.employer || "";

  if (lang === "fr") {
    return [
      `Je soussigné(e) ${b(d.employee)}${d.staff_no ? `, matricule ${k.esc(d.staff_no)}` : ""}, confirme avoir demandé à ${b(employer)} une avance sur salaire de ${b(amount)}.`,
      n === 1
        ? `Si cette avance m'est accordée, j'autorise mon employeur à la retenir en une seule retenue sur ma paie de ${b(first)}.`
        : `Si cette avance m'est accordée, j'autorise mon employeur à la retenir sur ma paie en ${b(n)} mensualités de ${b(each)}, de la paie de ${b(first)} à celle de ${b(end)}${uneven ? `, la dernière mensualité étant de ${b(last)}` : ""}.`,
      "Le présent accord constitue mon autorisation écrite de ces retenues sur mon salaire. Je la donne volontairement, à titre de cession de salaire, en application de l'article 75 du Code du travail (loi n° 92/007 du 14 août 1992). Les retenues restent dans la limite de la quotité cessible fixée par le décret n° 94/197/PM.",
      "Si ma demande est refusée, ou si je la retire avant qu'elle soit accordée, le présent accord est sans effet.",
    ];
  }
  return [
    `I, the undersigned ${b(d.employee)}${d.staff_no ? `, staff number ${k.esc(d.staff_no)}` : ""}, confirm that I have asked ${b(employer)} for a salary advance of ${b(amount)}.`,
    n === 1
      ? `If this advance is granted, I authorise my employer to deduct it in a single deduction from my ${b(first)} pay.`
      : `If this advance is granted, I authorise my employer to deduct it from my pay in ${b(n)} monthly instalments of ${b(each)}, from the ${b(first)} pay to the ${b(end)} pay${uneven ? `, the last instalment being ${b(last)}` : ""}.`,
    "This agreement is my written authorisation for these deductions from my salary. I give it voluntarily, as an assignment of salary, under article 75 of the Labour Code (Law No. 92/007 of 14 August 1992). The deductions stay within the assignable portion of pay set by Decree No. 94/197/PM.",
    "If my request is declined, or if I withdraw it before it is granted, this agreement has no effect.",
  ];
}

/** Parties, schedule and clauses in one language: a whole page's body, or one column. */
function body(d, lang, cfg, entity) {
  const w = WORDS[lang];
  const c = { ...cfg, language: lang };
  const ccy = d.currency || "XAF";
  const n = Number(d.instalments) || 1;
  const schedule = k.totals([
    [w.advance, k.money(d.amount, ccy, c), { grand: true }],
    [w.instalments, String(n)],
    n > 1 ? [w.monthly, k.money(d.instalment_amount, ccy, c)] : null,
    [w.first, periodLabel(d.first_period, lang)],
    n > 1 ? [w.last, periodLabel(d.last_period, lang)] : null,
  ], c);
  const text = clauses(d, lang, c).map((p) => `<p>${p}</p>`).join("");
  return [
    k.parties([
      { label: w.employer, name: d.employer || entity.legal_name, lines: [] },
      { label: w.employee, name: d.employee, lines: [d.staff_no].filter(Boolean) },
    ], c),
    k.section(w.repayment, schedule, c),
    k.section(w.agreement, `<div class="box">${text}</div>`, c),
  ].join("");
}

const SALARY_ADVANCE_AGREEMENT = {
  docType: "SALARY_ADVANCE_AGREEMENT",
  title: TITLE,
  module: "hr/payroll",
  fields: ["schedule", "art. 75 clause", "employee signature"],
  build: (d, cfg, entity, verify) => {
    const lang = cfg.language === "fr" ? "fr" : "en";
    const bilingual = Boolean(d.bilingual);
    const signed = d.signed_language === "fr" || d.signed_language === "en" ? d.signed_language : null;
    const seals = Array.isArray(d.seals) ? d.seals : [];

    // Both titles on the bilingual printing, French first like its columns; the
    // page's own language otherwise.
    const title = bilingual ? `${TITLE.fr} · ${TITLE.en}` : TITLE[lang];
    const meta = [[WORDS[lang].date, k.dateFmt(d.date)]];

    let main;
    if (bilingual) {
      const column = (l) => `<div class="blk"><div class="section-t">${k.esc(WORDS[l].language)}${
        signed === l ? ` · ${k.esc(WORDS[l].signedVersion)}` : ""
      }</div>${body(d, l, cfg, entity)}</div>`;
      main = `<div class="pair">${column("fr")}${column("en")}</div>`;
    } else {
      // A copy in the language the employee did NOT sign says so first.
      const note = signed && signed !== lang
        ? `<p class="muted"><b>${k.esc(WORDS[lang].translation(signed))}</b></p>`
        : "";
      main = note + body(d, lang, cfg, entity);
    }

    /* The employee's own hand, and nobody else's. Unsigned (a preview, or a
     * request the employee has not signed yet), the box is ruled and empty
     * rather than absent, so the page still shows where the signature goes. */
    const sigTitle = bilingual ? `${WORDS.fr.signature} / ${WORDS.en.signature}` : WORDS[lang].signature;
    const strip = seals.length
      ? k.signStrip(seals.map((sig) => ({
        title: sigTitle,
        html: k.sealBlock({ ...sig, reason: null }, cfg, { titled: true }),
      })), cfg)
      : `<div class="sig"><div class="b"><div class="ln">${k.esc(sigTitle.toUpperCase())}</div></div></div>`;

    const html = [
      k.standardHead(entity, cfg, { title: { fr: title, en: title }, number: d.number, meta }),
      main,
      strip,
      // One QR per page (§3.12a): the seal carries it once the employee signs.
      k.standardFoot(entity, cfg, seals.length ? null : verify, { provenance: title }),
    ].join("");
    return k.shell(`${title} ${d.number || ""}`, html, cfg);
  },
  sampleData: {
    number: "AVS-2026-0001", date: "2026-12-03",
    employer: "Smart Logistics & Services Ltd", employee: "Jean Mballa", staff_no: "SLAS-137",
    currency: "XAF", amount: 100000, instalments: 3,
    instalment_amount: 33334, last_instalment_amount: 33332,
    first_period: "2027-01", last_period: "2027-03",
    reader_language: "fr", signed_language: null, bilingual: false, status: "REQUESTED", seals: [],
  },
};

module.exports = SALARY_ADVANCE_AGREEMENT;
module.exports.periodLabel = periodLabel;
module.exports.clauses = clauses;
