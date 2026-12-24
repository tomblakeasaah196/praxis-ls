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
  ["You're invited", "“Weekly operations meeting” takes place on Tue 1 Dec, 14:00, Douala office, meeting room.", "Vous avez une invitation", "« Weekly operations meeting » aura lieu le mar. 1 déc., 14:00, Douala office, meeting room."],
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

describe("an alert, in French", () => {
  beforeAll(async () => { await i18n.changeLanguage("fr"); });
  afterAll(async () => { await i18n.changeLanguage("en"); });

  it.each([...APPROVALS, ...CHANGES, ...CATALOGUE, ...DAYS, ...CLIENTS, ...SECURITY])("%s | %s", (title, body, title_fr, body_fr) => {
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
