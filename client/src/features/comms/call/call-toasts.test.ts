/**
 * The live call layer's toasts (audit C7): a busy line is not a fault, and the
 * same dial failure twice is toasted twice, once per attempt.
 */
import { describe, it, expect } from "vitest";
import { dialErrorToast, endedToast, otherEndedToast } from "./call-toasts";

describe("the end-of-call line", () => {
  it("a busy line says the person is on a call, and is not an error", () => {
    expect(endedToast("busy", true, "Bruno")).toEqual({ tone: "info", text: "That person is on another call" });
  });

  it("a connection that never formed is still an error", () => {
    expect(endedToast("ice_failed", true, "Bruno")).toEqual({ tone: "error", text: "Could not connect the call" });
  });

  it("a call that had connected and was cut off was lost, and did not fail", () => {
    const lost = { tone: "info", text: "Call ended: the connection was lost" };
    expect(endedToast("disconnected", true, "Bruno")).toEqual(lost);
    // The row says it took place, whatever the reason beside it says.
    expect(endedToast("ice_failed", true, "Bruno", { lost: true })).toEqual(lost);
  });

  it("a hold that ran out says so, and with two calls it says whose", () => {
    expect(endedToast("hold_timeout", true, "Bruno")).toEqual({ tone: "info", text: "Call ended after 5 minutes on hold" });
    expect(otherEndedToast("hold_timeout", "Bruno").text).toBe("Your call with Bruno ended after 5 minutes on hold");
    expect(otherEndedToast("hangup", "Bruno").text).toBe("Your call with Bruno has ended");
    expect(otherEndedToast("disconnected", null).text).toBe("Your call with Someone lost its connection");
  });

  it("a missed call names the caller with a colon", () => {
    expect(endedToast("no_answer", false, "Bruno").text).toBe("Missed call: Bruno");
    expect(endedToast("no_answer", true, "Bruno").text).toBe("No answer");
  });
});

describe("dial failures", () => {
  it("the same failure on two attempts is shown twice", () => {
    const msg = "That person is on another call";
    // First attempt fails.
    let r = dialErrorToast(null, "idle", msg);
    expect(r.show).toBe(true);
    // A re-render of the same attempt does not repeat it.
    r = dialErrorToast(r.remember, "idle", msg);
    expect(r.show).toBe(false);
    // The next attempt starts (dialing clears the error)…
    r = dialErrorToast(r.remember, "dialing", null);
    expect(r.remember).toBeNull();
    // …and fails the same way: it is said again.
    r = dialErrorToast(r.remember, "idle", msg);
    expect(r.show).toBe(true);
  });

  it("nothing is shown while a call is under way", () => {
    expect(dialErrorToast(null, "in_call", "x").show).toBe(false);
  });
});
