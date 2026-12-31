/**
 * Whether a screen can be shared in this call of two, and what its own screen shows of
 * it (guide, chapter G5). The surfaces are in pair-show-here.tsx.
 */
import { useCallCapabilities } from "./call-capabilities";
import type { SessionState } from "./call-session";
import { useShownScreen, type ShownOnStage } from "./group-show-here";
import { pairShow, usePairCall } from "./pair-show";

/** Offered where the server would do it: the company has group calls, the call
 *  server is there, and the call is not on hold. */
export const useCanShare = ({ phase, hold }: Pick<SessionState, "phase" | "hold">): boolean =>
  useCallCapabilities()?.group?.available === true && phase === "in_call" && !hold;

/** On the call's own screen. */
export function useSharedOnCall({ phase, hold, recordingEnabled, recordingStarted }: SessionState): Omit<ShownOnStage, "shareItem"> {
  const ready = useCanShare({ phase, hold });
  const { shareItem: _none, ...shown } = useShownScreen({
    show: pairShow, call: usePairCall(), ready,
    recording: { said: recordingEnabled, started: recordingStarted, group: false },
  });
  return phase === "in_call" ? shown : {};
}
