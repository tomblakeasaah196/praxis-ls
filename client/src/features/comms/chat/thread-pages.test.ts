import { describe, expect, it } from "vitest";
import type { CommMessage, ThreadPage } from "@/lib/smartcomm-api";
import {
  absorbLatest,
  addOlderPage,
  joinMessages,
  patchHeld,
  refreshHeld,
  threadView,
  type ThreadHistory,
} from "./thread-pages";

const m = (n: number, extra: Partial<CommMessage> = {}) =>
  ({ message_id: `m${n}`, group_id: "g", body: `#${n}`, ...extra }) as CommMessage;
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => m(a + i));
const page = (messages: CommMessage[], extra: Partial<ThreadPage> = {}): ThreadPage => ({
  group_id: "g", messages, calls: [], ...extra,
});
const ids = (list: CommMessage[]) => list.map((x) => x.message_id);

describe("joinMessages", () => {
  it("keeps the server's order and never re-sorts (the times here are only milliseconds)", () => {
    expect(ids(joinMessages([m(1), m(2)], [m(2), m(3)]))).toEqual(["m1", "m2", "m3"]);
  });
  it("takes the preferred copy of a message on both", () => {
    const stale = m(2, { body: "old" });
    const fresh = m(2, { body: "new" });
    expect(joinMessages([m(1), stale], [fresh, m(3)], "newer")[1].body).toBe("new");
    expect(joinMessages([m(1), fresh], [stale, m(3)], "older")[1].body).toBe("new");
  });
});

describe("the history", () => {
  it("an older page goes above, and says whether there is another", () => {
    const h = addOlderPage(null, page(range(1, 3), { has_more: true }));
    expect(ids(h.messages)).toEqual(["m1", "m2", "m3"]);
    expect(h.hasMore).toBe(true);
    const h2 = addOlderPage(h, page([m(-1), m(0)], { has_more: false }));
    expect(ids(h2.messages)).toEqual(["m-1", "m0", "m1", "m2", "m3"]);
    expect(h2.hasMore).toBe(false);
  });

  it("is drawn under the latest page, the latest copy winning", () => {
    const h: ThreadHistory = { messages: [m(1), m(2, { body: "stale" })], calls: [], links: {}, hasMore: false };
    const v = threadView(h, page([m(2, { body: "fresh" }), m(3)]));
    expect(ids(v.messages)).toEqual(["m1", "m2", "m3"]);
    expect(v.messages[1].body).toBe("fresh");
    expect(v.hasMore).toBe(false);
  });

  it("without one, the view IS the latest page", () => {
    const latest = page(range(1, 2), { has_more: true });
    const v = threadView(null, latest);
    expect(v.messages).toBe(latest.messages);
    expect(v.hasMore).toBe(true);
    expect(v.links).toBeUndefined();
  });

  it("keeps a message a re-read pushed off the latest page", () => {
    const h: ThreadHistory = { messages: range(1, 50), calls: [], links: {}, hasMore: false };
    const before = page(range(51, 100), { has_more: true });
    const after = page(range(52, 101), { has_more: true });
    const next = absorbLatest(h, before, after)!;
    expect(ids(threadView(next, after).messages)).toEqual(ids(range(1, 101)));
  });

  it("drops itself rather than draw a hole when more than a page landed between reads", () => {
    const h: ThreadHistory = { messages: range(1, 50), calls: [], links: {}, hasMore: false };
    const before = page(range(51, 100), { has_more: true });
    const after = page(range(200, 249), { has_more: true });
    expect(absorbLatest(h, before, after)).toBeNull();
  });

  it("is not carried into another conversation", () => {
    const h: ThreadHistory = { messages: [m(1)], calls: [], links: {}, hasMore: true };
    expect(absorbLatest(h, page([m(2)]), { ...page([m(9)]), group_id: "other" })).toBeNull();
  });

  it("a page re-read around a changed message refreshes what is held, and adds nothing", () => {
    const h: ThreadHistory = { messages: [m(1), m(2, { reactions: [] })], calls: [], links: {}, hasMore: false };
    const next = refreshHeld(h, page([m(2, { reactions: [{ emoji: "👍", count: 1 }] }), m(3)]))!;
    expect(ids(next.messages)).toEqual(["m1", "m2"]);
    expect(next.messages[1].reactions).toEqual([{ emoji: "👍", count: 1 }]);
  });

  it("a realtime change patches a held message, and is the same object when nothing is held", () => {
    const h: ThreadHistory = { messages: [m(1)], calls: [], links: {}, hasMore: false };
    expect(patchHeld(h, "m9", { body: "x" })).toBe(h);
    expect(patchHeld(h, "m1", { body: "edited" })!.messages[0].body).toBe("edited");
  });

  it("keeps each page's link cards", () => {
    const h = addOlderPage(null, page([m(1)], { links: { "https://a": { state: "READY" } as never } }));
    const v = threadView(h, page([m(2)], { links: { "https://b": { state: "READY" } as never } }));
    expect(Object.keys(v.links || {}).sort()).toEqual(["https://a", "https://b"]);
  });
});
