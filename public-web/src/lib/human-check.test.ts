/**
 * The wait in front of a protected send (account opening, 23/12/2026): the
 * form went out before its bot check had finished, and every press was refused
 * with HUMAN_CHECK_REQUIRED, shown as "Something went wrong".
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setHumanToken, takeHumanToken, whenHumanReady } from "./human-check";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  setHumanToken("account-opening", null);
  vi.useRealTimers();
});

it("waits for a token that is still on its way, then lets the send through", async () => {
  const ready = whenHumanReady("account-opening", () => false);
  setTimeout(() => setHumanToken("account-opening", "tok-1"), 20_000);
  await vi.advanceTimersByTimeAsync(20_500);
  await expect(ready).resolves.toBe(true);
  expect(takeHumanToken("account-opening")).toBe("tok-1");
});

it("does not wait at all when the company has no bot check", async () => {
  await expect(whenHumanReady("account-opening", () => true)).resolves.toBe(true);
});

it("gives up, and says so, when no token ever comes", async () => {
  const ready = whenHumanReady("account-opening", () => false, { timeoutMs: 5_000 });
  await vi.advanceTimersByTimeAsync(6_000);
  await expect(ready).resolves.toBe(false);
});
