/**
 * Start a group call from a conversation: whom it rings (guide §3.12).
 *
 * Everybody is ticked when the conversation is small enough for all of them to
 * fit; with more people nobody is, because nobody should ring thirty phones by
 * pressing one button. Starting with nobody ticked is allowed: the others see
 * the Join line and come in quietly.
 *
 * RECORDED unless whoever starts it says otherwise: the tick is the starter's, as
 * between two people (G0), and only where the company records its calls. Without
 * it the panel says that the call is not recorded.
 */
import * as React from "react";
import { tn, tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { InfoHint } from "@/components/ui/info-hint";
import { ErrorState, Spinner } from "@/components/ui/states";
import type { ChannelMember } from "@/lib/smartcomm-api";
import { RecordingNotice } from "./call-parts";
import { CallGoingOn } from "./group-lines";
import { fullWords } from "./group-view";

export type GroupStartPanelProps = {
  /** The conversation's name. */
  name: string;
  /** Its other members; null while they load. */
  members: ChannelMember[] | null;
  loadError?: string | null;
  /** How many people a call holds, this one included. */
  maxPeople: number;
  /** False while the call server is away. */
  available?: boolean;
  /** The company records its calls: the starter chooses for this one. */
  records?: boolean;
  busy?: boolean;
  /** Why it did not start, in the server's words. */
  problem?: string | null;
  /** Somebody else has started one here meanwhile: nobody is called then, so the
   *  panel is only about that call. `running` is null until it has been read. */
  onJoinRunning?: () => void;
  running?: { people: number; names: (string | null)[]; recorded: boolean; full: number | null } | null;
  onStart: (ring: string[], recorded: boolean) => void;
  onClose: () => void;
};

const nameOf = (m: ChannelMember) => m.full_name || m.email || tr("Someone");

export function GroupStartPanel({
  name, members, loadError = null, maxPeople, available = true, records = false, busy = false, problem = null, onJoinRunning, running = null, onStart, onClose,
}: GroupStartPanelProps) {
  const places = maxPeople - 1;
  const [ring, setRing] = React.useState<ReadonlySet<string> | null>(null);
  const [record, setRecord] = React.useState(true);
  // Decided once, when the members are known: a tick somebody took off stays off.
  const first = React.useMemo(
    () => new Set(members && members.length <= places ? members.map((m) => m.user_id) : []),
    [members, places],
  );
  const ticked = ring ?? first;
  const full = ticked.size >= places;
  const toggle = (id: string) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    setRing(next);
  };
  const many = !!members && members.length > places;
  const count = many
    ? tv("{{n}} of {{max}} chosen", { n: ticked.size, max: places })
    : ticked.size ? tn(ticked.size, "{{n}} person will be called", "{{n}} people will be called") : null;

  if (onJoinRunning) {
    return (
      <Dialog
        open
        onClose={onClose}
        title={tr("Group Call")}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button>
            {!running?.full && (
              // @access:open the call is in this person's own conversation: POST /calls/:id/join needs only the Calls view.
              <Button variant="confirm" loading={busy} onClick={onJoinRunning} icon={null}>{tr("Join")}</Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          <Callout tone="info">{running?.full ? fullWords(running.full) : problem}</Callout>
          {running && (
            <div className="flex items-start gap-3">
              <CallGoingOn people={running.people} names={running.names} recorded={running.recorded} />
            </div>
          )}
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Start a Group Call")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button>
          {/* @access:open the panel opens only for `can_dial` (useCallCapabilities), which is this route's own permission. */}
          <Button loading={busy} disabled={!available || !members} onClick={() => onStart([...ticked], records && record)} icon={null}>
            {tr("Start Call")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!available && (
          <Callout tone="warn">{tr("Group calls are not available right now. One-to-one calls work.")}</Callout>
        )}
        {problem && <Callout tone="bad">{problem}</Callout>}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
            <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
              <span className="min-w-0 break-words">{tv("Who to Call in {{name}}", { name })}</span>
              <InfoHint label={tr("About Who Is Called")}>
                {tv("The people you tick hear their phone or computer ring. The others see the call in the conversation and can join it. A call holds {{n}} people.", { n: maxPeople })}
              </InfoHint>
            </p>
            {members && members.length > 0 && (
              <p className="flex-none text-label text-muted-foreground" aria-live="polite">{count}</p>
            )}
          </div>
          <p className="text-label text-muted-foreground empty:hidden" aria-live="polite">
            {members && !ticked.size ? tr("Nobody is rung. The conversation shows that a call is in progress, and anyone in it can join.") : null}
          </p>
          <div className="max-h-[min(22rem,45vh)] overflow-y-auto rounded-lg border border-border p-1.5">
            {loadError ? (
              <ErrorState message={loadError} />
            ) : !members ? (
              <p role="status" className="flex items-center justify-center gap-2 p-3 text-sm text-muted-foreground">
                <Spinner className="h-3.5 w-3.5" />
                {tr("Loading people…")}
              </p>
            ) : !members.length ? (
              <p className="p-3 text-center text-sm text-muted-foreground">{tr("You are the only person in this conversation.")}</p>
            ) : (
              members.map((m) => {
                const on = ticked.has(m.user_id);
                return (
                  <div key={m.user_id} className="rounded-md px-2 py-1.5 transition-colors hover:bg-accent">
                    <Checkbox
                      className="items-center [&>button]:mt-0"
                      checked={on}
                      disabled={!on && full}
                      onCheckedChange={() => toggle(m.user_id)}
                      label={
                        <span className={cn("flex min-w-0 items-center gap-2.5", !on && full && "opacity-55")}>
                          <Avatar name={nameOf(m)} src={m.avatar_ref} size="sm" />
                          <span className="min-w-0 truncate">{nameOf(m)}</span>
                        </span>
                      }
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>
        {records ? (
          <Checkbox
            checked={record}
            onCheckedChange={setRecord}
            label={tr("Record This Call")}
            about={tr("Everyone on the call is told. The recording is turned into a transcript and a summary, with outside services your company uses. Once somebody has joined, it cannot be stopped.")}
            aboutLabel={tr("About Recording")}
          />
        ) : (
          <RecordingNotice group recorded={false} />
        )}
      </div>
    </Dialog>
  );
}
