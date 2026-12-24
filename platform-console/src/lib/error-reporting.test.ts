/**
 * The console's reporter (audit 08/12/2026). `useAsync` showed failures on 45
 * screens and told nobody; a non-JSON answer became `null` and rendered as
 * "nothing here"; every report said it happened at "/" because HashRouter
 * keeps the screen in the hash; and a window left open for days went mute
 * after 50 reports.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { currentRoute, reportCaught, reportClientError } from "./error-reporting";
import { useAsync } from "./useAsync";
import { ApiError, api, isMainUnreachable } from "./api";
import { mainReachable } from "./reachability";

const beacon = vi.fn((_url: string, _body?: BodyInit | null) => true);

function readBlob(b: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsText(b);
  });
}
async function sent(): Promise<Array<Record<string, any>>> {
  const texts = await Promise.all(beacon.mock.calls.map((c) => readBlob(c[1] as Blob)));
  return texts.map((t) => JSON.parse(t));
}

let n = 0;
/** A message no other test sent, so the reporter's dedupe never hides it. */
const unique = (s: string) => `${s} ${"z".repeat(++n)}`;

beforeEach(() => {
  beacon.mockClear();
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});
afterEach(() => {
  window.location.hash = "";
  vi.useRealTimers();
});

describe("the console reporter", () => {
  it("sends the screen from the hash, not '/'", async () => {
    window.location.hash = "#/monitoring/faults?tab=open";
    expect(currentRoute()).toBe("/monitoring/faults");
    reportClientError({ kind: "window", message: unique("boom") });
    const out = await sent();
    expect(out[0]).toMatchObject({ route: "/monitoring/faults", surface: "platform-console" });
  });

  it("caps on a rolling window rather than per page load", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (let i = 0; i < 40; i++) reportClientError({ kind: "handled", message: unique("flood") });
    const capped = beacon.mock.calls.length;
    expect(capped).toBeLessThanOrEqual(30);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    reportClientError({ kind: "handled", message: unique("later") });
    expect(beacon.mock.calls.length).toBe(capped + 1);
  });
});

describe("reportCaught", () => {
  const apiError = (status: number, code?: string) => {
    const e = new ApiError(unique("failed"));
    e.status = status;
    e.code = code;
    return e;
  };

  it("reports ours, and leaves out refusals and an unreachable main server", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60 * 60_000); // a fresh rolling window
    reportCaught(apiError(500), "x");
    reportCaught(apiError(200, "BAD_RESPONSE"), "x");
    reportCaught(new TypeError(unique("bug")), "x");
    reportCaught(apiError(403, "FORBIDDEN"), "x");
    reportCaught(apiError(0, "MAIN_UNREACHABLE"), "x");
    const out = await sent();
    expect(out.map((r) => r.severity)).toEqual(["notice", "error", "error"]);
  });

  it("is what useAsync calls when a screen's loader fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    const boom = new TypeError(unique("rows.map is not a function"));
    const { result } = renderHook(() => useAsync(() => Promise.reject(boom)));
    await waitFor(() => expect(result.current.error).toBe(boom));
    const out = await sent();
    expect(out[0]).toMatchObject({ message: boom.message, detail: { where: "useAsync" } });
  });
});

describe("the main server's database is away (24/12/2026)", () => {
  const answer = (status: number) => ({
    status,
    ok: false,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify({ error: { code: "DATABASE_UNAVAILABLE", message: "We cannot reach your data right now." } }),
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is shown like the main server being away, and not reported", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(504)));
    const err = await api("/auth/login", { method: "POST", body: {} }).then(() => null, (e) => e);
    expect(isMainUnreachable(err)).toBe(true);
    expect(mainReachable()).toBe(false);
    reportCaught(err, "login");
    expect(await sent()).toEqual([]);
  });

  it("keeps its own words when something may have been saved, and is not reported either", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(500)));
    const err = await api("/auth/login", { method: "POST", body: {} }).then(() => null, (e) => e);
    expect(isMainUnreachable(err)).toBe(false);
    expect(err.message).toBe("We cannot reach your data right now.");
    reportCaught(err, "login");
    expect(await sent()).toEqual([]);
  });
});
