/**
 * The surfaces of a group call, with made-up data (G3 of the group calls guide):
 * who is on it and what is said of each, what the host is offered and nobody
 * else, the start panel, the ring, the Join line, the docked bar and the bar on
 * the lock screen, which names nobody.
 */
import { describe, it, expect, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import type { CallScreen, ChannelMember } from "@/lib/smartcomm-api";
import type { GroupCallState, GroupPersonState } from "@/lib/group-call-api";
import { ActiveCallBar } from "./active-call-bar";
import { recordingOf } from "./group-here";
import { GroupCallPreview, GroupInviteLine, GroupJoinLine, GroupLiveLine } from "./group-lines";
import { NO_RECORDING, type GroupRecordingState } from "./group-recording";
import { GroupStage, type GroupStageProps } from "./group-stage";
import { GroupStartPanel } from "./group-start-panel";
import { changeWords, facesOf, noticeWords, onItWith, placesLeft, whoIsOn, type RoomFact } from "./group-view";
import { IncomingRing } from "./incoming-ring";
import { LockGroupBar } from "./lock-call-bar";

const DESIGNS: CallScreen[] = ["route", "portrait"];
const NAMES = ["Paul Etoa", "Aïcha Ndongo", "Bruno Mbarga", "Chantal Fotso", "David Essomba", "Estelle Ngo", "Fabrice Tamo", "Grâce Owona"];
const OK: RoomFact = { muted: false, quality: "good", lost: false, away: false };

const call = (n: number, over: Partial<GroupCallState> = {}, states: Record<number, GroupPersonState> = {}): GroupCallState => ({
  call_id: "g1", kind: "GROUP", rev: 3, status: "IN_CALL", group_id: "chat", channel_name: "Operations", caller_id: "u0", host_id: "u0",
  mics_locked: false, started_at: "2026-12-30T09:00:00Z", recording_enabled: false, max_people: 8, server_now: "2026-12-30T09:05:00Z",
  people: NAMES.slice(0, n).map((name, i) => ({
    user_id: `u${i}`, name, seat: i + 1, state: states[i] ?? "JOINED", in_room: (states[i] ?? "JOINED") === "JOINED", invited_by: "u1",
  })),
  ...over,
});
const room = (n: number, over: Record<string, Partial<RoomFact>> = {}) =>
  Object.fromEntries(NAMES.slice(1, n).map((_, i) => [`u${i + 1}`, { ...OK, ...over[`u${i + 1}`] }]));
/** How the recording of a call stands for whoever looks at it. */
const recording = (over: Partial<GroupCallState> = {}, mine: Partial<GroupRecordingState> = {}) =>
  recordingOf({ call: call(3, over), ring: null, recording: { ...NO_RECORDING, ...mine } });
const person = (name: string) => screen.getByText(name).closest("li") as HTMLElement;

describe("who is on the stage", () => {
  it("this person first, then the others by their seat, without those who left", () => {
    const c = call(5, {}, { 2: "LEFT", 3: "RINGING", 4: "DECLINED" });
    c.people.reverse();
    const faces = facesOf(c, "u1", room(5), OK);
    expect(faces.map((f) => [f.id, f.name, f.state])).toEqual([["u1", "You", "here"], ["u0", NAMES[0], "arriving"], ["u3", NAMES[3], "ringing"]]);
    expect(placesLeft(c)).toBe(5);
  });

  it("says reconnecting when the sound is gone, on another call when their phone took the microphone", () => {
    // My own line is lost: what was last known of the others' lines is nothing to go by.
    const blind = facesOf(call(4, {}, { 3: "RINGING" }), "u0", room(3, { u1: { lost: true }, u2: { quality: "poor" } }), { ...OK, lost: true });
    expect(blind.map((f) => [f.state, f.quality])).toEqual([["reconnecting", null], ["unknown", null], ["unknown", null], ["unknown", null]]);
    const faces = facesOf(call(4), "u0", room(4, { u1: { lost: true }, u2: { away: true }, u3: { quality: "poor" } }), OK);
    expect(faces.map((f) => f.state)).toEqual(["here", "reconnecting", "away", "here"]);
  });

  it("offers the host's doings to the host alone, and never to open somebody's microphone", () => {
    const facts = room(3, { u2: { muted: true } });
    expect(facesOf(call(3), "u0", facts, OK).map((f) => f.may)).toEqual([
      { mute: false, remove: false, lead: false, stopRinging: false },
      { mute: true, remove: true, lead: true, stopRinging: false },
      { mute: false, remove: true, lead: true, stopRinging: false },
    ]);
    expect(facesOf(call(3), "u1", facts, OK).every((f) => !f.may.mute && !f.may.remove && !f.may.lead)).toBe(true);
  });

  it("whoever called somebody may stop it ringing, and so may the host", () => {
    const c = call(3, {}, { 2: "RINGING" });
    const offered = (me: string) => facesOf(c, me, {}, OK).find((f) => f.id === "u2")!.may.stopRinging;
    expect([offered("u0"), offered("u1"), offered("u9")]).toEqual([true, true, false]);
  });
});

describe("the sentences", () => {
  const notice = (what: Parameters<typeof noticeWords>[0]["what"], me: string) =>
    noticeWords({ call_id: "g1", what, by: { user_id: "u0", name: "Paul" }, who: { user_id: "u1", name: "Aïcha" }, at: 1 }, me);

  it("tells each person what was done, from where they stand", () => {
    expect(notice("muted", "u1")).toBe("Paul muted you");
    expect(notice("muted", "u0")).toBe("You muted Aïcha");
    expect(notice("muted", "u2")).toBeNull();
    expect(notice("removed", "u1")).toBe("Paul removed you from the call");
    expect(notice("added", "u2")).toBe("Paul added Aïcha");
    expect(notice("added", "u0")).toBeNull();
    expect(notice("host", "u1")).toBe("You are the host now");
    expect(notice("locked", "u0")).toBe("You locked the microphones");
    expect(notice("locked", "u2")).toBeNull();
  });

  it("says who came and who went, and nothing about the two who were already talking", () => {
    const at = (state: GroupPersonState) => ({ user_id: "u1", name: "Aïcha", seat: 2, state, in_room: false });
    expect(changeWords(at("RINGING"), at("JOINED"), { grew: false })).toBe("Aïcha joined");
    expect(changeWords(at("WAITING"), at("JOINED"), { grew: true })).toBeNull();
    expect(changeWords(at("JOINED"), at("LEFT"), { grew: false })).toBe("Aïcha left");
    expect(changeWords(at("RINGING"), at("MISSED"), { grew: false })).toBe("Aïcha did not answer");
    expect(changeWords(at("JOINED"), at("JOINED"), { grew: false })).toBeNull();
  });

  it("names two and counts the rest", () => {
    expect(whoIsOn(["Paul", "Aïcha"], 2)).toBe("Paul and Aïcha");
    expect(whoIsOn(["Paul", "Aïcha"], 3)).toBe("Paul, Aïcha and 1 other");
    expect(whoIsOn(["Paul", null], 1)).toBe("Paul");
    expect(whoIsOn([null, null], 4)).toBe("");
  });
});

describe("the call screen of a group", () => {
  const stage = (over: Partial<GroupStageProps> = {}, n = 3) => {
    const h = { onMute: vi.fn(), onLeave: vi.fn(), onMinimise: vi.fn(), onAdd: vi.fn(), onMuteAll: vi.fn(), onLock: vi.fn(), onEndForAll: vi.fn(), onToggleNoise: vi.fn() };
    const actions = { onMute: vi.fn(), onRemove: vi.fn(), onMakeHost: vi.fn(), onStopRinging: vi.fn() };
    const view = render(
      <GroupStage
        design="route" title="Operations" faces={facesOf(call(n), "u0", room(n), OK)} voices={{ u1: 2 }} people={n} elapsedS={65} muted={false}
        recording={recording()} quality={{ state: "good" }} noise={{ enabled: true, status: "on", reason: null }} actions={actions} {...h} {...over}
      />,
    );
    return { ...h, actions, view };
  };

  it.each(DESIGNS)("%s: beside a shared screen everybody is there in small, with what the host may do", async (design) => {
    const faces = facesOf(call(7, {}, { 5: "RINGING" }), "u0", room(7, { u1: { lost: true }, u2: { muted: true }, u3: { quality: "poor" } }), OK);
    const { actions, view } = stage({ design, faces, picture: <p>Their screen</p> });
    expect(document.querySelector("[data-call-people=tiny]")!.children).toHaveLength(8);
    expect(within(person(NAMES[1])).getAllByText("Reconnecting").length).toBeGreaterThan(0);
    expect(within(person(NAMES[2])).getByText(/^Microphone muted/)).toBeTruthy();
    expect(within(person(NAMES[3])).getByText(/Poor connection/)).toBeTruthy();
    expect(within(person(NAMES[5])).getAllByText("Ringing").length).toBeGreaterThan(0);
    await userEvent.click(within(person(NAMES[4])).getByRole("button", { name: `Options for ${NAMES[4]}` }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove from Call" }));
    expect(actions.onRemove).toHaveBeenCalledWith("u4");
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it("on a phone the black cover comes over the faces, and never over a shared screen", () => {
    vi.useFakeTimers();
    const touch = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: /coarse/.test(query), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
    const covered = () => screen.queryByRole("button", { name: "Show the Call Controls" }) !== null;
    try {
      const looks = stage({ picture: <p>Their screen</p> });
      act(() => void vi.advanceTimersByTime(5 * 60_000));
      expect(covered()).toBe(false);
      looks.view.unmount();
      stage();
      act(() => void vi.advanceTimersByTime(5 * 60_000));
      expect(covered()).toBe(true);
    } finally {
      touch.mockRestore();
      vi.useRealTimers();
    }
  });

  it("beside a large picture on a computer a few people keep their size", () => {
    stage({ picture: <p>Their screen</p>, pictureAt: "beside" });
    expect(document.querySelector("[data-call-people=tiny]")).toBeNull();
  });

  it.each(DESIGNS)("%s: says who is on it, how long, and that it is not recorded", (design) => {
    stage({ design }, 8);
    expect(screen.getByRole("dialog", { name: "Group call, Operations" })).toBeInTheDocument();
    expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("1:05");
    expect(screen.getByText("8 people")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "People on the Call" })).getAllByRole("listitem")).toHaveLength(9);
    expect(within(person("You")).getByText("Host, Microphone on, Good connection")).toBeInTheDocument();
  });

  it.each(DESIGNS)("%s: passes axe", async (design) => {
    const { view } = stage({ design, faces: facesOf(call(4, {}, { 3: "RINGING" }), "u0", room(3, { u2: { lost: true } }), OK), host: true, notice: "Aïcha joined" });
    expect(await axe(view.container)).toHaveNoViolations();
  });

  it("has Leave and no End Call, and leaving asks nothing", async () => {
    const h = stage();
    expect(screen.queryByRole("button", { name: "End Call" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(h.onLeave).toHaveBeenCalled();
  });

  it("offers the host's menu to the host, and ending it for everyone asks first", async () => {
    const h = stage({ host: true });
    await userEvent.click(screen.getByRole("button", { name: "Host Options" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Lock Microphones" }));
    expect(h.onLock).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: "Host Options" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "End for Everyone" }));
    expect(h.onEndForAll).not.toHaveBeenCalled();
    const asked = await screen.findByRole("dialog", { name: "End the call for everyone?" });
    // Over the call, which floats above every window.
    expect(asked.className).toMatch(/z-\[80\]/);
    await userEvent.click(within(asked).getByRole("button", { name: "End for Everyone" }));
    expect(h.onEndForAll).toHaveBeenCalledTimes(1);
  });

  it("shows no host menu to anyone else", () => {
    stage({ faces: facesOf(call(3), "u1", room(3), OK) });
    expect(screen.queryByRole("button", { name: "Host Options" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Options for/ })).not.toBeInTheDocument();
  });

  it("mutes, removes and hands over from the person's own menu", async () => {
    const h = stage({ host: true });
    for (const [item, asked] of [["Mute", h.actions.onMute], ["Make Host", h.actions.onMakeHost], ["Remove from Call", h.actions.onRemove]] as const) {
      await userEvent.click(screen.getByRole("button", { name: `Options for ${NAMES[1]}` }));
      await userEvent.click(screen.getByRole("menuitem", { name: item }));
      expect(asked).toHaveBeenCalledWith("u1");
    }
  });

  it("with the microphones locked, says so and keeps mine shut", () => {
    stage({ held: true, muted: true });
    // Once to be seen, and once to be heard by a screen reader.
    const said = screen.getAllByText("The host has locked the microphones.");
    expect(said.map((el) => [el.getAttribute("role"), el.getAttribute("aria-hidden")])).toEqual([["status", null], [null, "true"]]);
    expect(screen.getByRole("button", { name: "Unmute" })).toBeDisabled();
  });

  it("has no clock before a second person is there, and says what it waits for", () => {
    stage({ elapsedS: null, faces: facesOf(call(2, {}, { 1: "RINGING" }), "u0", {}, OK), people: 1 });
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    expect(screen.getByText("Calling…")).toBeInTheDocument();
  });

  it.each(DESIGNS)("%s: a line of my own that is lost is said of me alone", (design) => {
    stage({ design, recovering: true, faces: facesOf(call(3), "u0", room(3, { u1: { lost: true } }), { ...OK, lost: true }) });
    expect(screen.getByText("Connection lost. Reconnecting…")).toBeInTheDocument();
    expect(within(person("You")).getByText("Host, Reconnecting")).toBeInTheDocument();
    for (const other of [NAMES[1], NAMES[2]]) expect(person(other)).toHaveTextContent(new RegExp(`^[A-Z]*${other}$`));
  });

  it("the host's menu on a photo opens from the photo as well, one button for both", async () => {
    stage({ design: "portrait", host: true });
    const on = within(person(NAMES[1])).getAllByRole("button");
    expect(on).toHaveLength(1);
    // As wide as this person's own column, and no wider: neighbours never overlap.
    expect(on[0].className).toMatch(/absolute inset-x-0 top-0/);
    expect(on[0].className).not.toMatch(/tap-44/);
    expect(within(person("You")).queryByRole("button")).toBeNull();
    await userEvent.click(on[0]);
    expect(screen.getByRole("menuitem", { name: "Make Host" })).toBeInTheDocument();
  });

  describe("its recording", () => {
    const MINE = { choice: true };
    const alone = { status: "RINGING" as const, connected_at: null };

    it.each(DESIGNS)("%s: whoever started it has the tick while nobody has come, and the words are the tick's", async (design) => {
      const onChooseRecording = vi.fn();
      stage({ design, elapsedS: null, recording: recording({ ...alone, recording_enabled: true }, MINE), onChooseRecording }, 1);
      expect(screen.queryByText(/^This call is/)).toBeNull();
      const tick = screen.getByRole("checkbox", { name: "Record This Call" });
      expect(tick).toBeChecked();
      await userEvent.click(tick);
      expect(onChooseRecording).toHaveBeenCalledWith(false);
    });

    it("the tick shows what was just chosen before the server has answered", () => {
      stage({ elapsedS: null, recording: recording({ ...alone, recording_enabled: true }, { ...MINE, wish: false, busy: true }) }, 1);
      expect(screen.getByRole("checkbox", { name: "Record This Call" })).not.toBeChecked();
    });

    it("during the call it is a button, for the starter alone, and gone once it records", async () => {
      const onChooseRecording = vi.fn();
      const { view } = stage({ recording: recording({}, MINE), onChooseRecording });
      expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Record This Call" }));
      expect(onChooseRecording).toHaveBeenCalledWith(true);
      view.unmount();
      stage({ recording: recording({ recording_enabled: true }, { ...MINE, started: true }) }).view.unmount();
      stage({ recording: recording() });
      expect(screen.queryByRole("button", { name: "Record This Call" })).toBeNull();
    });

    it("everybody reads that it has started, and then that it is recorded; the hint is for more than two", async () => {
      const { view } = stage({ recording: recording({ recording_enabled: true }, { started: true }) });
      expect(screen.getByText("Recording started")).toBeInTheDocument();
      view.unmount();
      stage({ recording: recording({ recording_enabled: true }) });
      expect(screen.getByText("This call is recorded.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "About Recording" }));
      expect((await screen.findAllByText(/^Everyone on the call is told\./)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/You are both told/)).toBeNull();
    });

    it("says why a choice did not take, and that a piece of my recording was lost", () => {
      stage({ recording: recording({ recording_enabled: true }, { ...MINE, problem: "The recording stays on.", lost: 1 }) });
      expect(screen.getByText("The recording stays on.")).toBeInTheDocument();
      expect(screen.getByText("Part of this call's audio could not be uploaded: the transcript may be incomplete.")).toBeInTheDocument();
    });

    it("says nothing while nobody knows: on the way in, before the server has answered", () => {
      stage({ entering: true, elapsedS: null, recording: recordingOf({ call: null, ring: null, recording: NO_RECORDING }) }, 1);
      expect(screen.queryByText(/This call is/)).toBeNull();
    });
  });

  it.each([
    [8, "The call ends for all 8 people. To leave without ending it, press Leave: the others keep talking."],
    [2, "The call ends for both of you. To leave without ending it, press Leave: the other person stays on it."],
    [1, "The call ends for you and for whoever is being called."],
  ])("before it ends for everyone, says who that is: %i", async (n, words) => {
    stage({ host: true }, n);
    await userEvent.click(screen.getByRole("button", { name: "Host Options" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "End for Everyone" }));
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});

describe("the start panel", () => {
  const members = (n: number): ChannelMember[] => Array.from({ length: n }, (_, i) => ({ user_id: `m${i}`, full_name: `Person ${i}` }));
  const panel = (n: number, over = {}) => {
    const h = { onStart: vi.fn(), onClose: vi.fn() };
    render(<GroupStartPanel name="Operations" members={members(n)} maxPeople={8} {...h} {...over} />);
    return h;
  };

  it("ticks everybody when the conversation fits in one call", async () => {
    const h = panel(7);
    await userEvent.click(screen.getByRole("checkbox", { name: "Person 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
    expect(h.onStart).toHaveBeenCalledWith(["m0", "m1", "m3", "m4", "m5", "m6"], false);
  });

  it("ticks nobody when it does not, and starts with nobody ticked", async () => {
    const h = panel(8);
    expect(screen.getAllByRole("checkbox").every((c) => c.getAttribute("aria-checked") !== "true" && !(c as HTMLInputElement).checked)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
    expect(h.onStart).toHaveBeenCalledWith([], false);
  });

  it("with nobody ticked, says what will happen instead of a number", async () => {
    panel(1);
    const words = "Nobody is rung. The conversation shows that a call is in progress, and anyone in it can join.";
    expect(screen.getByText("1 person will be called")).toBeInTheDocument();
    expect(screen.queryByText(words)).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Person 0" }));
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText(/will be called/)).toBeNull();
  });

  it("lets no more be ticked than a call holds", async () => {
    panel(9);
    for (let i = 0; i < 7; i += 1) await userEvent.click(screen.getByRole("checkbox", { name: `Person ${i}` }));
    expect(screen.getByRole("checkbox", { name: "Person 7" })).toBeDisabled();
    expect(screen.getByText("7 of 7 chosen")).toBeInTheDocument();
  });

  it("says when group calls are away, and that one-to-one calls work", () => {
    panel(3, { available: false });
    expect(screen.getByText("Group calls are not available right now. One-to-one calls work.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Call" })).toBeDisabled();
  });

  it("where the company does not record, says so and has no tick", () => {
    panel(3);
    expect(screen.queryByText(/Record This Call/)).not.toBeInTheDocument();
    expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
  });

  it("is recorded unless whoever starts it takes the tick off, and says what becomes of it", async () => {
    const h = panel(2, { records: true });
    const tick = screen.getByRole("checkbox", { name: "Record This Call" });
    expect(tick).toBeChecked();
    expect(tick).toHaveAccessibleDescription(/^Everyone on the call is told\..*Once somebody has joined, it cannot be stopped\.$/);
    expect(screen.queryByText("This call is not recorded.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
    expect(h.onStart).toHaveBeenLastCalledWith(["m0", "m1"], true);
    await userEvent.click(tick);
    await userEvent.click(screen.getByRole("button", { name: "Start Call" }));
    expect(h.onStart).toHaveBeenLastCalledWith(["m0", "m1"], false);
  });

  it("is only about the call that is already on: who is on it, and Join", () => {
    const running = { people: 4, names: ["Paul", "Aïcha", "Chi", "Njoya"], recorded: false, full: null };
    panel(3, { onJoinRunning: vi.fn(), problem: "A call is already going on in this conversation. Join it.", running });
    const panelNow = screen.getByRole("dialog", { name: "Group Call" });
    expect(within(panelNow).getByText("A call is already going on in this conversation. Join it.")).toBeInTheDocument();
    expect(within(panelNow).getByText("Paul, Aïcha and 2 others")).toBeInTheDocument();
    expect(within(panelNow).getByText("This call is not recorded.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start Call" })).toBeNull();
    // Nobody is called from here, so nobody is offered.
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(/will be called/)).toBeNull();
  });

  it("offers no Join into a call that is full", () => {
    const running = { people: 8, names: ["Paul", "Aïcha"], recorded: false, full: 8 };
    panel(3, { onJoinRunning: vi.fn(), problem: "A call is already going on in this conversation. Join it.", running });
    expect(screen.getByText("This call is full (8 people).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    expect(screen.queryByText(/Join it/)).toBeNull();
  });
});

describe("a group outside its own screen", () => {
  it.each(DESIGNS)("%s: the ring says which conversation, who calls and how many", async (design) => {
    const { container } = render(
      <IncomingRing design={design} me={{ name: "Me" }} name="Aïcha" recordingEnabled={false} group={{ chat: "Operations", people: 5 }} onAccept={() => {}} onDecline={() => {}} />,
    );
    expect(screen.getByRole("alertdialog", { name: "Operations" })).toBeInTheDocument();
    expect(screen.getByText("Aïcha is calling the group")).toBeInTheDocument();
    expect(screen.getByText("5 people")).toBeInTheDocument();
    expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("the ring of a call of two that grows says with whom", () => {
    const grown = (also: string | null, people: number) => (
      <IncomingRing design="route" me={{ name: "Me" }} name="Aïcha" group={{ chat: null, people, also }} onAccept={() => {}} onDecline={() => {}} />
    );
    const { rerender } = render(grown("Berthe Kouam", 2));
    expect(screen.getByText("With Berthe Kouam")).toBeInTheDocument();
    expect(screen.queryByText("2 people")).toBeNull();
    rerender(grown(null, 3));
    expect(screen.getByText("3 people")).toBeInTheDocument();
    // Only of a call of two, only of somebody who is on it, and only when it is one.
    const of = (states: Record<number, GroupPersonState>, n = 3, from: string | null = "c1") => onItWith(call(n, { from_call_id: from }, states), "u2", "u0");
    expect([of({ 2: "RINGING" }), of({ 1: "WAITING", 2: "RINGING" })]).toEqual([NAMES[1], NAMES[1]]);
    expect([of({ 1: "RINGING", 2: "RINGING" }), of({ 2: "RINGING" }, 4), of({ 1: "LEFT", 2: "RINGING" }), of({ 2: "RINGING" }, 3, null)]).toEqual([null, null, null, null]);
  });

  it("the Join line says it is on, who is there and that it is not recorded", async () => {
    const onJoin = vi.fn();
    const { container, rerender } = render(<GroupJoinLine people={4} names={["Paul", "Aïcha"]} recorded={false} mayJoin onJoin={onJoin} />);
    expect(screen.getByText("Call in progress, 4 people")).toBeInTheDocument();
    expect(screen.getByText("Paul, Aïcha and 2 others")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(onJoin).toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();
    rerender(<GroupJoinLine people={4} names={[]} recorded={false} mayJoin={false} onJoin={onJoin} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("a full call has no way in, and says why, until a place is free", () => {
    const line = (full: number | null) => <GroupJoinLine people={8} names={["Paul"]} recorded={false} mayJoin elsewhere full={full} onJoin={() => {}} />;
    const { rerender } = render(line(8));
    expect(screen.getByText("This call is full (8 people).")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(line(null));
    expect(screen.getByRole("button", { name: "End and Join" })).toBeInTheDocument();
    expect(screen.queryByText("This call is full (8 people).")).toBeNull();
  });

  it("the mark in the list of chats is short to the eye, a sentence to the ear, and says recorded or not", () => {
    render(<GroupCallPreview people={4} recorded={false}><i>3</i></GroupCallPreview>);
    expect(screen.getByText("Call in progress, 4 people")).toHaveClass("sr-only");
    expect(screen.getByText("Call in progress").closest("[aria-hidden]")).toHaveTextContent("Call in progress· 4");
    expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
  });

  it("a group that wants me while I talk has one action, and it says what it does", async () => {
    const onEndAndJoin = vi.fn();
    const view = render(<GroupInviteLine from="Aïcha" chat="Finance" recorded={false} onEndAndJoin={onEndAndJoin} />);
    expect(screen.getByText("Aïcha is calling the group Finance")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "End and Join" }));
    expect(onEndAndJoin).toHaveBeenCalled();
    view.rerender(<GroupInviteLine from="Aïcha" chat="Finance" recorded={false} full={8} onEndAndJoin={onEndAndJoin} />);
    expect(screen.getByText("This call is full (8 people).")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("the strip and the docked bar have the time, how many, Mute and Leave", () => {
    const h = { onMute: vi.fn(), onOpen: vi.fn(), onLeave: vi.fn() };
    const strip = render(<GroupLiveLine status="1:05" people={3} muted recorded={false} {...h} />);
    expect(screen.getByRole("region", { name: "Group Call" })).toHaveTextContent("1:05 · 3 people");
    expect(screen.getByRole("button", { name: "Unmute" })).toBeInTheDocument();
    strip.unmount();
    render(
      <ActiveCallBar design="route" name="Operations" phase="in_call" elapsedS={65} muted={false} recordingEnabled={false}
        group={{ people: 3, status: "1:05" }} onMute={() => {}} onHangup={() => {}} onExpand={() => {}} />,
    );
    expect(screen.getByRole("region", { name: "Group call, Operations" })).toHaveTextContent("1:05 · 3 people");
    expect(screen.getByRole("button", { name: "Leave" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "End Call" })).not.toBeInTheDocument();
  });

  it("the lock screen names nobody", () => {
    const { container } = render(
      <LockGroupBar status="1:05" live people={3} muted={false} recorded={false} onMute={() => {}} onLeave={() => {}} />,
    );
    expect(screen.getByRole("region", { name: "Group Call" })).toHaveTextContent("1:05 · 3 people");
    expect(container.textContent).not.toMatch(new RegExp([...NAMES, "Operations"].join("|")));
    expect(screen.getByRole("button", { name: "Leave" })).toBeInTheDocument();
  });
});
