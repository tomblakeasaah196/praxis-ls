/**
 * Showing a screen in the call this page is on (guide, chapter G5): what I show,
 * what somebody else shows, and what is said of it. The session of a group owns
 * one, as it owns the sound (sound-control.ts), and tells it what the call says;
 * a call of two has its own (pair-show.ts).
 *
 * THE PICTURE FIRST, THEN THE QUESTION. The browser asks what to show, and only
 * with the picture in hand is Praxis told: nobody reads "already showing" because
 * of somebody who is still choosing, and whoever is refused has shown nothing.
 *
 * ONCE PRAXIS SAYS THAT SOMEBODY ELSE SHOWS, or nobody, mine ends here: the host
 * may have stopped it. Except while this page is away from the room: it comes
 * back with its picture, and asks for its place again when that was given up.
 */
import * as React from "react";
import { ApiError } from "@/lib/api-client";
import { showGroupCall, type GroupCallState, type GroupNotice, type GroupPerson } from "@/lib/group-call-api";
import { reportFailure } from "@/lib/fault-capture";
import { tr, tv } from "@/lib/i18n";
import { tokenStore } from "@/lib/token-store";
import { myUserId } from "./call-session";
import { codeOf } from "./call-trouble";
import { setCallView, viewNow, type CallView } from "./call-view";
import type { Pace, ShownWhat } from "./group-show-stage";
import { nameOf } from "./group-view";
import type { Picture, PictureEvents, RoomPicture } from "./room-picture";
import { canShowPage, NotTaken, takeScreen, type Taken } from "./screen-capture";

export type ShowState = {
  /** What I show, once Praxis has said that I may. */
  mine: ShownWhat | null;
  busy: boolean;
  problem: string | null;
  /** What I showed is not shown any more, and I did not stop it. */
  lost: boolean;
  /** I asked to show it again: the choice is open. */
  choosing: boolean;
  picture: Picture | null;
  pace: Pace;
  forVoices: boolean;
  /** Their picture has the room, and the people stand beside it. */
  large: boolean;
};
const NOTHING: ShowState = {
  mine: null, busy: false, problem: null, lost: false, choosing: false, picture: null, pace: "full", forVoices: false, large: false,
};
/** The host's Stop and the state it makes arrive in any order, this far apart. */
const TOGETHER_MS = 5_000;

/** What is looked at of a call, whatever its size. */
export type ShownCall = {
  presenter_id?: string | null;
  people: Pick<GroupPerson, "user_id" | "name" | "state" | "sees_screen">[];
};
export type OnCall = {
  callId: string; stay: number; key: string | null; engine: { picture: Pick<RoomPicture, "show" | "hide" | "look" | "showAnyway"> };
};
type Deps<C extends ShownCall> = {
  on: () => OnCall | null;
  call: () => C | null;
  recovering: () => boolean;
  /** Tell Praxis that I show, or that I have stopped. */
  tell: (it: OnCall, on: boolean) => Promise<C>;
  /** An answer of the server: as good as an event. */
  heard: (s: C) => void;
  say: (text: string) => void;
  /** Its own words for a refusal, where it has any. */
  refused?: (code: string | undefined) => string | null;
};

const nameIn = (s: ShownCall | null, id: string | null | undefined): string =>
  nameOf((id ? s?.people.find((p) => p.user_id === id) : undefined)?.name);
const isSharing = (name: string) => tv("{{name}} is already sharing a screen.", { name });

export class GroupShow<C extends ShownCall = GroupCallState> {
  private s: ShowState = NOTHING;
  private readonly subs = new Set<() => void>();
  private taken: Taken | null = null;
  /** Where the call stood before it stepped aside for the page. */
  private viewBefore: CallView | null = null;
  private stoppedAt = -Infinity;
  private lookers = 0;
  /** Larger or smaller, as this person last wanted it for this picture. */
  private picked: boolean | null = null;

  constructor(private readonly d: Deps<C>) {
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => this.d.on()?.engine.picture.look());
  }

  readonly now = (): ShowState => this.s;
  readonly subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  };
  private set(patch: Partial<ShowState>): void {
    this.s = { ...this.s, ...patch };
    this.subs.forEach((fn) => fn());
  }

  /* ── Mine ────────────────────────────────────────────────────────────────── */

  /** This page still has the picture it was showing. */
  get holds(): boolean {
    return this.taken !== null;
  }

  /** Called from the click: the browser asks for one. */
  async show(what: ShownWhat): Promise<void> {
    const it = this.d.on();
    if (!it || this.s.busy || this.taken) return;
    const still = () => this.d.on() === it;
    this.set({ busy: true, problem: null, lost: false, choosing: false });
    let taken: Taken | null = null;
    try {
      taken = await takeScreen(what);
      if (!taken) return;
      let ended = false;
      taken.onEnded(() => {
        ended = true;
        this.stop();
      });
      if (!still()) return taken.stop();
      const now = await this.d.tell(it, true);
      if (!still() || ended) {
        taken.stop();
        return void this.tellStopped(it);
      }
      this.taken = taken;
      this.set({ mine: taken.what });
      this.d.heard(now);
      // The host was quicker than the answer: what was said took it away already.
      if (this.taken !== taken) return;
      if (taken.what === "page") this.stepAside();
      await it.engine.picture.show(taken.track);
    } catch (err) {
      const mine = taken !== null && this.taken === taken;
      taken?.stop();
      if (!still()) return;
      if (mine) {
        this.drop();
        this.tellStopped(it);
      }
      if (!(err instanceof ApiError) && !(err instanceof NotTaken)) reportFailure(err, { where: "group call screen", kind: "call", severity: "warning" });
      // Their picture takes the place of the button, and of the words above it.
      if (codeOf(err) === "SOMEONE_IS_SHOWING") {
        const { user_id: id } = ((err as ApiError).details ?? {}) as { user_id?: string };
        return this.d.say(isSharing(nameIn(this.d.call(), id)));
      }
      this.set({ problem: this.wordsFor(err) });
    } finally {
      if (this.s.busy) this.set({ busy: false });
    }
  }

  private wordsFor(err: unknown): string {
    if (err instanceof NotTaken) {
      if (err.why === "call") return tr("This browser cannot leave the call out of the picture. Choose Another Window.");
      if (err.why === "whole") return tr("Choose a window, not the whole screen: the others would see your messages too.");
      if (err.why === "system") return tr("This computer does not let the browser share its windows. Allow it in the settings of the computer, then try again.");
    }
    return this.d.refused?.(codeOf(err)) ?? tr("Your screen could not be shared. Try again.");
  }

  /** The page is what the others look at: the call goes down to its bar. */
  private stepAside(): void {
    this.viewBefore = viewNow();
    setCallView("bar");
  }

  /** Stop Sharing, here or in the browser's own bar. */
  stop(): void {
    const it = this.d.on();
    if (!this.taken) return;
    this.drop();
    if (it) this.tellStopped(it);
  }
  private tellStopped(it: OnCall): void {
    void this.d.tell(it, false).then((now) => this.d.on() === it && this.d.heard(now), () => {
      /* @silent:teardown — the picture is gone from the room already, and the
         server's own look finds that nobody sends one. */
    });
  }

  /** The end of my picture on this page. */
  private drop(): void {
    const { taken } = this;
    this.taken = null;
    this.d.on()?.engine.picture.hide();
    taken?.stop();
    // Back to where it was, unless this person has moved it since.
    if (this.viewBefore && viewNow() === "bar") setCallView(this.viewBefore);
    this.viewBefore = null;
    this.set({ mine: null });
  }
  private isLost(): void {
    this.drop();
    if (Date.now() - this.stoppedAt > TOGETHER_MS) this.set({ lost: true });
  }

  /** It cannot go on, and I did not stop it. `problem`: why, or null to offer it
   *  again. */
  ends(problem: string | null): void {
    const it = this.d.on();
    if (!this.taken) return;
    this.drop();
    this.set(problem ? { problem } : { lost: true });
    if (it) this.tellStopped(it);
  }

  /** Praxis is locked: the page behind it is sealed, and is shown to nobody. */
  locked(): void {
    if (this.s.mine === "page") this.stop();
  }

  /** This page was refreshed while it was showing. */
  refreshed(): void {
    this.set({ lost: true });
  }
  /** The two ways in, on the call's own screen, from wherever it is pressed. */
  showAgain(): void {
    if (!canShowPage()) return void this.show("window");
    this.set({ lost: false, choosing: true });
    setCallView("full");
  }
  choose(open: boolean): void {
    this.set({ choosing: open, problem: null });
  }
  dismiss(): void {
    this.set({ lost: false });
  }

  /* ── What the call says ──────────────────────────────────────────────────── */

  heard(before: C, now: C): void {
    const me = myUserId();
    const was = before.presenter_id ?? null;
    const is = now.presenter_id ?? null;
    if (this.taken && this.s.mine && is !== me && !this.d.recovering()) {
      if (is) this.drop();
      else this.isLost();
    }
    if (was === is) return;
    this.picked = null;
    // Somebody else shows: what was refused is old.
    if (this.s.problem && is && is !== me) this.set({ problem: null });
    // A locked screen names nobody.
    if (tokenStore.isLocked()) return;
    // That somebody shows is said by the picture's own line, on every surface.
    if (!is && was !== me) this.d.say(tv("{{name}} stopped sharing", { name: nameIn(before, was) }));
  }

  noticed(n: GroupNotice): void {
    if (n.what !== "show_stopped" || n.who?.user_id !== myUserId()) return;
    this.stoppedAt = Date.now();
    if (this.s.lost) this.set({ lost: false });
  }

  /** Back in the room after a cut. Praxis may have given my place up meanwhile. */
  back(): void {
    const it = this.d.on();
    const call = this.d.call();
    if (!it || !this.taken || !this.s.mine || !call || call.presenter_id === myUserId()) return;
    if (call.presenter_id) {
      this.drop();
      return this.d.say(isSharing(nameIn(call, call.presenter_id)));
    }
    const { taken } = this;
    void this.d.tell(it, true).then((now) => {
      if (this.d.on() !== it) return;
      if (this.taken !== taken) return this.tellStopped(it);
      this.d.heard(now);
    }, () => this.taken === taken && this.isLost());
  }

  /** The call is over for this page. */
  over(): void {
    const { taken } = this;
    this.taken = null;
    taken?.stop();
    this.viewBefore = null;
    if (this.s !== NOTHING) this.set(NOTHING);
  }

  /* ── Theirs ──────────────────────────────────────────────────────────────── */

  readonly events: PictureEvents = {
    onPicture: (picture) => this.set(picture && !this.s.picture ? { picture, large: this.picked ?? mayGrow() } : { picture }),
    onPace: (pace, forVoices) => this.set({ pace, forVoices }),
    // The state that says so is on its way, and may be lost.
    onTakenBack: () => {
      const it = this.d.on();
      if (!it || !this.taken || this.d.recovering()) return;
      this.isLost();
      this.tellStopped(it);
    },
    looking: () => this.lookers > 0 && document.visibilityState !== "hidden",
  };

  /** It is on the screen, until the returned function is called. */
  readonly looks = (): (() => void) => {
    this.lookers += 1;
    this.d.on()?.engine.picture.look();
    return () => {
      this.lookers -= 1;
      this.d.on()?.engine.picture.look();
    };
  };
  showAnyway(): void {
    this.d.on()?.engine.picture.showAnyway();
  }
  enlarge(large: boolean): void {
    this.picked = large;
    this.set({ large });
  }
}

/** The call's own key only while Praxis is locked: with it a picture can be ended,
 *  and none begun. */
export const tellGroup = (it: OnCall, on: boolean) =>
  showGroupCall(it.callId, { on, ...(it.stay ? { stay: it.stay } : {}) }, tokenStore.isLocked() ? it.key : null);

/** A picture takes the room it needs, but not from under somebody's fingers:
 *  while they type on the page it waits in the call's own card. On a phone it is
 *  as wide as the phone from the start. */
function mayGrow(): boolean {
  const at = document.activeElement;
  const types = at instanceof HTMLElement && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName));
  return window.matchMedia?.("(pointer: fine)").matches !== false && !(types && !at.closest("[data-call-surface]"));
}

/** Whoever shows, when it is not me. */
export function theirsOf(call: ShownCall | null): { id: string; name: string } | null {
  const id = call?.presenter_id;
  if (!id || id === myUserId()) return null;
  return { id, name: nameOf(call.people.find((p) => p.user_id === id)?.name) };
}
/** Who reads nothing of what I show: their page is too old. */
export const blindOf = (call: ShownCall | null): string[] => (call?.people ?? [])
  .filter((p) => p.state === "JOINED" && p.sees_screen === false && p.user_id !== myUserId()).map((p) => nameOf(p.name));

/** The one of a group, or of a call of two. */
export type AnyShow = Omit<GroupShow, "heard">;
export function useShown(show: AnyShow): ShowState {
  return React.useSyncExternalStore(show.subscribe, show.now, show.now);
}
/** This page is what the others look at: the call stands in its bar and nowhere
 *  in the page. */
export function usePageIsShown(show: AnyShow): boolean {
  const read = () => show.now().mine === "page";
  return React.useSyncExternalStore(show.subscribe, read, read);
}
