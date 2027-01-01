/**
 * The words and colours of a discipline case, in one place for every screen
 * that shows one: Discipline, the employee's page and My HR. A sanction read
 * "In Effect" on one, "Active" on another and "In Force" on the third (TIM-46).
 */
import { tr, trc, tv } from "@/lib/i18n";
import { dateFmt, todayISO } from "@/lib/format";
import type { Tone } from "@/components/ui/pill";
import type { hrDiscipline } from "@praxis/shared";
import { dayQuerySubject } from "./written-by-praxis";

const SANCTION_TYPE: Record<string, string> = {
  WARNING: "Warning",
  REPRIMAND: "Reprimand",
  SUSPENSION: "Suspension",
  DEMOTION: "Demotion",
  DISMISSAL: "Dismissal",
  // Still on file from before 4 Dec 2026; no longer issued.
  FINE: "Fine",
};
const SANCTION_STATUS: Record<string, { label: string; tone: Tone }> = {
  PROPOSED: { label: "Prepared", tone: "warn" },
  PENDING_APPROVAL: { label: "Awaiting Approval", tone: "orange" },
  ACTIVE: { label: "In Effect", tone: "bad" },
  ENDED: { label: "Ended", tone: "mute" },
  LIFTED: { label: "Lifted", tone: "mute" },
  REJECTED: { label: "Declined", tone: "mute" },
  DROPPED: { label: "Dropped", tone: "mute" },
};
export const sanctionTypeLabel = (type?: string | null) => (type ? tr(SANCTION_TYPE[type] || type) : "");
/** Approved for a later day: decided, and not applying yet. It read "In Effect"
 *  from the approval, days before the suspension began (23/12/2026). */
const upcoming = (status?: string | null, from?: string | null) => status === "ACTIVE" && Boolean(from) && String(from).slice(0, 10) > todayISO();
/** `from` is the sanction's first day, so one that has not begun says so. */
export const sanctionStatusLabel = (status?: string | null, from?: string | null) =>
  !status ? "" : upcoming(status, from) ? tr("Upcoming") : trc(SANCTION_STATUS[status]?.label || status, "sanction");
export const sanctionStatusTone = (status?: string | null, from?: string | null): Tone =>
  upcoming(status, from) ? "warn" : (SANCTION_STATUS[status || ""]?.tone ?? "mute");

/** What approving does, said before it is done: now, or on the day it begins. */
export function sanctionApprovalEffect(from?: string | null): string {
  return upcoming("ACTIVE", from)
    ? tv("It takes effect on {{date}}. The employee is told in My HR now.", { date: dateFmt(from) })
    : tr("It takes effect now and the employee is told in My HR.");
}

/** What a weekly lateness query is about, as data (15682). Null on a query
 *  somebody wrote, and on the weekly ones sent before 22 Dec 2026. */
export type LateWeek = {
  week_start: string;
  week_end: string;
  total_minutes: number;
  waived?: number;
  days: hrDiscipline.LateDay[];
};

/** What a query is called: the ones Praxis raises are named again in the reader's language. */
export const querySubject = (subject: string, details?: LateWeek | null): string =>
  details?.days?.length
    ? tv("Weekly lateness, {{from}} to {{to}}", { from: dateFmt(details.week_start), to: dateFmt(details.week_end) })
    : dayQuerySubject(subject);

/** The employee's own page. */
export const personPath = (employeeId: string) => `/hr/employees?focus=${encodeURIComponent(employeeId)}`;
/** The employee page's End Employment step, opened with the reason chosen. */
export const endEmploymentPath = (employeeId: string) => `${personPath(employeeId)}&end=employment&reason=DISMISSAL`;
