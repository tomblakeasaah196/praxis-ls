/**
 * Sync Now in a line (owner's decisions of 17/12/2026, faults 188dd4a9 and
 * c96af756). A press joins one line every organisation shares; until it is
 * done the person who pressed sees "Waiting…" or "Syncing…" on the button, a
 * sentence under it, and cannot press again; then the count.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const mockCalls: { status: string[] } = { status: [] };
vi.mock("@/lib/api-client", () => ({
  tenant: vi.fn(async (_path: string, opts?: { method?: string }) => {
    if (opts?.method === "POST") return { state: "waiting" };
    const next = mockCalls.status.shift() ?? "done";
    return next === "done" ? { state: "done", inserted: 12, fetched: 12 } : { state: next };
  }),
  tenantWithProgress: vi.fn(),
}));

import { tenant } from "@/lib/api-client";
import { syncAndWait } from "@/lib/mail-api";
import { useMailboxOps } from "./use-mailbox-ops";

beforeEach(() => {
  mockCalls.status = [];
  vi.mocked(tenant).mockClear();
});

describe("syncAndWait", () => {
  it("presses once, then follows the line until it is done", async () => {
    mockCalls.status = ["waiting", "syncing"];
    const seen: string[] = [];
    const r = await syncAndWait("m1", (s) => seen.push(s.state), { everyMs: 0 });
    expect(seen).toEqual(["waiting", "waiting", "syncing"]);
    expect(r).toEqual({ state: "done", inserted: 12, fetched: 12 });
    const posts = vi.mocked(tenant).mock.calls.filter((c) => (c[1] as { method?: string } | undefined)?.method === "POST");
    expect(posts).toHaveLength(1);
  });
});

describe("useMailboxOps().sync", () => {
  it("keeps the mailbox busy with Waiting… then Syncing…, then gives the count", async () => {
    let release: (() => void) | null = null;
    vi.mocked(tenant).mockImplementation(async (_path: string, opts?: { method?: string }) => {
      if (opts?.method === "POST") return { state: "waiting" };
      if (!release) {
        await new Promise<void>((r) => { release = r; });
        return { state: "syncing" };
      }
      return { state: "done", inserted: 12 };
    });
    const onChanged = vi.fn();
    const { result } = renderHook(() => useMailboxOps(onChanged));
    act(() => { void result.current.sync("m1"); });
    await waitFor(() => expect(result.current.syncLabel("m1")).toBe("Waiting…"));
    expect(result.current.busyId).toBe("m1");
    expect(result.current.note).toMatchObject({ id: "m1", pending: true, text: "Waiting: other mailboxes are being synced first." });
    expect(result.current.syncLabel("other")).toBeNull();
    await waitFor(() => expect(release).not.toBeNull(), { timeout: 5000 });
    act(() => release!());
    await waitFor(() => expect(result.current.syncLabel("m1")).toBe("Syncing…"), { timeout: 5000 });
    expect(result.current.note).toMatchObject({ pending: true, text: "Your mail is being synced." });
    await waitFor(() => expect(result.current.busyId).toBe(""), { timeout: 8000 });
    expect(result.current.note).toEqual({ id: "m1", ok: true, text: "Synced: 12 new" });
    expect(result.current.syncLabel("m1")).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  }, 20000);
});
