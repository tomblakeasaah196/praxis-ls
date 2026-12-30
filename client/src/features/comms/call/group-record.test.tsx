/**
 * A group call in the Calls list and on its own page: from the side of whoever
 * reads it, with everybody who was there, and with no way offered to a
 * conversation the reader is not in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";
import type { GroupCallView, GroupPersonState } from "@/lib/group-call-api";
import type { CallCard } from "@/lib/smartcomm-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { callOutcome, endReasonSentence, groupCallLabel } from "./call-labels";
import { resetCallCapabilities } from "./call-capabilities";
import { endedToast } from "./call-toasts";
import { CallRecordModal, CallRecordPage } from "./call-record";
import { CallSummaryCardView } from "./call-summary-card";
import { CallsListPage } from "./calls-list";
import { groupEndSentence, groupOutcome, groupTitle, placeWords, summaryIsWhere } from "./group-labels";

const ME = "11111111-1111-1111-1111-111111111111";
const people = (states: Record<string, GroupPersonState>): GroupCallView["people"] =>
  Object.entries(states).map(([name, state], seat) => ({ user_id: name === "Me" ? ME : name, name, seat, state, in_room: false, avatar_ref: null }));
const group = (over: Partial<GroupCallView> = {}): GroupCallView => ({
  call_id: "g1", kind: "GROUP", rev: 9, status: "ENDED", end_reason: "everyone_left", group_id: "chat1", channel_name: "Operations",
  caller_id: "Awa Diallo", host_id: "Awa Diallo", mics_locked: false, started_at: "2026-12-30T09:00:00.000Z", connected_at: "2026-12-30T09:00:05.000Z",
  ended_at: "2026-12-30T09:12:00.000Z", duration_seconds: 715, recording_enabled: false, max_people: 8, server_now: "2026-12-30T10:00:00.000Z",
  my_state: "LEFT", may_join: false, transcription_state: "NO_RECORDING",
  people: people({ "Awa Diallo": "LEFT", Me: "LEFT", "Bruno Kamga": "MISSED", "Chi Fon": "REMOVED" }),
  ...over,
});

beforeEach(() => {
  localStorage.setItem("praxis.user", JSON.stringify({ user_id: ME }));
  resetCallCapabilities();
});
afterEach(() => localStorage.removeItem("praxis.user"));

describe("in the Calls list", () => {
  it("a group is named by its conversation, with its outcome for this reader and where its summary stands", async () => {
    renderScreen(<CallsListPage />, { routes: { "/smartcomm/calls": [group(), group({ call_id: "g2", channel_name: "Finance", my_state: "MISSED", may_read: false }),
      group({ call_id: "g3", channel_name: "Customs", may_read: true, draft_status: "SENT", transcription_state: "CERTIFIED" }),
      group({ call_id: "g4", channel_name: "Transit", may_read: true, draft_status: "PENDING_REVIEW", transcription_state: "CERTIFIED", caller_id: ME }),
      group({ call_id: "g5", channel_name: "Yard", may_read: true, transcription_state: "PROCESSING" }),
      group({ call_id: "g6", channel_name: "Billing", may_read: true, draft_status: "KEPT", transcription_state: "TRANSCRIPTION_FAILED" }),
      group({ call_id: "g7", channel_name: "Legal", may_read: true, transcription_state: "TRANSCRIPTION_FAILED" }),
    ] } });
    const ended = (await screen.findAllByText("Operations"))[0].closest("tr, li, [role='row']") as HTMLElement;
    expect(within(ended).getByText("Ended")).toBeInTheDocument();
    expect(within(ended).getByText("11 min 55 s")).toBeInTheDocument();
    expect(within(ended).getByText("Not Recorded")).toBeInTheDocument();
    const missed = screen.getAllByText("Finance")[0].closest("tr, li, [role='row']") as HTMLElement;
    expect(within(missed).getByText("Missed")).toBeInTheDocument();
    expect(within(missed).queryByRole("button", { name: /Call Back/ })).toBeNull();
    expect(within(missed).queryByText("Not Recorded")).toBeNull();
    for (const [name, words] of [["Customs", "Summary Ready"], ["Transit", "Summary to Review"], ["Yard", "Transcribing…"],
      ["Billing", "Transcript Incomplete"], ["Legal", "Transcript Failed"]]) {
      expect(within(screen.getAllByText(name)[0].closest("tr, li, [role='row']") as HTMLElement).getByText(words)).toBeInTheDocument();
    }
  });
});

describe("its summary, in a conversation", () => {
  const card = (people: CallCard["people"], mayRead?: boolean): CallCard => ({
    call_id: "g1", kind: "GROUP", people, may_read: mayRead, summary_text: "We load on Friday.", language: "en", provenance: "groq", draft_status: "SENT", update_available: false,
    key_points: [{ text: "The seals are missing", raised_by: "p2" }, { text: "Friday is a holiday", raised_by: null }],
    follow_ups: [{ text: "Send the seal numbers", owner: "p4", due: "2027-01-04" }],
    duration_seconds: 900, ended_at: "2026-12-30T09:15:00Z", call_status: "ENDED", transcription_state: "CERTIFIED", caller_name: "Awa Diallo", callee_name: null,
  });
  const awa = { side: "p1" as const, user_id: "awa", name: "Awa Diallo" }, chi = { side: "p4" as const, user_id: "chi", name: "Chi Fon" };

  it("says who was on the call, and each point stands under its own person", () => {
    render(<CallSummaryCardView card={card([awa, { side: "p2", user_id: ME, name: "Me" }, chi], true)} />);
    expect(screen.getByText("On the call: Awa Diallo, Me, Chi Fon")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "• The seals are missing (Me)", "• Friday is a holiday ", "• Send the seal numbers · Chi Fon · 04/01/2027",
    ]);
    expect(screen.getByRole("button", { name: "Show Transcript" })).toBeInTheDocument();
  });

  it("whoever is in the conversation and was not on the call reads the summary and is offered no transcript", () => {
    render(<CallSummaryCardView card={card([awa, { side: "p2", user_id: "bob", name: "Bob Talla" }, chi], false)} />);
    expect(screen.getByText("We load on Friday.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show Transcript" })).toBeNull();
  });

  it.each([["the server says no", false], ["nobody has asked it for this reader", undefined]])(
    "somebody the host took out is named among those on the call, and is offered no transcript: %s", (_why, mayRead) => {
      render(<CallSummaryCardView card={card([awa, { side: "p2", user_id: ME, name: "Me" }, chi], mayRead)} />);
      expect(screen.getByText("On the call: Awa Diallo, Me, Chi Fon")).toBeInTheDocument();
      expect(screen.getByText("We load on Friday.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Show Transcript" })).toBeNull();
    });
});

describe("its own page", () => {
  const page = (call: GroupCallView, chat: unknown = { group_id: "chat1", name: "Operations", kind: "DEPARTMENT" }) => renderScreen(<CallRecordPage />, {
    path: "/comms/calls/g1", pattern: "/comms/calls/:callId", routes: { "/smartcomm/calls/g1": call, "/smartcomm/channels/chat1": chat },
  });

  it("says who was on it and what became of the others, and is readable without seeing it", async () => {
    const { container } = page(group());
    expect(await screen.findByRole("heading", { name: "Group call: Operations" })).toBeInTheDocument();
    const row = (name: string) => screen.getByText(name).closest("li")!.textContent;
    expect(row("Awa Diallo")).toContain("Was on the call");
    expect(row("Awa Diallo")).toContain("Host");
    expect(row("You")).toContain("Was on the call");
    expect(row("Bruno Kamga")).toContain("Did not answer");
    expect(row("Chi Fon")).toContain("Removed by the host");
    expect(screen.getByText(/3 people/)).toBeInTheDocument();
    expect(screen.getByText("This call was not recorded, so there is no summary.")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Open the Conversation" })).toHaveAttribute("href", "/comms?channel=chat1");
    expect(await axe(container)).toHaveNoViolations();
  });

  describe("of a call that was recorded", () => {
    const recorded = (over: Partial<GroupCallView> = {}) => group({ recording_enabled: true, may_read: true, transcription_state: "CERTIFIED", ...over });
    const VOICES = [
      { side: "p1", user_id: "Awa Diallo", name: "Awa Diallo" }, { side: "p2", user_id: ME, name: "Me" }, { side: "p4", user_id: "Chi Fon", name: "Chi Fon" },
    ];
    const summaryView = (status: string) => ({
      call_id: "g1", group_id: "chat1", gaps: [], transcription_state: "CERTIFIED", transcription_reason: null, recording_enabled: true, is_caller: false,
      people: VOICES,
      summary: {
        summary_id: "s1", summary_text: "The three containers leave Kribi on Friday.", language: "en", provenance: "groq", draft_status: status,
        key_points: [{ text: "The seals are missing", raised_by: "p2" }, { text: "Friday is a holiday", raised_by: null }],
        follow_ups: [{ text: "Send the seal numbers", owner: "p1", due: "2027-01-04" }],
        sent_message_id: null, update_available: false, update_message_id: null, regenerate_count: 0,
      },
    });
    const transcript = {
      call_id: "g1", state: "TRANSCRIPTION_FAILED", reason: null, certified: true, provenance: "groq", text: "", timed: true, parts: [], recording_started_s: null,
      sides: [{ side: "p2", label: "Me", name: "Me", provider: "groq", certified: true, text: "x", parts: [{ part_index: 1, text: "x", language: "en", provider: "groq", certified: true }] }],
      turns: [
        { side: "p2", name: "Me", at_s: 5, text: "The seals are missing." }, { side: "p1", name: "Awa Diallo", at_s: 12, text: "On les envoie lundi." },
        { side: "p1", name: "Awa Diallo", at_s: 60, to_s: 120, gap: true },
      ],
      recording: [{ side: "p1", part_index: 103, status: "FAILED", duration_seconds: 60, provider: null, purged: false }],
      gaps: [{ side: "p1", from_s: 60, to_s: 120, parts: [103] }],
      people: [
        { ...VOICES[0], status: "SPOKE" }, { ...VOICES[1], status: "SPOKE" }, { ...VOICES[2], status: "NOT_RECORDED" },
        { side: "p5", user_id: "d", name: "David", status: "SAID_NOTHING" },
      ],
    };
    const open = (call: GroupCallView, view: unknown = summaryView("SENT"), words: unknown = transcript) => renderScreen(<CallRecordPage />, {
      path: "/comms/calls/g1", pattern: "/comms/calls/:callId",
      routes: { "/smartcomm/calls/g1/summary": view, "/smartcomm/calls/g1/transcript": words, "/smartcomm/calls/g1": call, "/smartcomm/channels/chat1": { group_id: "chat1" } },
    });

    it("everybody who was on it reads the summary, each point under a name, and the transcript with who is not in it", async () => {
      const { container } = open(recorded({ draft_status: "SENT" }));
      expect(await screen.findByText("The three containers leave Kribi on Friday.")).toBeInTheDocument();
      const text = (words: string) => screen.getByText((_, el) => el?.tagName === "LI" && !!el.textContent?.includes(words)).textContent;
      expect(text("The seals are missing")).toBe("• The seals are missing (Me)");
      expect(text("Friday is a holiday")).toBe("• Friday is a holiday ");
      expect(text("Send the seal numbers")).toBe("• Send the seal numbers · Awa Diallo · 04/01/2027");
      expect(screen.getByText("This summary has been sent to the conversation.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Show Transcript" }));
      expect(await screen.findByText("On les envoie lundi.")).toBeInTheDocument();
      const turns = [...container.querySelectorAll('[data-transcript="conversation"] li')].map((li) => li.textContent);
      expect(turns[0]).toContain("00:05");
      expect(turns[0]).toContain("Me");
      expect(turns[1]).toMatch(/00:12.*Awa Diallo.*On les envoie lundi\./);
      const without = screen.getByText("Not in the Transcript").parentElement as HTMLElement;
      expect(within(without).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
        "Chi Fon · Not recorded: nothing came from their device", "David · Did not speak",
      ]);
      // Its missing minutes are somebody's, and a part has the number it had that time they came in.
      expect(screen.getByText("Awa Diallo · 01:00–02:00")).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    });

    it("whose words could not be transcribed is named with the missing minutes, and not a second time at the end", async () => {
      const { container } = open(recorded({ draft_status: "SENT" }), summaryView("SENT"), {
        ...transcript,
        people: [
          { ...VOICES[0], status: "NOT_TRANSCRIBED" }, { ...VOICES[1], status: "SPOKE" }, { ...VOICES[2], status: "NOT_RECORDED" },
          { side: "p5", user_id: "d", name: "David", status: "SAID_NOTHING" },
        ],
      });
      await userEvent.click(await screen.findByRole("button", { name: "Show Transcript" }));
      const last = (await screen.findByText("Not in the Transcript")).parentElement as HTMLElement;
      expect(within(last).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
        "Chi Fon · Not recorded: nothing came from their device", "David · Did not speak",
      ]);
      expect(screen.getByText("Awa Diallo · 01:00–02:00")).toBeInTheDocument();
      expect(container.querySelector('[data-transcript="conversation"]')!.textContent).toContain("Not transcribed until 02:00");
    });

    it("the person who started it checks the draft: names instead of you and them, and nobody named", async () => {
      open(recorded({ caller_id: ME, draft_status: "PENDING_REVIEW" }), { ...summaryView("PENDING_REVIEW"), is_caller: true });
      expect(await screen.findByRole("combobox", { name: "Who raised key point 1" })).toHaveTextContent("Me");
      expect(screen.getByRole("combobox", { name: "Who raised key point 2" })).toHaveTextContent("Nobody Named");
      expect(screen.getByRole("combobox", { name: "Who does follow-up 1" })).toHaveTextContent("Awa Diallo");
      // A point is read whole, on a phone too: its field wraps, and the name goes under it.
      for (const name of ["Key point 1", "Follow-up 1"]) {
        const words = screen.getByRole("textbox", { name });
        expect(words.tagName).toBe("TEXTAREA");
        expect(words.className).toContain("basis-full");
      }
      expect(screen.getByRole("button", { name: "Send to Conversation" })).toBeEnabled();
    });

    it("one that grew from a call of two is on the record, for whoever started it as well, and is sent nowhere", async () => {
      open(recorded({ caller_id: ME, group_id: null, channel_name: null, from_call_id: "c1", draft_status: "KEPT" }), summaryView("KEPT"));
      expect(await screen.findByText("The three containers leave Kribi on Friday.")).toBeInTheDocument();
      expect(screen.getByText("This summary stays on the call's record. It is not sent to a conversation.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Send|Discard/ })).toBeNull();
    });

    it("whoever the host took out reads why, and is offered neither", async () => {
      open(recorded({ my_state: "REMOVED", may_read: false }));
      expect(await screen.findByText("You were taken out of this call, so its transcript and summary are not open to you.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Show Transcript" })).toBeNull();
      expect(screen.queryByText("Transcribing…")).toBeNull();
    });

    it.each<[string, Partial<GroupCallView>, "draft" | "record" | "coming" | "none", string | null, boolean]>([
      ["being written", { transcription_state: "PROCESSING" }, "coming", "The summary is being written. It appears here when it is ready.", true],
      ["being checked", { draft_status: "PENDING_REVIEW" }, "coming", "The person who started the call checks the summary first. It appears here once they have sent it.", true],
      ["not to be sent", { draft_status: "DISCARDED" }, "none", "The person who started the call chose not to send a summary.", true],
      ["mine, being written", { caller_id: ME, transcription_state: "PENDING" }, "coming", "The summary is being written. It appears here when it is ready.", true],
      ["mine, sent", { caller_id: ME, draft_status: "SENT" }, "record", null, true],
      ["mine, sent, and better words have come", { caller_id: ME, draft_status: "SENT", summary_update_available: true }, "draft", null, true],
      ["no words", { transcription_state: "TRANSCRIPTION_FAILED" }, "none", "The transcript could not be produced, so there is no summary.", true],
      ["of long ago, without one", { ended_at: "2026-01-05T09:00:00Z" }, "none", "There is no summary for this call.", true],
      ["still going on", { status: "IN_CALL", ended_at: null }, "none", "The summary is written once the call is over.", false],
      ["nobody came", { connected_at: null, status: "NO_ANSWER" }, "none", "Nobody came to this call, so nothing was recorded.", false],
      ["somebody who missed it", { my_state: "MISSED", may_read: false }, "none", "Its summary and transcript are for the people who were on this call.", false],
      ["somebody who declined", { my_state: "DECLINED", may_read: false }, "none", "Its summary and transcript are for the people who were on this call.", false],
      ["somebody who was taken out", { my_state: "REMOVED", may_read: false }, "none", "You were taken out of this call, so its transcript and summary are not open to you.", false],
    ])("where the summary is: %s", (_, over, at, words, withTranscript) => {
      const now = new Date("2026-12-30T09:20:00Z").getTime();
      expect(summaryIsWhere(recorded(over), ME, now)).toEqual({ at, words, transcript: withTranscript });
    });
  });

  it("offers no way to a conversation that is not the reader's", async () => {
    page(group(), apiError(404, "NOT_FOUND"));
    await screen.findByRole("heading", { name: "Group call: Operations" });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Open the Conversation" })).toBeNull());
  });

  it("one that grew from a call of two goes by the people in it, and the phone sheet has the same body", async () => {
    renderScreen(<CallRecordModal id="g1" title="Awa Diallo, Bruno Kamga and 1 other" onClose={() => {}} />, {
      routes: { "/smartcomm/calls/g1": group({ group_id: null, channel_name: null, end_reason: "call_server", status: "FAILED" }) },
    });
    expect(await screen.findByText("This call was cut because the call server stopped answering. It was not ended by anyone on it.")).toBeInTheDocument();
    expect(screen.getByText("Did not answer")).toBeInTheDocument();
  });
});

describe("the words", () => {
  it.each<[Partial<GroupCallView>, string]>([
    [{ status: "RINGING", my_state: "RINGING" }, "Ringing"],
    [{ status: "IN_CALL", my_state: "LEFT" }, "In progress"],
    [{ my_state: "MISSED" }, "Missed"],
    [{ my_state: "BUSY" }, "Missed"],
    [{ my_state: "DECLINED" }, "Declined"],
    [{ status: "NO_ANSWER", connected_at: null }, "No answer"],
    [{ status: "CANCELLED", connected_at: null }, "Cancelled"],
    [{ status: "FAILED" }, "Connection lost"],
    [{ status: "FAILED", connected_at: null }, "Could not connect"],
    [{ end_reason: "max_duration" }, "Ended at the time limit"],
    [{}, "Ended"],
  ])("the outcome of %o is %s", (over, words) => {
    expect(groupOutcome(group(over))).toBe(words);
  });

  it("goes by the others when there is no conversation", () => {
    expect(groupTitle(group({ channel_name: null }), ME)).toBe("Awa Diallo, Bruno Kamga and 1 other");
    expect(groupTitle(group({ channel_name: null, people: people({ Me: "LEFT" }) }), ME)).toBe("Group Call");
  });

  it("says why only when nobody on it simply left", () => {
    expect(["everyone_left", "cancelled", null].map(groupEndSentence)).toEqual([null, null, null]);
    expect(groupEndSentence("ended_by_host")).toBe("The host ended this call for everyone.");
    expect(placeWords({ state: "JOINED" }, true)).toBe("On the call");
    expect(placeWords({ state: "LEFT" }, true)).toBe("Left the call");
  });

  it("in its conversation, a call that was cut says so", () => {
    const line = { status: "FAILED", end_reason: "call_server", connected_at: "2026-12-30T09:00:05Z", duration_seconds: 720, people: [] };
    expect(groupCallLabel(line, ME).text).toBe("Group call, 12 min, connection lost");
  });

  it("the call of two that became one says that, wherever it is read", () => {
    const two = { status: "ENDED", end_reason: "became_group", connected_at: "2026-12-30T09:00:00Z", duration_seconds: 60 };
    expect(callOutcome(two, true)).toBe("Became a group call");
    expect(endReasonSentence(two, false)).toBe("Somebody was added to this call, and it went on as a group call.");
    expect(endedToast("became_group", true, "Awa").text).toBe("The call goes on as a group call");
  });
});
