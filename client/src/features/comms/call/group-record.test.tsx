/**
 * A group call in the Calls list and on its own page: from the side of whoever
 * reads it, with everybody who was there, and with no way offered to a
 * conversation the reader is not in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";
import type { GroupCallView, GroupPersonState } from "@/lib/group-call-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { callOutcome, endReasonSentence, groupCallLabel } from "./call-labels";
import { resetCallCapabilities } from "./call-capabilities";
import { endedToast } from "./call-toasts";
import { CallRecordModal, CallRecordPage } from "./call-record";
import { CallsListPage } from "./calls-list";
import { groupEndSentence, groupOutcome, groupTitle, placeWords } from "./group-labels";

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
  it("a group is named by its conversation, with its outcome for this reader, and nothing about a summary", async () => {
    renderScreen(<CallsListPage />, { routes: { "/smartcomm/calls": [group(), group({ call_id: "g2", channel_name: "Finance", my_state: "MISSED" })] } });
    const ended = (await screen.findAllByText("Operations"))[0].closest("tr, li, [role='row']") as HTMLElement;
    expect(within(ended).getByText("Ended")).toBeInTheDocument();
    expect(within(ended).getByText("11 min 55 s")).toBeInTheDocument();
    expect(within(ended).queryByText("Not Recorded")).toBeNull();
    const missed = screen.getAllByText("Finance")[0].closest("tr, li, [role='row']") as HTMLElement;
    expect(within(missed).getByText("Missed")).toBeInTheDocument();
    expect(within(missed).queryByRole("button", { name: /Call Back/ })).toBeNull();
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
