/**
 * The company-wide switch for lateness and absence charges.
 *
 * Pinned: it shows the server's answer, turning it ON asks first and names the
 * consequence (and a "no" changes nothing), turning it OFF does not ask, and a
 * failed read draws nothing at all.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { AttendanceCharges } from "./attendance-charges";
import * as api from "@/lib/hr-api";

vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, attendanceCharges: vi.fn(), setAttendanceCharges: vi.fn() };
});

const mocked = vi.mocked(api);

const render = () =>
  rtlRender(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AttendanceCharges />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocked.attendanceCharges.mockResolvedValue({ enabled: false, active_rules: 2 });
  mocked.setAttendanceCharges.mockResolvedValue({ enabled: true, active_rules: 2 });
});

describe("AttendanceCharges", () => {
  it("reads Off when the server says off", async () => {
    render();
    const sw = await screen.findByRole("switch", { name: "Charge for Lateness and Absence" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
  });

  it("asks before turning charging on, and a no changes nothing", async () => {
    render();
    await userEvent.click(await screen.findByRole("switch"));
    expect(await screen.findByText("Start charging for lateness and absence?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Not Yet" }));
    await waitFor(() => expect(screen.queryByText("Start charging for lateness and absence?")).toBeNull());
    expect(mocked.setAttendanceCharges).not.toHaveBeenCalled();
  });

  it("turns charging on once confirmed", async () => {
    render();
    await userEvent.click(await screen.findByRole("switch"));
    await userEvent.click(await screen.findByRole("button", { name: "Start Charging" }));
    await waitFor(() => expect(mocked.setAttendanceCharges).toHaveBeenCalledWith(true));
  });

  it("turns charging off without asking", async () => {
    mocked.attendanceCharges.mockResolvedValue({ enabled: true, active_rules: 2 });
    render();
    const sw = await screen.findByRole("switch");
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(sw);
    await waitFor(() => expect(mocked.setAttendanceCharges).toHaveBeenCalledWith(false));
    expect(screen.queryByText("Start charging for lateness and absence?")).toBeNull();
  });

  it("draws nothing when the switch cannot be read", async () => {
    mocked.attendanceCharges.mockRejectedValue(new Error("403"));
    const { container } = render();
    await waitFor(() => expect(mocked.attendanceCharges).toHaveBeenCalled());
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});
