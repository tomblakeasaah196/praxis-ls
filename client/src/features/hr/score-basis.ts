/**
 * What an AI score was based on, said the same way everywhere it is shown.
 *
 * The top of the candidate page read "Full CV read" from one field while the
 * assessment card under it read "Scored without the CV" from another, about the
 * same score. One function answers for both.
 *
 *   estimate      arithmetic over the form; the CV has not been opened
 *   waiting       the AI could not be reached for the CV; running it again will
 *   no_provider   nobody has set up document reading for this workspace
 *   unreadable    the file itself would not open
 *   no_cv         there is no CV on the application
 *   full          the CV was read
 */
import { tr, tv } from "@/lib/i18n";
import type { AiBreakdown } from "@/lib/hr-api";

export type ScoreBasis = "none" | "estimate" | "waiting" | "no_provider" | "unreadable" | "no_cv" | "full";

type Scored = {
  ai_score?: number | null;
  ai_provisional?: boolean | null;
  ai_breakdown?: AiBreakdown | null;
  cv_vault_id?: string | null;
};

export function scoreBasis(a: Scored): ScoreBasis {
  if (typeof a.ai_score !== "number") return "none";
  const b = a.ai_breakdown || {};
  if (b.cv_unread_reason === "no_provider") return "no_provider";
  if (b.cv_unread_reason === "ai_unavailable") return "waiting";
  if (a.ai_provisional !== false) return "estimate";
  if (b.cv_read === false) return a.cv_vault_id ? "unreadable" : "no_cv";
  return "full";
}

/** The one line that must be read with the figure. */
export function scoreBasisLine(a: Scored): string {
  const against = a.ai_breakdown?.against_title || null;
  switch (scoreBasis(a)) {
    case "none":
      return tr("Not scored yet.");
    case "estimate":
      return tr("Estimate from the form only: the CV has not been read.");
    case "waiting":
      return tr("Estimate for now: the AI was unavailable, so the CV has not been read. Score again later.");
    case "no_provider":
    case "unreadable":
      return tr("Scored without the CV: see Read More.");
    case "no_cv":
      return tr("Scored on the form alone: there is no CV on file.");
    default:
      return against ? tv("Full CV read, against {{role}}.", { role: against }) : tr("Full CV read.");
  }
}

/** The same, short enough to sit under a figure. */
export function scoreBasisHint(a: Scored): string | undefined {
  const against = a.ai_breakdown?.against_title || null;
  switch (scoreBasis(a)) {
    case "none":
      return undefined;
    case "estimate":
    case "waiting":
      return tr("Estimate, CV not read");
    case "full":
      return against ? tv("Against {{role}}", { role: against }) : tr("Full CV read");
    default:
      return tr("Scored without the CV");
  }
}
