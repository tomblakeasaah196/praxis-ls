/**
 * Opening one message (owner, 16 Dec 2026), the pure half: the plan, where the
 * pane scrolls to, the link, and how a group's change lines join the thread.
 * The page half is in team-chat.test.tsx ("opening one message").
 */
import { describe, expect, it } from "vitest";
import { messageHref, messageSelector, planJump, scrollTopFor } from "./jump-to-message";
import { groupEventText } from "./group-event-text";
import { buildTimeline } from "./timeline";
import { addOlderPage, mergeEvents, threadView } from "./thread-pages";
import type { CommMessage, GroupEvent } from "@/lib/smartcomm-api";

const msg = (id: string, s: number): CommMessage => ({
  message_id: id,
  group_id: "g",
  body: id,
  created_at: new Date(Date.UTC(2026, 11, 16, 9, 0, s)).toISOString(),
});
const ev = (id: string, s: number, over: Partial<GroupEvent> = {}): GroupEvent => ({
  event_id: id,
  group_id: "g",
  kind: "MEMBER_ADDED",
  actor_user_id: "a",
  actor_name: "JBS Praxis",
  subject_user_id: "b",
  subject_name: "Joel Efala",
  created_at: new Date(Date.UTC(2026, 11, 16, 9, 0, s)).toISOString(),
  ...over,
});

describe("the plan", () => {
  it("scrolls to a message the thread holds", () => {
    expect(planJump(["m1", "m2"], "m2")).toEqual({ kind: "scroll" });
  });
  it("reads back to an older one from the oldest message held", () => {
    expect(planJump(["m5", "m6"], "m1")).toEqual({ kind: "fetch", beforeId: "m5" });
    expect(planJump([], "m1")).toEqual({ kind: "fetch", beforeId: null });
  });
});

describe("where the pane goes", () => {
  it("puts the message a third of the way down, and never above the top", () => {
    expect(scrollTopFor({ scrollTop: 1000, top: 100, clientHeight: 600 }, { top: 700 })).toBe(1400);
    expect(scrollTopFor({ scrollTop: 0, top: 100, clientHeight: 600 }, { top: 150 })).toBe(0);
  });
});

describe("the link", () => {
  it("names the conversation and the message", () => {
    expect(messageHref("g 1", "m/2")).toBe("/comms?channel=g%201&message=m%2F2");
  });
  it("finds the bubble by its id", () => {
    expect(messageSelector("m-1")).toBe('[data-message-id="m-1"]');
  });
});

describe("a group's change lines in the thread", () => {
  it("sit between the messages at the time they happened", () => {
    const items = buildTimeline([msg("m1", 1), msg("m2", 5)], [], [], [ev("e1", 3)]);
    expect(items.map((i) => i.key)).toEqual(["m1", "event:e1", "m2"]);
  });
  it("after the last message when they are newest", () => {
    const items = buildTimeline([msg("m1", 1)], [], [], [ev("e1", 9)]);
    expect(items.map((i) => i.key)).toEqual(["m1", "event:e1"]);
  });
  it("ride with the pages: an older page's lines join the history, each once", () => {
    const history = addOlderPage(null, { group_id: "g", messages: [msg("m1", 1)], events: [ev("e1", 2)], has_more: false });
    expect(mergeEvents(history.events, [ev("e1", 2), ev("e2", 8)]).map((e) => e.event_id)).toEqual(["e1", "e2"]);
    const view = threadView(history, { group_id: "g", messages: [msg("m9", 9)], events: [ev("e2", 8)] });
    expect(view.events.map((e) => e.event_id)).toEqual(["e1", "e2"]);
  });
});

describe("the words of a change line", () => {
  it("names who did it and to whom, and the reader as You", () => {
    expect(groupEventText(ev("e", 1), "x")).toBe("JBS Praxis added Joel Efala");
    expect(groupEventText(ev("e", 1), "a")).toBe("You added Joel Efala");
    expect(groupEventText(ev("e", 1), "b")).toBe("JBS Praxis added you");
  });
  it("covers every change", () => {
    const say = (kind: GroupEvent["kind"], over: Partial<GroupEvent> = {}) => groupEventText(ev("e", 1, { kind, ...over }), "x");
    expect(say("CREATED")).toBe("JBS Praxis created this group");
    expect(say("MEMBER_REMOVED")).toBe("JBS Praxis removed Joel Efala");
    expect(say("MEMBER_LEFT", { actor_user_id: "b", actor_name: "Joel Efala" })).toBe("Joel Efala left");
    expect(say("ADMIN_GRANTED")).toBe("Joel Efala is now an admin");
    expect(say("ADMIN_REVOKED")).toBe("Joel Efala is no longer an admin");
    expect(say("OWNER_HANDED")).toBe("Joel Efala now owns this group");
    expect(say("RENAMED", { detail: { name: "HQ" } })).toBe("JBS Praxis renamed the group to HQ");
    expect(say("DESCRIPTION_CHANGED")).toBe("JBS Praxis changed the group description");
    expect(say("DESCRIPTION_CHANGED", { detail: { cleared: true } })).toBe("JBS Praxis removed the group description");
    expect(say("PHOTO_CHANGED")).toBe("JBS Praxis changed the group photo");
    expect(say("PHOTO_REMOVED")).toBe("JBS Praxis removed the group photo");
  });
  it("no dash in any of it (a tenant reads these)", () => {
    for (const kind of ["CREATED", "MEMBER_ADDED", "RENAMED", "PHOTO_CHANGED"] as const) {
      expect(groupEventText(ev("e", 1, { kind, detail: { name: "HQ" } }), "x")).not.toMatch(/—|--/);
    }
  });
});
