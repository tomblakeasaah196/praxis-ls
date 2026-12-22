/**
 * What a leave request says about itself, in one place for every screen that
 * shows one: the Leave queue (HR), My HR (the person) and Approvals (whoever's
 * step it is). The three used to spell the status, the days and the balance
 * each in their own way, and two of them in English only.
 */
import { tr, tv } from "@/lib/i18n";
import { dateFmt, num } from "@/lib/format";
import type { Tone } from "@/components/ui/pill";
import type { LeaveApproval, LeaveQuote, LeaveRequest, LeaveStanding } from "@/lib/hr-api";

const LEAVE_STATUS: Record<string, { label: string; tone: Tone }> = {
  REQUESTED: { label: "Requested", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "bad" },
  CANCELLED: { label: "Cancelled", tone: "mute" },
  TAKEN: { label: "Taken", tone: "blue" },
};
export const leaveStatusLabel = (status: string) => tr(LEAVE_STATUS[status]?.label ?? status);
export const leaveStatusTone = (status: string): Tone => LEAVE_STATUS[status]?.tone ?? "mute";

const LEAVE_KIND: Record<string, { label: string; tone: Tone }> = {
  leave: { label: "Leave", tone: "blue" },
  salary_advance: { label: "Salary Advance", tone: "warn" },
  mission: { label: "Mission", tone: "mute" },
};
export const leaveKindLabel = (kind?: string | null) => tr(LEAVE_KIND[kind || "leave"]?.label ?? String(kind));
export const leaveKindTone = (kind?: string | null): Tone => LEAVE_KIND[kind || "leave"]?.tone ?? "mute";
export const isLeave = (r: { kind?: string | null }) => (r.kind || "leave") === "leave";

/** "1 day", "4.5 days". */
export const daysText = (n: number | string | null | undefined): string => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return tv(v === 1 ? "{{n}} day" : "{{n}} days", { n: num(v) });
};

/** "04 Jan 2027 to 08 Jan 2027", or the one day when it is one day. */
export const periodText = (from?: string | null, to?: string | null): string => {
  const [a, b] = [from, to].map((d) => (d ? dateFmt(d) : ""));
  if (!a || !b || a === b) return a || b;
  return tv("{{from}} to {{to}}", { from: a, to: b });
};

/** Whose turn it is: "Waiting for Ada Mbarga". Null when HR decides it here. */
export const waitingText = (a?: LeaveApproval | null): string | null => {
  if (!a?.on_chain) return null;
  if (a.waiting_for) return tv("Waiting for {{name}}", { name: a.waiting_for });
  return a.line_manager ? tr("Waiting for the line manager") : tr("Waiting for approval");
};

/** Approving this would be refused: it asks for more than there will be. */
export const isShort = (s?: LeaveStanding | null): boolean =>
  Boolean(s && s.limited && !s.allow_negative && s.left !== null && s.left < 0);

/** "7 available for 2026, 4 left after this." Null when the type has no set
 *  number of days: unpaid leave has no balance to state (TIM-43). */
export const standingText = (s?: LeaveStanding | null): string | null => {
  if (!s || !s.limited || s.available === null) return null;
  if (s.left === null) return tv("{{days}} available for {{year}}", { days: daysText(s.available), year: s.year });
  return tv("{{days}} available for {{year}}, {{left}} left after this", {
    days: daysText(s.available), year: s.year, left: num(s.left),
  });
};

/**
 * Where a balance comes from, so "10 days available" is never a sum that does
 * not add up (TIM-42): an imported opening balance and corrections by hand are
 * named beside what was earned and taken.
 */
export const sourceText = (q: {
  earned: number; taken: number; returned?: number; opening?: number; adjustments?: number;
}): string => {
  const signed = (v: number) => (v > 0 ? `+${num(v)}` : num(v));
  return [
    tv("{{n}} earned", { n: num(q.earned) }),
    q.opening ? tv("{{n}} opening balance", { n: signed(q.opening) }) : null,
    tv("{{n}} taken", { n: num(q.taken) }),
    q.returned ? tv("{{n}} returned", { n: num(q.returned) }) : null,
    q.adjustments ? tv("{{n}} corrected by HR", { n: signed(q.adjustments) }) : null,
  ].filter(Boolean).join(", ");
};

/** The sentence under the dates: "This uses 3 days of 2026, 7 left." */
export const costText = (q: LeaveQuote): string | null => {
  if (q.days === null || q.days === 0) return null;
  if (!q.limited || q.left === null) return tv("This uses {{days}}.", { days: daysText(q.days) });
  return tv("This uses {{days}} of {{year}}, {{left}} left.", { days: daysText(q.days), year: q.year, left: num(q.left) });
};

const todayIso = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const iso = (d?: string | null) => String(d || "").slice(0, 10);

/** Where approved leave stands today: what cancelling it can still return. */
export const leavePhase = (r: { starts_on?: string | null; ends_on?: string | null }): "ahead" | "running" | "over" => {
  const today = todayIso();
  if (!iso(r.starts_on) || iso(r.starts_on) >= today) return "ahead";
  return iso(r.ends_on) && iso(r.ends_on) < today ? "over" : "running";
};

/** Can the person it belongs to still stop it? A request that waits can be
 *  withdrawn; approved leave until its last day has passed. */
export const stoppable = (r: Pick<LeaveRequest, "status" | "kind" | "starts_on" | "ends_on">): boolean => {
  if (r.status === "REQUESTED") return true;
  return r.status === "APPROVED" && isLeave(r) && leavePhase(r) !== "over";
};
