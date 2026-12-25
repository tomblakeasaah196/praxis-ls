/**
 * Names that are not a screen's own words, in the reader's language.
 *
 * Countries and currencies are named from their code. The browser knows both
 * lists in French (Intl.DisplayNames), so the dictionary does not carry them.
 * English keeps the names in Praxis's own lists (packages/shared/data), which
 * the documents and the Excel files use too.
 *
 * What a company typed is its own: only a name Praxis ships is translated.
 */
import { countries, currencies } from "@shared";
import { currentLocale, tr, tv } from "./i18n";
import { fold } from "./search-match";

type Kind = "region" | "currency";
const books: Partial<Record<Kind, Intl.DisplayNames>> = {};

/** "dollar canadien" → "Dollar canadien"; null for a code the browser does not know. */
function french(kind: Kind, code: string): string | null {
  try {
    books[kind] ||= new Intl.DisplayNames(["fr"], { type: kind, fallback: "none" });
    const name = books[kind]?.of(code);
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : null;
  } catch {
    // @silent:parse not a country's or a currency's code: it is shown as it is
    return null;
  }
}

const inFrench = () => currentLocale().startsWith("fr");

/** "Cameroon" or "Cameroun" for CM; a code nobody knows is shown as itself. */
export function countryName(code?: string | null): string {
  const c = String(code || "").trim().toUpperCase();
  if (!c) return "";
  return (inFrench() && french("region", c)) || countries.byCode(c)?.name || c;
}

/**
 * "Euro" for EUR. `given` is the name on the company's own currency list: one
 * somebody typed is kept, one Praxis filled in is translated.
 */
export function currencyName(code?: string | null, given?: string | null): string {
  const c = String(code || "").trim().toUpperCase();
  const shipped = currencies.CATALOGUE.find((x) => x.code === c)?.name;
  if (given && given !== shipped) return given;
  return (inFrench() && french("currency", c)) || shipped || given || c;
}

/** What a search box compares: the name in both languages, and the code, without accents. */
export const countryTerms = (code: string): string =>
  fold(`${code} ${countries.byCode(code)?.name ?? ""} ${french("region", code) ?? ""}`);
export const currencyTerms = (code: string): string =>
  fold(`${code} ${currencies.CATALOGUE.find((x) => x.code === code)?.name ?? ""} ${french("currency", code) ?? ""}`);

/** The roles every company starts with (migrations/seeds/9020_seed_rbac_events.sql). */
export const SHIPPED_ROLES: ReadonlySet<string> = new Set([
  "Tenant Super Admin",
  "CEO / Executive",
  "Management",
  "Finance / Treasury",
  "Accountant",
  "Sales / CRM",
  "Operations",
  "Warehouse (WMS)",
  "Fleet",
  "Procurement",
  "Human Resources",
]);

/**
 * "Chrome on Windows", as the server reads a browser (webauthn.service.js
 * labelFromUserAgent), in the reader's language. A name somebody gave their
 * device is left as they gave it.
 */
export function deviceName(name?: string | null): string {
  const m = /^(Edge|Opera|Firefox|Chrome|Safari) on (iPhone|iPad|Android|macOS|Windows|ChromeOS|Linux)$/.exec(name || "");
  return m ? tv("{{browser}} on {{system}}", { browser: m[1], system: m[2] }) : name || "";
}

/** A role Praxis ships in the reader's language; one the company named, as typed. */
export const roleName = (name?: string | null): string =>
  name && SHIPPED_ROLES.has(name) ? tr(name) : name || "";

/**
 * The document types every company starts with, for a client, a supplier, an
 * employee or a corporate entity (`party_document_type`, in the migrations).
 */
export const SHIPPED_DOCUMENT_TYPES: ReadonlySet<string> = new Set([
  "Bank RIB",
  "Business Licence / RCCM",
  "Contract / Agreement",
  "Identification (ID / Passport)",
  "Insurance Certificate",
  "Other",
  "Power of Attorney",
  "Tax Residency Certificate",
  "Taxpayer Card (NIU)",
  "Attestation of Fiscal Compliance (Attestation de conformité fiscale)",
  "Bank RIB / account proof",
  "Birth certificate",
  "CNPS registration",
  "Criminal record extract",
  "Curriculum vitae",
  "Diploma / certificate",
  "Driving licence",
  "Medical certificate of fitness",
  "National ID card (CNI) / Passport",
  "Other staff document",
  "Passport photograph",
  "Signed employment contract",
  "Work / residence permit",
  "AEO / Trusted Trader Certificate",
  "Articles of Association / Statuts",
  "Audited Financial Statements",
  "Bank Attestation / RIB",
  "Beneficial Ownership Declaration",
  "Board Resolution / Signatory Mandate",
  "Bonded Warehouse Licence",
  "Business Licence (Patente)",
  "Certificate of Incorporation",
  "Customs Bond / Caution en douane",
  "Customs Broker / Transitaire Licence",
  "Dangerous Goods Handling Certificate",
  "EORI Certificate",
  "FIATA Membership",
  "Freight Forwarder Licence",
  "IATA Cargo Agent Accreditation",
  "Insurance Policy (liability, cargo, fleet)",
  "Intra-community VAT Certificate",
  "Register of Shareholders",
  "Registered Office Lease or Title Deed",
  "Shipping Agency Licence",
  "Social Security Registration (CNPS / URSSAF)",
  "Tax Clearance (Attestation de non-redevance)",
  "Tax Registration Certificate (NIU / VAT)",
  "Trade Register Extract (RCCM / K-bis)",
  "Transport Operating Licence",
  "Customs Authorisation",
  "Partnership application profile",
  "Withholding-Tax Certificate",
]);

/** A document type Praxis ships in the reader's language; one the company added, as typed. */
export const documentTypeName = (name?: string | null): string =>
  name && SHIPPED_DOCUMENT_TYPES.has(name) ? tr(name) : name || "";
