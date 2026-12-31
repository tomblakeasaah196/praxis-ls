/**
 * A shared screen on the surfaces of a call of two (guide, chapter G5): the same drawing
 * as in a group, with this call's own facts.
 */
import { useCallCapabilities } from "./call-capabilities";
import type { SessionState } from "./call-session";
import { useShownScreen, type ShownOnStage } from "./group-show-here";
import { ShownLineOf, ShownOnLock } from "./group-show-surfaces";
import { pairShow, usePairCall } from "./pair-show";

/** On the call's own screen. Offered where the server would do it: the company has
 *  group calls, the call server is there, and the call is not on hold. */
export function useSharedOnCall({ phase, hold, recordingEnabled, recordingStarted }: SessionState): Omit<ShownOnStage, "shareItem"> {
  const can = useCallCapabilities()?.group?.available === true;
  const { shareItem: _none, ...shown } = useShownScreen({
    show: pairShow, call: usePairCall(), ready: can && phase === "in_call" && !hold,
    recording: { said: recordingEnabled, started: recordingStarted, group: false },
  });
  return phase === "in_call" ? shown : {};
}

/** On its bar, and on its line in the conversation. */
export const SharedLine = () => <ShownLineOf show={pairShow} call={usePairCall()} />;
export const SharedOnLock = () => <ShownOnLock show={pairShow} />;
