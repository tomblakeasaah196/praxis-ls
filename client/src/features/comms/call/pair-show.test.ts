/**
 * Sharing a screen in a call of two (guide, chapter G5): the call goes on over its
 * own connection, and beside it a room opens with a picture and closes with it. The
 * call's own session, the call server's library and the browser are played here;
 * what is shared and what is said of it is the real group-show.ts.
 */
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { ApiError } from "@/lib/api-client";
import { ToastProvider } from "@/components/ui/toast";

type Engine = {
  d: Record<string, (...a: unknown[]) => unknown>; did: string[];
  picture: { show: (t: unknown) => Promise<void> };
};
const H = vi.hoisted(() => ({
  state: {} as Record<string, unknown>, tell: () => {}, closed: () => {},
  engines: [] as unknown[], asked: [] as unknown[][], refuse: null as unknown, locked: false, group: false, groupLost: 0,
  took: null as null | { what: string; stopped: boolean },
}));
vi.mock("./call-session", () => ({
  callNow: () => H.state, onCallChange: (fn: () => void) => { H.tell = fn; return () => {}; }, myUserId: () => "ann",
  keyOfCall: () => "key", directCall: () => ({ callId: "c1", engine: { report: async () => "their voice" } }),
  screenIs: (_: string, said: { presenter_id: string | null; people_rev: number }) => hear(said),
}));
vi.mock("./group-session", () => ({ groupShow: { refreshed: () => { H.groupLost += 1; } } }));
vi.mock("./one-call", () => ({ groupIsOn: () => H.group }));
vi.mock("./call-view", () => ({ viewNow: () => "full", setCallView: () => {} }));
vi.mock("./screen-capture", async (real) => ({
  ...(await real<object>()), canShowPage: () => true,
  takeScreen: async (what: string) => {
    const took = { what, stopped: false, track: "my screen", onEnded: () => {}, stop: () => { took.stopped = true; } };
    H.took = took;
    return took;
  },
}));
vi.mock("@/lib/comms-socket", () => ({ onCommsSocketClosed: (fn: () => void) => { H.closed = fn; } }));
vi.mock("@/lib/token-store", () => ({ tokenStore: { isLocked: () => H.locked } }));
vi.mock("@/lib/fault-capture", () => ({ reportFailure: () => {} }));
const WAY = { url: "wss://calls.test", pass: "p", relay: {} };
vi.mock("@/lib/group-call-api", () => ({
  showOnCall: async (id: string, on: boolean, key: unknown) => {
    H.asked.push(["show", id, on, key]);
    if (on && H.refuse) throw H.refuse;
    return { call_id: id, presenter_id: on ? "ann" : null, people_rev: rev() + 1, ...(on ? WAY : {}) };
  },
  screenOfCall: async (id: string, key: unknown) => {
    H.asked.push(["screen", id, key]);
    if (H.refuse) throw H.refuse;
    return { call_id: id, presenter_id: call().presenter_id, people_rev: rev(), ...WAY };
  },
}));
vi.mock("./room-engine", () => ({
  RoomEngine: class {
    did: string[] = [];
    picture = { show: async (t: unknown) => void this.did.push(`sends ${t}`), look: () => {}, hide: () => {}, showAnyway: () => {} };
    constructor(readonly me: string, readonly d: Record<string, unknown>) { H.engines.push(this); }
    enter(pass: { pass: string }) { this.did.push(`enter ${pass.pass}`); }
    comeBack() { this.did.push("asks"); void (this.d.pass as () => Promise<unknown>)(); }
    leave() { this.did.push("leave"); }
  },
}));

import { UNSEEN_MS, pairShow, usePairShow } from "./pair-show";
import { VoiceBeside } from "./voice-beside";

const call = () => H.state.call as { presenter_id: string | null; people_rev: number };
const rev = () => call()?.people_rev ?? 0;
const set = (patch: Record<string, unknown>) => { H.state = { ...H.state, ...patch }; H.tell(); };
function hear(said: { presenter_id: string | null; people_rev: number }) {
  if (said.people_rev > rev()) set({ call: { ...call(), presenter_id: said.presenter_id, people_rev: said.people_rev } });
}
const says = (who: string | null) => hear({ presenter_id: who, people_rev: rev() + 1 });
const room = () => H.engines.at(-1) as Engine;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** I press Share, and the room opens. */
async function share(what: "page" | "window" = "page") {
  const done = pairShow.show(what);
  await wait(0);
  room()?.d.onIn();
  await done;
  await wait(0);
}
const sees = (...who: string[]) => room().d.onPeople(Object.fromEntries(who.map((id) => [id, { lost: false }])));
const Shell = () => { usePairShow(); return null; };
let shell: ReturnType<typeof render>;
const read = () => shell.baseElement.textContent;

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(H, { engines: [], asked: [], refuse: null, locked: false, group: false, groupLost: 0, took: null });
  H.state = {
    phase: "in_call", call: { call_id: "c1", caller_id: "ann", callee_id: "bob", presenter_id: null, people_rev: 0 },
    peerName: "Bob Etoa", peerMuted: false, hold: null, recovering: false,
  };
  shell = render(createElement(ToastProvider, null, createElement(Shell)));
  act(() => H.tell());
});
afterEach(async () => {
  act(() => set({ phase: "idle", call: null }));
  vi.useRealTimers();
});

describe("sharing mine", () => {
  it("a room opens with the pass that came with the answer, and closes with the picture", async () => {
    expect(H.engines).toHaveLength(0);
    await share();
    expect(H.asked).toEqual([["show", "c1", true, null]]);
    expect(room().did).toEqual(["enter p", "sends my screen"]);
    expect(pairShow.now()).toMatchObject({ mine: "page", busy: false, problem: null });

    act(() => pairShow.stop());
    await wait(0);
    expect(room().did.at(-1)).toBe("leave");
    expect(H.asked.at(-1)).toEqual(["show", "c1", false, null]);
    expect(H.took!.stopped).toBe(true);
    expect(pairShow.now()).toMatchObject({ mine: null, lost: false });
  });

  it("the other one never comes in while they are heard: it ends, and is said", async () => {
    await share();
    await wait(UNSEEN_MS - 2_000);
    expect(pairShow.now().mine).toBe("page");
    await wait(3_000);
    expect(pairShow.now()).toMatchObject({ mine: null, lost: false, problem: "Your screen could not be shared. The call goes on." });
    expect(H.asked.at(-1)).toEqual(["show", "c1", false, null]);
  });

  it("the other one looks: it goes on. They saw it and do not come back: it is no longer shared, and offered again", async () => {
    await share();
    sees("bob");
    await wait(60_000);
    expect(pairShow.now().mine).toBe("page");
    room().d.onPeople({});
    await wait(UNSEEN_MS + 1_000);
    expect(pairShow.now()).toMatchObject({ mine: null, lost: true, problem: null });
    // The next one is a new one: nobody has seen it yet.
    await share();
    await wait(UNSEEN_MS + 1_000);
    expect(pairShow.now()).toMatchObject({ mine: null, lost: false, problem: "Your screen could not be shared. The call goes on." });
  });

  it("their line is being picked up again: that says nothing about the picture", async () => {
    await share();
    set({ recovering: true });
    await wait(4 * UNSEEN_MS);
    expect(pairShow.now().mine).toBe("page");
    set({ recovering: false });
    sees("bob");
    await wait(4 * UNSEEN_MS);
    expect(pairShow.now().mine).toBe("page");
  });

  it("no way into the room for thirty seconds: the call goes on without it", async () => {
    const done = pairShow.show("page");
    await wait(0);
    room().d.onCut();
    await done;
    expect(room().did).toEqual(["enter p", "leave"]);
    expect(pairShow.now()).toMatchObject({ mine: null, busy: false, problem: "Your screen could not be shared. The call goes on." });
  });

  it("the call server is away: the way in is asked for again; a refusal ends the asking", async () => {
    act(() => says("bob"));
    await wait(0);
    const pass = room().d.pass as () => Promise<unknown>;
    H.refuse = new ApiError("GROUP_CALLS_UNAVAILABLE", "for the log", 424);
    await expect(pass()).rejects.toBe(H.refuse);
    expect(room().did).toEqual(["asks"]);
    H.refuse = new ApiError("NOBODY_SHOWS", "for the log", 409);
    await expect(pass()).resolves.toBeNull();
    expect(room().did).toEqual(["asks", "leave"]);
  });

  it.each([
    ["OTHER_APP_OLD", "Bob Etoa has an old version open and cannot see your screen. After the call, ask them to press Reload."],
    ["GROUP_CALLS_FULL", "Too many calls and screens are open right now. Try again in a few minutes."],
    ["GROUP_CALLS_UNAVAILABLE", "Your screen could not be shared. The call goes on."],
    ["CALL_ON_HOLD", "Your screen could not be shared. Try again."],
  ])("%s is said in words, and no room opens", async (code, words) => {
    H.refuse = new ApiError(code, "for the log", 409);
    await pairShow.show("page");
    expect(H.took!.stopped).toBe(true);
    expect(H.engines).toHaveLength(0);
    expect(pairShow.now()).toMatchObject({ mine: null, problem: words });
  });

  it("both press at once: the second reads whose it is, and looks at it", async () => {
    H.refuse = new ApiError("SOMEONE_IS_SHOWING", "x", 409, { user_id: "bob" } as never);
    await pairShow.show("page");
    H.refuse = null;
    act(() => says("bob"));
    await wait(0);
    expect(read()).toContain("Bob Etoa is already sharing a screen.");
    expect(pairShow.now().mine).toBeNull();
    expect(room().did).toEqual(["asks"]);
  });

  it("on hold nothing is shared, and it can be shared again", async () => {
    await share();
    act(() => set({ hold: { me: false, them: true, since: 0 } }));
    await wait(0);
    expect(H.took!.stopped).toBe(true);
    expect(pairShow.now()).toMatchObject({ mine: null, lost: true });
    expect(H.asked.at(-1)).toEqual(["show", "c1", false, null]);
  });

  it("Praxis is locked: this page is shown no more; a window is, and the call's own key ends it", async () => {
    await share("page");
    H.locked = true;
    act(() => H.closed());
    await wait(0);
    expect(pairShow.now().mine).toBeNull();
    expect(H.asked.at(-1)).toEqual(["show", "c1", false, "key"]);

    H.locked = false;
    await share("window");
    H.locked = true;
    act(() => H.closed());
    await wait(0);
    expect(pairShow.now().mine).toBe("window");
    act(() => pairShow.stop());
    await wait(0);
    expect(H.asked.at(-1)).toEqual(["show", "c1", false, "key"]);
  });

  it("the call ends: the browser stops looking at my screen, and nothing is left", async () => {
    await share();
    act(() => set({ phase: "ended", call: null }));
    expect(H.took!.stopped).toBe(true);
    expect(room().did.at(-1)).toBe("leave");
    expect(pairShow.now()).toMatchObject({ mine: null, lost: false, problem: null });
    await wait(60_000);
    expect(H.engines).toHaveLength(1);
  });

  it("somebody is added: the picture ends with this call, and the group offers it again", async () => {
    await share();
    H.group = true;
    act(() => set({ phase: "ended", call: null }));
    expect(H.took!.stopped).toBe(true);
    expect(H.groupLost).toBe(1);
  });

  it("this page was refreshed while it shared: it is offered again, once", async () => {
    act(() => set({ call: { ...call(), screen_lost: true, people_rev: 3 } }));
    expect(pairShow.now().lost).toBe(true);
    act(() => pairShow.dismiss());
    act(() => set({ elapsedS: 5 }));
    expect(pairShow.now().lost).toBe(false);
  });
});

describe("looking at theirs", () => {
  it("goes into the room, and gives way to the voice on the call's own line", async () => {
    act(() => says("bob"));
    await wait(0);
    expect(room().did).toEqual(["asks"]);
    expect(H.asked).toEqual([["screen", "c1", null]]);
    H.state = { ...H.state, peerMuted: true };
    expect(await room().d.heardBeside()).toEqual({ from: "bob", report: "their voice", muted: true, voice: expect.any(VoiceBeside) });
    act(() => says(null));
    await wait(0);
    expect(room().did.at(-1)).toBe("leave");
    expect(read()).toContain("Bob Etoa stopped sharing");
  });

  it("there already when this page comes back to the call: straight in, and nothing is said", async () => {
    act(() => set({ phase: "idle", call: null }));
    act(() => set({ phase: "in_call", call: { call_id: "c1", caller_id: "ann", callee_id: "bob", presenter_id: "bob", people_rev: 4 } }));
    await wait(0);
    expect(room().did).toEqual(["asks"]);
    expect(read()).toBe("");
  });

  it("the room was closed behind another picture: into the new one a moment later", async () => {
    act(() => says("bob"));
    await wait(0);
    room().d.onOut("closed");
    await wait(1_000);
    expect(H.engines).toHaveLength(1);
    expect(room().did).toEqual(["asks", "asks"]);
  });

  it("no way in for thirty seconds, or refused: tried again while it is shared, not faster", async () => {
    act(() => says("bob"));
    await wait(0);
    H.refuse = new ApiError("NOBODY_SHOWS", "x", 409);
    room().d.onCut();
    await wait(4_000);
    expect(H.engines).toHaveLength(1);
    await wait(2_000);
    expect(H.engines).toHaveLength(2);
    await wait(12_000);
    expect(H.engines.length).toBeLessThanOrEqual(5);
  });

  it("not while Praxis is locked; back in when it is open again", async () => {
    act(() => says("bob"));
    await wait(0);
    H.locked = true;
    await wait(2_000);
    expect(room().did.at(-1)).toBe("leave");
    await wait(20_000);
    expect(H.engines).toHaveLength(1);
    H.locked = false;
    await wait(6_000);
    expect(H.engines).toHaveLength(2);
  });

  it("another page of mine took my place: this one leaves it to that", async () => {
    act(() => says("bob"));
    await wait(0);
    room().d.onOut("elsewhere");
    expect(room().did.at(-1)).toBe("leave");
  });
});
