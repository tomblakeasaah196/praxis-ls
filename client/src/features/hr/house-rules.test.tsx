/** House Rules: only what works is offered, and it says when it charges. */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf } from "@/test/choose";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { HouseRulesView } from "./house-rules";

const sent: { path: string; method: string }[] = [];
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return {
    ...m,
    tenant: (path: string, o: { method?: string } = {}) => {
      if (o.method) sent.push({ path, method: o.method });
      return m.tenant(path);
    },
  };
});

const rule = (over: Record<string, unknown> = {}) => ({
  hr_rule_id: "h1", code: "LATE", name: "Lateness deduction", kind: "LATENESS", effect: "DEDUCT_PCT_DAY",
  effect_value: null, tiers: [{ after_minutes: 15, deduction_pct: 10 }], auto_query: true, query_severity: "WARNING",
  query_due_days: 2, is_active: true, is_system: true, ...over,
});
const show = (rules: unknown[], enabled = false) => {
  sent.length = 0;
  renderScreen(<HouseRulesView />, { routes: { "/sops/rules": rules, "/attendance/charges": { enabled, active_rules: 1 } } });
  return userEvent.setup();
};

describe("House Rules", () => {
  it("says that a rule which is on charges nobody while the switch in Attendance is off (HIR-32)", async () => {
    show([rule()]);
    expect(await screen.findByText("Charging is off")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Attendance" })).toHaveAttribute("href", "/hr/attendance");
  });

  it("offers lateness and absence only, and nothing that pays (HIR-08)", async () => {
    const user = show([rule()]);
    await user.click(await screen.findByRole("button", { name: "New Rule" }));
    const form = await screen.findByRole("dialog");
    const lists = within(form).getAllByRole<HTMLButtonElement>("combobox").filter((el) => !el.disabled);
    const options = lists.flatMap(optionsOf);
    expect(options).toEqual(expect.arrayContaining(["Lateness", "Absence", "Deduct a share of the day"]));
    expect(options.filter((o) => /reward|conduct|award|salary/i.test(o))).toEqual([]);
  });

  it("deletes a rule made by mistake, after asking (HIR-40)", async () => {
    const user = show([rule(), rule({ hr_rule_id: "h2", name: "Typo", is_active: false, is_system: false })]);
    // The one that is on, and the ones Praxis ships, are not offered for deletion.
    const remove = await screen.findAllByRole("button", { name: "Delete" });
    expect(remove).toHaveLength(1);
    await user.click(remove[0]);
    await user.click(await screen.findByRole("button", { name: "Delete Rule" }));
    await vi.waitFor(() => expect(sent).toEqual([{ path: "/sops/rules/h2", method: "DELETE" }]));
  });
});
