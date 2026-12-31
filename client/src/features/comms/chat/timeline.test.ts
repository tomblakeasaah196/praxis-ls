import { describe, expect, it } from "vitest";
import type { Channel, ChatCall, CommMessage } from "@/lib/smartcomm-api";
import { buildTimeline, orderChannels, pendingAsMessage, type PendingSend } from "./timeline";
import { chatCallLabel, callLengthWords } from "../call/call-labels";

const t = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 8, h, m)).toISOString();

describe("orderChannels: the list goes by the newest activity", () => {
  const ch = (group_id: string, over: Partial<Channel> = {}): Channel => ({ group_id, name: group_id, ...over });

  it("pinned first, then the newer of the last message and the last call", () => {
    const out = orderChannels([
      ch("test", { last_message: { message_id: "a", group_id: "test", created_at: t(1) } }),
      ch("timothee", { last_message: { message_id: "b", group_id: "timothee", created_at: t(0) }, last_call: { call_id: "c", caller_id: "x", callee_id: "me", status: "NO_ANSWER", started_at: t(3) } }),
      ch("pinned", { is_pinned: true, last_activity_at: t(0) }),
    ]);
    expect(out.map((c) => c.group_id)).toEqual(["pinned", "timothee", "test"]);
  });

  it("a chat you just sent into moves before the server has answered", () => {
    const list = [
      ch("a", { last_activity_at: t(5) }),
      ch("b", { last_activity_at: t(1) }),
    ];
    expect(orderChannels(list, { b: t(6) }).map((c) => c.group_id)).toEqual(["b", "a"]);
  });

  it("keeps the server's order between chats with nothing to tell them apart", () => {
    expect(orderChannels([ch("x"), ch("y"), ch("z")]).map((c) => c.group_id)).toEqual(["x", "y", "z"]);
  });
});

describe("buildTimeline: messages and calls as they happened, sending at the bottom", () => {
  const msg = (id: string, h: number, over: Partial<CommMessage> = {}): CommMessage => ({ message_id: id, group_id: "g", created_at: t(h), ...over });
  const call = (id: string, h: number): ChatCall => ({ call_id: id, caller_id: "a", callee_id: "b", status: "ENDED", started_at: t(h) });
  const pend = (ref: string, over: Partial<PendingSend> = {}): PendingSend => ({ client_ref: ref, body: "x", attachments: [], reply_to: null, created_at: t(23), state: "SENDING", ...over });

  it("lays each call between the messages around it", () => {
    const keys = buildTimeline([msg("m1", 9), msg("m2", 11)], [call("c2", 12), call("c1", 10)], []).map((i) => i.key);
    expect(keys).toEqual(["m1", "call:c1", "m2", "call:c2"]);
  });

  it("puts what is still sending last, and drops it once the stored copy is on the page", () => {
    const pending = [pend("r1"), pend("r2")];
    expect(buildTimeline([msg("m1", 9)], [], pending).map((i) => i.key)).toEqual(["m1", "pending:r1", "pending:r2"]);
    const stored = buildTimeline([msg("m1", 9), msg("s1", 10, { client_ref: "r1" })], [], pending).map((i) => i.key);
    expect(stored).toEqual(["m1", "s1", "pending:r2"]);
  });

  it("a pending send draws as the reader's own message, attachments included", () => {
    const m = pendingAsMessage(
      pend("r1", { body: "See photo", attachments: [{ attachment_kind: "MEDIA", media_id: "md1", kind: "IMAGE", width: 10, height: 10 }] }),
      "me",
      "g",
    );
    expect(m).toMatchObject({ message_id: "pending:r1", sender_user_id: "me", body: "See photo", client_ref: "r1" });
    expect(m.attachments?.[0]).toMatchObject({ attachment_kind: "MEDIA", media_id: "md1", media_kind: "IMAGE" });
  });
});

describe("chatCallLabel: a call, from the reader's side", () => {
  const c = (status: ChatCall["status"], caller = "them", duration_seconds: number | null = null) => ({
    caller_id: caller, callee_id: caller === "me" ? "them" : "me", status, duration_seconds,
  });

  it("is missed for the person it rang, and not for the person who rang", () => {
    expect(chatCallLabel(c("NO_ANSWER"), "me")).toEqual({ text: "Missed voice call", missed: true, outgoing: false, callBack: true });
    expect(chatCallLabel(c("CANCELLED"), "me")).toMatchObject({ text: "Missed voice call", missed: true });
    expect(chatCallLabel(c("NO_ANSWER", "me"), "me")).toMatchObject({ text: "Voice call, no answer", missed: false });
  });

  it("is in progress once somebody has answered, and ringing until then", () => {
    expect(chatCallLabel(c("RINGING"), "me")).toMatchObject({ text: "Voice call, ringing", missed: false });
    expect(chatCallLabel(c("RINGING", "me"), "me")).toMatchObject({ text: "Voice call, ringing", missed: false });
    expect(chatCallLabel(c("IN_CALL"), "me").text).toBe("Voice call in progress");
  });

  it("a call that came while I was on another one is missed, and the caller reads that the line was busy", () => {
    expect(chatCallLabel(c("BUSY"), "me")).toMatchObject({ text: "Missed voice call", missed: true });
    expect(chatCallLabel(c("BUSY", "me"), "me")).toMatchObject({ text: "Voice call, busy", missed: false });
  });

  // Owner, 29/12/2026: a call that took place is never "failed". The second
  // shape is how every lost call was stored before that day.
  it("a call whose connection was lost says so, with how long it lasted, to both people", () => {
    for (const caller of ["me", "them"]) {
      expect(chatCallLabel({ ...c("ENDED", caller, 180), end_reason: "disconnected" }, "me").text)
        .toBe("Voice call, 3 min, connection lost");
      expect(chatCallLabel({ ...c("FAILED", caller, 180), end_reason: "ice_failed", connected_at: t(9) }, "me").text)
        .toBe("Voice call, 3 min, connection lost");
    }
  });

  it("a call left on hold says so, with Call Back for both", () => {
    for (const caller of ["me", "them"]) {
      expect(chatCallLabel({ ...c("ENDED", caller, 180), end_reason: "hold_timeout" }, "me"))
        .toMatchObject({ text: "Voice call, 3 min, ended on hold", missed: false, callBack: true });
    }
  });

  it("only a call that never connected failed", () => {
    expect(chatCallLabel({ ...c("FAILED"), end_reason: "ice_failed", connected_at: null }, "me").text).toBe("Voice call failed");
    // Answered, and no sound ever came: nobody heard anything, so it has no length.
    expect(chatCallLabel({ ...c("FAILED", "me", 0), end_reason: "ice_failed", connected_at: t(9) }, "me").text).toBe("Voice call failed");
  });

  it("offers Call Back for a missed call to the person it rang, and for a lost one to both", () => {
    expect(chatCallLabel(c("NO_ANSWER"), "me").callBack).toBe(true);
    expect(chatCallLabel(c("BUSY"), "me").callBack).toBe(true);
    expect(chatCallLabel(c("NO_ANSWER", "me"), "me").callBack).toBe(false);
    for (const caller of ["me", "them"]) {
      expect(chatCallLabel({ ...c("ENDED", caller, 180), end_reason: "disconnected" }, "me").callBack).toBe(true);
      expect(chatCallLabel({ ...c("ENDED", caller, 180), end_reason: "hangup" }, "me").callBack).toBe(false);
    }
  });

  it("a declined call is a choice, not a missed one", () => {
    expect(chatCallLabel(c("DECLINED"), "me")).toMatchObject({ text: "Declined voice call", missed: false });
    expect(chatCallLabel(c("DECLINED", "me"), "me")).toMatchObject({ text: "Voice call declined", missed: false });
  });

  it("an answered call says which way and how long, with no dash in it", () => {
    expect(chatCallLabel(c("ENDED", "me", 185), "me").text).toBe("Outgoing voice call, 3 min");
    expect(chatCallLabel(c("ENDED", "them", 40), "me").text).toBe("Incoming voice call, 40 sec");
    expect(callLengthWords(0)).toBeNull();
  });
});
