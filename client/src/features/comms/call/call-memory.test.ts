/**
 * What a browser keeps about the call it is on, and which of its tabs is on it
 * (owner, 29/12/2026, point 15).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The other copy, which is on the disk at once. */
const disk = new Map<string, unknown>();
let diskHangs = false;
vi.mock("./call-disk", async (real) => ({
  ...(await real<object>()),
  diskNote: (name: string) => ({
    read: async () => (diskHangs ? new Promise(() => {}) : structuredClone(disk.get(name)) ?? null),
    write: async (what: unknown) => void disk.set(name, structuredClone(what)),
  }),
}));

/** `navigator.locks`, shared by every page of one browser. */
function browserLocks() {
  const queues = new Map<string, Array<() => void>>();
  return {
    held: () => [...queues.keys()],
    request(name: string, a: unknown, b?: () => Promise<unknown>) {
      const run = (b ?? a) as () => Promise<unknown>;
      const { signal } = (b ? a : {}) as { signal?: AbortSignal };
      return new Promise((resolve, reject) => {
        const queue = queues.get(name) ?? [];
        const go = () => void Promise.resolve(run()).then(resolve, reject).finally(() => {
          queue.shift();
          if (queue.length) queue[0]();
          else queues.delete(name);
        });
        queue.push(go);
        queues.set(name, queue);
        if (queue.length === 1) go();
        signal?.addEventListener("abort", () => {
          const at = queue.indexOf(go);
          if (at <= 0) return;
          queue.splice(at, 1);
          reject(new Error("aborted"));
        });
      });
    },
    query: async () => ({ held: [...queues.keys()].map((name) => ({ name })) }),
  };
}

let locks: ReturnType<typeof browserLocks> | undefined;
/** A page of this browser. */
const page = () => {
  vi.resetModules();
  return import("./call-memory");
};
const CALL = { callId: "c1", side: "caller" as const, key: "k", peerName: "Aïcha", part: 0, muted: false, userId: "me" };

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  disk.clear();
  diskHangs = false;
  locks = browserLocks();
  Object.defineProperty(navigator, "locks", { configurable: true, get: () => locks });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("what is kept", () => {
  it("the next page finds the call, how far its recording was, and the mute", async () => {
    const one = await page();
    one.rememberCall(CALL);
    one.rememberPart("c1", 3);
    one.rememberMuted("c1", true);
    const two = await page();
    expect(two.recallCall("c1", "me")).toMatchObject({ key: "k", part: 3, muted: true, peerName: "Aïcha" });
  });

  it("a browser that was killed never wrote localStorage down: the other copy has it, down to the last word", async () => {
    const one = await page();
    one.rememberCall(CALL);
    const early = localStorage.getItem("praxis.calls.here")!;
    vi.advanceTimersByTime(3_000);
    one.rememberPart("c1", 2);
    one.rememberMuted("c1", true);
    for (const kept of [null, early]) {
      if (kept) localStorage.setItem("praxis.calls.here", kept);
      else localStorage.clear();
      const two = await page();
      await two.memoryIsBack();
      expect(two.recallCall("c1", "me")).toMatchObject({ key: "k", part: 2, muted: true });
    }
  });

  it("a call that was let go stays let go, whichever copy was written last", async () => {
    const one = await page();
    one.rememberCall(CALL);
    const early = localStorage.getItem("praxis.calls.here")!;
    vi.advanceTimersByTime(3_000);
    one.forgetCall("c1");
    localStorage.setItem("praxis.calls.here", early);
    const two = await page();
    await two.memoryIsBack();
    expect(two.recallCall("c1", "me")).toBeNull();
    expect(two.rememberedCalls()).toEqual([]);
  });

  it("nothing of a call that was let go is left on the disk but that it was", async () => {
    const one = await page();
    one.rememberCall(CALL);
    expect(JSON.stringify([...disk.values()])).toContain(`"key":"k"`);
    one.forgetCall("c1");
    const left = [...disk.values()][0] as Record<string, object>;
    expect(Object.keys(left.c1).sort()).toEqual(["at", "callId", "page"]);
  });

  it("a disk that never answers does not keep a call from coming back", async () => {
    const one = await page();
    one.rememberCall(CALL);
    diskHangs = true;
    const two = await page();
    let back = false;
    void two.memoryIsBack().then(() => { back = true; });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(back).toBe(true);
    expect(two.recallCall("c1", "me")).toMatchObject({ key: "k" });
  });

  it("not for somebody else who signed in here, and not for a call of long ago", async () => {
    const one = await page();
    one.rememberCall(CALL);
    expect(one.recallCall("c1", "somebody")).toBeNull();
    // A locked page does not know who is there; it has the call's key.
    expect(one.recallCall("c1", null)).not.toBeNull();
    vi.advanceTimersByTime(41 * 60_000);
    expect(one.recallCall("c1", "me")).toBeNull();
  });

  it("a page that lost the call to another one here changes and forgets nothing", async () => {
    const one = await page();
    one.rememberCall(CALL);
    const two = await page();
    two.rememberCall({ ...CALL, part: 4 });
    one.rememberPart("c1", 1);
    one.forgetCall("c1");
    expect(two.recallCall("c1", "me")!.part).toBe(4);
    two.forgetCall("c1");
    expect(localStorage.getItem("praxis.calls.here")).toBeNull();
  });

  it("where nothing may be stored, this page still knows its own", async () => {
    const one = await page();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("private"); });
    one.rememberCall(CALL);
    one.rememberPart("c1", 2);
    expect(one.recallCall("c1", "me")!.part).toBe(2);
    one.forgetCall("c1");
    expect(one.recallCall("c1", "me")).toBeNull();
  });
});

describe("one tab", () => {
  it("the second one waits a moment and is told no; it gets the call when the first lets go", async () => {
    const [one, two] = [await page(), await page()];
    expect(await one.takeCall("c1")).toBe(true);
    const refused = two.takeCall("c1", 1_500);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(await refused).toBe(false);
    const later = two.takeCall("c1", 15_000);
    one.releaseCall("c1");
    expect(await later).toBe(true);
    expect([one.isTaken("c1"), two.isTaken("c1")]).toEqual([false, true]);
  });

  it("a page that let go before it was given the call does not get it afterwards", async () => {
    const [one, two] = [await page(), await page()];
    await one.takeCall("c1");
    const asked = two.takeCall("c1", 15_000);
    two.releaseCall("c1");
    one.releaseCall("c1");
    expect(await asked).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(locks!.held()).toEqual([]);
  });

  it("whether a page is on it can be asked, or is not known", async () => {
    const [one, two] = [await page(), await page()];
    expect(await two.callIsHeld("c1")).toBe(false);
    await one.takeCall("c1");
    expect(await two.callIsHeld("c1")).toBe(true);
    locks = undefined;
    expect(await two.callIsHeld("c1")).toBeNull();
    // Without locks there is only the memory: the page that comes takes it.
    expect(await two.takeCall("c1")).toBe(true);
  });
});
