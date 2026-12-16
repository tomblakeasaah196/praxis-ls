/**
 * Leave Settings (15440, owner decisions of 16 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - Each type says how it grants its days, in words: annual leave a month,
 *     the others a year, unpaid leave no set number. A rate shown without its
 *     unit is how "1.5" gets read as a year's leave.
 *   - Changing a personal allowance sends the person, the type, the days, the
 *     date and the reason, which is everything the server tops up from.
 *   - The person's HR record says what they get instead of the default, from
 *     when and why, and says nothing when they have no allowance.
 *   - A role with `view` only sees the settings and cannot change them.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const leaveTypes = vi.fn();
const leaveOverrides = vi.fn();
const setLeaveOverride = vi.fn();
const updateLeaveType = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    leaveTypes: (...a: unknown[]) => leaveTypes(...a),
    leaveOverrides: (...a: unknown[]) => leaveOverrides(...a),
    setLeaveOverride: (...a: unknown[]) => setLeaveOverride(...a),
    updateLeaveType: (...a: unknown[]) => updateLeaveType(...a),
  };
});

import { LeaveSettingsPage, PersonalAllowances } from "./leave-settings";
import type { LeaveType, LeaveOverride } from "@/lib/hr-api";

const type = (over: Partial<LeaveType>): LeaveType => ({
  leave_type_id: "t",
  code: "X",
  name: "X",
  is_paid: true,
  requires_document: false,
  counts_working_days: true,
  allow_negative: false,
  is_active: true,
  is_system: true,
  accrual_days_per_month: null,
  max_days_per_year: null,
  max_carryover_days: 0,
  ...over,
});
const ANNUAL = type({ leave_type_id: "t-annual", code: "ANNUAL", name: "Annual leave", accrual_days_per_month: "1.500" });
const SICK = type({ leave_type_id: "t-sick", code: "SICK", name: "Sick leave", max_days_per_year: "30.0" });
const UNPAID = type({ leave_type_id: "t-unpaid", code: "UNPAID", name: "Unpaid leave", is_paid: false });

const OWN: LeaveOverride = {
  override_id: "o1",
  employee_id: "e1",
  employee_name: "Ada Mbarga",
  leave_type_id: "t-annual",
  leave_type_name: "Annual leave",
  type_accrual_days_per_month: "1.500",
  type_max_days_per_year: null,
  days: "2.000",
  effective_from: "2026-09-01",
  reason: "Ten years of service",
};

beforeEach(() => {
  vi.clearAllMocks();
  leaveTypes.mockResolvedValue([ANNUAL, SICK, UNPAID]);
  leaveOverrides.mockResolvedValue([OWN]);
  setLeaveOverride.mockResolvedValue(OWN);
});

function open(access: Partial<NavAccess>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-15"], groups: [], byGroup: {}, isCeo: false, version: "v", ...access },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <LeaveSettingsPage />
    </ShellContext.Provider>,
    { path: "/hr/leave/settings" },
  );
}

/** `DataList` draws a table and a phone stack; the tables alone are asked. */
const tables = async () => screen.findAllByRole("table");
const rowOf = (table: HTMLElement, text: string) => within(within(table).getByText(text).closest("tr") as HTMLElement);

describe("Leave Settings", () => {
  it("says how each type grants its days", async () => {
    open({ actions: { "MOD-15": ["edit"] } });
    const [types] = await tables();
    expect(await within(types).findByText("1.5 days a month")).toBeInTheDocument();
    expect(within(types).getByText("30 days a year")).toBeInTheDocument();
    expect(rowOf(types, "Unpaid leave").getByText("No set number")).toBeInTheDocument();
  });

  it("changes a personal allowance with the days, the date and the reason", async () => {
    const user = userEvent.setup();
    open({ actions: { "MOD-15": ["edit"] } });
    const [, own] = await tables();
    await within(own).findByText("2 days a month");
    await user.click(rowOf(own, "Ada Mbarga").getByRole("button", { name: "Change" }));

    const days = await screen.findByRole("textbox", { name: /^Days a Month/ });
    await user.clear(days);
    await user.type(days, "2.5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(setLeaveOverride).toHaveBeenCalledWith({
      employee_id: "e1",
      leave_type_id: "t-annual",
      days: 2.5,
      effective_from: "2026-09-01",
      reason: "Ten years of service",
    });
  });

  it("shows the settings to `view` with nothing to change", async () => {
    open({ actions: { "MOD-15": ["view"] } });
    const [types, own] = await tables();
    await within(own).findByText("Ada Mbarga");
    expect(within(types).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(within(own).queryByRole("button", { name: "Change" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Allowance" })).not.toBeInTheDocument();
  });
});

describe("the HR record", () => {
  it("shows a personal allowance, from when and why", async () => {
    renderScreen(<PersonalAllowances employeeId="e1" />, {});
    expect(await screen.findByText(/^Own allowance: Annual leave, 2 days a month from /)).toBeInTheDocument();
    expect(screen.getByText("Ten years of service")).toBeInTheDocument();
    expect(leaveOverrides).toHaveBeenCalledWith("e1");
  });

  it("says nothing when there is none", async () => {
    leaveOverrides.mockResolvedValue([]);
    const { container } = renderScreen(<PersonalAllowances employeeId="e2" />, {});
    await vi.waitFor(() => expect(leaveOverrides).toHaveBeenCalled());
    expect(container.querySelector("ul")).toBeNull();
  });
});
