import { Pill } from "@/components/ui/pill";
import type { CallTranscriptState } from "@/lib/smartcomm-api";
import { stateBadge } from "./call-labels";

/** The record pipeline's state for one call; renders nothing when certified.
 *  `partial`: of a group, somebody's words are missing and the others' are there. */
export function CallStatePill({ state, partial = false }: { state?: CallTranscriptState | null; partial?: boolean }) {
  const badge = stateBadge(state, partial);
  if (!badge) return null;
  return (
    <Pill tone={badge.tone}>
      <span>{badge.label}</span>
    </Pill>
  );
}
