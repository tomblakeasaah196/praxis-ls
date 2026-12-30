/**
 * The record of a group call: when, how long, how it ended and who was there.
 * The body of call-record.tsx for `kind = GROUP`, in the same two shells.
 *
 * Everybody who was called to it may open it, somebody added from outside the
 * conversation included. The way to the conversation is only for its members.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { Avatar } from "@/components/ui/avatar";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Record360Header } from "@/components/record-360";
import { dateTimeFmt } from "@/lib/format";
import type { GroupCallView } from "@/lib/group-call-api";
import { tr, trc, tv } from "@/lib/i18n";
import { getChannel } from "@/lib/smartcomm-api";
import { callDuration } from "./call-labels";
import { myUserId } from "./call-session";
import { groupEndSentence, groupOutcome, groupTitle, placeWords, wasOn } from "./group-labels";
import { peopleWords } from "./group-view";

/** Is this conversation one of the reader's own? Nothing is offered until it is known. */
function useMayOpen(groupId: string | null): boolean {
  const [may, setMay] = React.useState(false);
  React.useEffect(() => {
    setMay(false);
    if (!groupId) return;
    let here = true;
    getChannel(groupId).then(() => here && setMay(true), () => {
      /* @silent:parse — not a member, or no answer: the link is left out. */
    });
    return () => {
      here = false;
    };
  }, [groupId]);
  return may;
}

export function GroupRecord({ call, variant }: { call: GroupCallView; variant: "page" | "modal" }) {
  const me = myUserId();
  const mayOpen = useMayOpen(call.group_id);
  const live = call.status === "RINGING" || call.status === "IN_CALL";
  const people = [...call.people].sort((a, b) => a.seat - b.seat);
  const on = people.filter((p) => wasOn(call, p)).length;
  const why = groupEndSentence(call.end_reason);
  const meta = [
    dateTimeFmt(call.started_at), callDuration(call.duration_seconds), groupOutcome(call), on ? peopleWords(on) : null,
  ];
  return (
    <div className="space-y-4">
      {variant === "page" ? (
        <Record360Header title={tv("Group call: {{name}}", { name: groupTitle(call, me) })} pills={null} meta={meta} />
      ) : (
        <p className="text-sm text-muted-foreground">{meta.filter(Boolean).join(" · ")}</p>
      )}
      {why && <Callout tone="info">{why}</Callout>}
      {mayOpen && (
        <p className="text-sm">
          <AccessLink to={`/comms?channel=${call.group_id}`} className="text-primary-ink hover:underline">
            {tr("Open the Conversation")}
          </AccessLink>
        </p>
      )}
      <Panel title={tr("People")}>
        <ul className="divide-y divide-border">
          {people.map((p) => (
            <li key={p.user_id} className="flex min-w-0 items-center gap-3 py-2 first:pt-0 last:pb-0">
              <Avatar name={p.name || tr("Someone")} src={p.avatar_ref} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium text-foreground">
                  {p.user_id === me ? tr("You") : p.name || tr("Someone")}
                </span>
                <span className="block text-xs text-muted-foreground">{placeWords(p, live)}</span>
              </span>
              {p.user_id === call.host_id && <Pill tone="mute">{trc("Host", "call")}</Pill>}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={tr("Call Summary")}>
        <p className="text-sm text-muted-foreground">{tr("This call was not recorded, so there is no summary.")}</p>
      </Panel>
    </div>
  );
}
