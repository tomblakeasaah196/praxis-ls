"use strict";

/**
 * The amendment to an employment contract (avenant), as seeded for every
 * tenant.
 *
 * Short on purpose. An amendment says which contract it changes, what changes,
 * that nothing else does, and from when. `{changes}` is computed: it compares
 * the terms on this amendment with the contract it amends and lists each one
 * that moved ("**Position**: Senior Clerk (previously Clerk)"), so the
 * amendment cannot claim a change it does not make or miss one it does.
 */
const { clause } = require("./clause");

const CLAUSES = [
  clause("purpose", { statutory: true }, ["Purpose", `
This amendment modifies the employment contract No. **{amended_contract_number}** concluded between the parties on **{amended_contract_date}**, under which the **Employee** holds the position of {job_title}.
`], ["Objet", `
Le présent avenant modifie le contrat de travail n° **{amended_contract_number}** conclu entre les parties le **{amended_contract_date}**, en vertu duquel le **Salarié** occupe le poste de {job_title}.
`]),

  clause("changes", { statutory: true }, ["Amended Terms", `
By mutual agreement, the parties amend the contract as follows:

{changes}
`], ["Stipulations modifiées", `
D'un commun accord, les parties modifient le contrat comme suit :

{changes}
`]),

  clause("unchanged", { statutory: true }, ["Other Provisions", `
All other provisions of the contract that are not modified by this amendment remain unchanged and continue to apply.
`], ["Autres stipulations", `
Toutes les autres stipulations du contrat qui ne sont pas modifiées par le présent avenant demeurent inchangées et continuent de s'appliquer.
`]),

  clause("effect", { statutory: true }, ["Entry into Force", `
This amendment takes effect on **{effective_on}**. It forms an integral part of the contract.
`], ["Entrée en vigueur", `
Le présent avenant prend effet le **{effective_on}**. Il fait partie intégrante du contrat.
`]),
];

const ACCEPTANCE = {
  en: "I, the undersigned {employee_name}, having read this amendment, accept the changes set out above.",
  fr: "Je soussigné(e) {employee_name}, après avoir pris connaissance du présent avenant, accepte les modifications ci-dessus.",
};

module.exports = { CLAUSES, ACCEPTANCE };
