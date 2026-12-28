/**
 * A sample record in one language.
 *
 * A document is never in two languages (LNG-01), and neither is its example in
 * Settings › Document Templates: a French page over English lines is not what a
 * client would get. Each template writes its sample in the language it came in;
 * here every one of those sentences has the other. A name, a figure or a
 * reference is the same in both and is left as it stands.
 *
 * An example that names the company in its text (an employer, an issuer) names the
 * one whose letterhead it prints on, not the invented one of sample-records.js.
 */
"use strict";

const { DEFAULT_PAYMENT_NOTE, DEFAULT_DECLARATION_EU } = require("../../../../packages/shared/schemas/client-application");
const { COMPANY } = require("./sample-records");

/** [English, French] */
const WORDS = [
  // Services and charges
  ["Sea freight", "Fret maritime"],
  ["Sea freight, 40ft container", "Fret maritime, conteneur 40'"],
  ["Sea transit, 40ft container", "Transit maritime, conteneur 40'"],
  ["Sea freight and clearance, Shanghai to N'Djamena", "Fret maritime et dédouanement, Shanghai vers N'Djamena"],
  ["Customs clearance", "Dédouanement"],
  ["Customs disbursement", "Débours de douane"],
  ["Customs disbursement (advance)", "Débours douane (avance)"],
  ["Customs duties", "Droits de douane"],
  ["Customs duties & taxes", "Droits et taxes de douane"],
  ["Port charges", "Frais portuaires"],
  ["Port handling", "Manutention portuaire"],
  ["Terminal handling", "Manutention au terminal"],
  ["Handling", "Manutention"],
  ["Demurrage", "Surestaries"],
  ["Demurrage, 2 days", "Surestaries, 2 jours"],
  ["Haulage, Douala to Yaoundé", "Transport Douala, Yaoundé"],
  ["Deposit", "Acompte"],
  // What a person typed on the record
  ["Prices include:\n- port handling in Douala\n- one customs declaration\n\nNot included:\n1. demurrage after 10 free days\n2. inspection fees",
    "Les prix comprennent :\n- la manutention au port de Douala\n- une déclaration en douane\n\nNon compris :\n1. les surestaries après 10 jours de franchise\n2. les frais d'inspection"],
  ["Prices are valid for one shipment, on the dates agreed.", "Les prix sont valables pour une expédition, aux dates convenues."],
  ["Trade discount", "Remise commerciale"],
  ["Deliveries on weekdays, from 8 am to 4 pm.", "Livraison en semaine, de 8 h à 16 h."],
  ["Replacement before the high season", "Remplacement avant la haute saison"],
  ["Attach the paid invoices to the file.", "Joindre les factures acquittées au dossier."],
  ["First instalment, customs duties", "Première tranche, droits de douane"],
  ["Small expenses on the quay", "Menues dépenses de quai"],
  ["Carrier rate confirmed on 25/07, valid for 14 days.", "Tarif du transporteur confirmé le 25/07, valable 14 jours."],
  ["A fault at the customs office held the container one more day.", "Une panne au bureau de douane a retenu le conteneur un jour de plus."],
  ["port-invoice.pdf", "facture-du-port.pdf"],
  ["customs-receipt.pdf", "quittance-de-douane.pdf"],
  ["Container 2: door seal damaged, goods intact.", "Conteneur 2 : joint de porte abîmé, marchandise intacte."],
  ["door damaged on the first run", "porte abîmée au premier passage"],
  ["Direct delivery under customs escort.\nTell the client 24 hours before.", "Livraison directe sous escorte douanière.\nPrévenir le client 24 heures avant."],
  ["Two pallets to replace at the next delivery.", "Deux palettes à remplacer à la prochaine livraison."],
  ["Unless we are mistaken, the invoices below have not been paid yet. We would be grateful if you could settle them as soon as possible.",
    "Sauf erreur de notre part, les factures ci-dessous ne sont pas encore réglées. Nous vous prions de bien vouloir procéder à leur règlement dans les meilleurs délais."],
  // Goods, places and accounts
  ["Cement bags, 50 kg", "Ciment, sacs de 50 kg"],
  ["Wooden pallets", "Palettes en bois"],
  ["Generator set, 250 kVA", "Groupe électrogène, 250 kVA"],
  ["Brake pads", "Plaquettes de frein"],
  ["Labour, 2 h", "Main-d'œuvre, 2 h"],
  ["20 000 km service", "Révision des 20 000 km"],
  ["Good", "Bon"],
  ["2 damaged", "2 endommagées"],
  ["Client's warehouse, Bonabéri", "Entrepôt client, Bonabéri"],
  ["Client's warehouse, Bonabéri, Douala", "Entrepôt client, Bonabéri, Douala"],
  ["Warehouse in Douala", "Entrepôt de Douala"],
  ["Port area, Douala", "Zone portuaire, Douala"],
  ["Port of Douala", "Port de Douala"],
  ["Example Bank", "Banque Exemple"],
  ["Akwa Branch, Douala", "Agence Akwa, Douala"],
  ["Main current account", "Compte courant principal"],
  ["Main cash box", "Caisse principale"],
  ["BQ-118 · Cheque paid in", "BQ-118 · Remise de chèque"],
  ["BQ-112 · Cheque 0445121, haulage", "BQ-112 · Chèque 0445121, transport"],
  ["BQ-115 · Cheque 0445122, handling", "BQ-115 · Chèque 0445122, manutention"],
  ["Transfer received", "Virement reçu"],
  ["Account keeping charge", "Frais de tenue de compte"],
  ["A taxi receipt of 30/07 still to be found.", "Reçu de taxi du 30/07 à retrouver."],
  // Jobs and departments
  ["Operations", "Opérations"],
  ["Head Office", "Siège"],
  ["Sales Desk", "Service commercial"],
  ["Managing Director", "Directeur général"],
  ["Manager", "Gérant"],
  ["Finance Director", "Directrice financière"],
  ["Operations Manager", "Responsable des opérations"],
  ["Awa Mbarga · Logistics Manager", "Awa Mbarga · Responsable logistique"],
  ["Accountant", "Comptable"],
  ["Cashier", "Caissier"],
  ["Customs Declarant", "Déclarant en douane"],
  ["Quay Supervisor", "Chef de quai"],
  ["Storekeeper", "Magasinier"],
  ["Driver", "Chauffeur"],
  ["Security Guard", "Agent de sécurité"],
  // The payslip
  ["Responsibility allowance", "Prime de responsabilité"],
  ["Transport allowance", "Indemnité de transport"],
  ["Housing", "Logement"],
  ["Salary advance", "Avance sur salaire"],
  ["Damage recovery", "Retenue pour dommage"],
  ["Office screen damaged on 12/06/2026", "Écran de bureau endommagé le 12/06/2026"],
  ["Collective agreement of transport auxiliaries", "Convention collective des auxiliaires de transport"],
  // The operating procedure
  ["Loading a container at the quay", "Chargement d'un conteneur à quai"],
  ["Purpose", "Objet"],
  ["How a container is loaded, sealed and released at the quay.", "Dire comment un conteneur est chargé, plombé et libéré au quai."],
  ["Steps", "Étapes"],
  ["1. Check the seal and the condition of the container.\n2. Tick the goods against the packing list.\n3. Fix the seal and write its number on the note.",
    "1. Vérifier le plombage et l'état du conteneur.\n2. Pointer la marchandise avec la liste de colisage.\n3. Poser le plomb et noter son numéro sur le bon."],
  ["Records to keep", "Traces à garder"],
  ["The ticked packing list and the photo of the seal, in the file.", "La liste de colisage pointée et la photo du plomb, dans le dossier."],
  // The account opening form: its own words, as the form gives them
  [DEFAULT_PAYMENT_NOTE.en, DEFAULT_PAYMENT_NOTE.fr],
  [DEFAULT_DECLARATION_EU.en, DEFAULT_DECLARATION_EU.fr],
  ["SIREN or SIRET number", "N° SIREN / SIRET"],
  ["RCS or RNE, and city", "RCS / RNE et ville"],
  ["Intra-community VAT number", "N° de TVA intracommunautaire"],
  ["Claire Martin, President", "Claire Martin, Présidente"],
  ["President", "Présidente"],
  // The certified conversation
  ["Good morning. Has the container for the Douala delivery been released?", "Bonjour. Le conteneur de la livraison de Douala est-il sorti ?"],
  ["Yes, customs released it at 08:50. The truck can go at noon.", "Oui, la douane l'a libéré à 08:50. Le camion peut partir à midi."],
  ["Here is the bill of lading.", "Voici le connaissement."],
  ["Bill of lading.pdf", "Connaissement.pdf"],
  // The employment contract
  ["Permanent Employment Contract", "Contrat de travail à durée indéterminée"],
  ["Employee", "Salarié"],
  ["The Employee", "Le Salarié"],
  ["a private limited company", "société à responsabilité limitée"],
  ["12 March 1990", "12 mars 1990"],
  ["Cameroonian", "Camerounaise"],
  ["Married with two children", "Marié, deux enfants"],
  ["Employment", "Engagement"],
  ["<ol><li>The <strong>Company</strong> hires the <strong>Employee</strong> as <strong>Quay Supervisor</strong>.</li></ol>",
    "<ol><li>La <strong>Société</strong> engage le <strong>Salarié</strong> en qualité de <strong>Chef de quai</strong>.</li></ol>"],
  ["Nature and Duration of the Contract", "Nature et durée du contrat"],
  ["<p>This contract is concluded for an indefinite period and takes effect on <strong>23 August 2026</strong>.</p>",
    "<p>Le présent contrat est conclu pour une durée indéterminée et prend effet le <strong>23 août 2026</strong>.</p>"],
  ["Remuneration", "Rémunération"],
  ["<p>The gross monthly salary is set at <strong>850,000 XAF</strong> (eight hundred fifty thousand CFA francs).</p>",
    "<p>Le salaire mensuel brut est fixé à <strong>850 000 XAF</strong> (huit cent cinquante mille francs CFA).</p>"],
  ["I, the undersigned Jean Mballa, after having read and understood the entire content of this contract, hereby accept employment with the <strong>Company</strong>, subject to all the terms set out above.",
    "Je soussigné Jean Mballa, après avoir lu et compris l'intégralité du présent contrat, déclare accepter l'emploi proposé par la <strong>Société</strong> aux conditions ci-dessus."],
  ["3 December 2026", "3 décembre 2026"],
  ["The terminal calls it \"THC import\".", "Le terminal l'appelle « THC import »."],
  ["The port counter gives no receipt for this amount.", "Le guichet du port ne délivre pas de reçu pour ce montant."],
];

/** The zone a moment ends with, which each language writes its own way: "10:14:02 GMT+1", "10:14:02 UTC+1". */
const ZONE = /(\d) (?:GMT|UTC)([+-]\d+)$/;

const FRENCH = new Map(WORDS);
const ENGLISH = new Map(WORDS.map(([en, fr]) => [fr, en]));

/** `sample` with each of its sentences in `language`, the record itself in it when it names one, and `company` as the company it names. */
function sampleIn(sample, language, company = null) {
  const lang = language === "fr" ? "fr" : "en";
  const words = lang === "fr" ? FRENCH : ENGLISH;
  const say = (value) => {
    if (typeof value === "string") {
      const text = (words.get(value) || value).replace(ZONE, `$1 ${lang === "fr" ? "UTC" : "GMT"}$2`);
      return company ? text.split(COMPANY).join(company) : text;
    }
    if (Array.isArray(value)) return value.map(say);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, say(inner)]));
    return value;
  };
  const said = say(sample || {});
  return said.language ? { ...said, language: lang } : said;
}

module.exports = { sampleIn, WORDS };
