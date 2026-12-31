/**
 * The group call in the app's shell: its ring, its screen, its docked bar, and
 * the card that is left when it was cut. Drawn by comms-live.tsx beside the
 * surfaces of a call of two, which these take the place of.
 *
 * The same rule holds as for two people (call-view.ts): while this device is on
 * the call, one of its surfaces is on screen. In the call's own conversation
 * that can be the strip (thread-call-strip.tsx).
 *
 * WHO JOINS A GROUP SEES IT. A call of two that is answered in its conversation
 * stays a line there: the other person is the conversation. A group is not: who
 * is on it, who leads and how to add somebody are on its own screen, so that is
 * what opens. After a refresh it comes back the way it was left alone.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import type { CallScreen } from "@/lib/smartcomm-api";
import { ActiveCallBar } from "./active-call-bar";
import { GroupBeside } from "./call-beside";
import { useCallCapabilities } from "./call-capabilities";
import { useCallPeer } from "./call-peer";
import { myUserId, useCall } from "./call-session";
import type { Person } from "./call-stage";
import { setCallView, useCallView, useStripOnScreen } from "./call-view";
import { groupOf, isEntering, noteOf, recordingOf, statusOf, useGroupVoices } from "./group-here";
import { GroupCutCard } from "./group-lines";
import {
  addPeople, answerGroup, chooseGroupRecording, clearGroupCut, clearGroupProblem, declineGroup, dismissInvite, endForEveryone, groupShow,
  joinGroup, leaveGroup, lockMicrophones, makeHost, muteEveryone, muteSomeone, removeSomeone, resumeGroupAudio, setGroupMuted,
  setGroupNoise, setGroupOutput, setGroupRoute, takeGroupMicrophoneBack, useGroupCall, useGroupPart,
} from "./group-session";
import { usePageIsShown } from "./group-show";
import { useShownOnStage } from "./group-show-here";
import { ShownLine } from "./group-show-surfaces";
import { GroupStage } from "./group-stage";
import { openGroupStart } from "./group-start-open";
import { countOn, facesOf, inviteWords, isOnStage, placesLeft } from "./group-view";
import { IncomingRing } from "./incoming-ring";

type Props = {
  design: CallScreen;
  me: Person;
  soundBlocked: boolean;
  onEnableSound: () => void;
  onOpenConversation: (groupId: string) => void;
};

export function GroupCallSurfaces({ design, me, soundBlocked, onEnableSound, onOpenConversation }: Props) {
  const phase = useGroupPart((s) => s.phase);
  const where = useGroupPart(groupOf);
  // A page that others look at has nothing of the call in it.
  const pageShown = usePageIsShown(groupShow);
  const inThread = useStripOnScreen(where) && !pageShown;
  const view = useCallView();
  if (phase === "incoming" && !inThread) {
    return <Ring design={design} me={me} soundBlocked={soundBlocked} onEnableSound={onEnableSound} />;
  }
  if (phase !== "joining" && phase !== "in_call") return null;
  if (view === "full" || (view === "auto" && !inThread)) return <Stage design={design} />;
  if (view === "bar" && !inThread) return <Bar design={design} onOpenConversation={onOpenConversation} />;
  return null;
}

function Ring({ design, me, soundBlocked, onEnableSound }: Omit<Props, "onOpenConversation">) {
  const { ring, answerError } = useGroupCall();
  const from = useCallPeer(ring?.from.user_id ?? null, ring?.call_id ?? null);
  if (!ring) return null;
  return (
    <IncomingRing
      design={design}
      name={ring.from.name}
      photo={from?.photo}
      me={me}
      group={{ chat: ring.channel_name ?? null, people: ring.people, also: ring.also }}
      recordingEnabled={ring.recording_enabled === true}
      problem={answerError}
      soundBlocked={soundBlocked}
      onEnableSound={onEnableSound}
      onAccept={() => void answerGroup()}
      onDecline={() => void declineGroup()}
    />
  );
}

function Stage({ design }: { design: CallScreen }) {
  const g = useGroupCall();
  const { call } = g;
  const voices = useGroupVoices(g.phase === "in_call" && g.arrived);
  const [adding, setAdding] = React.useState(false);
  const me = myUserId();
  const places = call ? placesLeft(call) : 0;
  const closeAdd = () => {
    setAdding(false);
    clearGroupProblem();
  };
  const leads = !!me && call?.host_id === me;
  const shown = useShownOnStage(leads, !isEntering(g));
  return (
    <GroupStage
      design={design}
      title={call?.channel_name ?? g.ring?.channel_name ?? null}
      entering={isEntering(g)}
      faces={call ? facesOf(call, me, g.room, { muted: g.muted, quality: g.quality.state, lost: g.recovering, away: g.away }) : []}
      voices={voices}
      people={call ? countOn(call) : 0}
      elapsedS={g.elapsedS}
      minutesLeft={g.minutesLeft}
      muted={g.muted}
      held={g.held}
      host={leads}
      locked={call?.mics_locked === true}
      recording={recordingOf(g)}
      onChooseRecording={(on) => void chooseGroupRecording(on)}
      recovering={g.recovering}
      away={g.away}
      micNeedsTap={g.micNeedsTap}
      quality={g.quality}
      notice={g.notice}
      problem={adding ? null : g.problem}
      audio={g.audio}
      noise={g.noise}
      audioBlocked={g.audioBlocked}
      beside={<GroupBeside onItsScreen />}
      actions={{
        onMute: (id) => void muteSomeone(id),
        onRemove: (id) => void removeSomeone(id),
        onMakeHost: (id) => void makeHost(id),
        onStopRinging: (id) => void removeSomeone(id),
      }}
      onAdd={places > 0 && !isEntering(g) ? () => setAdding(true) : undefined}
      adding={adding && call ? {
        exclude: call.people.filter(isOnStage).map((p) => p.user_id),
        places,
        most: call.max_people,
        busy: g.busy,
        problem: g.problem,
        onAdd: (people) => void addPeople(people.map((p) => p.user_id)).then((done) => done && setAdding(false)),
        onClose: closeAdd,
      } : null}
      onMute={() => setGroupMuted(!g.muted)}
      onLeave={() => void leaveGroup()}
      onMinimise={() => setCallView("bar")}
      onToggleNoise={(on) => void setGroupNoise(on)}
      onAudioRoute={(route) => void setGroupRoute(route)}
      onAudioOutput={(id) => void setGroupOutput(id)}
      onTapToHear={() => void resumeGroupAudio()}
      onTakeMicrophoneBack={() => void takeGroupMicrophoneBack()}
      onMuteAll={() => void muteEveryone()}
      onLock={(locked) => void lockMicrophones(locked)}
      onEndForAll={() => void endForEveryone()}
      {...shown}
    />
  );
}

function Bar({ design, onOpenConversation }: Pick<Props, "design" | "onOpenConversation">) {
  const g = useGroupCall();
  const { call } = g;
  // One that grew from a call of two has no conversation of its own.
  const at = call?.group_id ?? null;
  const recording = recordingOf(g);
  return (
    <ActiveCallBar
      design={design}
      name={call?.channel_name ?? g.ring?.channel_name ?? null}
      phase={g.phase === "in_call" ? "in_call" : "connecting"}
      elapsedS={g.elapsedS ?? 0}
      muted={g.muted}
      recovering={g.recovering}
      recordingEnabled={recording.recorded}
      recordingStarted={recording.started}
      onMute={() => setGroupMuted(!g.muted)}
      onHangup={() => void leaveGroup()}
      onExpand={() => setCallView("full")}
      onOpenConversation={at ? () => onOpenConversation(at) : undefined}
      group={{
        people: call ? countOn(call) : 0,
        status: statusOf(g),
        held: g.held,
        note: noteOf(g),
        beside: <><ShownLine /><GroupBeside /></>,
      }}
    />
  );
}

/**
 * What is said about a group when no call is on the screen: it was cut, it is
 * still going on, or somebody calls me to it. One at a time, with its button.
 */
export function GroupCards() {
  const { phase: direct } = useCall();
  const g = useGroupCall();
  const caps = useCallCapabilities();
  const free = (direct === "idle" || direct === "ended") && (g.phase === "idle" || g.phase === "ended");
  if (!free) return null;
  const { cut, invite } = g;
  if (cut) {
    const { groupId } = cut;
    const again = cut.action === "start"
      ? caps?.can_dial && caps.group && groupId
        ? { label: tr("Start Again"), run: () => { clearGroupCut(); openGroupStart(groupId, g.ended?.title ?? null); } }
        : null
      : cut.action === "join" ? { label: tr("Join Again"), run: () => void joinGroup(cut.callId, groupId) } : null;
    return <GroupCutCard text={cut.text} action={again?.label} onAction={again?.run} onDismiss={clearGroupCut} />;
  }
  if (invite) {
    return (
      <GroupCutCard
        text={inviteWords(invite.from, invite.chat)}
        recorded={invite.recorded}
        full={invite.full}
        action={invite.full ? null : tr("Join")}
        onAction={() => void joinGroup(invite.callId)}
        onDismiss={dismissInvite}
      />
    );
  }
  return null;
}
