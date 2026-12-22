/**
 * Words and tones for the pipeline stages, shared by the candidate list, the
 * candidate page and the board. Plain data in a `.ts` file so the components
 * that import it keep fast refresh (react-refresh/only-export-components).
 */
import type { Tone } from "@/components/ui/pill";
import type { Stage } from "@/lib/candidate-api";

export const STAGE_LABEL: Record<Stage, string> = {
  APPLIED: "Applied",
  SHORTLISTED: "Shortlisted",
  INTERVIEWED: "Interviewed",
  HIRED: "Hired",
  REJECTED: "Rejected",
  TALENT_POOL: "Talent Pool",
};

export const STAGE_TONE: Record<Stage, Tone> = {
  APPLIED: "mute",
  SHORTLISTED: "warn",
  INTERVIEWED: "warn",
  HIRED: "ok",
  REJECTED: "bad",
  TALENT_POOL: "mute",
};

export const VERDICT_LABEL = { HIRE: "Hire", NO_HIRE: "No Hire", UNSURE: "Unsure" } as const;
export const VERDICT_TONE: Record<keyof typeof VERDICT_LABEL, Tone> = { HIRE: "ok", NO_HIRE: "bad", UNSURE: "warn" };

export const FORMAT_LABEL = { IN_PERSON: "In Person", PHONE: "Phone", VIDEO: "Video Call" } as const;

/** Common things to ask a candidate for. The request dialog offers these as
 *  ticks and takes anything else typed in. */
export const COMMON_DOCUMENTS = [
  "Updated CV",
  "Diploma or certificate",
  "National ID or passport",
  "References",
  "Proof of address",
  "Portfolio",
] as const;

/** "Marie-Claire Nguema" → "MN", for the avatar disc. */
export function initials(name: string): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] || "";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (a + b).toUpperCase() || "?";
}

/** Where a candidate came from, when Praxis recorded it. Anything typed by a
 *  colleague ("Referral", "Walk-in") is shown as they wrote it. */
const SOURCE_LABEL: Record<string, string> = {
  careers: "Careers page",
  careers_open: "Open application",
  talent_pool: "Talent Pool",
  bench: "Talent Pool",
};
export const sourceLabel = (source: string | null | undefined): string => (source ? SOURCE_LABEL[source] || source : "");

/** Years of experience as somebody says them: the column keeps two decimals,
 *  so "8.00" reads 8 and "2.50" reads 2.5. Null when there is no figure. */
export function yearsText(v: number | string | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : null;
}

/** The length of an interview: "45 min", "1 h", "1 h 30". */
export function lengthText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}`;
}

/** The salary as a figure with its currency, or null. */
export function salaryText(v: number | string | null | undefined, currency?: string | null): string | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return `${new Intl.NumberFormat("en-GB").format(n)}${currency ? ` ${currency}` : ""}`;
}
