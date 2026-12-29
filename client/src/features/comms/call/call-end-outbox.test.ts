/**
 * Ending a call is said until the server has heard it (owner, 29/12/2026).
 *
 * End Call and a failure report were sent once. When that request failed, the
 * server kept the call, and the next one was refused with "You are already on a
 * call".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ApiError } from "@/lib/api-client";

const W = vi.hoisted(() => ({
  hangup: null as null | ((id: string, key?: string | null) => Promise<unknown>),
  fail: null as null | ((id: string, f: unknown, key?: string | null) => Promise<unknown>),
  sent: [] as Array<[string, string, string | null]>,
}));
vi.mock("@/lib/smartcomm-api", () => ({
  hangupCall: (id: string, key?: string | null) => (W.sent.push(["hangup", id, key ?? null]), W.hangup!(id, key)),
  declineCall: (id: string) => (W.sent.push(["decline", id, null]), W.hangup!(id)),
  reportCallFailure: (id: string, f: unknown, key?: string | null) => (W.sent.push(["fail", id, key ?? null]), W.fail!(id, f, key)),
}));

const down = () => new ApiError("NETWORK_DOWN", "offline", 0);
const said = (status: number, code = "X") => new ApiError(code, "no", status);
const ended = async () => ({ call_id: "c1", status: "ENDED", end_reason: "hangup" });

async function fresh() {
  vi.resetModules();
  return import("./call-end-outbox");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
  localStorage.clear();
  localStorage.setItem("praxis.user", JSON.stringify({ user_id: "me" }));
  W.sent.length = 0;
  W.hangup = ended;
  W.fail = ended;
});
afterEach(() => vi.useRealTimers());

describe("ending a call", () => {
  it("one answer from the server is enough, and gives the row", async () => {
    const m = await fresh();
    expect(await m.endOnServer({ callId: "c1", what: "hangup", key: "k" })).toMatchObject({ status: "ENDED" });
    expect(m.isEnding("c1")).toBe(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(W.sent).toEqual([["hangup", "c1", "k"]]);
  });

  it.each([["no network", down()], ["a gateway page", said(502)], ["too many requests", said(429)], ["a server fault", said(500)]])(
    "%s: said again until the server answers", async (_n, err) => {
      const m = await fresh();
      let fails = 3;
      W.hangup = async () => {
        if (fails-- > 0) throw err;
        return ended();
      };
      expect(await m.endOnServer({ callId: "c1", what: "hangup", key: "k" })).toBeNull();
      expect(m.isEnding("c1")).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(W.sent).toHaveLength(4);
      expect(m.isEnding("c1")).toBe(false);
    },
  );

  it.each([[404], [409], [403]])("a %i is an answer: the server has decided, nothing is repeated", async (status) => {
    const m = await fresh();
    W.hangup = async () => Promise.reject(said(status));
    expect(await m.endOnServer({ callId: "c1", what: "hangup", key: null })).toBeNull();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(W.sent).toHaveLength(1);
    expect(m.isEnding("c1")).toBe(false);
  });

  it("a refused key means the call is over; a lapsed sign-in only means later", async () => {
    const m = await fresh();
    W.hangup = async () => Promise.reject(said(401));
    await m.endOnServer({ callId: "c1", what: "hangup", key: "k" });
    expect(m.isEnding("c1")).toBe(false);
    await m.endOnServer({ callId: "c2", what: "hangup", key: null });
    expect(m.isEnding("c2")).toBe(true);
  });
});

describe("after a reload", () => {
  it("the next page says it", async () => {
    const before = await fresh();
    W.fail = async () => Promise.reject(down());
    await before.endOnServer({ callId: "c1", what: "fail", failure: { reason: "ice_failed", stage: "media" }, key: "k" });

    const after = await fresh();
    W.fail = ended;
    W.sent.length = 0;
    expect(after.isEnding("c1")).toBe(true);
    await after.flushCallEnds();
    expect(W.sent).toEqual([["fail", "c1", "k"]]);
    expect(after.isEnding("c1")).toBe(false);
    expect((await fresh()).isEnding("c1")).toBe(false);
  });

  it("a closing page can leave its word without waiting for an answer", async () => {
    const before = await fresh();
    before.keepCallEnd({ callId: "c1", what: "hangup", key: "k" });
    expect(W.sent).toHaveLength(0);
    const after = await fresh();
    await after.flushCallEnds();
    expect(W.sent).toEqual([["hangup", "c1", "k"]]);
  });

  it("a word forty minutes old is dropped: no call lives that long", async () => {
    const before = await fresh();
    before.keepCallEnd({ callId: "c1", what: "hangup", key: "k" });
    vi.setSystemTime(Date.now() + 41 * 60_000);
    const after = await fresh();
    await after.flushCallEnds();
    expect(W.sent).toHaveLength(0);
  });

  it("without a key, another person signed in on this browser does not say it", async () => {
    const before = await fresh();
    before.keepCallEnd({ callId: "c1", what: "hangup", key: null });
    localStorage.setItem("praxis.user", JSON.stringify({ user_id: "somebody-else" }));
    const after = await fresh();
    await after.flushCallEnds();
    expect(W.sent).toHaveLength(0);
  });

  it("the network coming back is the moment to try, not the next timer", async () => {
    const m = await fresh();
    W.hangup = async () => Promise.reject(down());
    await m.endOnServer({ callId: "c1", what: "hangup", key: "k" });
    W.hangup = ended;
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(m.isEnding("c1")).toBe(false);
  });
});
