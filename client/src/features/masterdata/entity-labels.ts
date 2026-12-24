/**
 * What a person reads for the corporate entity's coded values (audit rows
 * E-03, E-09, E-14).
 *
 * The dossier used to run every code through `enumLabel`, which sentence-cases
 * a token whatever it is: "OHADA" became "Ohada", "US_GAAP" "Us gaap", and a
 * tax kind of INCOME printed as INCOME. Acronyms, framework names and
 * statutory vocabulary are not words to be humanised; they have names, and the
 * names live here, once, for the dossier, the form and the drills.
 *
 * The lifecycle table itself is NOT redeclared: it comes from the shared
 * schema (`entityCommon.LIFECYCLE_TRANSITIONS`), the same object the API's
 * `assertTransition` refuses with, so the Change Status dialog cannot offer a
 * move the server refuses.
 */
import { entityCommon, taxRegimes } from "@shared";
import { labelOf } from "@/lib/format";
import { localName, tr, trc, tv } from "@/lib/i18n";
import type { RenewalItem } from "@/lib/masterdata-api";
import { monthName } from "@/lib/months";
import { documentTypeName } from "@/lib/names";

/* ── Lifecycle ─────────────────────────────────────────────────────────── */

export type Lifecycle =
  | "DRAFT"
  | "PENDING_REVIEW"
  | "ACTIVE"
  | "SUSPENDED"
  | "DEACTIVATED"
  | "ARCHIVED";

/** "Pending Review", "Archived": a status pill is chrome, so Title Case. */
export const lifecycleLabel = (s?: string | null): string =>
  labelOf(entityCommon.LIFECYCLE_LABELS, s, "entity");

/** The moves the server allows from `current`, in the table's order. */
export const allowedMoves = (current?: string | null): Lifecycle[] =>
  [...(entityCommon.LIFECYCLE_TRANSITIONS[current || "ACTIVE"] || [])] as Lifecycle[];

/** A move into this state needs a written reason (the API refuses one without). */
export const needsReason = (s?: string | null): boolean =>
  !!s && entityCommon.LIFECYCLE_REASON_REQUIRED.includes(s);

/** Nothing leaves this state: the dialog marks it Permanent before it is chosen. */
export const isFinal = (s?: string | null): boolean =>
  !!s && (entityCommon.LIFECYCLE_TRANSITIONS[s] || []).length === 0;

/* ── Accounting framework ──────────────────────────────────────────────── */

export const FRAMEWORKS: { value: string; label: string }[] = [
  { value: "OHADA", label: "OHADA (SYSCOHADA révisé)" }, // @prose:keep the standard's own French name
  { value: "IFRS", label: "IFRS" },
  { value: "IFRS_SME", label: "IFRS for SMEs" },
  { value: "US_GAAP", label: "US GAAP" },
  { value: "FR_PCG", label: "France: Plan Comptable Général" },
  { value: "UK_GAAP", label: "UK GAAP" },
  { value: "LOCAL_OTHER", label: "Other Local Framework" },
];

/** The short name a pill or a table cell carries: "OHADA", "US GAAP". */
const FRAMEWORK_SHORT: Record<string, string> = {
  OHADA: "OHADA",
  IFRS: "IFRS",
  IFRS_SME: "IFRS for SMEs",
  US_GAAP: "US GAAP",
  FR_PCG: "French PCG",
  UK_GAAP: "UK GAAP",
  LOCAL_OTHER: "Local",
};

export const frameworkLabel = (code?: string | null): string =>
  (code && FRAMEWORK_SHORT[code] && trc(FRAMEWORK_SHORT[code], "framework")) || (code ? code.replace(/_/g, " ") : "");

/* ── Tax ───────────────────────────────────────────────────────────────── */

export const TAX_KIND_LABEL: Record<string, string> = {
  VAT: "VAT",
  INCOME: "Income Tax",
  WHT: "Withholding Tax",
  PAYROLL: "Payroll Taxes",
  CUSTOMS: "Customs Duties",
  LOCAL: "Local Taxes",
  OTHER: "Other",
};

export const taxKindLabel = (k?: string | null): string => labelOf(TAX_KIND_LABEL, k);

/** "Actual earnings (REEL)": the regime's name, with the code a filing uses. */
export function regimeLabel(code?: string | null): string {
  if (!code) return "";
  const r = taxRegimes.byCode(code);
  return r ? `${localName(r.label_en, r.label_fr)} (${r.code})` : code;
}


/**
 * The period an obligation covers, as a person names it: "Mar 2026",
 * "Q1 2026", "May-Jun 2026", "2026". The generator writes `2026-03`,
 * `2026-Q1`, `2026-B3` and `2026` (corporate_entity.tax-calendar.periodCode).
 */
export function periodLabel(code?: string | null): string {
  const s = String(code || "");
  if (!s) return "";
  let m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${monthName(Number(m[2]), "short")} ${m[1]}` : `${m[2]} ${m[1]}`;
  m = /^(\d{4})-Q([1-4])$/.exec(s);
  if (m) return tv("Q{{quarter}} {{year}}", { quarter: m[2], year: m[1] });
  m = /^(\d{4})-B([1-6])$/.exec(s);
  if (m) {
    const first = Number(m[2]) * 2 - 1;
    return `${monthName(first, "short")}-${monthName(first + 1, "short")} ${m[1]}`;
  }
  m = /^(\d{4})-P(\d+)$/.exec(s);
  if (m) return tv("Period {{number}}, {{year}}", { number: m[2], year: m[1] });
  return s;
}

/** The obligations whose words carry an acronym: humanizing VAT_RETURN read "Vat return". */
const OBLIGATION_LABEL: Record<string, string> = {
  VAT_RETURN: "VAT Return",
  IS_INSTALMENT: "Corporate Tax Instalment",
};

/** Obligation codes that are names already (DSF, DIPE) stay as they are. */
export const obligationLabel = (o?: string | null): string =>
  o && !OBLIGATION_LABEL[o] && /^[A-Z]{2,5}$/.test(o) ? o : labelOf(OBLIGATION_LABEL, o);

/* ── Renewals ──────────────────────────────────────────────────────────── */

/** The three states a renewal is listed in, on the tiles, the rows and the drill-down. */
export const RENEWAL_STATE: Record<RenewalItem["state"], string> = {
  EXPIRED: "Expired",
  DUE: "Due Now",
  APPROACHING: "Approaching",
};

/** What a renewals line is called: a document by its title or its type, a tax registration by its tax. */
export const renewalLabel = (i: Pick<RenewalItem, "kind" | "label" | "type_code">): string =>
  i.kind === "TAX_REGISTRATION" && i.type_code && i.label.startsWith(i.type_code)
    ? taxKindLabel(i.type_code) + i.label.slice(i.type_code.length)
    : documentTypeName(i.label);

/* ── Addresses ─────────────────────────────────────────────────────────── */

export const ADDRESS_TYPE_LABEL: Record<string, string> = {
  REGISTERED: "Registered Office",
  TRADING: "Trading Address",
  BILLING: "Billing",
  REMITTANCE: "Remittance",
  MAILING: "Postal",
  WAREHOUSE: "Warehouse",
  OTHER: "Other",
};

export const addressTypeLabel = (t?: string | null): string => labelOf(ADDRESS_TYPE_LABEL, t, "address");

/* ── Contacts ──────────────────────────────────────────────────────────── */

/** What a contact is written to about. "HR" and "TAX" are words here, which `enumLabel` leaves as codes. */
export const contactTagLabel = (t?: string | null): string => labelOf({ HR: "HR", TAX: "Tax" }, t, "contact");

/** The address the letterhead prints: the registered office, else the primary. */
export function letterheadAddress<
  A extends { type?: string | null; is_primary?: boolean | null; is_active?: boolean | null },
>(addresses: readonly A[]): A | null {
  const live = addresses.filter((a) => a.is_active !== false);
  return (
    live.find((a) => a.type === "REGISTERED") ||
    live.find((a) => a.is_primary) ||
    null
  );
}

/** "PO Box 4521", « BP 4521 ». A box typed with its own letters ("BP 4521") is not prefixed again. */
export function poBoxLine(box?: string | null): string | null {
  const typed = (box || "").trim();
  if (!typed) return null;
  return /^\p{L}/u.test(typed) ? typed : tv("PO Box {{box}}", { box: typed });
}

/* ── Dossier tabs ──────────────────────────────────────────────────────── */

/**
 * What each dossier tab is CALLED on screen, as distinct from its VALUE (the
 * `?tab=` parameter and deep-link target, which keeps its old spelling so
 * `?tab=Banking %26 treasury` keeps working). Shared with the letterhead
 * studio, whose "Edit in …" button names the tab a block is fed from.
 */
export const ENTITY_TAB_LABEL: Record<string, string> = {
  "Identity & registrations": "Identity & Registrations",
  "Tax & jurisdiction": "Tax & Jurisdiction",
  "People & shareholding": "People & Shareholding",
  "Contacts & addresses": "Contacts & Addresses",
  "Banking & treasury": "Banking & Treasury",
  "Working calendar": "Working Calendar",
  "Public story": "Public Story",
};

export const entityTabLabel = (tab: string): string => tr(ENTITY_TAB_LABEL[tab] ?? tab);

/* ── Times ─────────────────────────────────────────────────────────────── */

/**
 * Minutes since midnight, or NaN for something that is not a time. The
 * working calendar compares hours as numbers (E-10): as strings "9:00" sorted
 * after "17:00", so a day typed without its leading zero was refused as
 * closing before it opened.
 */
export const minutesOf = (v: string): number => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || "").trim());
  if (!m) return Number.NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h > 23 || min > 59 ? Number.NaN : h * 60 + min;
};
