"use strict";

/**
 * The internship agreement (convention de stage), as seeded for every tenant.
 *
 * Written in the same voice as the employment contract so the two read as one
 * family: the **Company** and the **Intern**, third person, numbered points
 * where a clause lists obligations.
 *
 * An internship is not an employment contract, and the wording says so
 * plainly: what the Intern receives is a stipend, not a salary, and the
 * agreement creates no employment relationship. The school is a party only
 * when one is named; the tri-partite convention a school sends with its own
 * student is that school's document, uploaded as the signed scan.
 */
const { clause } = require("./clause");

const CLAUSES = [
  clause("purpose", { statutory: true }, ["Purpose of the Agreement", `
This agreement organises the internship of the **Intern** within the **Company**, as part of their training at {school_name}.

The internship is a period of practical training. It does not create an employment relationship between the **Company** and the **Intern**, who keeps the status of a student or trainee throughout.
`], ["Objet de la convention", `
La présente convention organise le stage du **Stagiaire** au sein de la **Société**, dans le cadre de sa formation à {school_name}.

Le stage est une période de formation pratique. Il ne crée pas de relation de travail entre la **Société** et le **Stagiaire**, qui conserve pendant toute sa durée le statut d'élève ou de stagiaire.
`]),

  clause("duration", { statutory: true }, ["Duration", `
The internship runs from **{effective_on}** to **{end_on}**. It may be extended only by a written amendment signed by both parties.
`], ["Durée", `
Le stage se déroule du **{effective_on}** au **{end_on}**. Il ne peut être prolongé que par un avenant écrit signé des deux parties.
`]),

  clause("objectives", { statutory: true }, ["Objectives and Supervision", `
The **Intern** is placed in the position of **{job_title}**. The internship pursues the following objectives:

{objectives}

The **Intern** is supervised within the **Company** by {supervisor}, who organises their activities, follows their progress and assesses them at the end of the internship.
`], ["Objectifs et encadrement", `
Le **Stagiaire** est affecté au poste de **{job_title}**. Le stage poursuit les objectifs suivants :

{objectives}

Le **Stagiaire** est encadré au sein de la **Société** par {supervisor}, qui organise ses activités, suit sa progression et l'évalue à l'issue du stage.
`]),

  clause("place_hours", { statutory: true }, ["Place and Hours", `
The internship takes place at **{place_of_work}**. The **Intern** observes the working hours of the department they are placed in, within a limit of {weekly_hours} hours per week, and the **Company**'s internal regulations and its health and safety rules.
`], ["Lieu et horaires", `
Le stage se déroule à **{place_of_work}**. Le **Stagiaire** respecte l'horaire du service auquel il est affecté, dans la limite de {weekly_hours} heures par semaine, ainsi que le règlement intérieur de la **Société** et ses règles d'hygiène et de sécurité.
`]),

  clause("stipend", { statutory: false, requires: ["gross_salary"] }, ["Internship Stipend", `
The **Company** pays the **Intern** a monthly stipend of **{gross_salary}** ({gross_salary_words}), paid at the end of each month. The stipend is not a salary.

Travel the **Company** asks the **Intern** to make is reimbursed on the same terms as for its staff.
`], ["Gratification", `
La **Société** verse au **Stagiaire** une gratification mensuelle de **{gross_salary}** ({gross_salary_words}), payable à la fin de chaque mois. Cette gratification n'a pas le caractère d'un salaire.

Les déplacements que la **Société** demande au **Stagiaire** d'effectuer sont remboursés dans les mêmes conditions que pour son personnel.
`]),

  clause("obligations", { statutory: false }, ["Obligations of the Intern", `
The **Intern** undertakes to:

- Carry out the activities entrusted to them with diligence and in good faith,
- Follow the instructions of their supervisor and respect the **Company**'s internal regulations,
- Take care of the equipment and documents placed at their disposal and return them at the end of the internship,
- Inform the **Company** without delay of any absence and of its reason.
`], ["Obligations du stagiaire", `
Le **Stagiaire** s'engage à :

- Exécuter avec diligence et loyauté les activités qui lui sont confiées,
- Suivre les instructions de son maître de stage et respecter le règlement intérieur de la **Société**,
- Prendre soin du matériel et des documents mis à sa disposition et les restituer à la fin du stage,
- Informer sans délai la **Société** de toute absence et de son motif.
`]),

  clause("confidentiality", { statutory: false }, ["Confidentiality", `
The **Intern** keeps confidential all information they learn in the course of the internship, including rates, margins, client files and customs declarations. They may use it in an internship report only with the prior written agreement of the **Company**. This obligation continues after the internship ends.
`], ["Confidentialité", `
Le **Stagiaire** garde confidentielles toutes les informations dont il a connaissance pendant le stage, notamment les tarifs, les marges, les dossiers clients et les déclarations en douane. Il ne peut les utiliser dans un rapport de stage qu'avec l'accord préalable et écrit de la **Société**. Cette obligation demeure après la fin du stage.
`]),

  clause("intellectual_property", { statutory: false }, ["Intellectual Property", `
Any work, document or development produced by the **Intern** for the **Company** in the course of the internship belongs to the **Company**, which may use it freely. The **Intern** may mention it in their training, subject to the article headed Confidentiality.
`], ["Propriété intellectuelle", `
Tout travail, document ou développement réalisé par le **Stagiaire** pour la **Société** au cours du stage appartient à la **Société**, qui peut l'utiliser librement. Le **Stagiaire** peut en faire état dans le cadre de sa formation, sous réserve de l'article intitulé Confidentialité.
`]),

  clause("insurance", { statutory: true }, ["Insurance and Accidents", `
The **Intern** is covered against accidents occurring during the internship or on the way to it, either by their school's cover or by the **Company**'s, as the regulations require. Any accident is reported to the **Company** within forty-eight hours and declared within the time limits set by the regulations.
`], ["Assurance et accidents", `
Le **Stagiaire** est couvert contre les accidents survenus pendant le stage ou sur le trajet, soit par l'assurance de son établissement, soit par celle de la **Société**, conformément à la réglementation. Tout accident est signalé à la **Société** dans les quarante-huit heures et déclaré dans les délais réglementaires.
`]),

  clause("early_end", { statutory: true }, ["Early Termination", `
Either party may end the internship before its term by written notice, giving its reasons, in particular for serious breach of this agreement, prolonged absence or the end of the **Intern**'s enrolment. The **Company** informs the school of it where one is named.
`], ["Rupture anticipée", `
Chaque partie peut mettre fin au stage avant son terme par notification écrite et motivée, notamment en cas de manquement grave à la présente convention, d'absence prolongée ou de fin de l'inscription du **Stagiaire**. La **Société** en informe l'établissement lorsqu'il est désigné.
`]),

  clause("certificate", { statutory: true }, ["Internship Certificate", `
At the end of the internship, the **Company** issues the **Intern** with an internship certificate stating its dates and the activities carried out, and sends the school any assessment it requests.
`], ["Attestation de stage", `
À l'issue du stage, la **Société** délivre au **Stagiaire** une attestation de stage mentionnant ses dates et les activités exercées, et transmet à l'établissement toute évaluation qu'il demande.
`]),

  clause("personal_data", { statutory: false }, ["Personal Data", `
The **Company** processes the **Intern**'s personal data solely for the administration of this agreement and keeps it for the period required by law. The **Intern** may ask the human resources department for access to it and for its correction.
`], ["Données personnelles", `
La **Société** traite les données personnelles du **Stagiaire** aux seules fins de la gestion de la présente convention et les conserve pendant la durée légale. Le **Stagiaire** peut en demander l'accès et la rectification auprès de la direction des ressources humaines.
`]),

  clause("applicable_law", { statutory: true }, ["Applicable Law and Disputes", `
This agreement is governed by the laws of the Republic of Cameroon. The parties shall seek an amicable settlement of any dispute arising from it, failing which it shall be brought before the competent court.
`], ["Droit applicable et différends", `
La présente convention est régie par le droit de la République du Cameroun. Les parties recherchent un règlement amiable de tout différend né de son exécution, à défaut duquel il est porté devant la juridiction compétente.
`]),
];

const ACCEPTANCE = {
  en: "I, the undersigned {employee_name}, having read this agreement, accept the internship on the terms set out above.",
  fr: "Je soussigné(e) {employee_name}, après avoir pris connaissance de la présente convention, accepte le stage aux conditions ci-dessus.",
};

module.exports = { CLAUSES, ACCEPTANCE };
