/**
 * The salary advance agreement (14810): what an employee signs when they ask
 * for an advance from My HR.
 *
 * ── WHAT THIS PAGE IS FOR ─────────────────────────────────────────────────
 *
 * Code du travail art. 75(1)(c) lets an employer take an advance back from pay
 * only under the employee's own voluntary assignment. This page IS that
 * assignment: who asks whom for how much, how it comes back, and the
 * employee's drawn signature, confirmed by their fingerprint or face. When HR
 * approves the request, the deduction it creates carries this document as its
 * legal basis and its evidence, so a labour inspector asking "on what
 * authority was this taken?" is handed the employee's own signature.
 *
 * ── ONE LANGUAGE, LIKE THE CONTRACT ───────────────────────────────────────
 *
 * The employee reads it in the language of their contract (readerLanguageFor
 * in template.service), and nothing on it is a {fr, en} pair joined by a
 * slash: an agreement whose own heading cannot say which language it is in is
 * the defect the contract template was rebuilt to remove.
 *
 * ── WHAT IS HASHED ────────────────────────────────────────────────────────
 *
 * Every figure printed here is in the canonical payload
 * (services/signatures/canonical.js SALARY_ADVANCE_AGREEMENT), so restating
 * the schedule after the employee signed shows on the verification page as an
 * amendment. The clause wording is not data and is not hashed; it is fixed in
 * this file.
 */
"use strict";
const k = require("./kit");

const TITLE = { fr: "Reconnaissance d'avance sur salaire", en: "Salary Advance Agreement" };

const MONTHS = {
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

/** `2027-01` → "janvier 2027" / "January 2027". A month has no day, so nothing to put first. */
function periodLabel(code, lang) {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return String(code || "");
  return `${MONTHS[lang][m - 1]} ${y}`;
}

/** The clauses, already escaped, in the document's one language. */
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
      `Je soussigné(e) ${b(d.employee)}${d.staff_no ? `, matricule ${k.esc(d.staff_no)}` : ""}, reconnais avoir demandé à ${b(employer)} une avance sur salaire de ${b(amount)}.`,
      n === 1
        ? `Si cette avance m'est accordée, j'autorise mon employeur à en retenir le remboursement en une seule fois sur ma paie de ${b(first)}.`
        : `Si cette avance m'est accordée, j'autorise mon employeur à en retenir le remboursement sur mon salaire en ${b(n)} mensualités de ${b(each)}, de la paie de ${b(first)} à celle de ${b(end)}${uneven ? `, la dernière mensualité étant de ${b(last)}` : ""}.`,
      "Je consens à cette cession volontairement, en application de l'article 75 du Code du travail (loi n° 92/007 du 14 août 1992). Les retenues restent dans la limite de la quotité cessible fixée par le décret n° 94/197/PM.",
      "Si ma demande est refusée, ou si je la retire avant qu'elle soit accordée, la présente reconnaissance est sans effet.",
    ];
  }
  return [
    `I, ${b(d.employee)}${d.staff_no ? `, staff number ${k.esc(d.staff_no)}` : ""}, confirm that I have asked ${b(employer)} for a salary advance of ${b(amount)}.`,
    n === 1
      ? `If the advance is granted, I authorise my employer to recover it in full from my ${b(first)} pay.`
      : `If the advance is granted, I authorise my employer to recover it from my pay in ${b(n)} monthly instalments of ${b(each)}, from the ${b(first)} payroll to the ${b(end)} payroll${uneven ? `, the last instalment being ${b(last)}` : ""}.`,
    "I give this assignment voluntarily, under article 75 of the Labour Code (Law No. 92/007 of 14 August 1992). The deductions stay within the assignable portion of pay set by Decree No. 94/197/PM.",
    "If my request is declined, or if I withdraw it before it is granted, this agreement has no effect.",
  ];
}

const SALARY_ADVANCE_AGREEMENT = {
  docType: "SALARY_ADVANCE_AGREEMENT",
  title: TITLE,
  module: "hr/payroll",
  fields: ["schedule", "art. 75 clause", "employee signature"],
  build: (d, cfg, entity, verify) => {
    const lang = cfg.language === "fr" ? "fr" : "en";
    const title = TITLE[lang];
    const ccy = d.currency || "XAF";
    const n = Number(d.instalments) || 1;
    const seals = Array.isArray(d.seals) ? d.seals : [];

    const meta = [[lang === "fr" ? "Date" : "Date", k.dateFmt(d.date)]];

    const schedule = k.totals([
      [lang === "fr" ? "Montant de l'avance" : "Advance", k.money(d.amount, ccy, cfg), { grand: true }],
      [lang === "fr" ? "Nombre de mensualités" : "Instalments", String(n)],
      n > 1 ? [lang === "fr" ? "Mensualité" : "Monthly instalment", k.money(d.instalment_amount, ccy, cfg)] : null,
      [lang === "fr" ? "Première retenue" : "First deduction", periodLabel(d.first_period, lang)],
      n > 1 ? [lang === "fr" ? "Dernière retenue" : "Last deduction", periodLabel(d.last_period, lang)] : null,
    ], cfg);

    const text = clauses(d, lang, cfg).map((p) => `<p>${p}</p>`).join("");

    /* The employee's own hand, and nobody else's. Unsigned (a preview, or a
     * request the employee has not signed yet), the box is ruled and empty
     * rather than absent, so the page still shows where the signature goes. */
    const strip = seals.length
      ? k.signStrip(seals.map((sig) => ({
        title: lang === "fr" ? "Signature du salarié" : "Employee's signature",
        html: k.sealBlock({ ...sig, reason: null }, cfg, { titled: true }),
      })), cfg)
      : `<div class="sig"><div class="b"><div class="ln">${lang === "fr" ? "SIGNATURE DU SALARIÉ" : "EMPLOYEE'S SIGNATURE"}</div></div></div>`;

    const body = [
      k.standardHead(entity, cfg, { title: { fr: title, en: title }, number: d.number, meta }),
      k.parties([
        { label: lang === "fr" ? "Employeur" : "Employer", name: d.employer || entity.legal_name, lines: [] },
        { label: lang === "fr" ? "Salarié" : "Employee", name: d.employee, lines: [d.staff_no].filter(Boolean) },
      ], cfg),
      k.section({ fr: "Échéancier", en: "Repayment" }, schedule, cfg),
      k.section({ fr: "Engagement", en: "Agreement" }, `<div class="box">${text}</div>`, cfg),
      strip,
      // One QR per page (§3.12a): the seal carries it once the employee signs.
      k.standardFoot(entity, cfg, seals.length ? null : verify, { provenance: title }),
    ].join("");
    return k.shell(`${title} ${d.number || ""}`, body, cfg);
  },
  sampleData: {
    number: "AVS-2026-0001", date: "2026-12-03",
    employer: "Smart Logistics & Services Ltd", employee: "Jean Mballa", staff_no: "SLAS-137",
    currency: "XAF", amount: 100000, instalments: 3,
    instalment_amount: 33334, last_instalment_amount: 33332,
    first_period: "2027-01", last_period: "2027-03",
    reader_language: "fr", status: "REQUESTED", seals: [],
  },
};

module.exports = SALARY_ADVANCE_AGREEMENT;
module.exports.periodLabel = periodLabel;
