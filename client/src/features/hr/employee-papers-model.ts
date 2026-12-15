/**
 * How a person's papers state (15280) is named and coloured, wherever it is
 * drawn: the 360's header, its Documents tab and the roster's chips.
 */
import type { Tone } from "@/components/ui/pill";
import type { PapersState } from "@/lib/hr-api";

export const PAPERS_STATE_LABEL: Record<PapersState, string> = {
  COMPLETE: "Papers Complete",
  MISSING: "Papers Missing",
  TO_CHECK: "Papers to Check",
  EXPIRING: "Papers Expiring",
};

export const PAPERS_STATE_TONE: Record<PapersState, Tone> = {
  COMPLETE: "ok",
  MISSING: "bad",
  TO_CHECK: "blue",
  EXPIRING: "warn",
};
