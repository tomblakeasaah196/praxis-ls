/**
 * The bell and the Notifications page, in French. The server puts an alert together in English, with the record,
 * the person and the amount already in it, so each line here is one it really sends.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import i18n, { tr } from "./i18n";
import { alertOf, alertWords } from "./server-words";

vi.mock("./i18n-dict", async (original) => (await import("@/test/lean-dictionary")).lean(await original()));

/** An amount as the server sends it, kept on one line (src/shared/text/figures.js). */
const sent = (text: string) => text.replace(/(?<=\d) (?=[A-Z]{3}\b)/g, "\u00a0");

/** What a reader sees, with ordinary spaces where French writes narrow ones. */
const seen = (title: string, body?: string | null, event?: string) => {
  const said = alertWords(sent(title), body && sent(body), event);
  return [said.title, said.body].map((t) => t?.replace(/[\u00a0\u202f]/g, " "));
};

type Line = [title: string, body: string, title_fr: string, body_fr: string];

const APPROVALS: Line[] = [
  ["Approval needed", "Invoice FA-2026-0012, Acme Logistics is awaiting your approval: 1,250,000 XAF.", "Approbation requise", "À approuver : facture FA-2026-0012, Acme Logistics. Montant : 1 250 000 XAF."],
  ["Approval needed", "Purchase order for Example Supplies is awaiting your approval.", "Approbation requise", "À approuver : bon de commande pour Example Supplies."],
  ["Approval needed", "Purchase request by Ada Ngono, paper for the office is awaiting your approval.", "Approbation requise", "À approuver : demande d'achat par Ada Ngono, paper for the office."],
  ["Approval needed", "Delivery note for SLS-2027-0012, 2 containers is awaiting your approval.", "Approbation requise", "À approuver : bon de livraison pour SLS-2027-0012, 2 conteneurs."],
  ["Approval needed", "Transit order for SLS-2027-0012, Acme is awaiting your approval.", "Approbation requise", "À approuver : ordre de transit pour SLS-2027-0012, Acme."],
  // What is being decided, then the record: said once when they are the same thing.
  ["Approval needed", "Restore request: Soft delete 12 is awaiting your approval.", "Approbation requise", "À approuver : demande de restauration (élément supprimé 12)."],
  ["Approval needed", "Costing approval: Costing SLS-CST-0001, Acme is awaiting your approval.", "Approbation requise", "À approuver : chiffrage SLS-CST-0001, Acme."],
  ["Approval needed", "Payment request, step 1: check: Cash request CSH-2027-0001, Acme is awaiting your approval.", "Approbation requise", "À approuver : demande de décaissement à vérifier (demande de décaissement CSH-2027-0001, Acme)."],
  ["Approval needed", "Payment request, step 2: approval: Cash request CSH-2027-0001, Acme is awaiting your approval.", "Approbation requise", "À approuver : demande de décaissement CSH-2027-0001, Acme."],
  // Sent before the two steps were named, and still in somebody's bell.
  ["Approval needed", "Cash request validation: Cash request CSH-2026-0001, Acme is awaiting your approval.", "Approbation requise", "À approuver : demande de décaissement à valider (demande de décaissement CSH-2026-0001, Acme)."],
  // Numbered at its approval: until then it goes by who it is for (D1, 31/12/2026).
  ["Approval needed", "Costing approval: Draft costing for Acme, SLS-2027-0012 is awaiting your approval: 1,250,000 XAF.", "Approbation requise", "À approuver : chiffrage en brouillon pour Acme, SLS-2027-0012. Montant : 1 250 000 XAF."],
  ["Not approved", "Your draft costing for Acme was rejected. Reason: the haulage is wrong. Correct it and submit it again.", "Non approuvé", "Votre demande est rejetée : chiffrage en brouillon pour Acme. Motif : the haulage is wrong. Corrigez-la, puis soumettez-la de nouveau."],
  ["Approval still waiting", "Purchase order 1a2b3c4d is still awaiting your approval: 250,000 XAF.", "Approbation toujours en attente", "Toujours à approuver : bon de commande 1a2b3c4d. Montant : 250 000 XAF."],
  ["Approval step done", "Your costing SLS-CST-0001 passed a step and is now with the CEO / Executive.", "Étape d'approbation validée", "Une étape de votre demande est validée : chiffrage SLS-CST-0001. Prochain approbateur : DG / Direction générale."],
  ["Approval step done", "Your costing SLS-CST-0001 passed a step and is now with Paul Ndongo.", "Étape d'approbation validée", "Une étape de votre demande est validée : chiffrage SLS-CST-0001. Prochain approbateur : Paul Ndongo."],
  // A leave request goes by its person, the kind of leave and its state.
  ["Approval still waiting", "Leave request Estelle Manga, Annual leave, requested is still awaiting your approval.", "Approbation toujours en attente", "Toujours à approuver : demande de congé d'Estelle Manga, congé annuel."],
  ["Approval needed", "Leave request Nadège Tchouameni, Leave, requested is awaiting your approval.", "Approbation requise", "À approuver : demande de congé de Nadège Tchouameni."],
  ["Payroll posted", "Payroll posted: 2026-10.", "Paie comptabilisée", "Paie comptabilisée : octobre 2026."],
  ["Approval needed", "Payroll run 2026-10 is awaiting your approval: 5,261,604 XAF.", "Approbation requise", "À approuver : paie d'octobre 2026. Montant : 5 261 604 XAF."],
  ["Approval needed", "Leave request Estelle Manga, requested is awaiting your approval.", "Approbation requise", "À approuver : demande de congé d'Estelle Manga."],
  // A role the company named itself stays as it named it, even when the app has the word.
  ["Approval step done", "Your costing SLS-CST-0001 passed a step and is now with the Driver.", "Étape d'approbation validée", "Une étape de votre demande est validée : chiffrage SLS-CST-0001. Prochain approbateur : Driver."],
  ["Approved", "Your quotation SLS-QT-0001 was approved.", "Approuvé", "Votre demande est approuvée : devis SLS-QT-0001."],
  // Read with the number the paper has by now, and as what it is when it is gone (plain-line.js).
  ["Approval needed", "Payment request CSH-2027-0001, Acme is awaiting your approval: 250,000 XAF.", "Approbation requise", "À approuver : demande de décaissement CSH-2027-0001, Acme. Montant : 250 000 XAF."],
  ["Approved", "Your payment request CSH-2027-0001 was approved.", "Approuvé", "Votre demande est approuvée : demande de décaissement CSH-2027-0001."],
  ["Approved", "Your request was approved.", "Approuvé", "Votre demande est approuvée."],
  // The reason is somebody's own words, whatever language they are in and however many sentences they make.
  ["Not approved", "Your cash request SLS-CR-0001 was rejected. Reason: the amount is wrong. Ask Paul.", "Non approuvé", "Votre demande est rejetée : demande de décaissement SLS-CR-0001. Motif : the amount is wrong. Ask Paul."],
  ["Approval overdue", "Quotation SLS-QT-0001, Acme has waited over two days for the Management.", "Approbation en retard", "En attente depuis plus de deux jours : devis SLS-QT-0001, Acme. Approbateur : Comité de direction."],
  ["Approvals overdue", "3 approvals have waited over two days.", "Approbations en retard", "3 approbations attendent depuis plus de deux jours."],
];

/** A change to a client, a supplier, an entity or a treasury account (change-request.service.js, describe). */
const CHANGES: Line[] = [
  ["Approval needed", "Change Client · Société des Brasseries du Littoral · Credit limit: 50,000,000 to 75,000,000 is awaiting your approval.", "Approbation requise", "À approuver : modification du client Société des Brasseries du Littoral, plafond de crédit : 75 000 000 XAF (avant : 50 000 000 XAF)."],
  ["Approval needed", "Change Supplier · Total Energies · Bank account change: BICEC ending 1234 is awaiting your approval.", "Approbation requise", "À approuver : modification du fournisseur Total Energies, modification d'un compte bancaire : BICEC, se terminant par 1234."],
  ["Approval needed", "Change Treasury Account · UBA 1 · Bank Name: BICEC to UBA; Account Number: ending 1234 to ending 5678 is awaiting your approval.", "Approbation requise", "À approuver : modification du compte de trésorerie UBA 1, nom de la banque : UBA (avant : BICEC) ; numéro de compte : se terminant par 5678 (avant : se terminant par 1234)."],
  // A name is as it was typed, even one that starts like an English sentence.
  ["Approval needed", "Change Client · Acme · Legal name: The Cargo Company to Acme SA is awaiting your approval.", "Approbation requise", "À approuver : modification du client Acme, raison sociale : Acme SA (avant : The Cargo Company)."],
  ["Approval needed", "Change Client · Acme · NIU: None to P0123456 is awaiting your approval.", "Approbation requise", "À approuver : modification du client Acme, NIU : P0123456 (avant : aucun)."],
];

/** The title again, then the record (notify-events.js, composeBody). */
const CATALOGUE: Line[] = [
  ["Invoice posted", "Invoice posted: FA-2026-0012, Acme (1,250,000 XAF).", "Facture comptabilisée", "Facture comptabilisée : FA-2026-0012, Acme (1 250 000 XAF)."],
  ["Quotation accepted", "Quotation accepted: SLS-QT-0001, Acme. From Paul Ndongo (paul@acme.cm).", "Devis accepté", "Devis accepté : SLS-QT-0001, Acme. De Paul Ndongo (paul@acme.cm)."],
  ["New enquiry", "New enquiry: Contact enquiry 87817c1a.", "Nouvelle demande de contact", "Nouvelle demande de contact : demande de contact 87817c1a."],
  ["New enquiry", "New enquiry: Paul Ndongo, I need a price for a container. Call me.", "Nouvelle demande de contact", "Nouvelle demande de contact : Paul Ndongo, I need a price for a container. Call me."],
  ["Contract: Estelle Manga", "SLS-CTR-2027-0001, issued.", "Contrat : Estelle Manga", "SLS-CTR-2027-0001, émis."],
  // The kind of leave as the Leave screens say it, and one the company added as it named it.
  ["Leave request: Estelle Manga", "Annual leave, approved.", "Demande de congé : Estelle Manga", "Congé annuel, approuvé."],
  ["Leave request: Estelle Manga", "Hajj pilgrimage, approved.", "Demande de congé : Estelle Manga", "Hajj pilgrimage, approuvé."],
  // Sunday is a colleague here.
  ["Sunday answered a query", "Hired in Douala", "Sunday a répondu à une demande d'explication", "Hired in Douala"],
  ["New application", "Estelle Manga applied for Magasinier.", "Nouvelle candidature", "Estelle Manga postule comme Magasinier."],
  ["New application", "Estelle Manga applied for Driver.", "Nouvelle candidature", "Estelle Manga postule comme Driver."],
  ["Acme: complete before the first invoice", "Still required: Legal Name, Tax Residency. Operations file SLS-2027-0012 is open.", "Acme : à compléter avant la première facture", "Il manque encore : Raison sociale, Résidence fiscale. Le dossier d'opérations SLS-2027-0012 est ouvert."],
];

/** A day is written as French writes it; the event and its place are as they were typed. */
const DAYS: Line[] = [
  ["You're invited", "“Weekly operations meeting” takes place on Tue 1 Dec, 14:00, Douala office, meeting room.", "Vous avez une invitation", "« Weekly operations meeting » aura lieu le mar. 1er déc., 14:00, Douala office, meeting room."],
  ["You're invited", "“Budget 2027” takes place on Mon 4 Jan, 09:30.", "Vous avez une invitation", "« Budget 2027 » aura lieu le lun. 4 janv., 09:30."],
  ["You're invited", "You're invited to “Weekly operations meeting”.", "Vous avez une invitation", "Invitation : « Weekly operations meeting »."],
];

/** Several parts on one line: ours are said in French, a name or what the client typed is left alone. */
const CLIENTS: Line[] = [
  ["Acme sent a document", "An answer to a request · From Paul Ndongo (paul@acme.cm)", "Acme a envoyé un document", "Une réponse à une demande · De Paul Ndongo (paul@acme.cm)"],
  ["Acme reported a payment", "1,250,000 XAF · From Paul Ndongo", "Acme a déclaré un paiement", "1 250 000 XAF · De Paul Ndongo"],
  ["A client asked for a quote", "SLS-RQ-0012 · from the client portal", "Un client a demandé un devis", "SLS-RQ-0012 · depuis le portail client"],
];

/** A paper that expires: the type is one Praxis ships or one the company named, and whose it is stays as it is. */
const PAPERS: Line[] = [
  ["Document expiring", "Driving licence 1234 · Paul Ndongo expires in 30 days, on 24/01/2027.", "Un document expire bientôt", "Permis de conduire 1234 · Paul Ndongo expire dans 30 jours, le 24/01/2027."],
  ["Document expiring", "Forklift pass · Paul Ndongo expires tomorrow, 25/12/2026.", "Un document expire bientôt", "Forklift pass · Paul Ndongo expire demain, le 25/12/2026."],
  ["Document expires today", "Insurance Certificate · Transit Express expires today, 24/12/2026.", "Un document expire aujourd'hui", "Certificat d'assurance · Transit Express expire aujourd'hui, le 24/12/2026."],
  ["Document expired", "Driving licence 1234 · Paul Ndongo expired on 23/12/2026.", "Document expiré", "Permis de conduire 1234 · Paul Ndongo a expiré le 23/12/2026."],
  // A file of the library has the title somebody gave it.
  ["Document expired", "Insurance expired on 23/12/2026.", "Document expiré", "Insurance a expiré le 23/12/2026."],
  ["Document received", "Paul Ndongo sent Driving licence. It is waiting for your check.", "Document reçu", "Paul Ndongo a envoyé un document : Permis de conduire. Il attend votre vérification."],
  ["Document sent back", "HR sent back your Forklift pass: The stamp is missing", "Document renvoyé", "Les RH ont renvoyé votre document (Forklift pass) : The stamp is missing"],
];

const REMINDERS: Line[] = [
  ["Coming up", "“Weekly ops meeting” starts Thu 24 Dec, 14:00 · Warehouse.", "À venir", "« Weekly ops meeting » commence le jeu. 24 déc., 14:00 · Warehouse."],
  ["Coming up", "“Stock count” is on Thu 24 Dec.", "À venir", "« Stock count » a lieu le jeu. 24 déc."],
  ["Task reminder", "“Call the port” is due Thu 24 Dec, 14:00.", "Rappel de tâche", "« Call the port » est attendue le jeu. 24 déc., 14:00."],
  ["An interview was cancelled", "“Interview: Paul Ndongo”, Tue 5 Jan, 09:00. It is no longer in your calendar.", "Un entretien a été annulé", "« Entretien : Paul Ndongo », mar. 5 janv., 09:00. Il n'est plus dans votre calendrier."],
  ["Kribi Foods has not answered for 48 hours", "Your email «Offer 1» has no answer yet. Open it to send a follow-up.", "Kribi Foods n'a pas répondu depuis 48 heures", "Votre e-mail « Offer 1 » est toujours sans réponse. Ouvrez-le pour envoyer une relance."],
  ["3 client conversations are waiting", "2 emails of yours have no answer. 1 client email waits for your answer. Clients: Acme, Kribi Foods.", "3 conversations avec des clients attendent une réponse", "2 de vos e-mails sont sans réponse. 1 e-mail de client attend votre réponse. Clients : Acme, Kribi Foods."],
  ["Ets. Kamga & Fils has not answered for 48 hours", "Your email «Offer 1» has no answer yet. Open it to send a follow-up.", "Ets. Kamga & Fils n'a pas répondu depuis 48 heures", "Votre e-mail « Offer 1 » est toujours sans réponse. Ouvrez-le pour envoyer une relance."],
  ["Costing to price: SQ-2026-0012 · Acme", "Needed by 24/12/2026 17:00\nNote: Please try again", "Chiffrage à établir : SQ-2026-0012 · Acme", "Attendu pour le 24/12/2026 17:00\nNote : Please try again"],
  // A note takes as many lines as somebody typed, up to the line the server ends with.
  ["Costing to price: SQ-2026-0012 · Acme", "Needed by 24/12/2026 17:00\nNote: 2 x 40' HC\nDouala to Ndjamena. By road.", "Chiffrage à établir : SQ-2026-0012 · Acme", "Attendu pour le 24/12/2026 17:00\nNote : 2 x 40' HC\nDouala to Ndjamena. By road."],
  ["Costing ready: SQ-2026-0012 · Acme", "Was needed by 24/12/2026 17:00\nNote: Voir Paul avant\nCreate the quotation from the request.", "Chiffrage prêt : SQ-2026-0012 · Acme", "Était attendu pour le 24/12/2026 17:00\nNote : Voir Paul avant\nCréez le devis à partir de la demande."],
  ["Costing ready: SQ-2026-0012 · Acme", "Was needed by 24/12/2026 17:00\nNote: Voir Paul avant\nThe costing changed and was approved again. Check the quotation made from it.", "Chiffrage prêt : SQ-2026-0012 · Acme", "Était attendu pour le 24/12/2026 17:00\nNote : Voir Paul avant\nLe chiffrage a changé et a de nouveau été approuvé. Vérifiez le devis établi à partir de celui-ci."],
  ["Still no reply", "No reply yet on «Offer 1». Note: Call Paul. He is back on Monday", "Toujours sans réponse", "« Offer 1 » est toujours sans réponse. Note : Call Paul. He is back on Monday."],
];

const LATE: Line[] = [
  ["Vessel arrived is late on file SM-1", "It was due on 22 December. In charge: Paul Ndi.", "Jalon en retard : Vessel arrived, dossier SM-1", "Il était prévu le 22 décembre. Responsable du dossier : Paul Ndi."],
  ["File SM-1 will miss the promised date", "It was promised for 28 December and is now expected on 4 January 2027. Nobody is in charge of the file.", "Le dossier SM-1 ne tiendra pas la date promise", "Il était promis pour le 28 décembre et est maintenant attendu le 4 janvier 2027. Personne n'est responsable du dossier."],
  ["1 file will miss the promised date, and 3 milestones are late", "File SM-1, Acme was promised for 28 December. Vessel arrived is late on file SM-2, Acme, due on 22 December. And 2 more.", "1 dossier ne tiendra pas la date promise, et 3 jalons sont en retard", "Le dossier SM-1, Acme était promis pour le 28 décembre. Jalon en retard : Vessel arrived, dossier SM-2, Acme, prévu le 22 décembre. Et 2 de plus."],
  // A milestone goes by the name the server gave it, in the reader's language, and each piece of news is a sentence of its own.
  ["2 milestones are late", "Bon à enlever délivré is late on file SLS-IMP-2026-0007, Acme, due on 22 December. Navire arrivé (ATA) is late on file SLS-IMP-2026-0008, Ets. Kamga & Fils, due on 23 December.", "2 jalons sont en retard", "Jalon en retard : Bon à enlever délivré, dossier SLS-IMP-2026-0007, Acme, prévu le 22 décembre. Jalon en retard : Navire arrivé (ATA), dossier SLS-IMP-2026-0008, Ets. Kamga & Fils, prévu le 23 décembre."],
  ["2 milestones are late", "Vessel arrived is late on file SM-1, Acme. Cargo discharged is late on file SM-2, SOCATUR.", "2 jalons sont en retard", "Jalon en retard : Vessel arrived, dossier SM-1, Acme. Jalon en retard : Cargo discharged, dossier SM-2, SOCATUR."],
  // A day with its year ends a sentence too.
  ["File SM-1 will miss the promised date", "It was promised for 28 December and is now expected on 4 January 2027. In charge: Paul Ndi.", "Le dossier SM-1 ne tiendra pas la date promise", "Il était promis pour le 28 décembre et est maintenant attendu le 4 janvier 2027. Responsable du dossier : Paul Ndi."],
  ["The promised date moved on file SM-1", "It was 28 December and is now 5 January 2027. In charge: Ama Koffi.", "La date promise a changé sur le dossier SM-1", "Elle passe du 28 décembre au 5 janvier 2027. Responsable du dossier : Ama Koffi."],
  // The name of a field can hold a bracket of its own.
  ["File to complete: IMP-2026-0007, Sahel Traders", "Opened from a won request. Still to fill in: Master Air Waybill (MAWB), Heaviest Piece (kg), Volume (CBM).", "Dossier à compléter : IMP-2026-0007, Sahel Traders", "Ouvert à partir d'une demande gagnée. Reste à renseigner : LTA mère (MAWB), Colis le plus lourd (kg), Volume (m³)."],
  // The company's own field is said as the company named it.
  ["File to complete: IMP-2026-0007, Sahel Traders", "Opened from a won request. Still to fill in: Commodity, Our own field and 2 more.", "Dossier à compléter : IMP-2026-0007, Sahel Traders", "Ouvert à partir d'une demande gagnée. Reste à renseigner : Marchandise, Our own field et 2 de plus."],
];

const SECURITY: Line[] = [
  ["Your Quick PIN was switched off after too many wrong attempts", "Your Quick PIN was entered wrongly 10 times in 7 days, so it was switched off on every device. If this wasn't you, change your password, then set a new PIN.", "Votre code PIN rapide a été désactivé après trop de tentatives incorrectes", "Votre code PIN rapide a été mal saisi 10 fois en 7 jours : il est désactivé sur tous les appareils. Si ce n'était pas vous, changez votre mot de passe, puis définissez un nouveau code PIN."],
  ["Security-critical change: Role changed", "Role changed on role f64ba62b by Paul Ndongo", "Alerte de sécurité : rôle modifié", "Rôle modifié : rôle f64ba62b, par Paul Ndongo"],
  ["Security-critical change: Mailbox handover", "Mailbox handover on email connection f64ba62b", "Alerte de sécurité : boîte aux lettres transmise", "Boîte aux lettres transmise : boîte aux lettres f64ba62b"],
  ["Your password was changed", "Your password was changed and your other 3 sessions were signed out. If this wasn't you, contact your administrator immediately.", "Votre mot de passe a été modifié", "Votre mot de passe a été modifié et vos 3 autres sessions ont été fermées. Si ce n'était pas vous, contactez immédiatement votre administrateur."],
  [
    "Paul Ndongo reported a signature they did not make",
    "Document: FA-2026-0012 (INVOICE). Signed on 24/12/2026, 10:15 from IP 10.0.0.1, device: Mozilla/5.0 (X11; Linux) like Gecko. The signature is revoked, the person is signed out everywhere and must set a new password.",
    "Paul Ndongo signale une signature qui n'est pas la sienne",
    "Document : FA-2026-0012 (INVOICE). Date de signature : 24/12/2026, 10:15, adresse IP : 10.0.0.1, appareil : Mozilla/5.0 (X11; Linux) like Gecko. La signature est révoquée, la personne est déconnectée partout et doit choisir un nouveau mot de passe.",
  ],
];

const PEOPLE: Line[] = [
  ["New leave request", "Ama Nkeng asked for 3 days of Annual leave, 08/12/2026 to 10/12/2026.", "Nouvelle demande de congé", "Ama Nkeng demande 3 jours, du 08/12/2026 au 10/12/2026 : Congé annuel."],
  ["New leave request", "Kofi asked for 1 day of Sick leave, on 08/12/2026.", "Nouvelle demande de congé", "Kofi demande 1 jour, le 08/12/2026 : Congé maladie."],
  ["New mission request", "An employee asked for 2.5 days of a mission, 08/12/2026 to 10/12/2026.", "Nouvelle demande de mission", "Un employé demande une mission de 2,5 jours, du 08/12/2026 au 10/12/2026."],
  // The note comes last, and is as it was typed however many sentences it makes.
  ["Your leave was cancelled", "Your Annual leave, 07/12/2026 to 08/12/2026, was cancelled. 2 days returned, balance 6 days. Note: Plans changed. See me on Monday", "Votre congé est annulé", "Annulé : Congé annuel, du 07/12/2026 au 08/12/2026. Rendu : 2 jours. Solde : 6 jours. Note : Plans changed. See me on Monday."],
  ["Leave ended early", "Ama Nkeng's Annual leave, 07/12/2026 to 18/12/2026, now ends on 10/12/2026. 6 days returned. Note: the client needs her", "Congé écourté", "Ama Nkeng : Congé annuel, du 07/12/2026 au 18/12/2026, se termine maintenant le 10/12/2026. 6 jours rendus. Note : the client needs her."],
  ["Self-assessment is open", "Rate yourself on your KPIs for this round. Your manager rates you afterwards.", "Votre auto-évaluation est ouverte", "Évaluez-vous sur vos indicateurs pour cette campagne. Votre responsable vous évalue ensuite."],
  ["Rate your team", "3 people in your team are waiting for your ratings for Second half 2026.", "Notez votre équipe", "3 personnes de votre équipe attendent vos notes. Campagne : Second half 2026."],
  ["Review disputed", "Serge Mbida disputed their review for 2026. They said: The on-time KPI is wrong. The port was closed.", "Un employé conteste son évaluation", "Serge Mbida conteste son évaluation. Campagne : 2026. Son commentaire : The on-time KPI is wrong. The port was closed."],
  ["Your disagreement was answered", "Your disagreement about your review for 2026 was answered. Your ratings were changed. The answer: You were right", "Votre contestation a reçu une réponse", "Votre contestation a reçu une réponse. Campagne : 2026. Vos notes ont été modifiées. La réponse : You were right."],
  ["Your shift was closed automatically", "You were still clocked in, so it was closed at 18:00, the end of your working day. Tell your manager if that is wrong.", "Votre journée est clôturée automatiquement", "Votre départ n'était pas pointé : la journée est clôturée à 18:00, la fin de vos horaires. Si l'heure est fausse, prévenez votre responsable."],
  ["A reprimand was recorded on your file", "Three days late with the customs papers.", "Ajouté à votre dossier : blâme", "Three days late with the customs papers."],
  ["A suspension for Serge Mbida needs your approval", "Left the yard open.", "Votre approbation est attendue pour Serge Mbida : suspension", "Left the yard open."],
  ["Your warning was lifted", "It ended on 24/12/2026. It stays on your file as lifted.", "Votre sanction est levée : avertissement", "Elle a pris fin le 24/12/2026. Elle reste dans votre dossier avec la mention « levée »."],
  ["Serge Mbida asked for a salary advance", "150 000 XAF over 3 months, signed. It needs your approval.", "Serge Mbida demande une avance sur salaire", "150 000 XAF sur 3 mois, demande signée. Elle attend votre approbation."],
  ["You are booked on a training session", "Fire safety, Tue 5 Jan, 09:00, Meeting room.", "Une séance de formation vous attend", "Fire safety, mar. 5 janv., 09:00, Meeting room."],
  ["An interview was cancelled", "“Interview: Estelle Manga for Magasinier”, Tue 1 Dec, 14:00. It is no longer in your calendar.", "Un entretien a été annulé", "« Entretien : Estelle Manga pour Magasinier », mar. 1er déc., 14:00. Il n'est plus dans votre calendrier."],
];

const WORK: Line[] = [
  ["Task reminder", "“Call the port. Ask for Paul” is due Tue 1 Dec, 14:00.", "Rappel de tâche", "« Call the port. Ask for Paul » est attendue le mar. 1er déc., 14:00."],
  // A task Praxis named itself has its name in both languages (own-titles.js).
  ["Task reminder", "“Price SQ-0042 for Acme” is due Tue 1 Dec, 14:00.", "Rappel de tâche", "« Chiffrer SQ-0042 pour Acme » est attendue le mar. 1er déc., 14:00."],
  ["Coming up", "“Weekly meeting” starts Mon 28 Dec, 09:00 · Douala office.", "À venir", "« Weekly meeting » commence le lun. 28 déc., 09:00 · Douala office."],
  ["Coming up", "“Stock count” is on Mon 28 Dec.", "À venir", "« Stock count » a lieu le lun. 28 déc."],
  ["Paul Ndongo registered a blockage on a task", "Blockage on \"Clear the container\": the scanner is broken (expected to clear by 28/12/2026)", "Paul Ndongo signale un blocage sur une tâche", "Blocage sur « Clear the container » : the scanner is broken (levée prévue le 28/12/2026)"],
  ["A blockage on a task was resolved", "Paul Ndongo cleared \"the scanner is broken\" after 2d 3h. The due date moved to 28/12/2026.", "Le blocage d'une tâche est levé", "Paul Ndongo a levé « the scanner is broken » après 2 j 3 h. L'échéance passe au 28/12/2026."],
  ["A task you follow moved", "Clear the container: To Do → In Progress", "Une tâche que vous suivez a changé de statut", "Clear the container : À faire → En cours"],
  ["Costing SLS-CST-0001 is waiting for your approval", "1 250 000 XAF. A cash request for this file cannot be funded until it is approved.", "Le chiffrage SLS-CST-0001 attend votre approbation", "1 250 000 XAF. Une demande de décaissement pour ce dossier ne peut pas être financée tant que le chiffrage n'est pas approuvé."],
  ["Draft costing for Acme is waiting for your approval", "1 250 000 XAF. A cash request for this file cannot be funded until it is approved.", "Le chiffrage en brouillon pour Acme attend votre approbation", "1 250 000 XAF. Une demande de décaissement pour ce dossier ne peut pas être financée tant que le chiffrage n'est pas approuvé."],
  ["File SM-1 will miss the promised date", "It was promised for 28 December and is now expected on 4 January 2027. In charge: Ama Koffi.", "Le dossier SM-1 ne tiendra pas la date promise", "Il était promis pour le 28 décembre et est maintenant attendu le 4 janvier 2027. Responsable du dossier : Ama Koffi."],
  ["Customs clearance is late on file SM-1", "It was due on 1 December. Nobody is in charge of the file.", "Jalon en retard : Customs clearance, dossier SM-1", "Il était prévu le 1er décembre. Personne n'est responsable du dossier."],
  ["File SM-1 was cancelled", "Tasks closed with it: 2. Events closed with it: 1.", "Le dossier SM-1 est annulé", "Tâches closes avec lui : 2. Événements clos avec lui : 1."],
  ["Supporting document needed: #D001", "#D001 Port handling always requires a receipt, but the cash request SLS-CR-0001 (125000) has no supporting document attached. Expected source: PAD.", "Justificatif à fournir : #D001", "#D001 Port handling exige toujours un reçu, mais aucun justificatif n'est joint : demande de décaissement SLS-CR-0001 (125000). Source attendue : PAD."],
];

const MAIL: Line[] = [
  ["Snoozed conversation is back", "«Re: BL for SM-1. Urgent» is back in your inbox. Note: ask for the original", "La conversation mise en veille est de retour", "« Re: BL for SM-1. Urgent » est de retour dans votre boîte de réception. Note : ask for the original."],
  ["You were mentioned on a mail thread", "Blake Ndi mentioned you on «Re: BL»: “hold it? The client is waiting.”", "On vous mentionne dans une conversation e-mail", "Blake Ndi vous mentionne dans « Re: BL » : « hold it? The client is waiting. »"],
  ["Conversations waiting for a reply", "info@acme.cm · Waiting for a first reply: 2 · Past the time to resolve: 1 · Assigned to you · Waiting for a first reply: 1", "Conversations en attente de réponse", "info@acme.cm · Première réponse attendue : 2 · Délai de résolution dépassé : 1 · Confiées à vous · Première réponse attendue : 1"],
  ["Call summary ready", "Your call with Nadège Fotso on 24/12/2026 at 10:15 (3 min). Review and send the summary.", "Résumé d'appel prêt", "Votre appel avec Nadège Fotso du 24/12/2026 à 10:15 (3 min). Relisez et envoyez le résumé."],
  ["Call summary sent", "Your call with Nadège Fotso on 24/12/2026 at 10:15 (3 min). The summary is in your conversation.", "Résumé d'appel envoyé", "Votre appel avec Nadège Fotso du 24/12/2026 à 10:15 (3 min). Le résumé est dans votre conversation."],
  ["Your ticket is resolved", "Open it to see the fix, and rate it. Ticket: The invoice does not print. It stays blank", "Votre ticket est résolu", "Ouvrez-le pour voir la correction et la noter. Ticket : The invoice does not print. It stays blank."],
];

/** The ones a reviewer found in English on the 25/12/2026, as the server sends them, with who sent it when the words are theirs. */
const REVIEWED: [...Line, event?: string][] = [
  ["Costing requested: SQ-2026-0012 · Acme SARL", "Needed by 24/12/2026 17:00\nNote: Use the 40HC rate", "Chiffrage demandé : SQ-2026-0012 · Acme SARL", "Attendu pour le 24/12/2026 17:00\nNote : Use the 40HC rate"],
  ["Costing to price: SQ-2026-0012 · Acme SARL", "Needed by 24/12/2026 17:00", "Chiffrage à établir : SQ-2026-0012 · Acme SARL", "Attendu pour le 24/12/2026 17:00"],
  ["Reminder: costing to price: SQ-2026-0012 · Acme SARL", "Needed by 24/12/2026 17:00", "Rappel, chiffrage à établir : SQ-2026-0012 · Acme SARL", "Attendu pour le 24/12/2026 17:00"],
  ["Costing ready: SQ-2026-0012 · Acme SARL", "Was needed by 24/12/2026 17:00\nCreate the quotation from the request.", "Chiffrage prêt : SQ-2026-0012 · Acme SARL", "Était attendu pour le 24/12/2026 17:00\nCréez le devis à partir de la demande."],
  ["Costing request withdrawn: SQ-2026-0012 · Acme SARL", "", "Demande de chiffrage retirée : SQ-2026-0012 · Acme SARL", ""],
  ["Paul Atiock mentioned you in Finance", "Can you look at this?", "Paul Atiock vous mentionne dans Finance", "Can you look at this?", "comms.mentioned"],
  ["Paul Atiock mentioned you", "Can you look at this?", "Paul Atiock vous mentionne", "Can you look at this?", "comms.mentioned"],
  ["Someone mentioned you", "Can you look at this?", "Quelqu'un vous mentionne", "Can you look at this?", "comms.mentioned"],
  ["Paul Atiock mentioned everyone in Finance", "Can you look at this?", "Paul Atiock mentionne tout le monde dans Finance", "Can you look at this?", "comms.mentioned"],
  ["Document expiring", "Bank RIB 0012 · Acme SARL expires in 29 days, on 08/12/2026.", "Un document expire bientôt", "RIB (relevé d'identité bancaire) 0012 · Acme SARL expire dans 29 jours, le 08/12/2026."],
  ["Document expiring", "Bank RIB · Acme SARL expires tomorrow, 08/12/2026.", "Un document expire bientôt", "RIB (relevé d'identité bancaire) · Acme SARL expire demain, le 08/12/2026."],
  ["Document expires today", "Passport Copy · Ama Nkeng expires today, 08/12/2026.", "Un document expire aujourd'hui", "Passport Copy · Ama Nkeng expire aujourd'hui, le 08/12/2026."],
  ["Document expired", "Bank RIB 0012 · Acme SARL expired on 08/12/2026.", "Document expiré", "RIB (relevé d'identité bancaire) 0012 · Acme SARL a expiré le 08/12/2026."],
  ["Acme SARL: request won", "The client was created as a draft. Awa Ngono was asked to complete NIU before the first invoice.", "Demande gagnée : Acme SARL", "La fiche client est créée en brouillon. À compléter par Awa Ngono avant la première facture : NIU."],
  ["Acme SARL: request won", "The client was created as a draft. Awa Ngono, Paul Atiock and 2 others were asked to complete NIU and Legal Name before the first invoice. Operations file SLS-2027-0012 is open.", "Demande gagnée : Acme SARL", "La fiche client est créée en brouillon. À compléter par Awa Ngono, Paul Atiock et 2 autres avant la première facture : NIU et Raison sociale. Le dossier d'opérations SLS-2027-0012 est ouvert."],
  ["Acme SARL: request won", "Operations file SLS-2027-0012 is open. The client was created as a draft. Nobody in Finance could be asked, so please have NIU, Tax and Legal Registrations completed before the first invoice.", "Demande gagnée : Acme SARL", "Le dossier d'opérations SLS-2027-0012 est ouvert. La fiche client est créée en brouillon. Personne aux Finances n'a pu être prévenu. À faire compléter avant la première facture : NIU, Identifiants légaux."],
  ["Acme SARL: request won", "The operations file is not open yet: Pick a corporate entity for the file. Press Open File on the request when this is settled.", "Demande gagnée : Acme SARL", "Le dossier d'opérations n'est pas encore ouvert : Pick a corporate entity for the file. Une fois ce point réglé, appuyez sur « Ouvrir le dossier » dans la demande."],
  ["Acme SARL: request won", "Create the client by hand: A client with this name already exists.", "Demande gagnée : Acme SARL", "Créez la fiche client à la main : A client with this name already exists."],
  ["Port to Port SARL: request won", "It is on operations file SLS-2027-0012, which was already open.", "Demande gagnée : Port to Port SARL", "Elle est rattachée au dossier d'opérations SLS-2027-0012, déjà ouvert."],
  ["Acme SARL has not answered for 48 hours", "Your email «Quote for Kribi. Second try» has no answer yet. Open it to send a follow-up.", "Acme SARL n'a pas répondu depuis 48 heures", "Votre e-mail « Quote for Kribi. Second try » est toujours sans réponse. Ouvrez-le pour envoyer une relance."],
  ["The client is waiting for an answer", "Nobody has answered «Quote» for 48 hours.", "Le client attend une réponse", "Personne n'a répondu à « Quote » depuis 48 heures."],
  ["Acme SARL is waiting for an answer", "Nobody has answered their email for 48 hours.", "Acme SARL attend une réponse", "Personne n'a répondu à son e-mail depuis 48 heures."],
  ["3 client conversations are waiting", "2 of your emails have no answer. 1 client email waits for your answer. Clients: Acme SARL, Port to Port and 3 more.", "3 conversations avec des clients attendent une réponse", "2 de vos e-mails sont sans réponse. 1 e-mail de client attend votre réponse. Clients: Acme SARL, Port to Port et 3 de plus."],
  ["3 client conversations are waiting", "1 of your emails has no answer. 2 client emails wait for your answer. Clients: Acme SARL.", "3 conversations avec des clients attendent une réponse", "1 de vos e-mails est sans réponse. 2 e-mails de clients attendent votre réponse. Clients : Acme SARL."],
  ["A Quick PIN was set up on your account", "A Quick PIN now signs you in on any device. If this wasn't you, turn it off in My security and change your password.", "Un code PIN rapide a été configuré sur votre compte", "Un code PIN rapide permet maintenant de vous connecter sur tout appareil. Si ce n'était pas vous, désactivez-le dans « Ma sécurité » et changez votre mot de passe."],
  ["Your Quick PIN was changed", "Your Quick PIN was changed. The old one no longer works on any device. If this wasn't you, change your password now.", "Votre code PIN rapide a été modifié", "Votre code PIN rapide a été modifié. L'ancien ne fonctionne plus sur aucun appareil. Si ce n'était pas vous, changez votre mot de passe maintenant."],
  ["Your Quick PIN was turned off", "Your Quick PIN no longer signs you in on any device. If this wasn't you, change your password.", "Votre code PIN rapide a été désactivé", "Votre code PIN rapide ne permet plus de vous connecter, sur aucun appareil. Si ce n'était pas vous, changez votre mot de passe."],
  ["Your Quick PIN was switched off after too many wrong attempts", "Someone entered a wrong Quick PIN 5 times in a row, so it was switched off on every device. If this wasn't you, change your password, then set a new PIN.", "Votre code PIN rapide a été désactivé après trop de tentatives incorrectes", "Un code PIN rapide incorrect a été saisi 5 fois de suite : votre code PIN rapide est désactivé sur tous les appareils. Si ce n'était pas vous, changez votre mot de passe, puis définissez un nouveau code PIN."],
  ["Your Quick PIN was switched off after too many wrong attempts", "Your Quick PIN was entered wrongly 15 times in 30 days, so it was switched off on every device. If this wasn't you, change your password, then set a new PIN.", "Votre code PIN rapide a été désactivé après trop de tentatives incorrectes", "Votre code PIN rapide a été mal saisi 15 fois en 30 jours : il est désactivé sur tous les appareils. Si ce n'était pas vous, changez votre mot de passe, puis définissez un nouveau code PIN."],
  ["A passkey was added to your account", "A passkey was added for \"Paul's phone\". If this wasn't you, remove it in My security and change your password.", "Une clé d'accès a été ajoutée à votre compte", "Une clé d'accès a été ajoutée pour « Paul's phone ». Si ce n'était pas vous, retirez-la dans « Ma sécurité » et changez votre mot de passe."],
  ["A passkey was removed from your account", "The passkey for \"Paul's phone\" can no longer sign you in. If this wasn't you, change your password.", "Une clé d'accès a été retirée de votre compte", "La clé d'accès de « Paul's phone » ne permet plus de vous connecter. Si ce n'était pas vous, changez votre mot de passe."],
  ["A passkey was removed from your account", "The passkey can no longer sign you in. If this wasn't you, change your password.", "Une clé d'accès a été retirée de votre compte", "Cette clé d'accès ne permet plus de vous connecter. Si ce n'était pas vous, changez votre mot de passe."],
  ["Document sent back", "HR sent back your Passport Copy: Too dark. Please try again", "Document renvoyé", "Les RH ont renvoyé votre document (Passport Copy) : Too dark. Please try again"],
  ["Document sent back", "HR sent back your document: Too dark", "Document renvoyé", "Les RH ont renvoyé votre document : Too dark"],
  ["Document received", "Ama Nkeng sent Bank RIB. It is waiting for your check.", "Document reçu", "Ama Nkeng a envoyé un document : RIB (relevé d'identité bancaire). Il attend votre vérification."],
  ["Document waiting for your check", "Ama Nkeng sent Bank RIB. Accept or reject it.", "Document à vérifier", "Ama Nkeng a envoyé un document : RIB (relevé d'identité bancaire). Acceptez-le ou rejetez-le."],
  ["Document waiting for your check", "An employee sent Bank RIB. Accept or reject it.", "Document à vérifier", "Un employé a envoyé un document : RIB (relevé d'identité bancaire). Acceptez-le ou rejetez-le."],
  ["Paul Atiock mentioned you on candidate Didier Mvogo", "Strong profile", "Paul Atiock vous mentionne sur une candidature : Didier Mvogo", "Strong profile", "candidate.mentioned"],
  ["A colleague mentioned you on candidate Didier Mvogo", "Strong profile", "Un collègue vous mentionne sur une candidature : Didier Mvogo", "Strong profile", "candidate.mentioned"],
  ["Your salary advance was approved", "250 000 XAF. It will be taken back from your pay as you agreed, from January 2027, once it has been paid to you.", "Votre avance sur salaire est approuvée", "250 000 XAF. Elle sera reprise sur votre paie comme convenu, à partir de janvier 2027, une fois qu'elle vous aura été versée."],
  ["Port to Port SARL accepted quotation QTN-0012", "Signed in the client portal. It can be turned into an invoice draft · From Paul Atiock (paul@goum.cm)", "Port to Port SARL a accepté le devis QTN-0012", "Signé dans le portail client. Il peut devenir un brouillon de facture · De Paul Atiock (paul@goum.cm)"],
  ["Port to Port SARL accepted quotation QTN-0012", "Accepted from the link we sent. It can be turned into an invoice draft · From Paul Atiock (paul@goum.cm)", "Port to Port SARL a accepté le devis QTN-0012", "Accepté depuis le lien que nous avons envoyé. Il peut devenir un brouillon de facture · De Paul Atiock (paul@goum.cm)"],
  ["Door to Door Logistics declined quotation QTN-0012", "Reason: Not now · From Paul Atiock (paul@goum.cm)", "Door to Door Logistics a refusé le devis QTN-0012", "Motif : Not now · De Paul Atiock (paul@goum.cm)"],
  ["Acme SARL declined quotation QTN-0012", "From Paul Atiock (paul@goum.cm)", "Acme SARL a refusé le devis QTN-0012", "De Paul Atiock (paul@goum.cm)"],
  ["Port to Port SARL sent a document", "A file to review · From Paul Atiock (paul@goum.cm)", "Port to Port SARL a envoyé un document", "Un fichier à vérifier · De Paul Atiock (paul@goum.cm)"],
  ["Port to Port SARL reported a payment", "1,250,000 XAF · From Paul Atiock (paul@goum.cm)", "Port to Port SARL a déclaré un paiement", "1 250 000 XAF · De Paul Atiock (paul@goum.cm)"],
  ["Pré-alerte et ordre de travail is late on file SLS-2027-0012", "It was due on 08/12/2026. In charge: Paul Atiock.", "Jalon en retard : Pré-alerte et ordre de travail, dossier SLS-2027-0012", "Il était prévu le 08/12/2026. Responsable du dossier : Paul Atiock."],
  ["File to complete: SLS-2027-0012, Acme SARL", "Opened from a won request. Still to fill in: Commodity, Final Destination.", "Dossier à compléter : SLS-2027-0012, Acme SARL", "Ouvert à partir d'une demande gagnée. Reste à renseigner : Marchandise, Destination finale."],
  ["File to complete: SLS-2027-0012, Acme SARL", "Opened from a won request. Pin on the map: Pick-up Address (Douala). Still to fill in: Commodity, Nom du gérant and 2 more.", "Dossier à compléter : SLS-2027-0012, Acme SARL", "Ouvert à partir d'une demande gagnée. À placer sur la carte : Pick-up Address (Douala). Reste à renseigner : Marchandise, Nom du gérant et 2 de plus."],
  ["Acme SARL: complete before the first invoice", "Still required: Legal Name, Tax and Legal Registrations.", "Acme SARL : à compléter avant la première facture", "Il manque encore : Raison sociale, Identifiants légaux."],
  ["Acme SARL: complete before the first invoice", "Still required: Nom du gérant, NIU. Operations file SLS-2027-0012 is open.", "Acme SARL : à compléter avant la première facture", "Il manque encore : Nom du gérant, NIU. Le dossier d'opérations SLS-2027-0012 est ouvert."],
  ["Security-critical change: Role changed", "Role changed on iam role 1a2b3c4d by Paul Atiock", "Alerte de sécurité : rôle modifié", "Rôle modifié : rôle 1a2b3c4d, par Paul Atiock"],
  ["An interview was rescheduled", "“Interview: Awa Ndiaye for Accountant” is on Tue 8 Dec, 09:00 · Douala office.", "Un entretien a été déplacé", "« Entretien : Awa Ndiaye pour Accountant » a lieu le mar. 8 déc., 09:00 · Douala office."],
  ["An interview's details changed", "“Interview: Awa Ndiaye for Accountant” is on Tue 8 Dec, 09:00.", "Les détails d'un entretien ont changé", "« Entretien : Awa Ndiaye pour Accountant » a lieu le mar. 8 déc., 09:00."],
  ["A task you follow moved", "Price SQ-2026-0012 for Acme SARL: To Do → In Progress", "Une tâche que vous suivez a changé de statut", "Chiffrer SQ-2026-0012 pour Acme SARL : À faire → En cours"],
  ["A task you follow moved", "Call the port: To Do → Done", "Une tâche que vous suivez a changé de statut", "Call the port : À faire → Terminé"],
  ["Mission request: Nadège Tchouameni", "Mission, approved.", "Demande de mission : Nadège Tchouameni", "Mission, approuvée."],
  ["Leave request: Nadège Tchouameni", "Annual leave, approved.", "Demande de congé : Nadège Tchouameni", "Congé annuel, approuvé."],
  ["Approval needed", "Leave request Nadège Tchouameni, Mission, requested is awaiting your approval.", "Approbation requise", "À approuver : demande de mission de Nadège Tchouameni."],
  ["You're invited", "“Interview: Awa Ndiaye for Accountant” takes place on Tue 8 Dec, 09:00, Douala.", "Vous avez une invitation", "« Entretien : Awa Ndiaye pour Accountant » aura lieu le mar. 8 déc., 09:00, Douala."],
  ["Supporting document needed: #D263", "#D263 Port charges always requires a receipt, but the cash request CR-1 (85,000) has no supporting document attached. Expected source: PORT_TERMINAL.", "Justificatif à fournir : #D263", "#D263 Port charges exige toujours un reçu, mais aucun justificatif n'est joint : demande de décaissement CR-1 (85 000). Source attendue : PORT_TERMINAL."],
  ["File to complete: SLS-1", "Opened from a won request. Pin on the map: Pickup Address (Douala), Port of Entry and 3 more. Still to fill in: Commodity.", "Dossier à compléter : SLS-1", "Ouvert à partir d'une demande gagnée. À placer sur la carte : Pickup Address (Douala), Port d'entrée et 3 de plus. Reste à renseigner : Marchandise."],
];

describe("an alert, in French", () => {
  beforeAll(async () => { await i18n.changeLanguage("fr"); });
  afterAll(async () => { await i18n.changeLanguage("en"); });

  it.each([...APPROVALS, ...CHANGES, ...CATALOGUE, ...DAYS, ...CLIENTS, ...PAPERS, ...REMINDERS, ...LATE, ...SECURITY, ...PEOPLE, ...WORK, ...MAIL])("%s | %s", (title, body, title_fr, body_fr) => {
    expect(seen(title, body)).toEqual([title_fr, body_fr]);
  });

  /** A message, a task's name, a colleague's comment: nobody but its writer chose those words. */
  it.each(REVIEWED)("%s | %s", (title, body, title_fr, body_fr, event) => {
    expect(seen(title, body || null, event).map((t) => t ?? "")).toEqual([title_fr, body_fr]);
  });

  it.each([
    ["Paul Ndongo", "Approved"],
    ["Paul Ndongo", "I will check the invoice before noon."],
    ["Acme · SLS-2027-0012", "Paul Ndongo: Is the container out?"],
    ["Paul Ndongo", "please call me back when the goods are at the port"],
  ])("leaves what a person typed as it is: %s | %s", (title, body) => {
    expect(seen(title, body)).toEqual([title, body]);
  });

  it("never translates a message or the name somebody gave a task, even one that reads like ours", () => {
    expect(seen("Paul Ndongo", "Request won.", "comms.message_posted")).toEqual(["Paul Ndongo", "Request won."]);
    expect(seen("A task was assigned to you", "Request won.", "task.assigned")).toEqual(["Une tâche vous est confiée", "Request won."]);
    expect(seen("A task was assigned to you", "Follow up with Estelle Manga", "task.assigned")).toEqual(["Une tâche vous est confiée", "Relancer Estelle Manga"]);
    expect(seen("Paul Ndongo", "Sent 3 photos", "comms.message_posted")).toEqual(["Paul Ndongo", "A envoyé 3 photos"]);
    expect(seen("Acme · SM-1", "Paul Ndongo: Sent a voice note", "client_message.received")).toEqual(["Acme · SM-1", "Paul Ndongo a envoyé une note vocale"]);
  });

  /** The event says that the line is somebody's: these are all texts a screen shows in French. */
  it.each([
    ["A task was assigned to you", "From Douala to Yaounde", "task.assigned"],
    ["Your task changed", "Check the form\nNow due 24/12/2026 at 18:00", "task.updated"],
    ["Vous a confié une tâche", "Check the form", "task.moved"],
    ["You have a query to answer", "Please try again", "hr_query.created"],
    ["Paul Ndongo", "Please try again", "comms.message_posted"],
    ["Paul Ndongo", "Check the form", "comms.message_posted"],
    ["Sunday", "Invoice posted", "email.thread.created"],
    ["Express · SLS-2027-0012", "Sunday: No containers yet", "client_message.received"],
  ])("leaves the line of a message or a task alone: %s | %s", (title, body, event) => {
    expect(seen(title, body, event)[1]).toBe(body);
  });

  it("names whoever has the request now: a colleague called like a day, or the holder of a role", () => {
    const now = (who: string) => seen("Approval step done", `Your quotation QT-2026-0042, Acme passed a step and is now with ${who}.`)[1];
    expect(now("Sunday")).toMatch(/Prochain approbateur : Sunday\.$/);
    expect(now("the Finance / Treasury")).not.toMatch(/the /);
  });

  it("takes the title of a message for its writer's name, and never for a day or a word", () => {
    expect(seen("Sunday", "Hello", "comms.message_posted")[0]).toBe("Sunday");
    expect(seen("Express · SLS-2027-0012", "Hello", "client_message.received")[0]).toBe("Express · SLS-2027-0012");
  });

  it("leaves what a client typed, and says the rest: a reason, a company called like a word of the app", () => {
    expect(seen("Acme declined quotation SLS-QT-0003", "Too expensive for us this year · From Paul Ndongo", "quotation.declined_by_client")).toEqual([
      "Acme a refusé le devis SLS-QT-0003", "Too expensive for us this year · De Paul Ndongo",
    ]);
    // The reason picked from the list Praxis ships, with or without a line beside it. One like a text of the app is still theirs.
    const reason = (text: string) => seen("Acme declined quotation SLS-QT-0003", `${text} · From Paul Ndongo`, "quotation.declined_by_client")[1];
    expect(reason("The figures are not what we agreed")).toBe("Les montants ne correspondent pas à ce qui a été convenu · De Paul Ndongo");
    // Those of a quotation since January 2027 (QUO-12), beside the ones already given.
    expect(reason("The price is too high: 10 % more than last year")).toBe("Le prix est trop élevé : 10 % more than last year · De Paul Ndongo");
    expect(reason("The shipment is postponed or cancelled")).toBe("L'expédition est reportée ou annulée · De Paul Ndongo");
    expect(reason("Another reason: Please try again")).toBe("Autre motif : Please try again · De Paul Ndongo");
    expect(reason("Please try again")).toBe("Please try again · De Paul Ndongo");
    // On two lines, or with a dot in it: what follows the last one is still who it is from.
    expect(reason("Another reason: 30 days\nand not 15 · as agreed")).toBe("Autre motif : 30 days\nand not 15 · as agreed · De Paul Ndongo");
    expect(reason("Autre motif: 30 jours\net pas 15")).toBe("Autre motif: 30 jours\net pas 15 · De Paul Ndongo");
    expect(reason("Another reason: trucks · From the port to Bali")).toBe("Autre motif : trucks · From the port to Bali · De Paul Ndongo");
    // Recorded by a colleague, it comes from nobody. A client can also give no reason at all.
    const alone = (line: string) => seen("Acme declined quotation SLS-QT-0003", line, "quotation.declined_by_client")[1];
    expect(alone("Another reason")).toBe("Autre motif");
    expect(alone("From Paul Ndongo (paul@acme.cm)")).toBe("De Paul Ndongo (paul@acme.cm)");
    expect(seen("New quote request from the website", "SLS-RQ-0012 · None")[1]).toBe("SLS-RQ-0012 · None");
    expect(seen("New quote request from the website", "SLS-RQ-0012 · A website visitor")[1]).toBe("SLS-RQ-0012 · Un visiteur du site web");
  });

  it("keeps the whole line in English when one part of it is a sentence with no French", () => {
    const body = "The crane is broken again · From Paul Ndongo";
    expect(seen("Acme sent a document", body)[1]).toBe(body);
  });

  it("puts the reason after its colon, in whatever language it is", () => {
    const back = (note: string) => seen("Approval needed", `Account opening SLS-OA-0003 is back with Paul Ndongo: ${note}`)[1];
    for (const note of ["Cachet manquant", "The stamp is missing"]) expect(back(note)).toMatch(new RegExp(` : ${note}$`));
  });

  it("knows an initial and a short form from the end of a sentence", () => {
    for (const name of ["J. Mbarga", "Paul N. Atangana", "Mme. Ngo"])
      expect(seen("File SM-1 will miss the promised date", `It was promised for 28 December. In charge: ${name}.`)[1]).toBe(`Il était promis pour le 28 décembre. Responsable du dossier : ${name}.`);
    for (const client of ["Kamga S.A. Douala", "C.H. Douala", "Acme Co. Ltd"])
      expect(seen("3 client conversations are waiting", `2 emails of yours have no answer. Clients: ${client}, Kribi Foods.`)[1]).toBe(`2 de vos e-mails sont sans réponse. Clients : ${client}, Kribi Foods.`);
  });

  it("takes whatever stands between quotation marks for what was typed", () => {
    for (const task of ["Call the port. Note: bring the BL", "Review. Paul Ndi is waiting for an answer"])
      expect(seen("Coming up", `“${task}” starts Thu 24 Dec, 14:00.`)[1]).toBe(`« ${task} » commence le jeu. 24 déc., 14:00.`);
    expect(seen("Still no reply", "No reply yet on «Fwd: Vessel arrived is late on file SM-1 · SLS».")[1]).toBe("« Fwd: Vessel arrived is late on file SM-1 · SLS » est toujours sans réponse.");
  });

  it("leaves a note as it is, whatever it ends with", () => {
    const note = (text: string) => seen("Costing to price: SQ-2026-0012 · Acme", `Needed by 24/12/2026 17:00\nNote: ${text}`)[1];
    for (const typed of ["Urgent", "To be confirmed", "2 x 40' HC\nPlease try again.", "Paul Ndongo asked for a quote", "The delivery is late on file SLS-IMP-2026-0007"])
      expect(note(typed)).toBe(`Attendu pour le 24/12/2026 17:00\nNote : ${typed}`);
  });

  it("leaves an alert the server wrote in French as it is, and the name of a milestone in one from before", () => {
    const late: [string, string] = ["Jalon en retard : Location, dossier SM-1", "Il était prévu le 22 décembre. Responsable du dossier : Paul Ndi."];
    expect(seen(...late)).toEqual(late);
    expect(seen("Location is late on file SM-1", "It was due on 22 December. In charge: Paul Ndi.")).toEqual(late);
  });

  it("still says what the app put there itself", () => {
    expect(seen("New message in Smart Comms", null, "comms.message_posted")[0]).toBe(tr("New message in Smart Comms"));
    expect(seen("Approved", "Your request was approved.", "approval.decided")).toEqual(["Approuvé", "Votre demande est approuvée."]);
  });

  it("never takes a journey for a sender", () => {
    expect(seen("Acme sent a document", "From Douala to Yaounde · From Paul Ndongo")[1]).toBe("From Douala to Yaounde · De Paul Ndongo");
  });

  it("says the whole line in English when it does not know the record's kind", () => {
    const body = "Zebra crossing 12 is awaiting your approval.";
    expect(seen("Approval needed", body)).toEqual(["Approbation requise", body]);
  });

  it("has nothing to add to an alert with no line", () => {
    expect(seen("Approval needed", null)).toEqual(["Approbation requise", undefined]);
  });
});

/** The pop-up, the bell and Today put the title over the line, so it is not in the line as well (APP-55). */
describe("the title, once", () => {
  const sentBefore = { title: "Costing approved", body: sent("Costing approved: SLS-CST-2027-0019, Acme (1,250,000 XAF). From Paul Ndongo (paul@acme.cm).") };
  const plainly = (n: Parameters<typeof alertOf>[0]) => Object.values(alertOf(n)).map((t) => t.replace(/[\u00a0\u202f]/g, " "));
  afterAll(() => i18n.changeLanguage("en"));

  it("in French, from the dictionary or as the server wrote it", async () => {
    await i18n.changeLanguage("fr");
    expect(plainly(sentBefore)).toEqual(["Chiffrage approuvé", "SLS-CST-2027-0019, Acme (1 250 000 XAF). De Paul Ndongo (paul@acme.cm)."]);
    expect(plainly({ ...sentBefore, title_fr: "Chiffrage approuvé", body_fr: "Chiffrage approuvé\u00a0: SLS-CST-2027-0019." })).toEqual(["Chiffrage approuvé", "SLS-CST-2027-0019."]);
    expect(plainly({ title: "Payroll posted", body: "Payroll posted." })).toEqual(["Paie comptabilisée", ""]);
  });

  it("in French, a line that no longer says it: the record, its amount, who it came from", () => {
    const line = (title: string, body: string) => plainly({ title, body })[1];
    expect(line("Costing approved", "SLS-CST-2027-0019, Acme (1,250,000 XAF). From Paul Ndongo (paul@acme.cm).")).toBe("SLS-CST-2027-0019, Acme (1 250 000 XAF). De Paul Ndongo (paul@acme.cm).");
    expect(line("Quotation accepted", "SLS-QT-0001, Port of Douala. From Paul Ndongo.")).toBe("SLS-QT-0001, Port of Douala. De Paul Ndongo.");
    expect(line("Goods received", "For Acme.")).toBe("Pour Acme.");
    expect(line("Costing approved", "Payment request for Acme (250,000 XAF).")).toBe("Demande de décaissement pour Acme (250 000 XAF).");
    expect(line("Costing approved", "SLS-CST-2027-0019, Acme.")).toBe("SLS-CST-2027-0019, Acme.");
    // A sentence nobody put in French stays whole, never half of it.
    expect(line("Costing approved", "The crane is broken again. From the port to Bali.")).toBe("The crane is broken again. From the port to Bali.");
  });

  it("leaves what a colleague wrote as it is", () => {
    expect(plainly({ title: "Awa Ndiaye", body: "Awa Ndiaye: that is me", event_type_key: "comms.message_posted" })).toEqual(["Awa Ndiaye", "Awa Ndiaye: that is me"]);
  });

  it("in English", async () => {
    await i18n.changeLanguage("en");
    expect(plainly(sentBefore)).toEqual(["Costing approved", "SLS-CST-2027-0019, Acme (1,250,000 XAF). From Paul Ndongo (paul@acme.cm)."]);
  });
});

describe("an alert, in English", () => {
  it("is shown as the server wrote it", () => {
    expect(alertWords("Approval needed", "Invoice FA-2026-0012, Acme is awaiting your approval: 1,250,000 XAF.")).toEqual({
      title: "Approval needed",
      body: "Invoice FA-2026-0012, Acme is awaiting your approval: 1,250,000 XAF.",
    });
  });
});
