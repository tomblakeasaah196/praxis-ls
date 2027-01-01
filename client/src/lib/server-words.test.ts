/**
 * The server and the shared rules write English; the screen says it in French
 * (lib/server-words.ts). What is held here: a sentence is recognised with its
 * value in it, one nobody translated is shown as it came, and what the forms'
 * own library says about a real rule reads as a sentence.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import i18n from "./i18n";
import { fr } from "./i18n-dict";
import { fieldSentence, serverWords } from "./server-words";

/** French writes a thin space before « : »; a test types an ordinary one. */
const plain = (text?: string | null) => (text ?? "").replace(/\u202f/g, " ");
const said = (text: string) => plain(serverWords(text));

afterEach(() => void i18n.changeLanguage("en"));

describe("in English", () => {
  it("passes a sentence on as it came, and names the field in front of a bare rule", () => {
    expect(serverWords("Still offline.")).toBe("Still offline.");
    expect(fieldSentence("lines.0.unit_price", "Expected number, received string")).toBe("Unit price: expected number, received string.");
    expect(fieldSentence("client_id", "Required")).toBe("Client is required.");
    expect(fieldSentence("amount", "must be positive")).toBe("Amount must be positive.");
  });

  it("says where a right is missing as the menu calls it, and never its code", () => {
    expect(serverWords("No permission for MOD-29.view")).toBe("You do not have the right to do this in Operations: Files. Ask an administrator.");
    expect(serverWords("No permission for MOD-29.view or MOD-51.view")).toBe("You do not have the right to do this in Operations: Files. Ask an administrator.");
    // A right this app has no name for yet: as it came, rather than an empty place.
    expect(serverWords("No permission for MOD-999.view")).toBe("No permission for MOD-999.view");
  });
});

describe("in French", () => {
  beforeEach(() => void i18n.changeLanguage("fr"));

  it("says where a right is missing as the menu calls it", () => {
    expect(said("No permission for MOD-29.view")).toBe("Vous n'avez pas l'autorisation de faire cela dans Opérations : Dossiers. Demandez à un administrateur.");
  });

  it("finds a sentence with or without its full stop, and with a small first letter", () => {
    expect(said("Still offline.")).toBe("Toujours hors ligne.");
    expect(said("Still offline")).toBe("Toujours hors ligne.");
    expect(said("still offline")).toBe("Toujours hors ligne.");
  });

  it("does not take the full stop of a sentence for the end of the name before it", () => {
    expect(said("Missing Business Licence / RCCM. Legal name not set.")).toBe("Registre du commerce (RCCM) : à fournir. Raison sociale non renseignée.");
    expect(said("Missing Business Licence / RCCM")).toBe("Registre du commerce (RCCM) : à fournir");
    expect(said("Service type not found: Kamga S.A.")).toMatch(/Kamga S\.A\.$/);
  });

  it("finds one whose value was filled in before it was sent", () => {
    expect(said("String must contain at least 8 character(s)")).toMatch(/8 caractères/);
  });

  it("writes an amount as the server sends it, kept on one line, and a small one too", () => {
    const said = serverWords("This credit note comes to 59,625\u00a0XAF with its VAT, and only 500\u00a0XAF of INV-12 is left to credit. Lower its lines, then post it.");
    expect(said.replace(/\s/g, " ")).toMatch(/^Cet avoir s'élève à 59 625 XAF TVA comprise, et il ne reste que 500 XAF/);
  });

  it("says all that a reconciliation under its books waits for, sentence by sentence", () => {
    const said = (text: string) => serverWords(text).replace(/\s/g, " ");
    expect(said("1 line needs a supporting document. 857,000 XAF of payment request DFR-2026-0007 is already justified in the books, and this sheet now accounts for 847,000 XAF of it. What is in the books cannot be taken back here. If the 10,000 XAF missing was spent on another line, add it there. If it came back in cash, put the amount back on its line and hand the cash to Finance: it goes into the books with the next cash count of the till."))
      .toMatch(/857 000 XAF de la demande de décaissement DFR-2026-0007 sont déjà justifiés en comptabilité, et cette feuille n'en justifie plus que 847 000 XAF\. Ce qui est en comptabilité ne peut pas être repris ici\. Si les 10 000 XAF qui manquent ont été dépensés sur une autre ligne/);
    expect(said("5,000 XAF of payment request DFR-2026-0007 was already handed back, and this sheet now says 3,000 XAF. Type at least what was already handed back."))
      .toBe("5 000 XAF de la demande de décaissement DFR-2026-0007 ont déjà été rendus, et cette feuille indique maintenant 3 000 XAF. Saisissez au moins ce qui a déjà été rendu.");
  });

  it("writes a rate with a comma, and leaves an address of numbers alone", () => {
    expect(said("Number must be greater than 0.87")).toMatch(/0,87/);
    expect(said("Number must be greater than 10.0.0.1")).not.toMatch(/0,0/);
  });

  it("writes an amount as a French reader does, and leaves a name alone", () => {
    const key = "Number must be greater than {{n}}";
    expect((fr.strings as Record<string, string>)[key]).toContain("{{n}}");
    expect(said("Number must be greater than 1,234,567.50")).toMatch(/1\s234\s567,50/);
  });

  it("takes an amount only where there is a figure, so a paper asked for is no sum of money", () => {
    const said = (text: string) => serverWords(text).replace(/[\u00a0\u202f]/g, " ");
    expect(said("National ID card (CNI) / Passport requested")).toBe("Carte nationale d'identité (CNI) ou passeport : demandé");
    expect(said("250,000 XAF requested")).toBe("250 000 XAF demandés");
  });

  it("says each of the app's own words in a list, however many there are", () => {
    expect(said("An entity cannot go from Draft to Deactivated. From Draft it can move to Pending Review, Active or Archived."))
      .toBe("Le statut d'une entité ne peut pas passer de « Brouillon » à « Désactivé ». Depuis « Brouillon », il peut devenir : À vérifier, Actif ou Archivé.");
    expect(said("An entity cannot go from Suspended to Draft. From Suspended it can move to Active.")).toMatch(/il peut devenir : Actif\.$/);
  });

  it("leaves a name the company chose as it wrote it, with the \"and\" it holds", () => {
    const left = (names: string) =>
      /^Non facturés aux clients : (.*)\. Retirez/.exec(said(`${names} are not billed to clients. Remove them from this quotation. The costing still counts them as our cost.`))?.[1];
    expect(left("Crane and Lifting, Frais de grue and Péage")).toBe("Crane and Lifting, Frais de grue et Péage");
    expect(left("Crane and Lifting and Office Supplies and Furniture")).toBe("Crane and Lifting and Office Supplies and Furniture");
  });

  it("takes only the server's own \"and\" for the end of a list, and never one in a name or in what was typed for it", () => {
    const toFill = (names: string) => /^Reste à renseigner : (.*)\.$/.exec(said(`Still to fill in: ${names}.`))?.[1];
    expect(toFill("Volume (CBM), Crane and Lifting and 2 more")).toBe("Volume (m³), Crane and Lifting et 2 de plus");
    expect(toFill("Commodity, Length and Width")).toBe("Marchandise, Length and Width");
    const toPin = (places: string) => /^À placer sur la carte : (.*)\.$/.exec(said(`Pin on the map: ${places}.`))?.[1];
    expect(toPin("Delivery Address (Akwa and Bonanjo)")).toBe("Adresse de livraison (Akwa and Bonanjo)");
    expect(toPin("Place of Delivery (Bonapriso), Delivery Address (Akwa, Bali and Bonanjo) and 2 more"))
      .toBe("Lieu de livraison (Bonapriso), Adresse de livraison (Akwa, Bali and Bonanjo) et 2 de plus");
    expect(said("Commodity and Guarding (day and night) are not billed to clients. Remove them from this invoice. The costing still counts them as our cost."))
      .toMatch(/^Non facturés aux clients : Marchandise et Guarding \(day and night\)\./);
  });

  it("takes the words between brackets whole, whatever brackets the name before them has", () => {
    const alike = (name: string, why: string) => said(`This looks like ${name} (${why}). Pick one, or create a new client`);
    expect(alike("Kamga SARL", "similar name (62%), same phone"))
      .toBe("Cette ligne ressemble à Kamga SARL (nom semblable (62%), même téléphone). Choisissez une fiche, ou créez un nouveau client");
    expect(alike("Kamga (Cameroun) SA", "same email"))
      .toBe("Cette ligne ressemble à Kamga (Cameroun) SA (même e-mail). Choisissez une fiche, ou créez un nouveau client");
  });

  it("keeps the capital of a document the company named itself, in the middle of a list too", () => {
    expect(said("Cannot activate this client yet. Still to put right: Kribi Port Permit awaiting digital scan, Missing Kribi Pass, Missing Business Licence / RCCM, Unverified bank account."))
      .toBe("Impossible d'activer ce client pour l'instant. Reste à régler : Kribi Port Permit : scan attendu, Kribi Pass : à fournir, registre du commerce (RCCM) : à fournir, compte bancaire non vérifié.");
  });

  it("says every line of an invoice that differs from its quotation, or leaves them all as they came", () => {
    const refused = (lines: string, end = "save them with a written reason: whoever approves the invoice reads it") =>
      said(`These lines do not match the accepted quotation DEMO-QTE-2027-0005: ${lines}. Correct them, or ${end}.`);
    expect(refused('"THC, 40 ft" is billed for 42, and 40 were quoted; "Handling: port side" is not on the accepted quotation'))
      .toBe("Ces lignes ne correspondent pas au devis accepté DEMO-QTE-2027-0005 : « THC, 40 ft » : quantité de 42 sur la facture, de 40 au devis ; « Handling: port side » : ligne absente du devis accepté. Corrigez-les, ou enregistrez-les avec un motif écrit : la personne qui approuve la facture le lit.");
    expect(refused('"line 2" was quoted as a service and is being billed as a pass-through disbursement; "THC" states no price', "ask someone who approves invoices to save them with a reason"))
      .toBe("Ces lignes ne correspondent pas au devis accepté DEMO-QTE-2027-0005 : ligne 2 : prestation au devis, débours sur la facture ; « THC » : prix non indiqué. Corrigez-les, ou demandez à une personne qui approuve les factures de les enregistrer avec un motif.");
    expect(refused('"THC" states no price; something nobody translated')).toMatch(/^These lines do not match/);
  });

  it("keeps a word small in a list where the server wrote it small", () => {
    expect(said("This supplier already has purchase orders (1), supplier invoices (2). Deactivate instead."))
      .toBe("Ce fournisseur a déjà : bons de commande (1), factures fournisseurs (2). Désactivez-le plutôt.");
  });

  it("never translates the name of a supplier, a category by its own words, and a permission by its name in the menu", () => {
    expect(said("Port Authority is blocked. Unblock it before raising anything new for it."))
      .toBe("Le fournisseur Port Authority est bloqué. Débloquez-le avant de créer un nouveau document pour lui.");
    expect(said("The category Petty Cash is inactive. Pick another one.")).toBe("La catégorie « Petite caisse » est inactive. Choisissez-en une autre.");
    expect(said('You do not have access to this document: it needs the permission "Billing: Invoices"'))
      .toBe("Vous n'avez pas accès à ce document : il faut la permission « Facturation : Factures »");
  });

  it("never translates an address, and names a printed paper by its record", () => {
    expect(serverWords('Another document already uses the address "privacy".')).toBe("Un autre document utilise déjà l'adresse «\u202fprivacy\u202f».");
    expect(serverWords('Another document already uses the address "terms".')).toBe("Un autre document utilise déjà l'adresse «\u202fterms\u202f».");
    expect(serverWords("Must be an https link on the facebook domain.")).toBe("Il faut un lien https vers facebook.");
    expect(serverWords("Delivery note DN-2026-0042, Acme was printed for hand-signature on 01/12/2026 and has not come back.")).toBe(
      "Exemplaire imprimé le 01/12/2026 pour signature à la main, pas encore revenu\u202f: bon de livraison DN-2026-0042, Acme.",
    );
    expect(serverWords("Paper signature, Delivery note")).toBe("Signature papier\u202f: Bon de livraison");
  });

  it("says a code by its name, a list by the names of its parts, and what a department still has by its counts", () => {
    expect(said("A DRAFT request cannot be dispatched.")).toBe("Cette demande ne peut pas être envoyée. Statut : Brouillon");
    expect(said("A PARTIALLY_SIGNED request cannot be voided.")).toBe("Cette demande ne peut pas être annulée. Statut : Partiellement signé");
    expect(said("document status must be one of DRAFT, PENDING, VERIFIED")).toBe("Statut de document non valable. Statuts possibles : Brouillon, En attente, Vérifié");
    expect(said("FINAL_INVOICE was signed by Paul Ndi on 2026-12-01 and has changed since (unknown fields). The signature no longer covers the current contents.")).toBe("Facture définitive : signé par Paul Ndi le 2026-12-01, puis modifié. La signature ne couvre plus le contenu actuel.");
    expect(said("You cannot give more than you hold yourself on Control: Users & Roles, Control: Audit Log.")).toBe("Vous ne pouvez pas donner plus d'accès que vous n'en avez vous-même : Contrôle interne : Utilisateurs et rôles, Contrôle interne : Journal d'audit.");
    expect(said("This department still has 3 people, 1 department under it, 2 open vacancies. Move them first, then remove it.")).toBe("Ce département contient encore : 3 personnes, 1 département rattaché, 2 postes à pourvoir. Déplacez-les d'abord, puis supprimez-le.");
    expect(said("Unknown role and scope: pick from the list rather than sending an id directly.")).toBe("Valeur inconnue (rôle et périmètre). Choisissez dans la liste.");
    expect(said("Business Licence / RCCM is filed with its expiry date and issuing authority")).toBe("Pour classer « Registre du commerce (RCCM) », indiquez aussi : date d'expiration et autorité de délivrance");
    expect(said("Signature method 'WET' is not available for this document (PAPER_NOT_ALLOWED).")).toBe("Ce mode de signature n'est pas disponible pour ce document : WET (L'expéditeur n'a pas autorisé la signature sur papier)");
    expect(said("A RECONCILED print job cannot be reprinted.")).toBe("Cet exemplaire ne peut pas être réimprimé. Statut : Rapproché");
  });

  it("names the paper a document list already has, and says what to do with it", () => {
    expect(said('"Tax Compliance Certificate (ACF)" is the same paper and is on this list already. A second line would ask for it twice.'))
      .toBe("« Attestation de conformité fiscale (ACF) » est le même document et figure déjà dans cette liste. Une deuxième ligne le demanderait deux fois.");
    expect(said('"Permis Spécial" is the same paper and is on this list already, deactivated. Activate it instead.'))
      .toBe("« Permis Spécial » est le même document et figure déjà dans cette liste, désactivé. Activez-le plutôt.");
  });

  it("says why an account cannot be used, whatever the line is called", () => {
    for (const line of ["Office rent", "Frais de tenue de compte", "Rent of the office for the month"])
      expect(plain(serverWords(`Line "${line}": account 6055 is not in your chart of accounts. Choose another account.`)))
        .toBe(`Ligne « ${line} » : le compte 6055 n'est pas dans votre plan comptable. Choisissez un autre compte.`);
    expect(plain(serverWords("Account 6055 is not in your chart of accounts, so nothing can be recorded on it.")))
      .toBe("Le compte 6055 n'est pas dans votre plan comptable : rien ne peut y être imputé.");
  });

  it("does not look for gaps in a text no sentence is as long as", () => {
    const long = `XAF ↔ ${"EUR is a fixed parity (BEAC): 1 = ".repeat(60)}`;
    const started = performance.now();
    expect(serverWords(long)).toBe(long);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("shows a sentence nobody translated as it came, never half of it", () => {
    for (const english of ["The moon is in the wrong place today.", "Number must be greater than what the budget allows. Ask the owner."])
      expect(serverWords(english)).toBe(english);
    expect(serverWords(undefined)).toBeUndefined();
    expect(serverWords("")).toBe("");
  });

  it("says in French everything the forms' library can say", () => {
    const rules: [z.ZodType, unknown][] = [
      [z.string(), 3], [z.string(), undefined], [z.number(), "x"], [z.number().int(), 1.5], [z.boolean(), "x"], [z.array(z.string()), "x"],
      [z.object({ a: z.string() }), "x"], [z.string().min(1), ""], [z.string().min(3), "a"], [z.string().max(3), "abcdef"], [z.string().length(2), "a"],
      [z.number().positive(), -1], [z.number().min(5), 1], [z.number().max(5), 9], [z.array(z.string()).min(1), []], [z.array(z.string()).max(1), ["a", "b"]],
      [z.string().email(), "x"], [z.string().url(), "x"], [z.string().uuid(), "x"], [z.enum(["A", "B"]), "C"], [z.literal("A"), "B"],
      [z.strictObject({ a: z.string() }), { a: "x", b: 1 }], [z.string().datetime(), "x"], [z.string().regex(/^a$/), "b"], [z.number().multipleOf(5), 3],
    ];
    const english = rules.map(([rule, value]) => rule.safeParse(value).error?.issues[0]?.message ?? "no error");
    expect(english).not.toContain("no error");
    expect(english.filter((message) => serverWords(message) === message)).toEqual([]);
  });

  it("names the field, then says what is wrong with it", () => {
    expect(plain(fieldSentence("lines.0.unit_price", "Expected number, received string"))).toBe("Prix unitaire : un nombre est attendu.");
    expect(plain(fieldSentence("currency", "Required"))).toBe("Devise : obligatoire.");
  });

  it("says the whole of it in English when the field, or what is wrong with it, has no French", () => {
    expect(fieldSentence("moon_phase", "Required")).toBe("Moon phase is required.");
    expect(fieldSentence("currency", "must match the moon")).toBe("Currency must match the moon.");
  });
});
