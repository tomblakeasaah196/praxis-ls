/**
 * The bell and the Notifications page, in French. The server puts an alert together in English, with the record,
 * the person and the amount already in it, so each line here is one it really sends.
 */
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import i18n, { tr } from "./i18n";
import { alertWords } from "./server-words";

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
  ["You're invited", "“Weekly operations meeting” takes place on Tue 1 Dec, 14:00, Douala office, meeting room.", "Vous avez une invitation", "« Weekly operations meeting » aura lieu le mar. 1 déc., 14:00, Douala office, meeting room."],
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
  ["An interview was cancelled", "“Interview: Paul Ndongo”, Tue 5 Jan, 09:00. It is no longer in your calendar.", "Un entretien a été annulé", "« Interview: Paul Ndongo », mar. 5 janv., 09:00. Il n'est plus dans votre calendrier."],
  ["Kribi Foods has not answered for 48 hours", "Your email «Offer 1» has no answer yet. Open it to send a follow-up.", "Kribi Foods n'a pas répondu depuis 48 heures", "Votre e-mail « Offer 1 » est toujours sans réponse. Ouvrez-le pour envoyer une relance."],
  ["3 client conversations are waiting", "2 emails of yours have no answer. 1 client email waits for your answer. Clients: Acme, Kribi Foods.", "3 conversations avec des clients attendent une réponse", "2 de vos e-mails sont sans réponse. 1 e-mail de client attend votre réponse. Clients : Acme, Kribi Foods."],
  ["Ets. Kamga & Fils has not answered for 48 hours", "Your email «Offer 1» has no answer yet. Open it to send a follow-up.", "Ets. Kamga & Fils n'a pas répondu depuis 48 heures", "Votre e-mail « Offer 1 » est toujours sans réponse. Ouvrez-le pour envoyer une relance."],
  ["Costing to price: SQ-2026-0012 · Acme", "Needed by 24/12/2026 17:00\nNote: Please try again", "Chiffrage à établir : SQ-2026-0012 · Acme", "Attendu pour le 24/12/2026 17:00\nNote : Please try again"],
  // A note takes as many lines as somebody typed, up to the line the server ends with.
  ["Costing to price: SQ-2026-0012 · Acme", "Needed by 24/12/2026 17:00\nNote: 2 x 40' HC\nDouala to Ndjamena. By road.", "Chiffrage à établir : SQ-2026-0012 · Acme", "Attendu pour le 24/12/2026 17:00\nNote : 2 x 40' HC\nDouala to Ndjamena. By road."],
  ["Costing ready: SQ-2026-0012 · Acme", "Was needed by 24/12/2026 17:00\nNote: Voir Paul avant\nCreate the quotation from the request.", "Chiffrage prêt : SQ-2026-0012 · Acme", "Était attendu pour le 24/12/2026 17:00\nNote : Voir Paul avant\nCréez le devis à partir de la demande."],
  ["Still no reply", "No reply yet on «Offer 1». Call Paul. He is back on Monday", "Toujours sans réponse", "« Offer 1 » est toujours sans réponse. Call Paul. He is back on Monday"],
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

describe("an alert, in French", () => {
  beforeAll(async () => { await i18n.changeLanguage("fr"); });
  afterAll(async () => { await i18n.changeLanguage("en"); });

  it.each([...APPROVALS, ...CHANGES, ...CATALOGUE, ...DAYS, ...CLIENTS, ...PAPERS, ...REMINDERS, ...LATE, ...SECURITY])("%s | %s", (title, body, title_fr, body_fr) => {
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

describe("an alert, in English", () => {
  it("is shown as the server wrote it", () => {
    expect(alertWords("Approval needed", "Invoice FA-2026-0012, Acme is awaiting your approval: 1,250,000 XAF.")).toEqual({
      title: "Approval needed",
      body: "Invoice FA-2026-0012, Acme is awaiting your approval: 1,250,000 XAF.",
    });
  });
});
