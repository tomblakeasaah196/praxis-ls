/**
 * Something in a minimised call waits for this person's press: another call, a
 * microphone or a sound the device holds back, a screen of theirs that is being
 * shown. Then it does not shrink to a button over it (docked-call.tsx). The
 * lines themselves are in call-beside.tsx and group-show-surfaces.tsx.
 */
import { useCall } from "./call-session";
import { groupShow, useGroupPart } from "./group-session";
import { useShown } from "./group-show";
import { pairShow } from "./pair-show";
import { canShow } from "./screen-capture";

export function useNeedsMe(group: boolean): boolean {
  const { phase, waitingCaller, parked, hold, micNeedsTap } = useCall();
  const { mine, lost } = useShown(group ? groupShow : pairShow);
  const asks = useGroupPart((s) => !!s.invite || (s.phase === "growing" && !!s.cut) || (group && (s.micNeedsTap || s.audioBlocked)));
  if (asks || mine || (lost && canShow())) return true;
  return !group && phase === "in_call" && ((!!waitingCaller && !parked) || (!!hold?.me && micNeedsTap));
}
