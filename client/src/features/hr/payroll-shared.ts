/**
 * What the three payroll screens share (14790): status names and tones, how a
 * month and an amount are written, which kinds of deduction need a legal
 * instrument, and how Current Run decides what each entity is doing.
 *
 * Its own module, not exports of the screens, so a screen file exports only
 * components and fast refresh keeps working on it.
 */
import type { Tone } from "@/components/ui/pill";
import { currentLocale } from "@/lib/i18n";
import type * as api from "@/lib/hr-api";

const n = (v: unknown) => (v == null || v === "" ? 0 : Number(v));

/** What each kind is called on screen. Chrome, so Title Case; tr() carries the French. */
export const DEDUCTION_KIND_LABEL: Record<api.DeductionKind, string> = {
  ADVANCE: "Salary Advance",
  ACOMPTE: "Acompte",
  LOAN: "Staff Loan",
  DAMAGE: "Damage Recovery",
  GARNISHMENT: "Court Attachment",
  OVERPAYMENT: "Overpayment",
  OTHER: "Other",
};

/** Kinds payroll may take only under a signed instrument (salary_advance.service legalWarning). */
const NEEDS_INSTRUMENT = new Set<api.DeductionKind>([
  "GARNISHMENT",
  "ADVANCE",
  "LOAN",
  "DAMAGE",
  "OVERPAYMENT",
  "OTHER",
]);

/** The same rule the server applies, so the screen warns before the run does. */
export function legalWarningFor(kind: api.DeductionKind, basis: api.LegalBasis): string | null {
  if (kind === "GARNISHMENT" && basis !== "COURT_ORDER") return "COURT_ORDER_MISSING";
  if (NEEDS_INSTRUMENT.has(kind) && basis === "NONE") return "NO_INSTRUMENT";
  return null;
}

export const RUN_STATUS_TONE: Record<string, Tone> = {
  OPEN: "mute",
  COMPUTED: "blue",
  SUBMITTED: "warn",
  APPROVED: "warn",
  VALIDATED: "ok",
  DISBURSED: "ok",
  REJECTED: "bad",
};

export const RUN_STATUS_LABEL: Record<string, string> = {
  OPEN: "Open",
  COMPUTED: "Computed",
  SUBMITTED: "Submitted",
  APPROVED: "Approved",
  VALIDATED: "Validated",
  DISBURSED: "Paid",
  REJECTED: "Rejected",
};

/** A run that still needs somebody: everything but Paid and Rejected. */
export const UNFINISHED = new Set(["OPEN", "COMPUTED", "SUBMITTED", "APPROVED", "VALIDATED"]);

/** Whole francs with the currency: payroll is paid to the franc, so no decimals. */
export function francs(v: unknown): string {
  return `${Math.round(n(v)).toLocaleString(currentLocale())} XAF`;
}

/** "December 2026" or "décembre 2026". Month and year only, so no day order to get wrong. */
export function periodLabel(code?: string | null): string {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m) return String(code || "");
  const locale = currentLocale() === "fr-FR" ? "fr-FR" : "en-GB";
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** The month after a YYYY-MM code. */
export function nextPeriodCode(code: string): string {
  const [y, m] = code.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export type Entity = {
  entity_id: string;
  code?: string | null;
  legal_name?: string | null;
  name?: string | null;
};

export const entityName = (e: Entity) => e.legal_name || e.name || e.code || e.entity_id;

/** The current calendar month, YYYY-MM. */
export function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Per entity: its unfinished run, its last run, and the month it would start
 * next. A REJECTED month is started again (the server reopens it), so it is
 * the next month to run rather than the one after it.
 */
export function entityPlans(entities: Entity[], runs: api.PayrollRun[]) {
  const ids = new Set(entities.map((e) => e.entity_id));
  // Runs on an entity the list does not carry (a legacy run with no entity, or
  // an entity this reader cannot see) still get a card: hiding an unfinished
  // month is how one stays unfinished.
  const orphans = new Map<string, Entity>();
  for (const r of runs) {
    const key = r.entity_id || "";
    if (!ids.has(key) && !orphans.has(key)) {
      orphans.set(key, { entity_id: key, legal_name: r.entity_name || null });
    }
  }
  return [...entities, ...orphans.values()].map((entity) => {
    const mine = runs
      .filter((r) => (r.entity_id || "") === entity.entity_id)
      .sort((a, b) => (a.period_code < b.period_code ? 1 : a.period_code > b.period_code ? -1 : 0));
    const open = mine.find((r) => UNFINISHED.has(r.status)) || null;
    const last = mine[0] || null;
    const next = !last ? thisMonth() : last.status === "REJECTED" ? last.period_code : nextPeriodCode(last.period_code);
    return { entity, open, last, next };
  });
}
