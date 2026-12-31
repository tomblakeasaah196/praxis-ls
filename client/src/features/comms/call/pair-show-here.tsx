/**
 * A shared screen on the surfaces of a call of two (guide, chapter G5): the same drawing
 * as in a group, with this call's own facts.
 */
import { Button } from "@/components/ui/button";
import { MonitorIcon } from "@/components/ui/icons";
import { tr } from "@/lib/i18n";
import { useCallCapabilities } from "./call-capabilities";
import type { SessionState } from "./call-session";
import { useShown } from "./group-show";
import { useShownScreen, type ShownOnStage } from "./group-show-here";
import { ShownLineOf, ShownOnLock } from "./group-show-surfaces";
import { pairShow, usePairCall } from "./pair-show";
import { canShow } from "./screen-capture";

/** Offered where the server would do it: the company has group calls, the call
 *  server is there, and the call is not on hold. */
const useCanShare = ({ phase, hold }: Pick<SessionState, "phase" | "hold">): boolean =>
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

/** On its line in the conversation, where a call of two begins: the choice itself is
 *  on the call's own screen. */
export function ShareFromLine({ call }: { call: Pick<SessionState, "phase" | "hold"> }) {
  const ready = useCanShare(call);
  const { mine, busy } = useShown(pairShow);
  const shared = usePairCall()?.presenter_id;
  if (!ready || mine || busy || shared || !canShow()) return null;
  return (
    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => pairShow.showAgain()} aria-label={tr("Share Screen")} icon={null}>
      <MonitorIcon width={15} height={15} />
    </Button>
  );
}

/** On its bar, and on its line in the conversation. */
export const SharedLine = () => <ShownLineOf show={pairShow} call={usePairCall()} />;
export const SharedOnLock = () => <ShownOnLock show={pairShow} />;
