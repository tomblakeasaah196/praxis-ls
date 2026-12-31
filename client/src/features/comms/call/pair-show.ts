/**
 * Sharing a screen in the call of two this page is on (guide, chapter G5).
 *
 * THE CALL IS NOT TOUCHED. It goes on over its own connection, with its own hold,
 * its recording and its way back after a refresh (call-session.ts); beside it a
 * room opens with a picture in it (screen-room.ts), and closes with the picture.
 * What fails here takes the picture away and never the call.
 *
 * What is shared, and what is said of it, is group-show.ts, as in a group. This
 * file follows the call and says what a call of two makes of it:
 *   on hold            nothing is shared: whoever is away may be on another call
 *   the other one is   not in the room for fifteen seconds, while they are heard:
 *                      they see nothing, so it ends here and is said
 *   it became a group  the picture ends with the call it was in, and can be shared
 *                      again there
 *   refreshed          whoever shared is offered it again; whoever looked goes back in
 */
import * as React from "react";
import { screenOfCall, showOnCall, type ScreenEntry } from "@/lib/group-call-api";
import { onCommsSocketClosed } from "@/lib/comms-socket";
import type { Call } from "@/lib/smartcomm-api";
import { tr, tv } from "@/lib/i18n";
import { tokenStore } from "@/lib/token-store";
import { useToast } from "@/components/ui/toast";
import { callNow, directCall, keyOfCall, myUserId, onCallChange, screenIs, type SessionState } from "./call-session";
import { codeOf, undecided } from "./call-trouble";
import { groupIsOn } from "./one-call";
import { groupShow } from "./group-session";
import { GroupShow, theirsOf, type OnCall, type ShownCall } from "./group-show";
import type { Report } from "./room-line";
import { ScreenRoom } from "./screen-room";
import { VoiceBeside } from "./voice-beside";

/** The other one is heard and is not in the room: they do not see it. */
export const UNSEEN_MS = 15_000;
/** Between two tries of whoever looks, once thirty seconds have brought nothing. */
const AGAIN_MS = 5_000;
const LOOK_MS = 1_000;

/** What group-show.ts knows of a call, made of this one. */
function shownIn(s: SessionState): ShownCall {
  const call = s.call!;
  const me = myUserId();
  return {
    presenter_id: call.presenter_id ?? null,
    people: [call.caller_id, call.callee_id].map((id) => ({ user_id: id, name: id === me ? null : s.peerName, state: "JOINED" as const })),
  };
}
const otherIn = (call: Call): string => (call.caller_id === myUserId() ? call.callee_id : call.caller_id);
/** The call's own key only while Praxis is locked. */
const lockedKey = (callId: string) => (tokenStore.isLocked() ? keyOfCall(callId) : null);

/** The call of two this page is on, once it was answered. */
let on: (OnCall & { shown: ShownCall; lostAt: number; voice: VoiceBeside }) | null = null;
let said: string | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const changed = () => listeners.forEach((fn) => fn());
const say = (text: string | null) => {
  said = text;
  changed();
};

const room = new ScreenRoom({
  me: () => myUserId(),
  pass: wayIn,
  heardBeside: async () => {
    const it = directCall();
    const call = it && callNow().call;
    const voice = on?.voice;
    return call && voice ? { from: otherIn(call), report: (await it.engine.report()) as Report, muted: callNow().peerMuted, voice } : null;
  },
  picture: {
    onPicture: (p) => pairShow.events.onPicture(p),
    onPace: (pace, forVoices) => pairShow.events.onPace(pace, forVoices),
    onTakenBack: () => pairShow.events.onTakenBack(),
    looking: () => pairShow.events.looking(),
  },
  onCut: () => {
    triedAt = Date.now();
    notSeen();
  },
});

/** The call server is away, and may be back in a moment. */
const AWAY = "GROUP_CALLS_UNAVAILABLE";

/** For coming in to look, and for both after a cut. A refusal is an answer: there
 *  is no way in, and the call itself says what is shared. */
async function wayIn(): Promise<ScreenEntry | null> {
  if (!on) return null;
  const { callId } = on;
  try {
    const it = await screenOfCall(callId, lockedKey(callId));
    screenIs(callId, it);
    return it;
  } catch (err) {
    if (undecided(err) || codeOf(err) === AWAY) throw err;
    triedAt = Date.now();
    return null;
  }
}

const notShared = () => tr("Your screen could not be shared. The call goes on.");
/** A refusal, in words. The code only: what the server writes is for its log. */
function refused(code: string | undefined): string | null {
  if (code === "OTHER_APP_OLD") {
    return tv("{{name}} has an old version open and cannot see your screen. After the call, ask them to press Reload.", { name: callNow().peerName || tr("Someone") });
  }
  if (code === "GROUP_CALLS_FULL") return tr("Too many calls and screens are open right now. Try again in a few minutes.");
  if (code === AWAY) return notShared();
  return null;
}

/** A screen that is shared in this call: mine or theirs. */
export const pairShow = new GroupShow<ShownCall>({
  on: () => on,
  call: () => on?.shown ?? null,
  recovering: () => false,
  tell: async (it, isOn) => {
    const now = await showOnCall(it.callId, isOn, lockedKey(it.callId));
    if (now.pass) room.given = now as ScreenEntry;
    screenIs(it.callId, now);
    return shownIn(callNow());
  },
  // The answer went to the call's own session, which has told `follow`. Once more
  // now that it is mine: another page of mine may have taken it away already.
  heard: () => {
    if (on) pairShow.heard(on.shown, on.shown);
  },
  say,
  refused,
});

/* ── Following the call ──────────────────────────────────────────────────── */

let triedAt = -Infinity;
/** How long the other one has been missing from the room, while they are heard. */
let unseenMs = 0;
/** They have seen this one: then it was shared, and is no more. */
let seen = false;
/** Nobody sees it any more. Said as in a group, and it can be shared again. */
const notSeen = () => pairShow.ends(seen ? null : notShared());
let lookedAt = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function follow(): void {
  const s = callNow();
  const callId = s.phase === "in_call" ? s.call?.call_id ?? null : null;
  if (on && on.callId !== callId) letGo();
  if (!callId) return;
  if (!on) {
    on = { callId, stay: 0, get key() { return keyOfCall(callId); }, engine: room, shown: { ...shownIn(s), presenter_id: null }, lostAt: 0, voice: new VoiceBeside() };
  }
  const before = on.shown;
  on.shown = shownIn(s);
  if (before.presenter_id !== on.shown.presenter_id) {
    triedAt = -Infinity;
    unseenMs = 0;
    seen = false;
    pairShow.heard(before, on.shown);
  }
  const rev = s.call!.people_rev ?? 0;
  if (s.call!.screen_lost && on.lostAt !== rev) {
    on.lostAt = rev;
    pairShow.refreshed();
  }
  if (s.hold && pairShow.holds) pairShow.ends(null);
  look();
  changed();
  if (!!on.shown.presenter_id === !!timer) return;
  if (timer) clearInterval(timer);
  timer = on.shown.presenter_id ? setInterval(look, LOOK_MS) : null;
}

/** Once a second while a screen is shared. */
function look(): void {
  if (!on) return;
  const now = Date.now();
  const gap = Math.min(now - lookedAt, 2 * LOOK_MS);
  lookedAt = now;
  if (pairShow.holds) return watchTheOther(gap);
  // Mine, on a page of mine that has it no more: there is nothing to look at.
  const theirs = theirsOf(on.shown) !== null && !tokenStore.isLocked();
  if (!theirs && room.open) room.leave();
  else if (theirs && !room.open && now - triedAt >= AGAIN_MS) {
    triedAt = now;
    room.enter();
  }
}

/** A line of theirs that is being picked up again says nothing about the picture. */
function watchTheOther(gap: number): void {
  const s = callNow();
  if (!pairShow.now().mine) return;
  if (s.call && room.sees(otherIn(s.call))) {
    seen = true;
    unseenMs = 0;
  } else if (!s.recovering) unseenMs += gap;
  if (unseenMs >= UNSEEN_MS) notSeen();
}

/** The call is over for this page, it has become a group, or I went to my other
 *  one: then it goes on, and nobody may read that I still share. */
function letGo(): void {
  const { mine } = pairShow.now();
  const { callId } = on!;
  if (mine) {
    void showOnCall(callId, false, lockedKey(callId)).catch(() => {
      /* @silent:teardown — the call is over: with it, so is what was shared. */
    });
  }
  on = null;
  if (timer) clearInterval(timer);
  timer = null;
  triedAt = -Infinity;
  unseenMs = 0;
  pairShow.over();
  room.leave();
  changed();
  if (mine && groupIsOn()) groupShow.refreshed();
}

/** Once, and for as long as the page is open: a call goes on while Praxis is locked. */
let follows = false;
function followCalls(): void {
  if (follows) return;
  follows = true;
  onCallChange(follow);
  onCommsSocketClosed(() => {
    if (tokenStore.isLocked()) pairShow.locked();
  });
  follow();
}

/** The call a screen can be shared in, or null. */
export function usePairCall(): ShownCall | null {
  return React.useSyncExternalStore(subscribe, () => on?.shown ?? null, () => null);
}
/** For the shell. What was said of a screen is a message that goes by itself: it is
 *  about the call, on whatever page this person is. */
export function usePairShow(): void {
  const toast = useToast();
  const text = React.useSyncExternalStore(subscribe, () => said, () => null);
  React.useEffect(followCalls, []);
  React.useEffect(() => {
    if (!text) return;
    toast.info(text);
    say(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
}
