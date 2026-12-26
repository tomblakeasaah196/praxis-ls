/**
 * The attendance bonus on the screens (PPL-04).
 *
 * Pinned: turning it on asks for both marks and the amount, and turning it off
 * says what happens to the names already confirmed; the month's list offers a
 * tick only on somebody who reached both marks and can be paid; only the ticked
 * names are sent; one confirmed who no longer reaches the marks stays in sight,
 * and can be taken back; and the payroll says so only while the bonus is on.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import type * as Api from "@/lib/hr-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const calls = { setRule: vi.fn(), confirm: vi.fn(), withdraw: vi.fn(), month: vi.fn(), rule: vi.fn() };
vi.mock("@/lib/hr-api", async () => ({
  ...(await vi.importActual<typeof Api>("@/lib/hr-api")),
  setBonusRule: (...a: unknown[]) => calls.setRule(...a),
  confirmBonus: (...a: unknown[]) => calls.confirm(...a),
  withdrawBonus: (...a: unknown[]) => calls.withdraw(...a),
  bonusMonth: (...a: unknown[]) => calls.month(...a),
  bonusRule: (...a: unknown[]) => calls.rule(...a),
}));

import { AttendanceBonusMonth, AttendanceBonusRule, BonusReminder } from "./attendance-bonus";

const OFF: Api.BonusRule = { enabled: false, attendance_pct: null, punctuality_pct: null, amount: null };
const ON: Api.BonusRule = { enabled: true, attendance_pct: 95, punctuality_pct: 90, amount: 20000 };
const person = (id: string, name: string, over: Partial<Api.BonusPerson> = {}): Api.BonusPerson => ({
  employee_id: id, employee_name: name, department: "Operations", days_attended: 21, days_expected: 21, attendance_pct: 100,
  days_on_time: 20, days_worked: 21, punctuality_pct: 95.2, reached: true, blocked: null, pay_month: "2026-12", bonus: null, ...over,
});
const month = (people: Api.BonusPerson[], over: Partial<Api.BonusMonth> = {}): Api.BonusMonth => ({ month: "2026-11", finished: true, rule: ON, people, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  calls.setRule.mockResolvedValue(ON);
  calls.confirm.mockResolvedValue(month([]));
  calls.withdraw.mockResolvedValue(month([]));
  calls.rule.mockResolvedValue(ON);
});

describe("the company's rule", () => {
  it("asks for both marks and the amount before it turns on", async () => {
    const user = userEvent.setup();
    const changed = vi.fn();
    renderScreen(<AttendanceBonusRule rule={OFF} onChanged={changed} />);
    expect(screen.getByText("Not set yet")).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Attendance Bonus" }));
    const on = screen.getByRole("button", { name: "Turn On the Bonus" });
    expect(on).toBeDisabled();
    await user.type(screen.getByRole("spinbutton", { name: /Working Days Attended/ }), "95");
    await user.type(screen.getByRole("spinbutton", { name: /Days on Time/ }), "90");
    expect(on).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: /Amount for Each Person/ }), "20000");
    await user.click(on);
    await waitFor(() => expect(calls.setRule).toHaveBeenCalledWith({ attendance_pct: 95, punctuality_pct: 90, amount: 20000, enabled: true }));
    expect(changed).toHaveBeenCalled();
  });

  it("says what turning it off leaves in place, and a no changes nothing", async () => {
    const user = userEvent.setup();
    renderScreen(<AttendanceBonusRule rule={ON} onChanged={() => {}} />);
    expect(screen.getByText(/95% attended · 90% on time · 20,000 XAF each/)).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Attendance Bonus" }));
    const dialog = await screen.findByRole("dialog", { name: "Turn the attendance bonus off?" });
    expect(dialog).toHaveTextContent("Names already confirmed are still paid with the next payroll");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(calls.setRule).not.toHaveBeenCalled();
    await user.click(screen.getByRole("switch", { name: "Attendance Bonus" }));
    await user.click(await screen.findByRole("button", { name: "Turn Off the Bonus" }));
    await waitFor(() => expect(calls.setRule).toHaveBeenCalledWith({ enabled: false }));
  });
});

describe("the month's names", () => {
  const PEOPLE = [
    person("a", "Ada Always"),
    person("b", "Bea Second"),
    person("me", "Myself Too", { blocked: "OWN" }),
    person("c", "Cleo Confirmed", { bonus: { amount: 20000, status: "CONFIRMED", pay_month: "2026-12" }, reached: false }),
    person("d", "Dan Late", { reached: false, punctuality_pct: 60, days_on_time: 12 }),
  ];

  it("offers a tick only on somebody who can be confirmed, and sends only the ticked names", async () => {
    const user = userEvent.setup();
    calls.month.mockResolvedValue(month(PEOPLE));
    renderScreen(<AttendanceBonusMonth initialMonth="2026-11" />);
    await screen.findAllByText("Ada Always");
    expect(screen.queryByRole("checkbox", { name: "Myself Too" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Cleo Confirmed" })).toBeNull();
    expect(screen.queryByText("Dan Late")).toBeNull();
    const send = screen.getByRole("button", { name: "Confirm Ticked Names (0)" });
    expect(send).toBeDisabled();
    await user.click(screen.getAllByRole("checkbox", { name: "Ada Always" })[0]);
    await user.click(screen.getByRole("button", { name: "Confirm Ticked Names (1)" }));
    await waitFor(() => expect(calls.confirm).toHaveBeenCalledWith("2026-11", ["a"]));
  });

  it("keeps a confirmed name that no longer reaches both marks in sight, and takes it back", async () => {
    const user = userEvent.setup();
    calls.month.mockResolvedValue(month(PEOPLE));
    renderScreen(<AttendanceBonusMonth initialMonth="2026-11" />);
    expect((await screen.findAllByText("No Longer Reached")).length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole("button", { name: "Take Back" })[0]);
    await user.click(await screen.findByRole("button", { name: "Take It Back" }));
    await waitFor(() => expect(calls.withdraw).toHaveBeenCalledWith("2026-11", "c"));
  });

  it("lists who did not reach them, with the figures, and says when the month still runs", async () => {
    const user = userEvent.setup();
    calls.month.mockResolvedValue(month(PEOPLE, { finished: false }));
    renderScreen(<AttendanceBonusMonth initialMonth="2026-11" />);
    expect(await screen.findByText(/This month is not finished/)).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Did Not/ }));
    expect((await screen.findAllByText("Dan Late")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("60%").length).toBeGreaterThan(0);
    expect(screen.queryByText("Ada Always")).toBeNull();
  });
});

describe("the reminder on a payroll", () => {
  it("leads to the names of that month while the bonus is on", async () => {
    renderScreen(<BonusReminder month="2026-12" />);
    expect(await screen.findByRole("link", { name: "Open the Bonus" })).toHaveAttribute("href", "/hr/attendance?view=bonus&month=2026-12");
  });

  it("is not there when the company gives no bonus", async () => {
    calls.rule.mockResolvedValue(OFF);
    renderScreen(<BonusReminder month="2026-12" />);
    await waitFor(() => expect(calls.rule).toHaveBeenCalled());
    expect(screen.queryByText("Attendance Bonus")).toBeNull();
  });
});
