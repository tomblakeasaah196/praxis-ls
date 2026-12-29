import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { errorsApi, type ErrorStats, type HealthSummary } from "@/lib/errors-api";
import { SystemHealthWidget } from "./SystemHealthWidget";

/** A quiet day is the goal: it reads as good news, and only a failed or missing test of fault capture warns. */
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), can: () => true }));

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const quiet: HealthSummary["capture"] = {
  stale: false, reason: "working", quiet_hours: 24, last_error_at: minutesAgo(3000), errors_in_window: 0, tested_at: minutesAgo(12), problems: [],
};

async function home(capture: HealthSummary["capture"]) {
  vi.spyOn(errorsApi, "stats").mockResolvedValue({ today: 0, fatal: 0, fatal_active: 0, active: 0 } as ErrorStats);
  vi.spyOn(errorsApi, "health").mockResolvedValue({
    uptime_percent: 100, window_days: 30, measured_from: null, samples: 10, expected_samples: 10, incidents: [], p95_db_latency_ms: 4, avg_db_latency_ms: 2, capture,
  } as unknown as HealthSummary);
  render(<MemoryRouter><SystemHealthWidget /></MemoryRouter>);
  await screen.findByText("100.00", { exact: false });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("System Health on Home", () => {
  it("says a quiet day calmly, with no warning", async () => {
    await home(quiet);
    screen.getByText("No faults in the last 24 hours. Capture was tested 12 min ago and works.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns, and says where, when the test failed or is overdue", async () => {
    await home({
      ...quiet, stale: true, reason: "test_failed",
      problems: [{ role: "api", reason: "test_failed", at: minutesAgo(3), note: "x" }, { role: "worker", reason: "test_late", at: minutesAgo(50), note: null }],
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Fault capture has stopped, so new faults may be missing here. The last test in the app failed 3 min ago. The last test in the background worker was 50 min ago.",
    );
  });

  it("adds nothing on a day that had faults", async () => {
    await home({ ...quiet, errors_in_window: 3 });
    expect(screen.queryByText(/Capture was tested/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
