/**
 * The start panel, with its people and its answers (guide §3.12). It stands in
 * the shell and not in the conversation, because a call that was cut can be
 * started again from anywhere.
 *
 * While the call is being started it stays, with the button turning: a refused
 * microphone or a call that somebody else has just started is said in it.
 * Closing it meanwhile is leaving.
 */
import * as React from "react";
import { PhoneIcon } from "@/components/ui/icons";
import type { ChatGroupCall, GroupCallView } from "@/lib/group-call-api";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/smartcomm-api";
import { channelTitle } from "../channel-title";
import { refreshCallCapabilities, useCallCapabilities } from "./call-capabilities";
import { myUserId } from "./call-session";
import { setCallView } from "./call-view";
import { holdsGroupCalls, useCallInChat, useWayIn, type CallInChat } from "./group-here";
import { GroupCallJoinKey, GroupCallPreview } from "./group-lines";
import { clearGroupRefused, joinGroup, leaveGroup, startGroup, useGroupPart } from "./group-session";
import { closeGroupStart, openGroupStart, useGroupStart, type Asked } from "./group-start-open";
import { GroupStartPanel } from "./group-start-panel";
import { countOn, placesLeft } from "./group-view";

export function GroupStartDialog() {
  const now = useGroupStart();
  return now ? <Panel key={now.groupId} {...now} /> : null;
}

function Panel({ groupId, name }: Asked) {
  const caps = useCallCapabilities();
  const phase = useGroupPart((s) => s.phase);
  const refused = useGroupPart((s) => s.refused);
  const [members, setMembers] = React.useState<api.ChannelMember[] | null>(null);
  const [title, setTitle] = React.useState(name);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  React.useEffect(() => {
    // The call server may have gone, or come back, since the app was opened.
    refreshCallCapabilities();
    let here = true;
    const me = myUserId();
    api.listMembers(groupId).then(
      (all) => here && setMembers(all.filter((m) => m.user_id !== me)),
      (e: unknown) => here && setLoadError(e instanceof Error ? e.message : tr("The people did not load.")),
    );
    if (!name) {
      api.getChannel(groupId).then((c) => here && setTitle(channelTitle(c)), () => {
        /* @silent:parse — the panel says "this conversation" instead. */
      });
    }
    return () => {
      here = false;
    };
  }, [groupId, name]);

  const mine = refused?.groupId === groupId ? refused : null;
  const running = mine?.running ?? null;
  const on = useRunning(groupId, running);

  // On it: the call's own screen takes over.
  React.useEffect(() => {
    if (phase === "in_call" || phase === "joining" || phase === "incoming") closeGroupStart();
  }, [phase]);

  const close = () => {
    if (phase === "starting") void leaveGroup();
    clearGroupRefused();
    closeGroupStart();
  };
  return (
    <GroupStartPanel
      name={title || tr("this conversation")}
      members={members}
      loadError={loadError}
      maxPeople={caps?.group?.max_people ?? 8}
      available={caps?.group?.available !== false}
      busy={phase === "starting"}
      problem={mine?.text ?? null}
      onJoinRunning={running ? () => void joinGroup(running, groupId) : undefined}
      running={on && {
        people: countOn(on),
        names: on.people.filter((p) => p.state === "JOINED").map((p) => p.name ?? null),
        recorded: on.recording_enabled,
        full: placesLeft(on) ? null : on.max_people,
      }}
      onStart={(ring) => void startGroup(groupId, ring)}
      onClose={close}
    />
  );
}

/** The call that is on here already, read again whenever its conversation hears
 *  of it. Once it is over there is nothing to join, and one can be started. */
function useRunning(groupId: string, callId: string | null): GroupCallView | null {
  const told = useGroupPart((s) => s.progress[groupId]);
  const [on, setOn] = React.useState<GroupCallView | null>(null);
  React.useEffect(() => {
    if (!callId) return setOn(null);
    let here = true;
    api.getCall(callId).then((now) => {
      if (!here || now.kind !== "GROUP") return;
      if (now.status === "RINGING" || now.status === "IN_CALL") setOn(now);
      else clearGroupRefused();
    }, () => {
      /* @silent:parse — the sentence and Join are there without it. */
    });
    return () => {
      here = false;
    };
  }, [callId, told]);
  return on;
}

const KEY = "grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/**
 * The phone at the top of a conversation of several people. It starts a call;
 * while one is on here it is the way into that one, or back to its screen.
 */
export function GroupCallKey({ channel, running }: {
  channel: Pick<api.Channel, "group_id" | "name" | "kind">;
  running: ChatGroupCall | null | undefined;
}) {
  const { group_id: groupId } = channel;
  const caps = useCallCapabilities();
  const live = useCallInChat(groupId, running);
  const way = useWayIn(groupId, live);
  if (!caps?.group || !holdsGroupCalls(channel) || (live ? !way.may && !way.here : !caps.can_dial)) return null;
  const label = !live ? tr("Start a group call") : way.here ? tr("Open the Call") : way.onAnother ? tr("End your call and join this one") : tr("Join the group call");
  const press = () => {
    if (!live) openGroupStart(groupId, channelTitle(channel));
    else if (way.here) setCallView("full");
    else way.join();
  };
  return (
    <button type="button" className={KEY} aria-label={label} title={label} disabled={way.going && !way.here} onClick={press}>
      <PhoneIcon width={18} height={18} />
    </button>
  );
}

/** The row's words, and next to it (`RowJoinKey`) its Join: a call is on in this
 *  conversation. The children are the unread marks, when no Join has their place. */
export function RowCallLine({ groupId, call, children }: { groupId: string; call: NonNullable<CallInChat>; children?: React.ReactNode }) {
  const { may, rings } = useWayIn(groupId, call);
  const joinable = may && !rings;
  return <GroupCallPreview people={call.people} recorded={call.recorded} joinable={joinable}>{!joinable && children}</GroupCallPreview>;
}

/** The unread marks beside the row's time, when a Join has their place below. */
export function RowMarksAbove({ groupId, call, children }: { groupId: string; call: CallInChat; children: React.ReactNode }) {
  const { may, rings } = useWayIn(groupId, call);
  return may && !rings ? <span className="flex shrink-0 items-center gap-1">{children}</span> : null;
}

/** Join, on the row of a conversation where a call is on. */
export function RowJoinKey({ groupId, name, call, className }: { groupId: string; name: string; call: CallInChat; className?: string }) {
  const way = useWayIn(groupId, call);
  return way.may && !way.rings ? <GroupCallJoinKey name={name} elsewhere={way.onAnother} busy={way.going} onJoin={way.join} className={className} /> : null;
}
