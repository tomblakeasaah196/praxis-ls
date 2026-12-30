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
import { tn, tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { ArrowLeftIcon } from "@/components/ui/icons";
import type { Colleague } from "@/lib/smartcomm-api";
import { PeoplePicker } from "../chat/people-picker";
import { fullWords } from "./group-view";

export type AddToCall = {
  /** Who is already on it or being called: not offered again. */
  exclude: string[];
  /** How many more fit, of how many the call holds. Somebody else on the call
   *  may be adding people as well: it can fall while this panel is open. */
  places: number;
  most: number;
  busy?: boolean;
  problem?: string | null;
  onAdd: (people: Colleague[]) => void;
  onClose: () => void;
};

export function GroupAddPanel({ exclude, places, most, busy = false, problem = null, onAdd, onClose, className }: AddToCall & { className?: string }) {
  const [ticked, setPicked] = React.useState<Colleague[]>([]);
  // Whoever is on it by now is not to be called once more.
  const picked = ticked.filter((p) => !exclude.includes(p.user_id));
  const tooMany = picked.length > places;
  const says = places < 1 ? fullWords(most)
    : !tooMany ? problem
    : places === 1 ? tr("Only one place is left now. Choose one person.")
    : tv("Only {{n}} places are left now. Choose {{n}} people.", { n: places });
  const back = React.useRef<HTMLButtonElement>(null);
  // Whoever opened it with the keyboard goes on from here, and not from the top of the page.
  React.useEffect(() => back.current?.focus(), []);
  const toggle = (person: Colleague) =>
    setPicked((list) => (list.some((p) => p.user_id === person.user_id)
      ? list.filter((p) => p.user_id !== person.user_id)
      : picked.length < places ? [...list, person] : list));

  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)} data-call-add-panel="">
      <div className="flex items-center gap-2">
        <Button ref={back} variant="ghost" size="icon" className="tap-44 -ml-2 h-8 w-8" onClick={onClose} aria-label={tr("Back to the Call")} icon={null}>
          <ArrowLeftIcon width={16} height={16} />
        </Button>
        <h3 className="min-w-0 flex-1 text-base font-semibold">{trc("Add Someone", "call")}</h3>
        <p className="flex-none text-label text-muted-foreground" aria-live="polite">
          {tn(tooMany ? places : places - picked.length, "{{n}} place left", "{{n}} places left")}
        </p>
      </div>
      <PeoplePicker
        selected={picked}
        onToggle={toggle}
        exclude={exclude}
        avatar={(p) => <Avatar name={p.full_name || p.email} src={p.avatar_ref} size="sm" className="h-6 w-6" />}
      />
      {says && <Callout tone="bad">{says}</Callout>}
      {/* @access:open whoever is on a call may add to it: POST /calls/:id/people needs only the Calls view and a place on that call. */}
      <Button variant="confirm" loading={busy} disabled={!picked.length || tooMany} onClick={() => onAdd(picked)} icon={null} className="w-full">
        {picked.length ? tn(picked.length, "Call {{n}} Person", "Call {{n}} People") : tr("Add to the Call")}
      </Button>
    </div>
  );
}
