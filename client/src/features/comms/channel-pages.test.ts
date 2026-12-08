import { describe, expect, it } from "vitest";
import type { Channel } from "@/lib/smartcomm-api";
import { joinPages, sortsBefore } from "./channel-pages";

const cur = (pinned: 0 | 1, minute: number, id: string) =>
  `${pinned}|2026-12-08T09:${String(minute).padStart(2, "0")}:00.000000|${id}`;
const ch = (id: string, cursor: string) => ({ group_id: id, name: id, list_cursor: cursor }) as Channel;

describe("sortsBefore: the server's order, read from its cursor", () => {
  it("pinned first, then the newest activity, then the id", () => {
    expect(sortsBefore(cur(1, 0, "a"), cur(0, 59, "a"))).toBe(true);
    expect(sortsBefore(cur(0, 30, "a"), cur(0, 10, "a"))).toBe(true);
    expect(sortsBefore(cur(0, 10, "a"), cur(0, 10, "b"))).toBe(true);
    expect(sortsBefore(cur(0, 10, "b"), cur(0, 10, "a"))).toBe(false);
  });
  it("an unreadable cursor sorts nowhere", () => {
    expect(sortsBefore("garbage", cur(0, 10, "a"))).toBe(false);
    expect(sortsBefore(null, cur(0, 10, "a"))).toBe(false);
  });
});

describe("joinPages: the first page, freshly read, and the pages held after it", () => {
  const first = [ch("a", cur(0, 50, "a")), ch("b", cur(0, 40, "b"))];

  it("a first page shorter than a page is the whole list", () => {
    expect(joinPages(first, [ch("z", cur(0, 5, "z"))], 50)).toEqual(first);
  });

  it("keeps a held conversation that sorts after the first page: it was pushed down, not removed", () => {
    const pushed = ch("c", cur(0, 39, "c"));
    expect(joinPages(first, [pushed], 2).map((c) => c.group_id)).toEqual(["a", "b", "c"]);
  });

  it("drops a held conversation that sorts inside the first page but is not on it: it was archived or left", () => {
    const gone = ch("x", cur(0, 45, "x"));
    expect(joinPages(first, [gone], 2).map((c) => c.group_id)).toEqual(["a", "b"]);
  });

  it("the first page's copy wins, and nothing is listed twice", () => {
    const stale = { ...ch("b", cur(0, 1, "b")), name: "stale" };
    const out = joinPages(first, [stale, ch("c", cur(0, 1, "c")), ch("c", cur(0, 1, "c"))], 2);
    expect(out.map((c) => c.group_id)).toEqual(["a", "b", "c"]);
    expect(out[1].name).toBe("b");
  });
});
