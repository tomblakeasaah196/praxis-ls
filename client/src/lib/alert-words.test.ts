/**
 * The bell and the Notifications page, in French. The server puts an alert together in English, with the record,
 * the person and the amount already in it, so each line here is one it really sends.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import i18n, { tr } from "./i18n";
import { alertWords } from "./server-words";

vi.mock("./i18n-dict", async (original) => (await import("@/test/lean-dictionary")).lean(await original()));

/** What a reader sees, with ordinary spaces where French writes narrow ones. */
const seen = (title: string, body?: string | null, event?: string) => {
  const said = alertWords(title, body, event);
  return [said.title, said.body].map((t) => t?.replace(/[\u00a0\u202f]/g, " "));
};

type Line = [title: string, body: string, title_fr: string, body_fr: string];

const APPROVALS: Line[] = [
  ["Approval needed", "Invoice FA-2026-0012, Acme Logistics is awaiting your approval: 1,250,000 XAF.", "Approbation requise", "À approuver : facture FA-2026-0012, Acme Logistics. Montant : 1 250 000 XAF."],
  ["Approval needed", "Delivery note for Acme, SLS-2027-0012 is awaiting your approval.", "Approbation requise", "À approuver : bon de livraison pour Acme, SLS-2027-0012."],
  // What is being decided, then the record: said once when they are the same thing.
  ["Approval needed", "Restore request: Soft delete 12 is awaiting your approval.", "Approbation requise", "À approuver : demande de restauration (élément supprimé 12)."],
  ["Approval needed", "Costing approval: Costing SLS-CST-0001, Acme is awaiting your approval.", "Approbation requise", "À approuver : chiffrage SLS-CST-0001, Acme."],
  ["Approval still waiting", "Purchase order 1a2b3c4d is still awaiting your approval: 250,000 XAF.", "Approbation toujours en attente", "Toujours à approuver : commande fournisseur 1a2b3c4d. Montant : 250 000 XAF."],
  ["Approval step done", "Your costing SLS-CST-0001 passed a step and is now with the CEO / Executive.", "Étape d'approbation validée", "Une étape de votre demande est validée : chiffrage SLS-CST-0001. Prochain approbateur : DG / Direction générale."],
  ["Approval step done", "Your costing SLS-CST-0001 passed a step and is now with Paul Ndongo.", "Étape d'approbation validée", "Une étape de votre demande est validée : chiffrage SLS-CST-0001. Prochain approbateur : Paul Ndongo."],
  // A leave request goes by its person, the kind of leave and its state.
  ["Approval still waiting", "Leave request Estelle Manga, Annual leave, requested is still awaiting your approval.", "Approbation toujours en attente", "Toujours à approuver : demande de congé Estelle Manga, Congé annuel, demandé."],
  ["Approval needed", "Leave request Estelle Manga, requested is awaiting your approval.", "Approbation requise", "À approuver : demande de congé Estelle Manga, demandé."],
  // A role the company named itself stays as it named it, even when the app has the word.
  ["Approval step done", "Your costing SLS-CST-0001 passed a step and is now with the Driver.", "Étape d'approbation validée", "Une étape de votre demande est validée : chiffrage SLS-CST-0001. Prochain approbateur : Driver."],
  ["Approved", "Your quotation SLS-QT-0001 was approved.", "Approuvé", "Votre demande est approuvée : devis SLS-QT-0001."],
  ["Approved", "Your request was approved.", "Approuvé", "Votre demande est approuvée."],
  // The reason is somebody's own words, whatever language they are in and however many sentences they make.
  ["Not approved", "Your cash request SLS-CR-0001 was rejected. Reason: the amount is wrong. Ask Paul.", "Non approuvé", "Votre demande est rejetée : demande de fonds SLS-CR-0001. Motif : the amount is wrong. Ask Paul."],
  ["Approval overdue", "Quotation SLS-QT-0001, Acme has waited over two days for the Management.", "Approbation en retard", "En attente depuis plus de deux jours : devis SLS-QT-0001, Acme. Approbateur : Direction."],
  ["Approvals overdue", "3 approvals have waited over two days.", "Approbations en retard", "3 approbations attendent depuis plus de deux jours."],
];

/** A change to a client, a supplier, an entity or a treasury account (change-request.service.js, describe). */
const CHANGES: Line[] = [
  ["Approval needed", "Change Client · Société des Brasseries du Littoral · Credit limit: 50,000,000 to 75,000,000 is awaiting your approval.", "Approbation requise", "À approuver : modification du client Société des Brasseries du Littoral (plafond de crédit : 50 000 000 → 75 000 000)."],
  ["Approval needed", "Change Supplier · Total Energies · Bank account change: BICEC ending 1234 is awaiting your approval.", "Approbation requise", "À approuver : modification du fournisseur Total Energies (modification d'un compte bancaire : BICEC, se terminant par 1234)."],
  ["Approval needed", "Change Treasury Account · UBA 1 · Bank Name: BICEC to UBA; Account Number: ending 1234 to ending 5678 is awaiting your approval.", "Approbation requise", "À approuver : modification du compte de trésorerie UBA 1 (nom de la banque : BICEC → UBA ; numéro de compte : se terminant par 1234 → se terminant par 5678)."],
  // A name is as it was typed, even one that starts like an English sentence.
  ["Approval needed", "Change Client · Acme · Legal name: The Cargo Company to Acme SA is awaiting your approval.", "Approbation requise", "À approuver : modification du client Acme (raison sociale : The Cargo Company → Acme SA)."],
  ["Approval needed", "Change Client · Acme · NIU: None to P0123456 is awaiting your approval.", "Approbation requise", "À approuver : modification du client Acme (NIU : Aucun → P0123456)."],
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
  ["Acme declined quotation SLS-QT-0003", "Too expensive for us this year · From Paul Ndongo", "Acme a refusé le devis SLS-QT-0003", "Too expensive for us this year · De Paul Ndongo"],
  ["Acme reported a payment", "1,250,000 XAF · From Paul Ndongo", "Acme a déclaré un paiement", "1 250 000 XAF · De Paul Ndongo"],
  ["A client asked for a quote", "SLS-RQ-0012 · from the client portal", "Un client a demandé un devis", "SLS-RQ-0012 · depuis le portail client"],
];

const SECURITY: Line[] = [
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
  ["Leave ended early", "Ama Nkeng's Annual leave, 07/12/2026 to 18/12/2026, now ends on 10/12/2026. 6 days returned. Note: the client needs her", "Congé écourté", "Ama Nkeng : Congé annuel, du 07/12/2026 au 18/12/2026, se termine maintenant le 10/12/2026. Rendu : 6 jours. Note : the client needs her."],
  ["Self-assessment is open", "Rate yourself on your KPIs for this round. Your manager rates you afterwards.", "Votre auto-évaluation est ouverte", "Évaluez-vous sur vos indicateurs pour cette campagne. Votre responsable vous évalue ensuite."],
  ["Rate your team", "3 people in your team are waiting for your ratings for Second half 2026.", "Notez votre équipe", "3 personnes de votre équipe attendent vos notes pour Second half 2026."],
  ["Review disputed", "Serge Mbida disputed their review for 2026. They said: The on-time KPI is wrong. The port was closed.", "Un employé conteste son évaluation", "Serge Mbida conteste son évaluation pour 2026. Son commentaire : The on-time KPI is wrong. The port was closed."],
  ["Your disagreement was answered", "Your disagreement about your review for 2026 was answered. Your ratings were changed. The answer: You were right", "Une réponse est donnée à votre désaccord", "Votre désaccord sur votre évaluation pour 2026 a reçu une réponse. Vos notes ont été modifiées. La réponse : You were right."],
  ["Your shift was closed automatically", "You were still clocked in, so it was closed at 18:00, the end of your working day. Tell your manager if that is wrong.", "Votre journée est clôturée automatiquement", "Votre départ n'était pas pointé : la journée est clôturée à 18:00, la fin de vos horaires. Si l'heure est fausse, prévenez votre responsable."],
  ["A reprimand was recorded on your file", "Three days late with the customs papers.", "Ajouté à votre dossier : blâme", "Three days late with the customs papers."],
  ["A suspension for Serge Mbida needs your approval", "Left the yard open.", "Votre approbation est attendue pour Serge Mbida : suspension", "Left the yard open."],
  ["Your warning was lifted", "It ended on 24/12/2026. It stays on your file as lifted.", "Votre sanction est levée : avertissement", "Elle a pris fin le 24/12/2026. Elle reste dans votre dossier avec la mention « levée »."],
  ["Serge Mbida asked for a salary advance", "150 000 XAF over 3 months, signed. It needs your approval.", "Serge Mbida demande une avance sur salaire", "150 000 XAF sur 3 mois, demande signée. Votre approbation est attendue."],
  ["You are booked on a training session", "Fire safety, Tue 5 Jan, 09:00, Meeting room.", "Une séance de formation vous attend", "Fire safety, mar. 5 janv., 09:00, Meeting room."],
  ["An interview was cancelled", "Interview: Estelle Manga for Magasinier, Tue 1 Dec, 14:00. It is no longer in your calendar.", "Un entretien est annulé", "Entretien : Estelle Manga pour Magasinier, mar. 1er déc., 14:00. Il n'est plus dans votre agenda."],
];

const WORK: Line[] = [
  ["Task reminder", "“Call the port. Ask for Paul” is due Tue 1 Dec, 14:00.", "Rappel de tâche", "« Call the port. Ask for Paul » : échéance mar. 1er déc., 14:00."],
  // A task Praxis named itself has its name in both languages (own-titles.js).
  ["Task reminder", "“Price SQ-0042 for Acme” is due Tue 1 Dec, 14:00.", "Rappel de tâche", "« Chiffrer SQ-0042 pour Acme » : échéance mar. 1er déc., 14:00."],
  ["Coming up", "“Weekly meeting” starts Mon 28 Dec, 09:00 · Douala office.", "À venir", "« Weekly meeting » commence lun. 28 déc., 09:00 · Douala office."],
  ["Coming up", "“Stock count” is on Mon 28 Dec.", "À venir", "« Stock count » : lun. 28 déc."],
  ["Paul Ndongo registered a blockage on a task", "Blockage on \"Clear the container\": the scanner is broken (expected to clear by 28/12/2026)", "Paul Ndongo signale un blocage sur une tâche", "Blocage sur « Clear the container » : the scanner is broken (levée prévue le 28/12/2026)"],
  ["A blockage on a task was resolved", "Paul Ndongo cleared \"the scanner is broken\" after 2d 3h. The due date moved to 28/12/2026.", "Le blocage d'une tâche est levé", "Paul Ndongo a levé « the scanner is broken » après 2 j 3 h. L'échéance passe au 28/12/2026."],
  ["A task you follow moved", "Clear the container: To Do → In Progress", "Une tâche que vous suivez avance", "Clear the container : À faire → En cours"],
  ["Costing SLS-CST-0001 is waiting for your approval", "1 250 000 XAF. A cash request for this file cannot be funded until it is approved.", "Le chiffrage SLS-CST-0001 attend votre approbation", "1 250 000 XAF. Aucune demande de fonds de ce dossier ne peut être financée avant son approbation."],
  ["File SM-1 will miss the promised date", "It was promised for 28 December and is now expected on 4 January 2027. In charge: Ama Koffi.", "Le dossier SM-1 ne tiendra pas la date promise", "Il était promis pour le 28 décembre. Il est maintenant attendu le 4 janvier 2027. Responsable : Ama Koffi."],
  ["Customs clearance is late on file SM-1", "It was due on 1 December. Nobody is in charge of the file.", "En retard sur le dossier SM-1 : Dédouanement", "C'était prévu pour le 1er décembre. Personne n'est responsable du dossier."],
  [
    "1 file will miss the promised date, and 2 milestones are late",
    "SM-2, Kribi Wood Exports: promised for 28 December, now expected on 4 January 2027. SM-1, Acme: Customs clearance was due on 1 December. SM-3: the promised date moved from 3 December to 5 December. And 3 more.",
    "1 dossier ne tiendra pas la date promise, et 2 jalons sont en retard",
    "SM-2, Kribi Wood Exports : promis pour le 28 décembre, attendu le 4 janvier 2027. SM-1, Acme : Dédouanement, prévu le 1er décembre. SM-3 : la date promise passe du 3 décembre au 5 décembre. Et 3 de plus.",
  ],
  ["File SM-1 was cancelled", "Tasks closed with it: 2. Events closed with it: 1.", "Le dossier SM-1 est annulé", "Tâches closes avec lui : 2. Événements clos avec lui : 1."],
  ["Supporting document needed: #D001", "#D001 Port handling always requires a receipt, but the cash request SLS-CR-0001 (125000) has no supporting document attached. Expected source: PAD.", "Justificatif à fournir : #D001", "#D001 Port handling exige toujours un reçu, mais aucun justificatif n'est joint : demande de fonds SLS-CR-0001 (125000). Source attendue : PAD."],
];

const MAIL: Line[] = [
  ["Snoozed conversation is back", "«Re: BL for SM-1. Urgent» is back in your inbox. Note: ask for the original", "Une conversation en veille est de retour", "« Re: BL for SM-1. Urgent » est de retour dans votre boîte de réception. Note : ask for the original."],
  ["You were mentioned on a mail thread", "Blake Ndi mentioned you on «Re: BL»: “hold it? The client is waiting.”", "On vous mentionne dans une conversation e-mail", "Blake Ndi vous mentionne dans « Re: BL » : « hold it? The client is waiting. »"],
  ["Conversations waiting for a reply", "info@acme.cm · Waiting for a first reply: 2 · Past the time to resolve: 1 · Assigned to you · Waiting for a first reply: 1", "Conversations en attente de réponse", "info@acme.cm · Première réponse attendue : 2 · Délai de résolution dépassé : 1 · Confiées à vous · Première réponse attendue : 1"],
  ["Call summary ready", "Your call with Nadège Fotso on 24/12/2026 at 10:15 (3 min). Review and send the summary.", "Résumé d'appel prêt", "Votre appel avec Nadège Fotso du 24/12/2026 à 10:15 (3 min). Relisez et envoyez le résumé."],
  ["Your ticket is resolved", "Open it to see the fix, and rate it. Ticket: The invoice does not print. It stays blank", "Votre ticket est résolu", "Ouvrez-le pour voir la correction et la noter. Ticket : The invoice does not print. It stays blank."],
];

describe("an alert, in French", () => {
  beforeAll(async () => { await i18n.changeLanguage("fr"); });
  afterAll(async () => { await i18n.changeLanguage("en"); });

  it.each([...APPROVALS, ...CHANGES, ...CATALOGUE, ...DAYS, ...CLIENTS, ...SECURITY, ...PEOPLE, ...WORK, ...MAIL])("%s | %s", (title, body, title_fr, body_fr) => {
    expect(seen(title, body)).toEqual([title_fr, body_fr]);
  });

  /** A message, a task's name, a colleague's comment: nobody but its writer chose those words. */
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
    ["You have a query to answer", "Please try again", "hr_query.created"],
    ["Paul Ndongo", "Please try again", "comms.message_posted"],
    ["Paul Ndongo", "Check the form", "comms.message_posted"],
    ["Sunday", "Invoice posted", "email.thread.created"],
    ["Express · SLS-2027-0012", "Sunday: No containers yet", "client_message.received"],
  ])("leaves the line of a message or a task alone: %s | %s", (title, body, event) => {
    expect(seen(title, body, event)[1]).toBe(body);
  });

  it("takes the title of a message for its writer's name, and never for a day or a word", () => {
    expect(seen("Sunday", "Hello", "comms.message_posted")[0]).toBe("Sunday");
    expect(seen("Express · SLS-2027-0012", "Hello", "client_message.received")[0]).toBe("Express · SLS-2027-0012");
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

describe("an alert, in English", () => {
  it("is shown as the server wrote it", () => {
    expect(alertWords("Approval needed", "Invoice FA-2026-0012, Acme is awaiting your approval: 1,250,000 XAF.")).toEqual({
      title: "Approval needed",
      body: "Invoice FA-2026-0012, Acme is awaiting your approval: 1,250,000 XAF.",
    });
  });
});
