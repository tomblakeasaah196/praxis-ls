/**
 * Test Calls' run inbox (CALL-01, 11/12/2026): a socket event for a run the
 * screen is still starting is held, then handed over once the run id is in.
 */
import { describe, it, expect, vi } from "vitest";
import { createRunInbox, EARLY_MAX } from "./test-calls-inbox";

describe("createRunInbox", () => {
  it("holds an early event while a run starts, and hands over only that run's", () => {
    const handle = vi.fn();
    const inbox = createRunInbox(handle);
    inbox.expect();
    inbox.accept({ run_id: "r1", kind: "signal", nonce: "n" });
    inbox.accept({ run_id: "r2", kind: "signal", nonce: "x" });
    expect(handle).not.toHaveBeenCalled();
    inbox.bind("r1");
    expect(handle.mock.calls).toEqual([[{ run_id: "r1", kind: "signal", nonce: "n" }]]);
    // Held events are handed over once.
    inbox.bind("r1");
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it("outside a start, an event for another run is dropped, not held", () => {
    const handle = vi.fn();
    const inbox = createRunInbox(handle);
    inbox.accept({ run_id: "r1" });
    inbox.bind("r1");
    expect(handle).not.toHaveBeenCalled();
    inbox.accept({ run_id: "r1" });
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it("keeps only the newest few, and ignores events without a run", () => {
    const handle = vi.fn();
    const inbox = createRunInbox(handle);
    inbox.expect();
    inbox.accept(null);
    inbox.accept({});
    for (let i = 0; i < EARLY_MAX + 5; i += 1) inbox.accept({ run_id: "r1", nonce: String(i) });
    inbox.bind("r1");
    expect(handle).toHaveBeenCalledTimes(EARLY_MAX);
    expect(handle.mock.calls[0][0].nonce).toBe("5");
  });

  it("a failed start stops holding", () => {
    const handle = vi.fn();
    const inbox = createRunInbox(handle);
    inbox.expect();
    inbox.bind(null);
    inbox.accept({ run_id: "r1" });
    inbox.bind("r1");
    expect(handle).not.toHaveBeenCalled();
  });
});
