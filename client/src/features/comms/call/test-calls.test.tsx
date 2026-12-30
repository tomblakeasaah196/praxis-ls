/**
 * Comms → Setup → Test calls (calls audit PR-7): the button follows the
 * server's cap (and says when the next run is available), a run reports the
 * device's steps and shows the server's verdict with a copyable report, and
 * past runs open.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/components/ui/toast";
import type { DiagRun } from "@/lib/smartcomm-api";
import { ApiError } from "@/lib/api-client";

const A = vi.hoisted(() => ({
  cap: { limit: 3, used: 0, remaining: 3, next_available_at: null as string | null },
  runs: [] as unknown[],
  start: vi.fn(),
  get: vi.fn(),
  report: vi.fn(),
  finish: vi.fn(),
  ack: vi.fn(),
  socket: {} as Record<string, (p: unknown) => void>,
}));
vi.mock("@/lib/smartcomm-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/smartcomm-api")>()),
  listDiagRuns: async () => ({ runs: A.runs, cap: A.cap }),
  startDiagRun: (...a: unknown[]) => A.start(...a),
  getDiagRun: (...a: unknown[]) => A.get(...a),
  reportDiagStep: (...a: unknown[]) => A.report(...a),
  finishDiagRun: (...a: unknown[]) => A.finish(...a),
  diagRing: async () => ({ nonce: "n1", result: { sent: 1, failed: 0, total: 1 } }),
  diagIce: async () => ({ iceServers: [], turnConfigured: true }),
  uploadDiagPart: async () => A.start.mock.results[0]?.value,
  ackDiagSignal: (...a: unknown[]) => A.ack(...a),
}));
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({
    on: (event: string, fn: (p: unknown) => void) => { A.socket[event] = fn; },
    off: vi.fn(),
  }),
}));

import { TestCalls } from "./test-calls";
import type { DeviceDeps } from "./test-calls-runner";

const STEPS = [
  "Server and worker", "Schedules", "Live signals", "Ring to this device", "Microphone", "Audio",
  "Connection", "Recording", "Transcription", "Summary", "Clean-up",
];
function runOf(status: DiagRun["status"], over: Partial<Record<number, object>> = {}): DiagRun {
  return {
    run_id: "r1", user_id: "me", env: "live", started_at: "2026-09-25T09:00:00Z", finished_at: status === "RUNNING" ? null : "2026-09-25T09:02:00Z",
    status,
    steps: STEPS.map((title, i) => ({ key: title as never, n: i + 1, title, status: status === "RUNNING" ? "pending" : "pass", ...(over[i + 1] || {}) })),
    report: status === "RUNNING" ? null : "Praxis LS — Test calls report\nRun: r1\nResult: " + status,
  };
}

/** Device steps that succeed at once, with no browser APIs. */
const quick: DeviceDeps = {
  checkRing: async () => ({ permission: "granted", subscribed: true, endpoint: "https://push.test/e", installed: true, ios: false, soundBlocked: false }),
  waitForRing: async () => true,
  getMic: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
  peakLevel: async () => 0.3,
  canPlay: async () => true,
  noiseFilter: async () => ({ status: "on", reason: null, inPeak: 0.3, outPeak: 0.2 }),
  stunAddress: async () => true,
  relayCall: async () => ({ connected: true, stats: { rttMs: 50, jitterMs: 2, lossPct: 0 } }),
  record: async () => [1, 2, 3].map((index) => ({ index, blob: new Blob(["x"]), startedMs: 0, durationMs: 3000, mimeType: "audio/webm" })),
  decodes: async () => true,
  enterRoom: async () => ({ reached: true, entered: true, path: "udp", enterMs: 1, rttMs: 1, lossPct: 0, error: null }),
  now: () => Date.now(),
};

const renderTab = () => render(<ToastProvider><TestCalls deps={quick} /></ToastProvider>);

beforeEach(() => {
  A.cap = { limit: 3, used: 0, remaining: 3, next_available_at: null };
  A.runs = [];
  A.start.mockReset().mockResolvedValue(runOf("RUNNING"));
  A.ack.mockReset().mockResolvedValue(runOf("RUNNING"));
  A.socket = {};
  A.report.mockReset().mockResolvedValue(runOf("RUNNING"));
  A.finish.mockReset().mockResolvedValue(runOf("RUNNING"));
  A.get.mockReset().mockResolvedValue(runOf("FAILED", { 9: { status: "fail", code: "GROQ_FAILED", cause: "EN clip via Groq: 401" } }));
});

describe("Test Calls", () => {
  it("says how many runs are left today", async () => {
    renderTab();
    expect(await screen.findByText("3 of 3 runs left today for your company.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run the test" })).toBeEnabled();
  });

  it("with the cap used, the button is off and the next run's time is named", async () => {
    A.cap = { limit: 3, used: 3, remaining: 0, next_available_at: "2026-09-26T09:00:00Z" };
    renderTab();
    expect(await screen.findByText(/All 3 of today's runs are used\. The next is available 26 Sept 2026/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run the test" })).toBeDisabled();
  });

  it("a run reports the device's steps, then shows the verdict, the red step and the report", async () => {
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: "Run the test" }));
    await waitFor(() => expect(A.finish).toHaveBeenCalledWith("r1"));
    const stepReports = A.report.mock.calls.filter((c) => typeof c[1] === "string");
    expect(stepReports.map((c) => [c[1], c[2].status])).toEqual([
      ["ring", "pass"], ["microphone", "pass"], ["audio", "pass"], ["connection", "pass"],
    ]);
    expect(await screen.findByText("English clip through Groq: 401")).toBeInTheDocument();
    // The run's verdict and the step's own pill.
    expect(screen.getAllByText("Failed", { selector: ".status" })).toHaveLength(2);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(11);
    expect(screen.getByRole("button", { name: "Copy report" })).toBeInTheDocument();
  });

  it("a refused start (the cap reached meanwhile) is said, not swallowed", async () => {
    A.start.mockRejectedValue(new ApiError("DIAGNOSTICS_DAILY_CAP", "Test Calls are limited to 3 runs a day for your company.", 429));
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: "Run the test" }));
    expect(await screen.findByText(/limited to 3 runs a day/)).toBeInTheDocument();
  });

  it("past runs open", async () => {
    A.runs = [{ run_id: "r1", user_id: "me", user_name: "Awa Diallo", env: "live", started_at: "2026-09-24T08:00:00Z", finished_at: null, status: "PASSED" }];
    A.get.mockResolvedValue(runOf("PASSED"));
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: /24 Sept 2026/ }));
    expect(await screen.findByRole("list", { name: "Test steps" })).toBeInTheDocument();
  });

  // CALL-01 (11/12/2026): the worker's signal arrives before the start
  // request's answer, and was dropped as "not my run" on every LIVE run.
  it("the worker's live signal that beats the start answer is still echoed", async () => {
    let answer: (r: DiagRun) => void = () => {};
    A.start.mockReturnValue(new Promise<DiagRun>((r) => { answer = r; }));
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: "Run the test" }));
    await waitFor(() => expect(A.start).toHaveBeenCalled());
    // The signal, then (later) the run id.
    A.socket["comms:diagnostics"]({ run_id: "r1", kind: "signal", nonce: "nonce-123" });
    A.socket["comms:diagnostics"]({ run_id: "someone-elses", kind: "signal", nonce: "nonce-999" });
    expect(A.ack).not.toHaveBeenCalled();
    answer(runOf("RUNNING"));
    await waitFor(() => expect(A.ack).toHaveBeenCalledWith("r1", "nonce-123"));
    expect(A.ack).toHaveBeenCalledTimes(1);
  });

  it("a signal after the run is known is echoed at once, and a stray one is ignored", async () => {
    renderTab();
    await userEvent.click(await screen.findByRole("button", { name: "Run the test" }));
    await waitFor(() => expect(A.finish).toHaveBeenCalledWith("r1"));
    A.socket["comms:diagnostics"]({ run_id: "r1", kind: "signal", nonce: "nonce-123" });
    A.socket["comms:diagnostics"]({ run_id: "r2", kind: "signal", nonce: "nonce-999" });
    await waitFor(() => expect(A.ack).toHaveBeenCalledWith("r1", "nonce-123"));
    expect(A.ack).toHaveBeenCalledTimes(1);
  });

  it("says Not finished for a test whose page was closed", async () => {
    A.runs = [{ run_id: "r1", user_id: "me", user_name: "Me", env: "live", started_at: "2026-09-25T09:00:00Z", finished_at: "2026-09-25T09:20:00Z", status: "UNFINISHED" }];
    A.get.mockResolvedValue(runOf("UNFINISHED", { 9: { status: "skipped", code: "NOT_FINISHED", cause: "The page was closed before this step." } }));
    renderTab();
    expect(await screen.findByText("Not finished")).toBeInTheDocument();
    expect(screen.queryByText("Running")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /25 Sep|25.09.2026/ }));
    expect(await screen.findByText("The page was closed before this step.")).toBeInTheDocument();
  });
});
