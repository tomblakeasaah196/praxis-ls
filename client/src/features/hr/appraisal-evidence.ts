/**
 * The evidence behind a rating, in words.
 *
 * The server sends the counts a score was worked out from, under the names the
 * code gives them. A screen printed those as they came ("attainment pct 85",
 * "present days 20"), in English whoever was reading. Each figure has a name
 * here, and so does each reason a KPI has no score at all: a blank or a zero
 * reads as "failed" to somebody skimming twenty rows.
 */
import { tr } from "@/lib/i18n";
import { num as figure, percentFmt } from "@/lib/format";
import type { ReviewLine } from "@/lib/hr-api";

const number = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

const REASONS: Record<string, string> = {
  manual: "Scored by hand",
  no_login: "No Praxis account to own leads",
  no_attendance: "No attendance recorded",
  not_rostered: "Not rostered on any training",
  no_target: "No target set",
  no_actual: "No figure typed yet",
  unknown_source: "Source not understood",
};

/** Why a line has no score from evidence, or null when it has one. */
export function reasonOf(line: Pick<ReviewLine, "ai_rating" | "ai_evidence" | "auto_source">): string | null {
  if (number(line.ai_rating) !== null) return null;
  const reason = (line.ai_evidence as { reason?: string } | null | undefined)?.reason;
  if (reason && REASONS[reason]) return tr(REASONS[reason]);
  return line.auto_source ? tr("Not measured yet") : tr(REASONS.manual);
}

/** What each count is, in the order it is worth reading. */
const FIGURES: [key: string, name: string][] = [
  ["present_days", "Days Worked"],
  ["expected_days", "Days Expected"],
  ["on_time_days", "Days on Time"],
  ["late_days", "Days Late"],
  ["absent_days", "Days Absent"],
  ["breaches", "Breaches"],
  ["sanctions", "Sanctions"],
  ["tolerance", "Allowed Without Loss"],
  ["counted", "Counted"],
  ["rostered", "Sessions Booked"],
  ["attended", "Sessions Attended"],
  ["prospects_gained", "Prospects Gained"],
  ["prospects_converted", "Prospects Turned into Clients"],
  ["actual", "Reached"],
  ["target", "Target"],
  ["attainment_pct", "Share of the Target"],
];

/** The counts behind a score: somebody disputing it is entitled to the
 *  arithmetic, not the verdict. */
export function workingOf(evidence: Record<string, unknown> | null | undefined): string | null {
  if (!evidence) return null;
  const parts = FIGURES.flatMap(([key, name]) => {
    const n = number(evidence[key]);
    if (n === null || !Number.isFinite(n)) return [];
    return [`${tr(name)} ${key === "attainment_pct" ? percentFmt(n) : figure(n)}`];
  });
  return parts.length ? parts.join(" · ") : null;
}

/** A rating on its KPI's own scale: "4 / 5", "8 / 10". */
export function onScale(rating: unknown, scale: unknown): string {
  const n = number(rating);
  return n === null ? "" : `${figure(n)} / ${figure(number(scale) || 5)}`;
}
