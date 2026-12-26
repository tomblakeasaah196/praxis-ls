/** A row opened from a list of unread mail stays where it was (MLB-04). */
import { describe, expect, it } from "vitest";
import type { Thread } from "@/lib/mail-api";
import { keepOpened } from "./keep-opened";

const row = (id: string, unread = 1) => ({ email_thread_id: id, unread_count: unread }) as Thread;
const rows = (...ids: string[]) => ids.map((id) => row(id));
const ids = (list: Thread[]) => list.map((t) => t.email_thread_id).join("");

describe("keepOpened", () => {
  it("puts an opened row back where it was, read", () => {
    const out = keepOpened(rows("a", "c"), rows("a", "b", "c"), new Set(["b"]));
    expect(ids(out)).toBe("abc");
    expect(out[1].unread_count).toBe(0);
  });

  it("keeps several, next to each other or not, in their order", () => {
    expect(ids(keepOpened(rows("d"), rows("a", "b", "c", "d"), new Set(["a", "b", "c"])))).toBe("abcd");
    expect(ids(keepOpened([], rows("a", "b"), new Set(["a", "b"])))).toBe("ab");
  });

  it("lets new mail in above it", () => {
    expect(ids(keepOpened(rows("n", "a", "c"), rows("a", "b", "c"), new Set(["b"])))).toBe("nabc");
  });

  it("keeps the last row above the older mail loaded after it", () => {
    expect(ids(keepOpened(rows("a", "y", "z"), rows("a", "b"), new Set(["b"])))).toBe("abyz");
  });

  it("lets go of what nobody opened: a colleague moved it, or it was read elsewhere", () => {
    expect(ids(keepOpened(rows("a"), rows("a", "b"), new Set()))).toBe("a");
  });

  it("believes the server when the row is still there", () => {
    const out = keepOpened(rows("a"), [row("a", 0)], new Set(["a"]));
    expect(ids(out)).toBe("a");
    expect(out[0].unread_count).toBe(1);
  });
});
