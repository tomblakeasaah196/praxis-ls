/**
 * What the three payroll screens share (14790): status names and tones, how a
 * month and an amount are written, which kinds of deduction need a legal
 * instrument, and how Current Run decides what each entity is doing.
 *
 * Its own module, not exports of the screens, so a screen file exports only
 * components and fast refresh keeps working on it.
 */
import type { Tone } from "@/components/ui/pill";
import { currentLocale, tr, trc, tv } from "@/lib/i18n";
import { ApiError } from "@/lib/api-client";
import { addMonths, monthYear } from "@/lib/months";
import { errMsg } from "@/lib/use-resource";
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
/** A payroll's status. "Open" and "Approved" mean something else on a button and on a request, so they are asked for by context. */
export const runStatus = (code: string): string => trc(RUN_STATUS_LABEL[code] || code, "run");

/** A run that still needs somebody: everything but Paid and Rejected. */
export const UNFINISHED = new Set(["OPEN", "COMPUTED", "SUBMITTED", "APPROVED", "VALIDATED"]);

/** Whole francs with the currency: payroll is paid to the franc, so no decimals. */
export function francs(v: unknown): string {
  return `${Math.round(n(v)).toLocaleString(currentLocale())} XAF`;
}

/** "December 2026" or "décembre 2026". */
export const periodLabel = monthYear;

/** The month after a YYYY-MM code. */
export const nextPeriodCode = (code: string) => addMonths(code, 1);

/** "A", "A and B", "A, B and C": how a sentence names people, at most five of them. */
export function nameList(all: (string | null | undefined)[]): string {
  const names = all.filter((x): x is string => !!x);
  const shown = names.length > 5 ? [...names.slice(0, 4), tv("{{n}} others", { n: names.length - 4 })] : names;
  if (shown.length < 2) return shown[0] || "";
  return tv("{{first}} and {{last}}", { first: shown.slice(0, -1).join(", "), last: shown[shown.length - 1] });
}

/** "Germany", or "Allemagne" on a French screen. */
export function countryText(code: string): string {
  try {
    return new Intl.DisplayNames([currentLocale()], { type: "region" }).of(code) || code;
  } catch {
    return code; // @silent:parse not a region code: the code itself says enough
  }
}

type Named = { employee_name?: string | null; currency?: string | null };

/**
 * Why payroll refused, in the reader's language. The server answers in English
 * and names people inside the sentence, so no dictionary can carry it; the code
 * and the people come beside it, and the sentence is written here from those.
 */
export function refusalText(r: { code: string; message: string; fields?: unknown }): string {
  const f = (r.fields || {}) as { employees?: Named[]; country?: string; company?: string };
  const people = Array.isArray(f.employees) ? f.employees : [];
  if (r.code === "RUN_OUT_OF_DATE" && people.length) {
    return tv("Something changed since this payroll was computed: {{names}}. Recompute it, then submit.", {
      names: nameList(people.map((p) => p.employee_name)),
    });
  }
  if (r.code === "SALARY_CURRENCY" && people.length) {
    return tv("Payroll is paid in XAF, and these salaries are in another currency: {{names}}. Change them on the employee page, then compute again.", {
      names: nameList(people.map((p) => `${p.employee_name} (${p.currency})`)),
    });
  }
  if (r.code === "PAYROLL_COUNTRY" && f.country && f.company) {
    return tv("Praxis prepares payroll only for companies in Cameroon. {{company}} is in {{country}}, where other contributions and taxes apply.", {
      company: f.company,
      country: countryText(f.country),
    });
  }
  if (r.code === "PAYROLL_COUNTRY" && f.country) {
    return tv("Praxis prepares payroll only for companies in Cameroon. This one is in {{country}}, where other contributions and taxes apply.", {
      country: countryText(f.country),
    });
  }
  return tr(r.message);
}

/** `errMsg` for a payroll call: the refusals above in the reader's language, and any other as usual. */
export function payrollErrMsg(e: unknown): string {
  if (e instanceof ApiError && ["RUN_OUT_OF_DATE", "SALARY_CURRENCY", "PAYROLL_COUNTRY"].includes(e.code)) {
    return refusalText(e);
  }
  return tr(errMsg(e));
}

/** The first and last month a new schedule may start: from last month, for two years. */
export const scheduleMonths = () => ({ from: addMonths(thisMonth(), -1), to: addMonths(thisMonth(), 24) });

/** Payroll knows Cameroon's rules only (PAY-41). */
export const PAYROLL_COUNTRY = "CM";

/** The other country a company's payroll belongs to, or null when Praxis can prepare it. */
export function foreignPayroll(e: Entity): string | null {
  const country = String(e.payroll_country || e.country_code || PAYROLL_COUNTRY).toUpperCase();
  return country === PAYROLL_COUNTRY ? null : country;
}

export type Entity = {
  entity_id: string;
  country_code?: string | null;
  payroll_country?: string | null;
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
