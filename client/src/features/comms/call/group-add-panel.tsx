/**
 * Add Someone, inside the call's own screen (guide §3.7, §3.12).
 *
 * It takes the place of the faces while it is open, and the call's keys stay
 * under it: whoever is choosing a colleague can still mute or leave. A window of
 * its own would have opened under the call, which floats above every window.
 *
 * Any colleague can be added, whether or not they are in the conversation, as
 * long as there is a place left. The picker is the one of Add People.
 */
import * as React from "react";
import { tn, tr, trc } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ArrowLeftIcon } from "@/components/ui/icons";
import type { Colleague } from "@/lib/smartcomm-api";
import { PeoplePicker } from "../chat/people-picker";

export type AddToCall = {
  /** Who is already on it or being called: not offered again. */
  exclude: string[];
  /** How many more fit. */
  places: number;
  busy?: boolean;
  problem?: string | null;
  onAdd: (people: Colleague[]) => void;
  onClose: () => void;
};

export function GroupAddPanel({ exclude, places, busy = false, problem = null, onAdd, onClose, className }: AddToCall & { className?: string }) {
  const [picked, setPicked] = React.useState<Colleague[]>([]);
  const back = React.useRef<HTMLButtonElement>(null);
  // Whoever opened it with the keyboard goes on from here, and not from the top of the page.
  React.useEffect(() => back.current?.focus(), []);
  const toggle = (person: Colleague) =>
    setPicked((list) => (list.some((p) => p.user_id === person.user_id)
      ? list.filter((p) => p.user_id !== person.user_id)
      : list.length < places ? [...list, person] : list));

  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)} data-call-add-panel="">
      <div className="flex items-center gap-2">
        <Button ref={back} variant="ghost" size="icon" className="tap-44 -ml-2 h-8 w-8" onClick={onClose} aria-label={tr("Back to the Call")} icon={null}>
          <ArrowLeftIcon width={16} height={16} />
        </Button>
        <h3 className="min-w-0 flex-1 text-base font-semibold">{trc("Add Someone", "call")}</h3>
        <p className="flex-none text-label text-muted-foreground" aria-live="polite">
          {tn(places - picked.length, "{{n}} place left", "{{n}} places left")}
        </p>
      </div>
      <PeoplePicker
        selected={picked}
        onToggle={toggle}
        exclude={exclude}
        avatar={(p) => <Avatar name={p.full_name || p.email} src={p.avatar_ref} size="sm" className="h-6 w-6" />}
      />
      {problem && <Callout tone="bad">{problem}</Callout>}
      {/* @access:open whoever is on a call may add to it: POST /calls/:id/people needs only the Calls view and a place on that call. */}
      <Button variant="confirm" loading={busy} disabled={!picked.length} onClick={() => onAdd(picked)} icon={null} className="w-full">
        {picked.length ? tn(picked.length, "Call {{n}} Person", "Call {{n}} People") : tr("Add to the Call")}
      </Button>
    </div>
  );
}
