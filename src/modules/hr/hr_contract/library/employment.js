"use strict";

/**
 * The employment contract, CDI and CDD, as seeded for every tenant.
 *
 * ── WHERE THE WORDING COMES FROM ───────────────────────────────────────────
 *
 * The contract the tenant was issuing by hand in 2025 (a Sales Representative
 * CDI, seventeen articles), taken as the base text and kept in its order. What
 * changed, and why:
 *
 *   · Its Article 16 said the contract was subject to "French law" while
 *     Article 17 said Cameroonian law. The two are merged into one article
 *     naming the Labour Code, which is what the parties meant.
 *   · It moved between "you" and "the Employee" inside one sentence. Every
 *     clause is in the third person now; a contract should not change voice.
 *   · Article 13 ended on an empty point 5, which is dropped.
 *   · Four subjects the Labour Code expects a contract to settle were missing
 *     and are added, in the same voice: paid leave, the notice period,
 *     settlement of disputes (conciliation by the labour inspector first) and
 *     personal data. So is the fixed-term variant of Article 2, and the rule
 *     for ending a fixed term early, because a CDD is this same document.
 *   · Its probation sentence lived inside Article 2. It is its own article so
 *     that a contract with no probation does not print one.
 *   · CNPS affiliation was listed among the benefits the Employee "may" get. It
 *     is an obligation of the employer, and is stated as one.
 *   · The non-compete is worded to apply "to the extent permitted by the Labour
 *     Code". The tenant's counsel should confirm its scope; a tenant can switch
 *     the clause off or reword it in Configure.
 *
 * It is not legal advice. It is a sound default a tenant's counsel reviews
 * once, then edits in Configure if their practice differs.
 */
const { clause } = require("./clause");

const CLAUSES = [
  clause("employment", { statutory: true }, ["Employment", `
1. The **Company** hires the **Employee** as **{job_title}**. The **Employee** accepts the position and undertakes to perform their duties in accordance with the **Company**'s instructions and needs, in compliance with the legal and regulatory obligations.
2. The normal duties are set out in the article headed Main Functions and Missions and in any job description handed to the **Employee**.
3. Unless otherwise notified by the **Company**, the **Employee** reports to the {reports_to}.
4. In addition to the normal duties, the **Employee** is required to be flexible in this position and may be required to undertake other duties from time to time, consistent with their qualifications.
5. The **Company** may assign the **Employee** to another position, whether involving different duties or otherwise, in another department, within the limits of their qualifications and classification and without any reduction in remuneration, and the **Employee** undertakes to accept such an assignment.
6. The **Employee** shall devote all their professional activity to the **Company**, shall faithfully and diligently perform their duties, and shall comply with such reasonable directions and instructions as may from time to time be given by or on behalf of the **Company**.
`], ["Engagement", `
1. La **Société** engage le **Salarié** en qualité de **{job_title}**. Le **Salarié** accepte ce poste et s'engage à exercer ses fonctions conformément aux instructions et aux besoins de la **Société**, dans le respect des obligations légales et réglementaires.
2. Les fonctions normales du **Salarié** sont décrites à l'article intitulé Fonctions et missions principales et dans toute fiche de poste qui lui est remise.
3. Sauf notification contraire de la **Société**, le **Salarié** est rattaché hiérarchiquement au poste de {reports_to}.
4. Outre ses fonctions normales, le **Salarié** fait preuve de flexibilité dans son poste et peut être appelé à accomplir ponctuellement d'autres tâches compatibles avec sa qualification.
5. La **Société** peut affecter le **Salarié** à un autre poste, comportant ou non des fonctions différentes, dans un autre service, dans la limite de sa qualification et de sa classification et sans diminution de sa rémunération ; le **Salarié** s'engage à accepter une telle affectation.
6. Le **Salarié** consacre l'ensemble de son activité professionnelle à la **Société**. Il exerce ses fonctions avec loyauté et diligence et se conforme aux directives et instructions raisonnables qui lui sont données par la **Société** ou en son nom.
`]),

  clause("term", { statutory: true, term: "indefinite" }, ["Nature and Duration of the Contract", `
This contract is concluded for an indefinite period and takes effect on **{effective_on}**.
`], ["Nature et durée du contrat", `
Le présent contrat est conclu pour une durée indéterminée et prend effet le **{effective_on}**.
`]),

  clause("term_fixed", { statutory: true, term: "fixed" }, ["Nature and Duration of the Contract", `
This contract is concluded for a fixed term of {term_length}. It takes effect on **{effective_on}** and ends of its own accord on **{end_on}**, without notice being required.

It may be renewed only once and in writing, within the limits set by the Labour Code. If the employment relationship continues after the end date without a written renewal, this contract becomes a contract of indefinite duration.
`], ["Nature et durée du contrat", `
Le présent contrat est conclu pour une durée déterminée de {term_length}. Il prend effet le **{effective_on}** et prend fin de plein droit le **{end_on}**, sans qu'il soit besoin d'un préavis.

Il ne peut être renouvelé qu'une seule fois et par écrit, dans les limites fixées par le Code du travail. Si la relation de travail se poursuit au-delà du terme sans renouvellement écrit, le présent contrat devient un contrat à durée indéterminée.
`]),

  clause("probation", { statutory: false, requires: ["probation"] }, ["Probationary Period", `
The probationary period is set at **{probation}**, renewable once for the same duration and in writing, in accordance with the Labour Code and {collective_agreement}.

During the probationary period either party may end this contract without compensation, subject to the shorter notice that applies during probation. The engagement becomes final at the end of the probationary period if no termination has been notified.
`], ["Période d'essai", `
La période d'essai est fixée à **{probation}**, renouvelable une fois pour la même durée et par écrit, conformément au Code du travail et à {collective_agreement}.

Pendant la période d'essai, chaque partie peut rompre le présent contrat sans indemnité, sous réserve du préavis réduit applicable à l'essai. L'engagement devient définitif à l'expiration de la période d'essai si aucune rupture n'a été notifiée.
`]),

  clause("functions", { statutory: true }, ["Main Functions and Missions", `
The **Employee** will mainly perform the following tasks:

{duties}

The list of tasks is not exhaustive and may be revised according to the **Company**'s needs.
`], ["Fonctions et missions principales", `
Le **Salarié** exerce principalement les tâches suivantes :

{duties}

Cette liste n'est pas limitative et peut être révisée en fonction des besoins de la **Société**.
`]),

  clause("workplace", { statutory: true }, ["Workplace", `
1. The position is primarily exercised at **{place_of_work}**, with regular travel expected within the assigned geographical area. In case of service necessity, the **Employee** may be required to work at other **Company** sites or to travel within the country and abroad.
2. The **Company** may move the **Employee** to any location within the Republic of Cameroon, depending on its requirements and without prejudice to the legal provisions on relocation allowances. Such a transfer does not modify this contract, and a refusal by the **Employee** to accept it may constitute a breach of this contract.
`], ["Lieu de travail", `
1. Le poste est principalement exercé à **{place_of_work}**, avec des déplacements réguliers dans la zone géographique attribuée. En cas de nécessité de service, le **Salarié** peut être appelé à travailler sur d'autres sites de la **Société** ou à se déplacer sur le territoire national et à l'étranger.
2. La **Société** peut affecter le **Salarié** en tout lieu du territoire de la République du Cameroun, selon ses besoins et sans préjudice des dispositions légales relatives aux indemnités de déplacement. Une telle mutation ne constitue pas une modification du présent contrat, et le refus du **Salarié** de l'accepter peut constituer un manquement au présent contrat.
`]),

  clause("remuneration", { statutory: true }, ["Remuneration", `
During the term of this contract, the **Employee** is classified in **{professional_category}** under {collective_agreement}.

The gross monthly salary is set at **{gross_salary}** ({gross_salary_words}), payable at the end of each month and no later than the eighth day of the following month.

The **Company** makes the statutory deductions from this salary, including the **Employee**'s CNPS contribution and personal income tax. A payslip is issued to the **Employee** with each payment.
`], ["Rémunération", `
Pendant la durée du présent contrat, le **Salarié** est classé en **{professional_category}** selon {collective_agreement}.

Le salaire mensuel brut est fixé à **{gross_salary}** ({gross_salary_words}), payable à la fin de chaque mois et au plus tard le huitième jour du mois suivant.

La **Société** opère sur ce salaire les retenues légales, notamment la cotisation CNPS du **Salarié** et l'impôt sur le revenu des personnes physiques. Un bulletin de paie est remis au **Salarié** à chaque paiement.
`]),

  clause("variable_pay", { statutory: false }, ["Variable Remuneration", `
A variable part may be added to the salary, depending on the achievement of objectives set by management. The variable remuneration grid is determined as follows:

- **Quantitative objectives** (turnover, number of contracts, etc.),
- **Qualitative objectives** (customer satisfaction, development of new markets, etc.).

The precise methods of calculating and paying bonuses and commissions are set out in an annex note given to the **Employee**.
`], ["Rémunération variable", `
Une part variable peut s'ajouter au salaire, en fonction de l'atteinte des objectifs fixés par la direction. La grille de rémunération variable est déterminée comme suit :

- **Objectifs quantitatifs** (chiffre d'affaires, nombre de contrats, etc.),
- **Objectifs qualitatifs** (satisfaction client, développement de nouveaux marchés, etc.).

Les modalités précises de calcul et de versement des primes et commissions sont définies dans une note annexe remise au **Salarié**.
`]),

  clause("hours", { statutory: true }, ["Working Hours", `
The working hours are set at **{weekly_hours} hours per week**, distributed according to the schedule communicated by the **Company**.

Hours worked beyond that are overtime and are paid at the enhanced rates set by the regulations and {collective_agreement}.
`], ["Durée du travail", `
La durée du travail est fixée à **{weekly_hours} heures par semaine**, réparties selon l'horaire communiqué par la **Société**.

Les heures effectuées au-delà de cette durée sont des heures supplémentaires et sont rémunérées aux taux majorés fixés par la réglementation et par {collective_agreement}.
`]),

  clause("leave", { statutory: true }, ["Paid Leave", `
The **Employee** accrues paid leave of {leave_days_per_month} working days for each month of actual service, increased where applicable for length of service and for dependants, on the conditions set by the regulations and {collective_agreement}.

Leave dates are fixed by agreement, having regard to the needs of the service. The **Employee** is also entitled to the statutory public holidays and to the special leave provided for by {collective_agreement}.
`], ["Congés payés", `
Le **Salarié** acquiert un congé payé de {leave_days_per_month} jours ouvrables par mois de service effectif, majoré le cas échéant au titre de l'ancienneté et des charges de famille, dans les conditions fixées par la réglementation et par {collective_agreement}.

La date des congés est fixée d'un commun accord, compte tenu des nécessités du service. Le **Salarié** bénéficie en outre des jours fériés légaux et des permissions exceptionnelles prévues par {collective_agreement}.
`]),

  clause("benefits", { statutory: false }, ["Benefits", `
The **Employee** may benefit, according to the **Company**'s practices and subject to seniority, from the following benefits:

- Company car or travel allowances,
- Mobile phone and/or professional computer,
- Company health insurance and provident fund.

The conditions for granting these benefits are specified upon hiring. In all cases, the **Company** registers the **Employee** with the National Social Insurance Fund (CNPS) in accordance with the laws and regulations in force.
`], ["Avantages", `
Le **Salarié** peut bénéficier, selon les usages de la **Société** et sous réserve d'ancienneté, des avantages suivants :

- Véhicule de service ou indemnités de déplacement,
- Téléphone portable et/ou ordinateur professionnel,
- Assurance maladie et caisse de prévoyance de la **Société**.

Les conditions d'attribution de ces avantages sont précisées lors de l'embauche. En tout état de cause, la **Société** affilie le **Salarié** à la Caisse Nationale de Prévoyance Sociale (CNPS) conformément aux lois et règlements en vigueur.
`]),

  clause("obligations", { statutory: false }, ["Employee Obligations", `
The **Employee** undertakes to:

- Respect the confidentiality and non-disclosure rules covering the sensitive information of the **Company** and of its clients,
- Comply with the **Company**'s code of ethics and commercial policy,
- Represent the **Company** professionally and loyally to all stakeholders,
- Respect the **Company**'s internal regulations and its health and safety rules.
`], ["Obligations du salarié", `
Le **Salarié** s'engage à :

- Respecter les règles de confidentialité et de non-divulgation relatives aux informations sensibles de la **Société** et de ses clients,
- Se conformer au code d'éthique et à la politique commerciale de la **Société**,
- Représenter la **Société** avec professionnalisme et loyauté auprès de tous ses interlocuteurs,
- Respecter le règlement intérieur de la **Société** ainsi que ses règles d'hygiène et de sécurité.
`]),

  clause("extraneous", { statutory: false }, ["Extraneous or Part-time Employment", `
1. The **Employee** shall devote to the **Company** their normal working hours and such time outside normal working hours as may be required for the proper performance of their tasks, duties and obligations under this contract, subject to the compensation provided by law.
2. The **Employee** shall not perform or engage in any work, either on their own account or on the account of any other person, body or corporate entity, without the express written permission of the **Company**, which may be granted at the sole discretion of the General Management.
3. Any permission granted to the **Employee** to perform extraneous work may be withdrawn by the **Company** at any time, at the sole discretion of the General Management.
`], ["Activités extérieures ou à temps partiel", `
1. Le **Salarié** consacre à la **Société** son temps de travail normal ainsi que le temps, en dehors de l'horaire normal, nécessaire à la bonne exécution de ses tâches, fonctions et obligations au titre du présent contrat, sous réserve des compensations prévues par la loi.
2. Le **Salarié** ne peut exercer aucune activité, pour son propre compte ou pour le compte de toute autre personne, organisme ou société, sans l'autorisation expresse et écrite de la **Société**, laquelle peut être accordée à la seule discrétion de la Direction Générale.
3. Toute autorisation d'exercer une activité extérieure peut être retirée par la **Société** à tout moment, à la seule discrétion de la Direction Générale.
`]),

  clause("further_terms", { statutory: false }, ["Further Terms and Conditions of Employment", `
1. Any terms or conditions not specifically set out in this contract or in the **Company**'s rules, policies or procedures are governed by the applicable legislation of the Republic of Cameroon, as amended from time to time, and are at least the minimum terms that legislation provides.
2. The **Company**'s rules, policies and procedures, its disciplinary code and its grievance procedures, as in force from time to time, are binding on all employees. The **Company** may amend, suspend or extend any terms and conditions of employment in accordance with the legal rules and regulations. In case of conflict between those rules, policies and procedures and this contract, the terms of this contract prevail.
3. The **Employee** shall at all times follow the reasonable orders and directions of their hierarchy, carry out the functions and duties assigned to them from time to time that are consistent with their status, and endeavour to protect and promote the business and interests of the **Company**.
4. The parties record that, as an employee of the **Company**, the **Employee** will acquire confidential information and trade secrets of the **Company**, and that it is fair and reasonably necessary for the protection of the **Company**'s business that the **Employee** be restrained from competing with it for the duration of this contract.
5. The **Employee** accordingly undertakes, at all times while employed by the **Company** in any capacity, not to be interested, engaged or assist, directly or indirectly, in any manner whatsoever, whether as proprietor, partner, director, employee, agent, consultant or otherwise, in any firm, business or undertaking that carries on any activity in competition with the business of the **Company**.
6. Each of the restraints contained in this contract is separate, divisible and severable from the others, even where they are grouped together or linked grammatically, so that if any restraint is or becomes unenforceable for any reason, it shall be severed and shall not affect the validity of the others.
`], ["Autres conditions d'emploi", `
1. Toute condition qui n'est pas expressément prévue par le présent contrat ou par les règles, politiques et procédures de la **Société** est régie par la législation en vigueur en République du Cameroun, telle que modifiée le cas échéant, et ne peut être inférieure au minimum prévu par cette législation.
2. Les règles, politiques et procédures de la **Société**, son code disciplinaire et ses procédures de réclamation, tels qu'en vigueur, s'imposent à tous les salariés. La **Société** peut modifier, suspendre ou étendre les conditions d'emploi conformément aux lois et règlements. En cas de contradiction entre ces règles, politiques et procédures et le présent contrat, les stipulations du présent contrat prévalent.
3. Le **Salarié** se conforme en tout temps aux ordres et directives raisonnables de sa hiérarchie, exécute les fonctions et tâches qui lui sont confiées et qui correspondent à son statut, et s'efforce de protéger et de promouvoir les activités et les intérêts de la **Société**.
4. Les parties reconnaissent qu'en qualité de salarié de la **Société**, le **Salarié** aura connaissance d'informations confidentielles et de secrets d'affaires de la **Société**, et qu'il est juste et raisonnablement nécessaire, pour la protection de ses activités, que le **Salarié** s'interdise de lui faire concurrence pendant la durée du présent contrat.
5. En conséquence, le **Salarié** s'engage, pendant toute la durée de son emploi au sein de la **Société** et quelle que soit sa fonction, à ne pas s'intéresser, s'engager ou prêter son concours, directement ou indirectement, de quelque manière que ce soit, en qualité de propriétaire, d'associé, de dirigeant, de salarié, de mandataire, de consultant ou autrement, à une entreprise exerçant une activité concurrente de celle de la **Société**.
6. Chacune des restrictions prévues au présent contrat est distincte, divisible et séparable des autres, même lorsqu'elles sont regroupées ou liées grammaticalement, de sorte que si l'une d'elles est ou devient inapplicable pour quelque raison que ce soit, elle en est retranchée sans affecter la validité des autres.
`]),

  clause("non_compete", { statutory: false }, ["Non-Compete Clause", `
On leaving the **Company**, and to the extent permitted by the Labour Code, the **Employee** undertakes, for a period of {non_compete_months} months and within {non_compete_area}, not to engage in any competing activity that could harm the **Company**. This undertaking gives rise to the payment of the compensatory indemnity provided for by the legislation.
`], ["Clause de non-concurrence", `
À la cessation de ses fonctions au sein de la **Société**, et dans la mesure permise par le Code du travail, le **Salarié** s'engage, pendant une durée de {non_compete_months} mois et dans {non_compete_area}, à n'exercer aucune activité concurrente susceptible de nuire à la **Société**. Cet engagement donne lieu au versement de l'indemnité compensatrice prévue par la législation.
`]),

  clause("confidentiality", { statutory: false }, ["Confidentiality", `
The **Employee** acknowledges having been informed of the obligation of confidentiality covering all information to which they will have access in the course of their duties, including rates, margins, client files and customs declarations. This obligation continues after the termination of this contract, for whatever reason.
`], ["Confidentialité", `
Le **Salarié** reconnaît avoir été informé de l'obligation de confidentialité portant sur l'ensemble des informations auxquelles il aura accès dans l'exercice de ses fonctions, notamment les tarifs, les marges, les dossiers clients et les déclarations en douane. Cette obligation demeure après la cessation du présent contrat, quelle qu'en soit la cause.
`]),

  clause("intellectual_property", { statutory: false }, ["Intellectual Property", `
1. Any creation, invention or development made by the **Employee** in the course of their professional activity belongs to the **Company**, unless otherwise agreed.
2. All such discoveries, inventions, improvements, designs and trademarks are deemed to have been conceived by the **Employee** in the course and scope of their employment, unless the **Employee** establishes the contrary to the reasonable satisfaction of the General Management. The **Company** may, at its own expense, apply for the registration of any such invention, design or trademark in the Republic of Cameroon or in any other country.
3. The **Employee** shall, when called upon to do so, sign all assignments and other documents necessary to give effect to this article.
4. To the extent necessary, the **Employee** assigns to the **Company** the copyright in any work created by them, alone or with others, in the course and scope of their employment, and undertakes not to exercise any residual rights in such work.
`], ["Propriété intellectuelle", `
1. Toute création, invention ou réalisation du **Salarié** dans le cadre de son activité professionnelle appartient à la **Société**, sauf stipulation contraire.
2. Ces découvertes, inventions, améliorations, dessins et marques sont réputés avoir été conçus par le **Salarié** dans le cadre de son emploi, sauf preuve contraire apportée par le **Salarié** à la satisfaction raisonnable de la Direction Générale. La **Société** peut, à ses frais, en demander l'enregistrement en République du Cameroun ou dans tout autre pays.
3. Le **Salarié** signe, à première demande, toutes cessions et tous documents nécessaires à l'application du présent article.
4. Dans la mesure nécessaire, le **Salarié** cède à la **Société** les droits d'auteur sur toute œuvre qu'il crée, seul ou avec d'autres, dans le cadre de son emploi, et s'engage à n'exercer aucun droit résiduel sur ces œuvres.
`]),

  clause("personal_data", { statutory: false }, ["Personal Data", `
The **Company** processes the **Employee**'s personal data solely for the administration of this contract, payroll and the reporting obligations imposed on it. The data is kept for the period required by law and disclosed only to the bodies entitled to receive it.

The **Employee** may ask the human resources department for access to that data and for its correction.
`], ["Données personnelles", `
La **Société** traite les données personnelles du **Salarié** aux seules fins de la gestion du présent contrat, de la paie et des obligations déclaratives qui lui incombent. Ces données sont conservées pendant la durée légale et communiquées aux seuls organismes habilités.

Le **Salarié** peut en demander l'accès et la rectification auprès de la direction des ressources humaines.
`]),

  clause("illness", { statutory: true }, ["Illness, Accident and Provident Fund", `
In the event of illness or accident, the **Employee** must notify the **Company** as soon as possible, and in any case within forty-eight hours, and provide the necessary supporting documents. They benefit from the provisions of the legislation and of {collective_agreement} on the maintenance of salary and social protection.

The contract is suspended in the cases provided for by the Labour Code. Suspension does not end the contract.
`], ["Maladie, accident et prévoyance", `
En cas de maladie ou d'accident, le **Salarié** en informe la **Société** dans les meilleurs délais, et en tout état de cause dans les quarante-huit heures, et fournit les justificatifs nécessaires. Il bénéficie des dispositions de la législation et de {collective_agreement} relatives au maintien du salaire et à la protection sociale.

Le contrat est suspendu dans les cas prévus par le Code du travail. La suspension ne met pas fin au contrat.
`]),

  clause("notice", { statutory: true, term: "indefinite" }, ["Notice Period", `
Outside the probationary period, either party may end this contract by giving written notice of {notice}. The notice may not be shorter than the period set, for the **Employee**'s category and length of service, by the regulations and {collective_agreement}.

A party that does not observe the notice shall pay the other compensation in lieu, equal to the remuneration for the period of notice not observed.
`], ["Préavis", `
Hors période d'essai, chaque partie peut rompre le présent contrat moyennant un préavis écrit de {notice}. Ce préavis ne peut être inférieur à celui fixé, pour la catégorie et l'ancienneté du **Salarié**, par la réglementation et par {collective_agreement}.

La partie qui n'observe pas le préavis verse à l'autre une indemnité compensatrice égale à la rémunération correspondant à la durée du préavis non observé.
`]),

  clause("early_end", { statutory: true, term: "fixed" }, ["Early Termination of the Fixed Term", `
Before its end date, this contract may be ended only by written agreement of the parties, for serious misconduct, or in a case of force majeure, on the conditions set by the Labour Code. A party that ends it otherwise owes the other the compensation provided for by law.
`], ["Rupture anticipée", `
Avant son terme, le présent contrat ne peut être rompu que d'un commun accord constaté par écrit, en cas de faute lourde ou en cas de force majeure, dans les conditions fixées par le Code du travail. La partie qui le rompt dans d'autres conditions doit à l'autre les dommages-intérêts prévus par la loi.
`]),

  clause("termination", { statutory: true }, ["Termination of the Contract", `
1. The contract may be terminated on the conditions provided by the legislation in force (resignation, dismissal, mutual termination). Any termination must be notified in writing and comply with the notice periods provided by law.
2. On termination, the **Company** draws up the final settlement, comprising the salary due, compensation in lieu of accrued paid leave and, where applicable, severance pay, and issues the **Employee** with a certificate of employment.
3. On termination of the employment for any reason, the **Employee** shall hand over to the **Company** all of its property in their possession or under their control, including books, documents, computer media and any copy of them in any form, keys, security cards and any other property of any nature.
`], ["Rupture du contrat", `
1. Le contrat peut être rompu dans les conditions prévues par la législation en vigueur (démission, licenciement, rupture d'un commun accord). Toute rupture est notifiée par écrit et respecte les délais de préavis prévus par la loi.
2. À la rupture, la **Société** établit le solde de tout compte, comprenant le salaire dû, l'indemnité compensatrice de congés payés et, le cas échéant, l'indemnité de licenciement, et délivre au **Salarié** un certificat de travail.
3. À la cessation de son emploi, pour quelque cause que ce soit, le **Salarié** restitue à la **Société** tous les biens de celle-ci en sa possession ou sous son contrôle, notamment livres, documents, supports informatiques et toute copie de ceux-ci sous quelque forme que ce soit, clés, badges et tout autre bien de quelque nature que ce soit.
`]),

  clause("applicable_law", { statutory: true }, ["Collective Agreement and Applicable Law", `
This contract is subject to {collective_agreement} and to the laws of the Republic of Cameroon, in particular Law No. 92/007 of 14 August 1992 instituting the Labour Code and its implementing instruments.
`], ["Convention collective et droit applicable", `
Le présent contrat est soumis à {collective_agreement} et au droit de la République du Cameroun, notamment à la loi n° 92/007 du 14 août 1992 portant Code du travail et à ses textes d'application.
`]),

  clause("disputes", { statutory: true }, ["Settlement of Disputes", `
Any dispute arising from the performance or termination of this contract shall first be referred to the labour inspector of the district for an attempt at conciliation. Failing conciliation, the dispute shall be brought before the competent court.
`], ["Règlement des différends", `
Tout différend né de l'exécution ou de la rupture du présent contrat est d'abord soumis à l'inspecteur du travail du ressort aux fins de tentative de conciliation. À défaut de conciliation, le litige est porté devant la juridiction compétente.
`]),

  clause("miscellaneous", { statutory: true }, ["Miscellaneous", `
1. This contract sets out the entire agreement between the parties and replaces any earlier undertaking on the same subject.
2. Any amendment to this contract must be recorded in writing and signed by both parties.
3. If any clause of this contract is declared void, the other clauses remain valid.
`], ["Dispositions diverses", `
1. Le présent contrat exprime l'intégralité de l'accord des parties et remplace tout engagement antérieur ayant le même objet.
2. Toute modification du présent contrat fait l'objet d'un avenant écrit signé des deux parties.
3. La nullité éventuelle de l'une des clauses du présent contrat n'affecte pas la validité des autres.
`]),
];

const ACCEPTANCE = {
  en: "I, the undersigned {employee_name}, after having read and understood the entire content of this contract, hereby accept employment with the **Company**, subject to all the terms set out above.",
  fr: "Je soussigné(e) {employee_name}, après avoir lu et compris l'intégralité du présent contrat, déclare accepter l'emploi proposé par la **Société** aux conditions ci-dessus.",
};

module.exports = { CLAUSES, ACCEPTANCE };
