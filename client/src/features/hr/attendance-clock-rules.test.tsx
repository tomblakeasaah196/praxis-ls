/**
 * What an unusual clock-in does. Pinned: the two rules show the server's
 * answer, holding asks first and a "no" changes nothing, the other choices do
 * not ask and send only the rule that changed, and a reader who may not decide
 * sees the rule without being able to change it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { AttendanceClockRules } from "./attendance-clock-rules";
import * as api from "@/lib/hr-api";

const grants = vi.hoisted(() => ({ approve: true }));
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, clockRules: vi.fn(), setClockRules: vi.fn() };
});
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => action !== "approve" || grants.approve };
});

const mocked = vi.mocked(api);
const render = () =>
  rtlRender(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AttendanceClockRules />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const away = () => screen.findByRole("combobox", { name: /Clock-In Away From Every Worksite/ }) as Promise<HTMLSelectElement>;
const device = () => screen.findByRole("combobox", { name: /Clock-In From a New Device/ }) as Promise<HTMLSelectElement>;

beforeEach(() => {
  vi.clearAllMocks();
  grants.approve = true;
  mocked.clockRules.mockResolvedValue({ away: "warn", device: "off" });
  mocked.setClockRules.mockResolvedValue({ away: "warn", device: "off" });
});

describe("AttendanceClockRules", () => {
  it("shows what the server says", async () => {
    render();
    expect((await away()).value).toBe("warn");
    expect((await device()).value).toBe("off");
  });

  it("asks before holding clock-ins, and a no changes nothing", async () => {
    render();
    await userEvent.selectOptions(await away(), "block");
    expect(await screen.findByText("Hold clock-ins made away from a worksite?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Not Yet" }));
    await waitFor(() => expect(screen.queryByText("Hold clock-ins made away from a worksite?")).toBeNull());
    expect(mocked.setClockRules).not.toHaveBeenCalled();
  });

  it("holds them once confirmed, and sends only that rule", async () => {
    render();
    await userEvent.selectOptions(await device(), "block");
    await userEvent.click(await screen.findByRole("button", { name: "Hold Them" }));
    await waitFor(() => expect(mocked.setClockRules).toHaveBeenCalledWith({ device: "block" }));
  });

  it("does not ask for a choice that holds nothing", async () => {
    render();
    await userEvent.selectOptions(await away(), "off");
    await waitFor(() => expect(mocked.setClockRules).toHaveBeenCalledWith({ away: "off" }));
    expect(screen.queryByRole("button", { name: "Hold Them" })).toBeNull();
  });

  it("is read only without the right to approve", async () => {
    grants.approve = false;
    render();
    expect((await away()).disabled).toBe(true);
    expect((await device()).disabled).toBe(true);
  });
});
