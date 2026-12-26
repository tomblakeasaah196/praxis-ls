"use strict";
/**
 * The names Praxis ships in a company's own lists, in French: the types of
 * document a client, a supplier, an employee or a corporate entity can hold, and
 * the categories of clients and suppliers.
 *
 * The lists themselves are rows in the company's database, in English
 * (migrations/tenant), where it may rename them and add its own. So a name is
 * looked up here by its English: one that is not here was typed by the company,
 * and is said as typed.
 *
 * WHY HERE, and not only in the client's dictionary: the server says these names
 * too, on the Reference sheet of the Excel templates.
 */

/** `party_document_type`. */
const DOCUMENT_TYPES = {
  "Bank RIB": "RIB (relevé d'identité bancaire)",
  "Business Licence / RCCM": "Registre du commerce (RCCM)",
  "Contract / Agreement": "Contrat ou accord",
  "Identification (ID / Passport)": "Pièce d'identité (CNI ou passeport)",
  "Insurance Certificate": "Certificat d'assurance",
  "Other": "Autre",
  "Power of Attorney": "Procuration",
  "Tax Residency Certificate": "Attestation de résidence fiscale",
  "Taxpayer Card (NIU)": "Carte de contribuable (NIU)",
  "Tax Compliance Certificate (ACF)": "Attestation de conformité fiscale (ACF)",
  // Its name until 15982, on a list that already had the new one.
  "Attestation of Fiscal Compliance (Attestation de conformité fiscale)": "Attestation de conformité fiscale",
  "Bank RIB / account proof": "RIB ou justificatif de compte",
  "Birth certificate": "Acte de naissance",
  "CNPS registration": "Immatriculation à la CNPS",
  "Criminal record extract": "Extrait de casier judiciaire",
  "Curriculum vitae": "Curriculum vitæ",
  "Diploma / certificate": "Diplôme ou certificat",
  "Driving licence": "Permis de conduire",
  "Medical certificate of fitness": "Certificat médical d'aptitude",
  "National ID card (CNI) / Passport": "Carte nationale d'identité (CNI) ou passeport",
  "Other staff document": "Autre document du personnel",
  "Passport photograph": "Photo d'identité",
  "Signed employment contract": "Contrat de travail signé",
  "Work / residence permit": "Permis de travail ou titre de séjour",
  "AEO / Trusted Trader Certificate": "Certificat OEA (opérateur économique agréé)",
  "Articles of Association / Statuts": "Statuts",
  "Audited Financial Statements": "États financiers audités",
  "Bank Attestation / RIB": "Attestation bancaire ou RIB",
  "Beneficial Ownership Declaration": "Déclaration des bénéficiaires effectifs",
  "Board Resolution / Signatory Mandate": "Résolution du conseil ou mandat de signature",
  "Bonded Warehouse Licence": "Agrément d'entrepôt sous douane",
  "Business Licence (Patente)": "Patente",
  "Certificate of Incorporation": "Certificat d'immatriculation de la société",
  "Customs Bond / Caution en douane": "Caution en douane",
  "Customs Broker / Transitaire Licence": "Agrément de commissionnaire en douane",
  "Dangerous Goods Handling Certificate": "Certificat de manutention de marchandises dangereuses",
  "EORI Certificate": "Certificat EORI",
  "FIATA Membership": "Adhésion à la FIATA",
  "Freight Forwarder Licence": "Agrément de transitaire",
  "IATA Cargo Agent Accreditation": "Agrément d'agent de fret IATA",
  "Insurance Policy (liability, cargo, fleet)": "Police d'assurance (responsabilité, marchandises, flotte)",
  "Intra-community VAT Certificate": "Attestation de TVA intracommunautaire",
  "Register of Shareholders": "Registre des actionnaires",
  "Registered Office Lease or Title Deed": "Bail ou titre de propriété du siège social",
  "Shipping Agency Licence": "Agrément de consignataire de navires",
  "Social Security Registration (CNPS / URSSAF)": "Immatriculation à la sécurité sociale (CNPS / URSSAF)",
  "Tax Clearance (Attestation de non-redevance)": "Attestation de non-redevance",
  "Tax Registration Certificate (NIU / VAT)": "Attestation d'immatriculation fiscale (NIU / TVA)",
  "Trade Register Extract (RCCM / K-bis)": "Extrait du registre du commerce (RCCM / Kbis)",
  "Transport Operating Licence": "Licence de transport",
  "Customs Authorisation": "Autorisation douanière",
  "Partnership application profile": "Dossier de candidature au partenariat",
  "Withholding-Tax Certificate": "Attestation de retenue à la source",
};

/** `client_type`. */
const CLIENT_CATEGORIES = {
  "Shipper": "Chargeur",
  "Consignee": "Destinataire",
  "Both": "Chargeur et destinataire",
  "Business Partner": "Partenaire commercial",
};

/** `supplier_type`. */
const SUPPLIER_CATEGORIES = {
  "Transporter": "Transporteur",
  "Shipping Line": "Compagnie maritime",
  "Customs Broker": "Commissionnaire en douane",
  "Airline": "Compagnie aérienne",
  "Water Supplier": "Fournisseur d'eau",
  "Electricity Supplier": "Fournisseur d'électricité",
  "Internet Supplier": "Fournisseur d'accès à Internet",
  "Office Maintenance": "Entretien des bureaux",
  "Office Supplies": "Fournitures de bureau",
  "Port / RTC": "Port / RTC",
  "Customs": "Douane",
  "SGS": "SGS",
  "Service Provider": "Prestataire de services",
  "Other": "Autre",
};

/** `name` in `lang`, from one of the lists above; a name that is not in it, as it is. */
function sayName(list, name, lang) {
  const given = name || "";
  return lang === "fr" && Object.prototype.hasOwnProperty.call(list, given) ? list[given] : given;
}

exports.DOCUMENT_TYPES = DOCUMENT_TYPES;
exports.CLIENT_CATEGORIES = CLIENT_CATEGORIES;
exports.SUPPLIER_CATEGORIES = SUPPLIER_CATEGORIES;
exports.sayName = sayName;
