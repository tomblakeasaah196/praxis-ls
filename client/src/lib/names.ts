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
import { countries, currencies, moduleNames, shippedNames } from "@shared";
import { currentLocale, screenLang, tr, trc, tv } from "./i18n";
import { fold } from "./search-match";

type Kind = "region" | "currency";
const books: Partial<Record<Kind, Intl.DisplayNames>> = {};

/**
 * "dollar canadien" → "Dollar canadien"; null for a code the browser does not know.
 * "franc CFA (BEAC)" loses its brackets: a list of currencies puts the name in some of its own.
 */
function french(kind: Kind, code: string): string | null {
  try {
    books[kind] ||= new Intl.DisplayNames(["fr"], { type: kind, fallback: "none" });
    const name = books[kind]?.of(code)?.replace(/ \((BEAC|BCEAO)\)$/, " $1");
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

/** The names a new company's list starts with, where they are not the catalogue's (migrations/seeds/9005_seed_currency.sql). */
// @french:keep compared with the name on the list, never shown from here
const FIRST_LIST: Record<string, string> = { XAF: "CFA Franc BEAC" };

/**
 * "Euro" for EUR. `given` is the name on the company's own currency list: one
 * somebody typed is kept, one Praxis filled in is translated.
 */
export function currencyName(code?: string | null, given?: string | null): string {
  const c = String(code || "").trim().toUpperCase();
  const shipped = currencies.CATALOGUE.find((x) => x.code === c)?.name;
  if (given && given !== shipped && given !== FIRST_LIST[c]) return given;
  return (inFrench() && french("currency", c)) || given || shipped || c;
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

/** A role Praxis ships in the reader's language; one the company named, as typed. */
export const roleName = (name?: string | null): string =>
  name && SHIPPED_ROLES.has(name) ? tr(name) : name || "";

/**
 * What each role is called where one is chosen or read beside others. A company
 * may name a role "Accountant" next to the one Praxis ships: the two read the
 * same, and only one of them has the people. Which is which is said then, and
 * by their code when that is not enough.
 */
export function roleLabels(
  roles: readonly { role_id: string; code?: string | null; name: string; is_system?: boolean }[],
): Map<string, string> {
  const alike = (of: (r: (typeof roles)[number]) => string) => {
    const seen = new Map<string, number>();
    for (const r of roles) seen.set(of(r), (seen.get(of(r)) ?? 0) + 1);
    return (r: (typeof roles)[number]) => (seen.get(of(r)) ?? 0) > 1;
  };
  const named = (r: (typeof roles)[number]) => roleName(r.name);
  const origin = (r: (typeof roles)[number]) =>
    r.is_system ? tv("{{role}} (starter role)", { role: named(r) }) : tv("{{role}} (your company's own)", { role: named(r) });
  const sameName = alike(named);
  const sameOrigin = alike(origin);
  return new Map(
    roles.map((r) => [
      r.role_id,
      !sameName(r) ? named(r) : sameOrigin(r) && r.code ? `${named(r)} (${r.code})` : origin(r),
    ]),
  );
}

/** The five categories of treasury account every company starts with; the others are its own. */
const SHIPPED_ACCOUNT_CATEGORIES = new Set(["Bank", "Cash", "Petty Cash", "MTN Mobile Money", "Orange Money"]);

/** The approval chains every company starts with. One a person named is said as typed. */
const SHIPPED_CHAINS = new Set([
  "Account opening approval",
  "Advance Receipts",
  "Bank Letters",
  "Cash request",
  "Cash request, second approval",
  "Client change approval",
  "Corporate entity change approval",
  "Costing",
  "Credit Notes",
  "Delivery Note",
  "Final invoice",
  "Goods Received Notes",
  "Leave request",
  "Payment Receipts",
  "Payment Reminders",
  "Payment request, before payment",
  "Payment request, step 1: check",
  "Payment request, step 2: approval",
  "Payroll run",
  "Purchase order",
  "Purchase request",
  "Quotation",
  "Stock Counts",
  "Supplier change approval",
  "Supplier invoice",
  "Supporting Bills",
  "Transit Order",
  "Treasury account change approval",
  "Trip Sheets",
  "Warehouse Receipts",
  "Work Orders",
]);

/** "Cash request submitted": what starts an approval. The list is Praxis's own. */
export const approvalEventName = (name?: string | null): string => (name ? trc(name, "event") : "");

/** "Leave request": an approval chain. One set up from an event carries the event's name until somebody renames it. */
export const chainName = (name?: string | null, event?: string | null): string => {
  if (name && SHIPPED_CHAINS.has(name)) return trc(name, "chain");
  return name && name === event ? approvalEventName(name) : name || "";
};

/** "Billing: Invoices": what a permission is called, from its English name. */
export const permissionName = (name: string): string => {
  const [, french] = Object.values(moduleNames.MODULE_NAMES).find((m) => m.name[0] === name)?.name ?? [];
  return french && currentLocale().startsWith("fr") ? french : name;
};

/** "Petty Cash": a category of treasury account. */
export const accountCategoryName = (label?: string | null): string =>
  label && SHIPPED_ACCOUNT_CATEGORIES.has(label) ? trc(label, "account") : label || "";

/**
 * The names Praxis ships in a company's own lists, whose French the Excel
 * templates say too (packages/shared/data/shipped-names.js). One the company
 * added is said as typed.
 */
const shipped = (list: Readonly<Record<string, string>>, name?: string | null): string => shippedNames.sayName(list, name, screenLang());

/** "Transport Operating Licence": what a client, a supplier, an employee or a corporate entity can hold. */
export const documentTypeName = (name?: string | null): string => shipped(shippedNames.DOCUMENT_TYPES, name);
/** "Shipper": the category of a client. */
export const clientCategoryName = (name?: string | null): string => shipped(shippedNames.CLIENT_CATEGORIES, name);
/** "Shipping Line": the category of a supplier. */
export const supplierCategoryName = (name?: string | null): string => shipped(shippedNames.SUPPLIER_CATEGORIES, name);
