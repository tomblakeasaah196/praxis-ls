/**
 * Showing a screen, as the page of whoever shows and of whoever looks sees it
 * (guide, chapter G5): what is asked of the browser and of Praxis, in which order,
 * and what is said when one of them says no.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { GroupCallState } from "@/lib/group-call-api";

const H = vi.hoisted(() => ({
  view: "full" as string, locked: false, page: true,
  took: [] as string[], asked: [] as unknown[][], reported: [] as unknown[],
  take: null as unknown, answer: null as unknown,
}));
vi.mock("./call-session", () => ({ myUserId: () => "ama" }));
vi.mock("./call-view", () => ({ viewNow: () => H.view, setCallView: (v: string) => { H.view = v; } }));
vi.mock("./screen-capture", async (real) => ({
  ...(await real<typeof import("./screen-capture")>()),
  canShowPage: () => H.page, stirThePage: () => H.took.push("stirred"),
  takeScreen: async (what: string) => { H.took.push(what); return (H.take as (w: string) => unknown)(what); },
}));
vi.mock("@/lib/token-store", () => ({ tokenStore: { isLocked: () => H.locked } }));
vi.mock("@/lib/fault-capture", () => ({ reportFailure: (e: unknown) => H.reported.push(e) }));
vi.mock("@/lib/group-call-api", () => ({
  showGroupCall: async (...a: unknown[]) => { H.asked.push(a); return (H.answer as (b: { on: boolean }) => unknown)(a[1] as { on: boolean }); },
}));

import { GroupShow } from "./group-show";
import { NotTaken } from "./screen-capture";

const call = (presenter: string | null, version = 1) => ({
  call_id: "c1", version, presenter_id: presenter,
  people: [{ user_id: "ama", name: "Amadou Diop" }, { user_id: "ben", name: "Berthe Nana" }],
}) as unknown as GroupCallState;

/** What the browser gave, as screen-capture.ts hands it over. */
function taken(what: "page" | "window" = "page") {
  let told = () => {};
  const t = { what, track: { id: what }, stopped: false, stop: () => { t.stopped = true; }, onEnded: (fn: () => void) => { told = fn; }, end: () => told() };
  return t;
}
let on: { callId: string; stay: number; key: string | null; engine: unknown } | null;
let now: GroupCallState;
let recovering: boolean;
let said: string[];
let sent: unknown[];
let show: GroupShow;
let refuseRoom: Error | null;
/** The state, as the call's own store would hear it. */
const hear = (next: GroupCallState) => { const before = now; now = next; show.heard(before, next); };

beforeEach(() => {
  Object.assign(H, { view: "full", locked: false, page: true, took: [], asked: [], reported: [], take: () => taken(), answer: (b: { on: boolean }) => call(b.on ? "ama" : null) });
  now = call(null);
  recovering = false;
  refuseRoom = null;
  said = [];
  sent = [];
  on = {
    callId: "c1", stay: 2, key: "k",
    engine: { picture: {
      show: async (t: unknown) => { if (refuseRoom) throw refuseRoom; sent.push(t); },
      hide: () => sent.push(null), look: () => sent.push("look"), showAnyway: () => sent.push("anyway"),
    } },
  };
  show = new GroupShow({ on: () => on as never, call: () => now, recovering: () => recovering, heard: hear, say: (t) => said.push(t) });
});

describe("showing this page", () => {
  it("the picture first, then the question; and the call goes down to its bar and back", async () => {
    const t = taken();
    H.take = () => t;
    await show.show("page");
    expect(H.asked).toEqual([["c1", { on: true, stay: 2 }, null]]);
    expect(show.now()).toMatchObject({ mine: "page", busy: false });
    expect(sent).toEqual([t.track]);
    expect(H.took).toEqual(["page", "stirred"]);
    expect(H.view).toBe("bar");

    show.stop();
    await Promise.resolve();
    expect(t.stopped).toBe(true);
    expect(sent.at(-1)).toBeNull();
    expect(H.asked.at(-1)).toEqual(["c1", { on: false, stay: 2 }, null]);
    expect(show.now().mine).toBeNull();
    expect(H.view).toBe("full");
  });

  it("the call stays where this person has put it meanwhile", async () => {
    await show.show("page");
    H.view = "full";
    show.stop();
    expect(H.view).toBe("full");
    H.view = "bar";
    await show.show("page");
    show.stop();
    expect(H.view).toBe("bar");
  });

  it("a window leaves the call where it is", async () => {
    H.take = () => taken("window");
    await show.show("window");
    expect([show.now().mine, H.view]).toEqual(["window", "full"]);
  });

  it("whoever thinks better of it is asked nothing more, and told nothing", async () => {
    H.take = () => null;
    await show.show("page");
    expect(H.asked).toEqual([]);
    expect(show.now()).toMatchObject({ mine: null, busy: false, problem: null });
  });

  it("Stop in the browser's own bar is Stop Sharing", async () => {
    const t = taken();
    H.take = () => t;
    await show.show("page");
    t.end();
    expect(show.now().mine).toBeNull();
    expect(H.asked.at(-1)![1]).toEqual({ on: false, stay: 2 });
  });

  it("stopped there while Praxis was still answering: nothing is shown", async () => {
    const t = taken();
    H.take = () => t;
    H.answer = (b: { on: boolean }) => { if (b.on) t.end(); return call(b.on ? "ama" : null); };
    await show.show("page");
    expect(show.now().mine).toBeNull();
    expect(sent).toEqual([]);
    expect(H.asked.map((a) => (a[1] as { on: boolean }).on)).toEqual([true, false]);
  });

  // The host was quicker than the answer: it names nobody, or already the next.
  it.each([["nobody", null], ["somebody else", "ben"]])("the answer names %s: the call stays up, and nothing went wrong", async (_, next) => {
    const t = taken();
    H.take = () => t;
    H.answer = () => call(next, 3);
    await show.show("page");
    expect(t.stopped).toBe(true);
    expect(sent).toEqual([null]);
    expect([H.view, H.took]).toEqual(["full", ["page"]]);
    expect(show.now()).toMatchObject({ mine: null, busy: false, problem: null });
    expect(H.reported).toEqual([]);
  });

  it("two at once: whoever is second reads who shows, and is not captured any more", async () => {
    const t = taken();
    H.take = () => t;
    H.answer = () => { throw new ApiError("SOMEONE_IS_SHOWING", "taken", 409, { user_id: "ben" } as never); };
    await show.show("page");
    expect(t.stopped).toBe(true);
    expect(said).toEqual(["Berthe Nana is already sharing a screen."]);
    expect(show.now()).toMatchObject({ mine: null, problem: null });
    // Their picture arrives after the answer, and does not take the words away.
    hear(call("ben", 2));
    expect(said).toHaveLength(1);
    expect(H.reported).toEqual([]);
  });

  it.each([
    ["call", "This browser cannot leave the call out of the picture. Choose Another Window."],
    ["whole", "Choose a window, not the whole screen: the others would see your messages too."],
    ["system", "This computer does not let the browser share its windows. Allow it in the settings of the computer, then try again."],
    ["failed", "Your screen could not be shared. Try again."],
  ] as const)("what the browser would not do is said: %s", async (why, words) => {
    H.take = () => { throw new NotTaken(why); };
    await show.show("page");
    expect(show.now().problem).toBe(words);
    expect(H.asked).toEqual([]);
    // Gone as soon as something else is tried.
    H.take = () => null;
    await show.show("window");
    expect(show.now().problem).toBeNull();
  });

  it("the call server would not take it: Praxis is told, and so are we", async () => {
    refuseRoom = new Error("not allowed to show");
    await show.show("page");
    expect(show.now()).toMatchObject({ mine: null, problem: "Your screen could not be shared. Try again." });
    expect(H.asked.map((a) => (a[1] as { on: boolean }).on)).toEqual([true, false]);
    expect(H.reported).toEqual([refuseRoom]);
    expect(H.view).toBe("full");
  });

  it("the call ended while the browser was asking", async () => {
    const t = taken();
    H.take = () => { on = null; return t; };
    await show.show("page");
    expect(t.stopped).toBe(true);
    expect(H.asked).toEqual([]);
  });
});

describe("not showing any more, without having pressed Stop", () => {
  const shows = async (what: "page" | "window" = "page") => { const t = taken(what); H.take = () => t; await show.show(what); return t; };

  it("the host stopped it: they are named, and it is not offered again", async () => {
    const t = await shows();
    show.noticed({ call_id: "c1", what: "show_stopped", by: { user_id: "ben" }, who: { user_id: "ama" } } as never);
    hear(call(null, 3));
    expect(t.stopped).toBe(true);
    expect(show.now()).toMatchObject({ mine: null, lost: false });
  });

  it("the two arrive the other way round", async () => {
    await shows();
    hear(call(null, 3));
    expect(show.now().lost).toBe(true);
    show.noticed({ call_id: "c1", what: "show_stopped", by: { user_id: "ben" }, who: { user_id: "ama" } } as never);
    expect(show.now().lost).toBe(false);
  });

  it("the right was taken back before Praxis said so", async () => {
    const t = await shows();
    show.events.onTakenBack();
    expect(t.stopped).toBe(true);
    expect(show.now()).toMatchObject({ mine: null, lost: true });
  });

  it("a refreshed page says so, and Share Again opens the choice", () => {
    show.refreshed();
    expect(show.now().lost).toBe(true);
    H.view = "bar";
    show.showAgain();
    expect(show.now()).toMatchObject({ lost: false, choosing: true });
    expect(H.view).toBe("full");
  });

  it("where there is one way only, Share Again is that one", () => {
    H.page = false;
    show.refreshed();
    show.showAgain();
    expect(H.took).toEqual(["window"]);
  });

  it("Dismiss", () => {
    show.refreshed();
    show.dismiss();
    expect(show.now().lost).toBe(false);
  });

  it("a locked Praxis stops the page, with the call's own key, and lets a window go on", async () => {
    await shows("page");
    H.locked = true;
    show.locked();
    expect(show.now().mine).toBeNull();
    expect(H.asked.at(-1)).toEqual(["c1", { on: false, stay: 2 }, "k"]);
    H.locked = false;
    await shows("window");
    H.locked = true;
    show.locked();
    expect(show.now().mine).toBe("window");
  });

  it("the end of the call ends the picture", async () => {
    const t = await shows();
    show.over();
    expect(t.stopped).toBe(true);
    expect(show.now()).toMatchObject({ mine: null, lost: false, picture: null });
  });
});

describe("back after a line that was cut", () => {
  const cut = async () => {
    const t = taken();
    H.take = () => t;
    await show.show("page");
    recovering = true;
    hear(call(null, 3));
    recovering = false;
    H.asked.length = 0;
    return t;
  };

  it("Praxis had given my place up: it is asked for again, and nobody is asked to choose", async () => {
    const t = await cut();
    expect([t.stopped, show.now().mine]).toEqual([false, "page"]);
    show.back();
    await Promise.resolve();
    expect(H.asked).toEqual([["c1", { on: true, stay: 2 }, null]]);
    expect([t.stopped, show.now().mine]).toEqual([false, "page"]);
  });

  it("somebody else shows by now", async () => {
    const t = await cut();
    now = call("ben", 4);
    show.back();
    expect(t.stopped).toBe(true);
    expect(said).toEqual(["Berthe Nana is already sharing a screen."]);
  });

  it("Praxis says no: it is no longer shown", async () => {
    const t = await cut();
    H.answer = () => { throw new ApiError("NOT_ON_THIS_CALL", "no", 409); };
    show.back();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.stopped).toBe(true);
    expect(show.now().lost).toBe(true);
  });

  it("nothing was given up: nothing is asked", async () => {
    H.take = () => taken();
    await show.show("page");
    H.asked.length = 0;
    show.back();
    expect(H.asked).toEqual([]);
  });
});

describe("somebody else's screen", () => {
  const picture = { from: "ben", track: {} as MediaStreamTrack };
  const typing = (is: boolean) => {
    document.body.innerHTML = "<input id='i'><section data-call-surface='screen'><input id='c'></section>";
    (document.getElementById(is ? "i" : "c") as HTMLInputElement).focus();
  };

  it("takes the room it needs, but not from under somebody who types", () => {
    typing(false);
    show.events.onPicture(picture);
    expect(show.now().large).toBe(true);
    show.events.onPicture(null);
    typing(true);
    show.events.onPicture(picture);
    expect(show.now().large).toBe(false);
  });

  it("as large as this person wanted it, for as long as this one lasts", () => {
    typing(false);
    hear(call("ben", 2));
    show.events.onPicture(picture);
    show.enlarge(false);
    // The room was changed after a cut: the same picture, in another one.
    show.events.onPicture(null);
    show.events.onPicture(picture);
    expect(show.now().large).toBe(false);
    hear(call(null, 3));
    show.events.onPicture(null);
    hear(call("ben", 4));
    show.events.onPicture(picture);
    expect(show.now().large).toBe(true);
  });

  it("is received only while it is on the screen", () => {
    expect(show.events.looking()).toBe(false);
    const away = show.looks();
    expect(show.events.looking()).toBe(true);
    away();
    expect(show.events.looking()).toBe(false);
    expect(sent).toEqual(["look", "look"]);
  });

  it("its end is said, with a name, but not over a locked Praxis", () => {
    now = call("ben");
    hear(call(null, 2));
    expect(said).toEqual(["Berthe Nana stopped sharing"]);
    now = call("ben", 3);
    H.locked = true;
    hear(call(null, 4));
    expect(said).toHaveLength(1);
  });
});
