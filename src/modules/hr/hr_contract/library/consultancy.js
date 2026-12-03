"use strict";

/**
 * The consultancy services agreement (contrat de prestation de services), as
 * seeded for every tenant.
 *
 * The one document in the family that must NOT read like an employment
 * contract. A consultant who is managed like an employee, paid a monthly
 * salary and given working hours is an employee whatever the title says, and
 * the inspectorate requalifies the relationship. So the wording is about
 * services delivered, fees invoiced and the **Consultant**'s independence, and
 * it has no hours, no leave, no probation and no subordination.
 *
 * Commercial in nature, so the dispute route is the court and not the labour
 * inspector, and OHADA's general commercial law sits behind the civil law.
 */
const { clause } = require("./clause");

const CLAUSES = [
  clause("purpose", { statutory: true }, ["Purpose", `
The **Company** engages the **Consultant**, who accepts, to provide the services described in this agreement, in full independence and with their own means.
`], ["Objet", `
La **Société** confie au **Prestataire**, qui l'accepte, la réalisation des prestations décrites au présent contrat, en toute indépendance et avec ses propres moyens.
`]),

  clause("services", { statutory: true }, ["Services", `
The **Consultant** shall provide the following services:

{scope}

The **Consultant** organises the performance of the services freely and decides on the methods, subject only to the deliverables and deadlines agreed with the **Company**.
`], ["Prestations", `
Le **Prestataire** réalise les prestations suivantes :

{scope}

Le **Prestataire** organise librement l'exécution des prestations et en détermine les méthodes, sous la seule réserve des livrables et délais convenus avec la **Société**.
`]),

  clause("term", { statutory: true, term: "indefinite" }, ["Term", `
This agreement takes effect on **{effective_on}** for an indefinite period. Either party may end it under the article headed Termination.
`], ["Durée", `
Le présent contrat prend effet le **{effective_on}** pour une durée indéterminée. Chaque partie peut y mettre fin dans les conditions de l'article intitulé Résiliation.
`]),

  clause("term_fixed", { statutory: true, term: "fixed" }, ["Term", `
This agreement takes effect on **{effective_on}** and ends on **{end_on}**. It may be renewed only in writing.
`], ["Durée", `
Le présent contrat prend effet le **{effective_on}** et prend fin le **{end_on}**. Il ne peut être renouvelé que par écrit.
`]),

  clause("fees", { statutory: true }, ["Fees", `
In consideration for the services, the **Company** pays the **Consultant** fees of **{gross_salary}** ({gross_salary_words}) {fee_basis}, exclusive of taxes.

The fees cover all the **Consultant**'s costs unless the **Company** has agreed in writing, beforehand, to reimburse a particular expense.
`], ["Honoraires", `
En contrepartie des prestations, la **Société** verse au **Prestataire** des honoraires de **{gross_salary}** ({gross_salary_words}) {fee_basis}, hors taxes.

Les honoraires couvrent l'ensemble des frais du **Prestataire**, sauf accord écrit et préalable de la **Société** pour le remboursement d'une dépense déterminée.
`]),

  clause("invoicing", { statutory: true }, ["Invoicing and Payment", `
The **Consultant** invoices the fees in accordance with the tax regulations in force, stating their taxpayer number (NIU). The **Company** pays each undisputed invoice within {payment_days} days of receiving it, after deducting any withholding tax the law requires.
`], ["Facturation et paiement", `
Le **Prestataire** facture les honoraires conformément à la réglementation fiscale en vigueur, en mentionnant son numéro d'identifiant unique (NIU). La **Société** règle chaque facture non contestée dans un délai de {payment_days} jours à compter de sa réception, déduction faite des retenues à la source prévues par la loi.
`]),

  clause("independence", { statutory: true }, ["Independence", `
The **Consultant** acts as an independent contractor. Nothing in this agreement creates a relationship of subordination or employment between the parties.

The **Consultant** is solely responsible for their own tax and social security obligations, including their registration and declarations, and holds the **Company** harmless from any claim on that account.
`], ["Indépendance", `
Le **Prestataire** agit en qualité de prestataire indépendant. Aucune stipulation du présent contrat ne crée de lien de subordination ou de relation de travail entre les parties.

Le **Prestataire** assume seul ses obligations fiscales et sociales, notamment ses immatriculations et déclarations, et garantit la **Société** contre toute réclamation à ce titre.
`]),

  clause("obligations", { statutory: false }, ["Obligations of the Consultant", `
The **Consultant** undertakes to:

- Perform the services with care and in accordance with the standards of their profession,
- Meet the agreed deadlines and inform the **Company** without delay of anything that may delay them,
- Comply with the **Company**'s safety rules when working on its premises,
- Report to the **Company** on the progress of the services when asked.
`], ["Obligations du prestataire", `
Le **Prestataire** s'engage à :

- Exécuter les prestations avec soin et conformément aux règles de sa profession,
- Respecter les délais convenus et informer sans délai la **Société** de tout ce qui pourrait les retarder,
- Respecter les règles de sécurité de la **Société** lorsqu'il intervient dans ses locaux,
- Rendre compte à la **Société** de l'avancement des prestations à sa demande.
`]),

  clause("confidentiality", { statutory: false }, ["Confidentiality", `
The **Consultant** keeps confidential all information they learn in the course of the services, including rates, margins, client files and customs declarations, and uses it only for the services. This obligation continues for five years after this agreement ends.
`], ["Confidentialité", `
Le **Prestataire** garde confidentielles toutes les informations dont il a connaissance à l'occasion des prestations, notamment les tarifs, les marges, les dossiers clients et les déclarations en douane, et ne les utilise que pour les besoins des prestations. Cette obligation demeure pendant cinq ans après la fin du présent contrat.
`]),

  clause("intellectual_property", { statutory: false }, ["Intellectual Property", `
The deliverables produced for the **Company** under this agreement become its property on payment of the corresponding fees. The **Consultant** keeps the tools, methods and know-how they held before the agreement.
`], ["Propriété intellectuelle", `
Les livrables réalisés pour la **Société** au titre du présent contrat deviennent sa propriété au paiement des honoraires correspondants. Le **Prestataire** conserve les outils, méthodes et savoir-faire qu'il détenait avant le contrat.
`]),

  clause("conflict", { statutory: false }, ["Conflict of Interest", `
The **Consultant** discloses to the **Company** without delay any situation liable to place them in a conflict of interest, in particular any engagement with a competitor, client or supplier of the **Company**.
`], ["Conflit d'intérêts", `
Le **Prestataire** déclare sans délai à la **Société** toute situation susceptible de le placer en conflit d'intérêts, notamment toute mission pour un concurrent, un client ou un fournisseur de la **Société**.
`]),

  clause("termination", { statutory: true }, ["Termination", `
Either party may end this agreement by written notice of {notice}. Either party may also end it without notice in the event of a serious breach by the other that has not been remedied within fifteen days of a formal notice.

Services performed up to the date of termination remain payable.
`], ["Résiliation", `
Chaque partie peut résilier le présent contrat moyennant un préavis écrit de {notice}. Chaque partie peut en outre le résilier sans préavis en cas de manquement grave de l'autre partie non réparé dans les quinze jours d'une mise en demeure.

Les prestations exécutées jusqu'à la date de résiliation restent dues.
`]),

  clause("personal_data", { statutory: false }, ["Personal Data", `
Each party processes the personal data it receives from the other solely for the performance of this agreement, and keeps it for the period required by law.
`], ["Données personnelles", `
Chaque partie traite les données personnelles reçues de l'autre aux seules fins de l'exécution du présent contrat et les conserve pendant la durée légale.
`]),

  clause("applicable_law", { statutory: true }, ["Applicable Law and Disputes", `
This agreement is governed by the laws of the Republic of Cameroon and the Uniform Acts of OHADA. The parties shall seek an amicable settlement of any dispute arising from it, failing which it shall be brought before the competent court.
`], ["Droit applicable et différends", `
Le présent contrat est régi par le droit de la République du Cameroun et par les Actes uniformes de l'OHADA. Les parties recherchent un règlement amiable de tout différend né de son exécution, à défaut duquel il est porté devant la juridiction compétente.
`]),

  clause("miscellaneous", { statutory: true }, ["Miscellaneous", `
1. This agreement sets out the entire agreement between the parties on its subject.
2. Any amendment must be recorded in writing and signed by both parties.
3. If any clause is declared void, the other clauses remain valid.
`], ["Dispositions diverses", `
1. Le présent contrat exprime l'intégralité de l'accord des parties sur son objet.
2. Toute modification fait l'objet d'un avenant écrit signé des deux parties.
3. La nullité éventuelle d'une clause n'affecte pas la validité des autres.
`]),
];

const ACCEPTANCE = {
  en: "Read and approved by {employee_name}, who accepts the engagement on the terms set out above.",
  fr: "Lu et approuvé par {employee_name}, qui accepte la mission aux conditions ci-dessus.",
};

module.exports = { CLAUSES, ACCEPTANCE };
