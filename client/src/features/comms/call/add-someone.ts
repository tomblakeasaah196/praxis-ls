/**
 * Add Someone on a call of two (guide §3.7): it becomes a group once the new
 * person answers. Offered only where the server would do it: the company has
 * group calls, the call server is there, and neither this call nor another one
 * of mine is on hold.
 */
import * as React from "react";
import { useCallCapabilities } from "./call-capabilities";
import { myUserId, type SessionState } from "./call-session";
import { addPeople, clearGroupProblem, useGroupPart } from "./group-session";
import type { AddToCall } from "./group-add-panel";
import { isOnStage, placesLeft } from "./group-view";

export function useAddSomeone(direct: SessionState): { onAdd?: () => void; adding: AddToCall | null } {
  const group = useCallCapabilities()?.group ?? null;
  const growing = useGroupPart((s) => (s.phase === "growing" ? s.call : null));
  const busy = useGroupPart((s) => s.busy);
  const problem = useGroupPart((s) => s.problem);
  const [open, setOpen] = React.useState(false);
  const { call, phase, hold, parked } = direct;
  const id = call?.call_id ?? null;
  React.useEffect(() => {
    setOpen(false);
  }, [id, phase]);

  const places = growing ? placesLeft(growing) : (group?.max_people ?? 0) - 2;
  const may = !!group?.available && !!call && phase === "in_call" && !hold && !parked && places > 0;
  if (!may) return { adding: null };
  const two = [call.caller_id, call.callee_id, myUserId()].filter((x): x is string => !!x);
  return {
    onAdd: () => setOpen(true),
    adding: open ? {
      exclude: [...new Set([...two, ...(growing?.people ?? []).filter(isOnStage).map((p) => p.user_id)])],
      places,
      busy,
      problem,
      onAdd: (people) => void addPeople(people.map((p) => p.user_id)).then((done) => done && setOpen(false)),
      onClose: () => {
        setOpen(false);
        clearGroupProblem();
      },
    } : null,
  };
}
