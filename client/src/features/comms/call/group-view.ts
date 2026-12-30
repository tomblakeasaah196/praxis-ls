/**
 * What is drawn of a group call: the faces, in their order, and the sentences.
 *
 * Two sources meet here. Praxis says who is on the call and who leads it
 * (`GroupCallState`); the room says what is heard of each of them, because a
 * microphone or a network is not worth a trip through a server. Pure, so the
 * screens, the store and their tests share one reading of the two.
 */
import { tn, tr, tv } from "@/lib/i18n";
import type { GroupCallState, GroupNotice, GroupPerson, NotRung } from "@/lib/group-call-api";
import type { QualitySample } from "./call-engine";

/** What the room says of one person. Nothing yet means: not heard of there. */
export type RoomFact = {
  muted: boolean;
  /** Their own measure of their network (guide §3.11). */
  quality: QualitySample["state"] | null;
  /** Their sound stopped arriving. */
  lost: boolean;
  /** Their phone gave the microphone to another call. */
  away: boolean;
};

/** `unknown`: my own line is lost, so nothing is known of theirs. */
export type FaceState = "here" | "arriving" | "ringing" | "reconnecting" | "away" | "unknown";

export type GroupFace = {
  id: string;
  /** What is written under them: "You" for this person. */
  name: string;
  /** Whose initials stand in for a photo. */
  person: { name: string; photo: string | null };
  me: boolean;
  host: boolean;
  state: FaceState;
  muted: boolean;
  quality: QualitySample["state"] | null;
  /** What this reader may do about them. Nothing is offered that is refused. */
  may: { mute: boolean; remove: boolean; lead: boolean; stopRinging: boolean };
};

const ON_THE_STAGE = new Set(["JOINED", "WAITING", "RINGING"]);

export const isOnStage = (p: Pick<GroupPerson, "state">): boolean => ON_THE_STAGE.has(p.state);
export const countOn = (call: Pick<GroupCallState, "people">): number => call.people.filter((p) => p.state === "JOINED").length;
/** Whoever is on it, is being called or is on their way keeps a place (§3.5). */
export const placesLeft = (call: Pick<GroupCallState, "people" | "max_people">): number =>
  Math.max(0, call.max_people - call.people.filter(isOnStage).length);

export const nameOf = (name: string | null | undefined): string => name || tr("Someone");

/**
 * The faces on the stage: this person first, then the others in the order they
 * were given a seat, which never changes while the call lasts.
 */
export function facesOf(
  call: GroupCallState,
  me: string | null,
  room: Record<string, RoomFact | undefined>,
  /** This device's own microphone and network, which it knows better than anyone. */
  mine: Pick<RoomFact, "muted" | "quality" | "lost" | "away">,
): GroupFace[] {
  const leads = !!me && call.host_id === me;
  return call.people
    .filter(isOnStage)
    .sort((a, b) => Number(b.user_id === me) - Number(a.user_id === me) || a.seat - b.seat)
    .map((p) => {
      const isMe = p.user_id === me;
      const fact = isMe ? mine : room[p.user_id];
      const on = p.state === "JOINED";
      // Without a line of my own, whatever I last heard of the others says
      // nothing: "Reconnecting" on their faces would blame their network.
      const state: FaceState = !isMe && mine.lost ? "unknown"
        : p.state === "RINGING" ? "ringing"
          // Somebody the room has not shown yet is on their way in. Once it has,
          // the store keeps what it knew of them and says that they are lost.
          : !on || !fact ? "arriving"
            : fact.away ? "away"
              : fact.lost ? "reconnecting"
                : "here";
      return {
        id: p.user_id,
        name: isMe ? tr("You") : nameOf(p.name),
        person: { name: nameOf(p.name), photo: p.avatar_ref ?? null },
        me: isMe,
        host: call.host_id === p.user_id,
        state,
        muted: on && fact?.muted === true,
        quality: on && !mine.lost ? fact?.quality ?? null : null,
        may: {
          mute: leads && !isMe && on && fact?.muted === false,
          remove: leads && !isMe && on,
          lead: leads && !isMe && on,
          stopRinging: p.state === "RINGING" && (leads || (!!me && p.invited_by === me)),
        },
      };
    });
}

/** The reason the server gives for the same, so both are one sentence. */
export const fullWords = (places: number): string => tv("This call is full ({{n}} people).", { n: places });

/**
 * On the ring of a call that grew from a call of two: the name of the one other
 * person who is on it with whoever calls me. Null when there are more of them,
 * when they are only being called as well, or in a conversation, whose members
 * are known.
 */
export function onItWith(call: Pick<GroupCallState, "people" | "from_call_id">, me: string | null, from: string): string | null {
  const others = call.people.filter((p) => isOnStage(p) && p.user_id !== me && p.user_id !== from);
  return call.from_call_id && others.length === 1 && others[0].state !== "RINGING" ? others[0].name || null : null;
}

/** "5 people", "1 person". */
export const peopleWords = (n: number): string => tn(n, "{{n}} person", "{{n}} people");

/** The line in the conversation and in the list of chats. */
export const inProgressWords = (n: number): string =>
  tn(n, "Call in progress, {{n}} person", "Call in progress, {{n}} people");

/** What "End for Everyone" does, before it is done. */
export const endForAllWords = (people: number): string => (people > 2
  ? tv("The call ends for all {{n}} people. To leave without ending it, press Leave: the others keep talking.", { n: people })
  : people === 2 ? tr("The call ends for both of you. To leave without ending it, press Leave: the other person stays on it.")
    : tr("The call ends for you and for whoever is being called."));

/** "Amadou, Berthe and 2 others", from the two names the server gives. */
export function whoIsOn(names: (string | null)[], people: number): string {
  const [a, b] = names.filter(Boolean) as string[];
  if (!a) return "";
  if (!b) return a;
  const rest = people - 2;
  if (rest <= 0) return tv("{{a}} and {{b}}", { a, b });
  return tn(rest, "{{a}}, {{b}} and {{n}} other", "{{a}}, {{b}} and {{n}} others", { a, b });
}

/** Who calls, on the ring. In a conversation it is the group that is called. */
export const groupRingWords = (from: string | null, inAChat: boolean): string =>
  inAChat ? tv("{{name}} is calling the group", { name: nameOf(from) }) : tr("Incoming group call");

/**
 * The host's doings, and who was added, as one line for this reader. Null when
 * the line would tell them what they have just done themselves and can see.
 */
export function noticeWords(n: GroupNotice, me: string | null): string | null {
  const by = nameOf(n.by?.name);
  const who = nameOf(n.who?.name);
  const byMe = !!me && n.by?.user_id === me;
  const forMe = !!me && n.who?.user_id === me;
  switch (n.what) {
    case "added":
      return byMe ? null : tv("{{who}} added {{name}}", { who: by, name: who });
    case "removed":
      if (forMe) return tv("{{name}} removed you from the call", { name: by });
      return byMe ? null : tv("{{who}} removed {{name}}", { who: by, name: who });
    case "muted":
      if (forMe) return tv("{{name}} muted you", { name: by });
      return byMe ? tv("You muted {{name}}", { name: who }) : null;
    case "muted_all":
      return byMe ? tr("You muted everyone") : tv("{{name}} muted everyone", { name: by });
    case "locked":
      // The others read it beside their own microphone, for as long as it lasts.
      return byMe ? tr("You locked the microphones") : null;
    case "unlocked":
      return byMe ? tr("You unlocked the microphones") : tr("The microphones are unlocked. Yours stays muted until you open it.");
    case "host":
      if (forMe) return tr("You are the host now");
      return tv("{{name}} is the host now", { name: who });
    case "show_stopped":
      // The others read that it is no longer shared.
      return forMe ? tv("{{name}} stopped your screen", { name: by }) : null;
    default:
      return null;
  }
}

/** A call of two asked somebody in, and it stays a call of two. */
export const nobodyAnswered = (rang: Pick<GroupPerson, "name">[]): string =>
  rang.length === 1 ? tv("{{name}} did not answer", { name: nameOf(rang[0].name) }) : tr("Nobody answered");

/** A group wants me while I am on another call. */
export const inviteWords = (from: string | null, chat: string | null): string => (chat
  ? tv("{{name}} is calling the group {{group}}", { name: nameOf(from), group: chat })
  : tv("{{name}} is calling you to a group call", { name: nameOf(from) }));

/** Why somebody who was asked for is not being called. */
export function notRungWords(p: NotRung): string {
  const name = nameOf(p.name);
  switch (p.why) {
    case "dnd": return tv("{{name}} is not taking calls right now", { name });
    case "busy": return tv("{{name}} is on another call", { name });
    case "too_many": return tv("{{name}} was called several times just now. Try again in a minute.", { name });
    default: return tv("{{name}} cannot be called", { name });
  }
}

/** How the call ended, for whoever was on it or was being called. Null when
 *  there is nothing to say: this person ended it, and saw it go. */
export function endedWords(reason: string | null, { rang = false, title = null }: { rang?: boolean; title?: string | null } = {}): string | null {
  switch (reason) {
    case "left": return null;
    case "removed": return tr("The host removed you from the call");
    case "answered_elsewhere": return tr("Answered on another device");
    case "max_duration": return tr("The call has reached its 30 minutes");
    case "ended_by_host": return tr("The host ended the call for everyone");
    case "no_answer": return rang ? tv("Missed group call: {{name}}", { name: title || tr("Group Call") }) : tr("Nobody answered");
    case "cancelled": return rang ? tv("Missed group call: {{name}}", { name: title || tr("Group Call") }) : tr("Call cancelled");
    case "declined": return tr("Call declined");
    default: return tr("The group call has ended");
  }
}

/** Somebody came, went or did not answer, from two states of the same call. */
export function changeWords(
  before: Pick<GroupPerson, "state"> | undefined, after: GroupPerson, { grew }: { grew: boolean },
): string | null {
  const was = before?.state;
  if (was === after.state) return null;
  const name = nameOf(after.name);
  switch (after.state) {
    case "JOINED":
      // The two who were talking when it grew were never away.
      return was === "WAITING" && grew ? null : tv("{{name}} joined", { name });
    case "LEFT": return was === "JOINED" || was === "WAITING" ? tv("{{name}} left", { name }) : null;
    case "DECLINED": return was === "RINGING" || was === "BUSY" ? tv("{{name}} declined", { name }) : null;
    case "MISSED": return was === "RINGING" ? tv("{{name}} did not answer", { name }) : null;
    default: return null;
  }
}
