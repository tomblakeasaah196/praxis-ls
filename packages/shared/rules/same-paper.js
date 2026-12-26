"use strict";
/**
 * Is it the same paper? (year-end review, PPL-07)
 *
 * One paper has several names: "Procuration" is a Power of Attorney, an "Extrait
 * RCCM" is the trade register, and the ACF is an "Attestation de conformité
 * fiscale" to its tax office and a "Tax Compliance Certificate" to whoever
 * translates it. A company that did not recognise the line Praxis ships added its
 * own, and each client was then asked for two papers and counted as missing one.
 *
 * `paperOf(name)` says which paper a name is a name of, by the code Praxis ships
 * it under, or null. It is read where a second name can appear: the document list
 * (which refuses the second entry), the Account Opening Form (which does not ask
 * for a standard paper the company already asks for under its own name), and the
 * run that joins the lines a list already has (scripts/ops/one-line-per-paper.js).
 *
 * A name counts only when it says NOTHING ELSE. "Procuration (Power of Attorney)"
 * is the power of attorney; "Procuration douane" may be another one the company
 * needs, and nobody is told they cannot have it.
 */

/** Small letters, no accents, "æ" as "ae", single spaces: how two names are compared. */
const plain = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Each paper, by the code of its shipped line.
 *   says     its names: one of them must be there
 *   beside   what may stand next to a name, and does not name the paper alone
 *            ("Business Licence / RCCM" is the register, a "Business Licence" may be the patente)
 */
const PAPERS = {
  FISCAL_COMPLIANCE: {
    says: "conformite fiscale|fiscal compliance|tax compliance|acf|steuerliche unbedenklichkeit(sbescheinigung)?|unbedenklichkeitsbescheinigung",
  },
  POWER_OF_ATTORNEY: {
    says: "powers? of attorney|poa|procurations?|delegations? de pouvoirs?|vollmacht",
  },
  BUSINESS_LICENSE: {
    says: "rccm|rcs|rne|k ?bis|registre (du |de )?commerce( et du credit mobilier)?|(trade|commercial|company|companies) regist(er|ry|ration)|handelsregister(auszug)?",
    beside: "business licen[cs]e",
  },
  TAXPAYER_CARD: {
    says: "niu|tax ?payer (card|number)|(carte|numero) (de |du )?contribuable|numero (d )?identifiant unique|numero unique d identification|steuerkarte",
    beside: "tax registration|immatriculation( fiscale)?|fiscale?|vat|tva",
  },
  BANK_RIB: {
    says: "ribs?|releves? d identite bancaire|bank (account )?details|coordonnees bancaires|bankverbindung(snachweis)?",
    beside: "bank|bancaire|banque|iban|account proof|proof of account|justificatif de compte",
  },
  IDENTIFICATION: {
    says: "identification|pieces? d identite|cni|cartes? nationales? d identite|cartes? d identite|(national )?(id|identity) (card|document)|proof of identity|personalausweis",
    beside: "id|passports?|passeports?|national",
  },
  INSURANCE: { says: "insurance|assurances?|versicherungs(nachweis|bescheinigung)" },
  CONTRACT: { says: "contracts?|agreements?|contrats?|accords?|vertrag" },
  TAX_RESIDENCY_CERTIFICATE: { says: "tax residen(cy|ce)|residence fiscale|ansassigkeitsbescheinigung" },
  WHT_CERTIFICATE: { says: "withholding( tax)?|retenues? a la source|wht", beside: "tax" },
  CUSTOMS_AUTHORIZATION: { says: "customs authori[sz]ation|autorisation (douaniere|de douane|des douanes|en douane)" },
  CUSTOMS_BOND: { says: "customs bond|caution(nement)? (en |de )?douane|caution douaniere" },
  TAX_CLEARANCE: { says: "tax clearance|non redevance|anr", beside: "fiscale" },
  BUSINESS_LICENCE: { says: "patente", beside: "business licen[cs]e|titre" },
  ARTICLES: { says: "articles of association|statuts|satzung" },
  CERT_INCORPORATION: { says: "incorporation|immatriculation de (la )?societe" },
  SHAREHOLDER_REGISTER: { says: "(register of shareholders|shareholders? register|registre des (actionnaires|associes))" },
  UBO_DECLARATION: { says: "beneficial owner(ship|s)?|beneficiaires? effectifs?", beside: "declaration|register|registre" },
  SOCIAL_SECURITY_REG: { says: "(cnps|social security|urssaf) registration|immatriculation (a la )?(cnps|securite sociale|urssaf)", beside: "cnps|urssaf" },
  EMP_SIGNED_CONTRACT: { says: "(employment|work) contract|contract of employment|contrat de travail|arbeitsvertrag" },
  EMP_CV: { says: "curriculum vitae|cv|lebenslauf" },
  EMP_DIPLOMA: { says: "diplomas?|diplomes?" },
  EMP_BIRTH_CERT: { says: "birth|naissance|geburtsurkunde", beside: "acte" },
  EMP_CRIMINAL_RECORD: { says: "criminal record|casier judiciaire|police clearance|fuhrungszeugnis", beside: "bulletin n 3" },
  EMP_MEDICAL: { says: "medical certificate of fitness|certificat medical d aptitude|medical fitness|aptitude medicale" },
  EMP_DRIVING_LICENCE: { says: "driving licen[cs]e|drivers? (s )?licen[cs]e|permis de conduire|fuhrerschein" },
  EMP_PHOTO: { says: "passport (size )?photo(s|graphs?)?|photos? d identite|id photos?" },
  OTHER: { says: "others?|autres?|divers|miscellaneous", beside: "staff|personnel" },
};

/** What a name may carry without naming another paper: how fresh it is, whose it is, and small words. */
const HOW_FRESH = /\b(moins de \d+ mois|less than \d+ months?( old)?|(en )?cours de validite|a jour|up to date|(19|20)\d\d)\b/g;
const SMALL = new Set((
  "a an the of for from and or your our s "
  + "de du des d l la le les et ou un une pour en votre notre "
  + "certificate certificat certification attestation bescheinigung nachweis card carte "
  + "copy copie extract extrait document documents paper papers papier papiers "
  + "valid valide still signed signe signee original originale certified certifie certifiee conforme official officiel officielle "
  + "client clients customer supplier suppliers fournisseur fournisseurs company societe entreprise employee employe dgi"
).split(" "));

const phrase = (words) => new RegExp(`\\b(?:${words})\\b`, "g");
const RULES = Object.entries(PAPERS).map(([code, p]) => ({ code, says: phrase(p.says), beside: p.beside ? phrase(p.beside) : null }));

function paperOf(name) {
  const said = plain(name).replace(HOW_FRESH, " ");
  for (const { code, says, beside } of RULES) {
    const without = said.replace(says, " ");
    if (without === said) continue;
    const left = (beside ? without.replace(beside, " ") : without).split(" ").filter(Boolean);
    if (left.every((w) => SMALL.has(w))) return code;
  }
  return null;
}

module.exports = { plain, paperOf };
