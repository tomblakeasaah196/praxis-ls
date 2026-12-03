"use strict";

/**
 * The three letters: the offer, the certificate of employment and the notice
 * of termination.
 *
 * These print as LETTERS rather than contracts: no "Between the undersigned",
 * no article numbers, a salutation and a sign-off. The clause titles become
 * small headings so a long offer can still be scanned.
 *
 * The offer and the termination notice are addressed to the person, so they
 * are in the second person. That is a letter's voice, not the mixed voice the
 * employment contract was cleaned of: each letter keeps one voice throughout.
 * The certificate is addressed to whoever it is shown to, so it speaks of the
 * person in the third person.
 */
const { clause } = require("./clause");

const OFFER_LETTER = [
  clause("intro", { statutory: true }, ["", `
Following our recent discussions, we are pleased to offer you the position of **{job_title}** with {company_name}, on the terms set out below.
`], ["", `
À la suite de nos récents échanges, nous avons le plaisir de vous proposer le poste de **{job_title}** au sein de {company_name}, aux conditions ci-après.
`]),

  clause("position", { statutory: true }, ["Position", `
You will report to the {reports_to} and will be based at **{place_of_work}**. You will be classified in **{professional_category}** under {collective_agreement}.
`], ["Poste", `
Vous serez rattaché(e) hiérarchiquement au poste de {reports_to} et basé(e) à **{place_of_work}**. Vous serez classé(e) en **{professional_category}** selon {collective_agreement}.
`]),

  clause("start", { statutory: true, term: "indefinite" }, ["Start Date", `
Your employment will start on **{effective_on}** under a contract of indefinite duration.
`], ["Date d'entrée", `
Votre engagement prendra effet le **{effective_on}** dans le cadre d'un contrat à durée indéterminée.
`]),

  clause("start_fixed", { statutory: true, term: "fixed" }, ["Start Date and Term", `
Your employment will start on **{effective_on}** under a fixed-term contract of {term_length}, ending on **{end_on}**.
`], ["Date d'entrée et durée", `
Votre engagement prendra effet le **{effective_on}** dans le cadre d'un contrat à durée déterminée de {term_length}, prenant fin le **{end_on}**.
`]),

  clause("probation", { statutory: false, requires: ["probation"] }, ["Probationary Period", `
Your engagement will be subject to a probationary period of **{probation}**, renewable once in writing.
`], ["Période d'essai", `
Votre engagement sera soumis à une période d'essai de **{probation}**, renouvelable une fois par écrit.
`]),

  clause("remuneration", { statutory: true }, ["Remuneration", `
Your gross monthly salary will be **{gross_salary}** ({gross_salary_words}), paid monthly, from which the statutory deductions are made. You will be registered with the National Social Insurance Fund (CNPS).
`], ["Rémunération", `
Votre salaire mensuel brut sera de **{gross_salary}** ({gross_salary_words}), payable mensuellement, sous déduction des retenues légales. Vous serez affilié(e) à la Caisse Nationale de Prévoyance Sociale (CNPS).
`]),

  clause("hours_leave", { statutory: false }, ["Working Hours and Leave", `
Your working hours will be {weekly_hours} hours per week, and you will accrue paid leave of {leave_days_per_month} working days for each month of service.
`], ["Durée du travail et congés", `
Votre durée de travail sera de {weekly_hours} heures par semaine, et vous acquerrez un congé payé de {leave_days_per_month} jours ouvrables par mois de service.
`]),

  clause("acceptance", { statutory: true }, ["Acceptance", `
This offer is made subject to the usual checks and to the production of the required documents. It lapses unless accepted in writing by **{offer_valid_until}**. On acceptance, an employment contract setting out these terms will be drawn up for signature.

We look forward to welcoming you.
`], ["Acceptation", `
La présente offre est faite sous réserve des vérifications d'usage et de la production des pièces requises. Elle devient caduque à défaut d'acceptation écrite au plus tard le **{offer_valid_until}**. Dès votre acceptation, un contrat de travail reprenant ces conditions sera établi pour signature.

Nous nous réjouissons de vous accueillir.
`]),
];

const CONFIRMATION = [
  clause("certify", { statutory: true }, ["", `
We, {company_name}, {company_legal_form} registered under number {company_rccm}, represented by {representative_name}, {representative_title}, hereby certify that **{employee_name}** has been employed by our company since **{effective_on}** as **{job_title}**, classified in **{professional_category}**.
`], ["", `
Nous soussignés, {company_name}, {company_legal_form} immatriculée sous le numéro {company_rccm}, représentée par {representative_name}, {representative_title}, attestons que **{employee_name}** est employé(e) au sein de notre société depuis le **{effective_on}** en qualité de **{job_title}**, classé(e) en **{professional_category}**.
`]),

  clause("salary", { statutory: false, enabled: false }, ["", `
Their gross monthly salary is **{gross_salary}**.
`], ["", `
Son salaire mensuel brut est de **{gross_salary}**.
`]),

  clause("purpose", { statutory: true }, ["", `
This certificate is issued at the request of the person concerned, for whatever purpose it may serve.
`], ["", `
La présente attestation est délivrée à la demande de l'intéressé(e) pour servir et valoir ce que de droit.
`]),
];

const TERMINATION = [
  clause("notice", { statutory: true }, ["", `
We hereby notify you of the termination of your employment contract, which will take effect on **{end_on}**.
`], ["", `
Nous vous notifions par la présente la rupture de votre contrat de travail, qui prendra effet le **{end_on}**.
`]),

  clause("reason", { statutory: false, requires: ["termination_reason"] }, ["Reason", `
{termination_reason}
`], ["Motif", `
{termination_reason}
`]),

  clause("notice_period", { statutory: false, requires: ["notice"] }, ["Notice Period", `
Your notice period of {notice} runs from the date you receive this letter.
`], ["Préavis", `
Votre préavis de {notice} court à compter de la réception de la présente.
`]),

  clause("settlement", { statutory: true }, ["Final Settlement", `
Your final settlement, comprising the salary due, compensation in lieu of accrued paid leave and, where applicable, severance pay, will be paid to you on your departure, together with your certificate of employment.
`], ["Solde de tout compte", `
Votre solde de tout compte, comprenant le salaire dû, l'indemnité compensatrice de congés payés et, le cas échéant, l'indemnité de licenciement, vous sera versé à votre départ, avec votre certificat de travail.
`]),

  clause("property", { statutory: false }, ["Company Property", `
Please return all the property, documents and means of access belonging to the **Company** before your departure. Your obligation of confidentiality continues after your contract ends.
`], ["Biens de la société", `
Nous vous remercions de restituer avant votre départ l'ensemble des biens, documents et moyens d'accès appartenant à la **Société**. Votre obligation de confidentialité demeure après la fin de votre contrat.
`]),
];

const ACCEPTANCE = {
  OFFER_LETTER: {
    en: "I, the undersigned {employee_name}, accept this offer on the terms set out above.",
    fr: "Je soussigné(e) {employee_name}, accepte la présente offre aux conditions ci-dessus.",
  },
  TERMINATION: {
    en: "Received by {employee_name}.",
    fr: "Reçu par {employee_name}.",
  },
};

/** Salutations and sign-offs, which a letter has and a contract does not. */
const SALUTATION = {
  OFFER_LETTER: { en: "Dear {employee_name},", fr: "{employee_salutation}," },
  TERMINATION: { en: "Dear {employee_name},", fr: "{employee_salutation}," },
};

const SIGN_OFF = {
  OFFER_LETTER: {
    en: "Yours sincerely,",
    fr: "Veuillez agréer, {employee_salutation}, l'expression de nos salutations distinguées.",
  },
  TERMINATION: {
    en: "Yours faithfully,",
    fr: "Veuillez agréer, {employee_salutation}, l'expression de nos salutations distinguées.",
  },
};

module.exports = { OFFER_LETTER, CONFIRMATION, TERMINATION, ACCEPTANCE, SALUTATION, SIGN_OFF };
