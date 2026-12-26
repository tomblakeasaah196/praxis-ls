/**
 * The scheduling policy form, after the audit of 15 Dec 2026.
 *
 *   · ST-17: what each choice means is behind the ⓘ beside its select, not
 *     printed under it, and the "scanned twice a day" line went with it.
 *   · ST-16: the title and the button are Title Case chrome.
 *   · X-03: a save tells the screen behind it, so the 360 can refresh.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { optionsOf } from "@/test/choose";

import {
  apiClientMock,
  apiError,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";

const saved = vi.hoisted(() => [] as { value: Record<string, unknown> }[]);
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: { value: Record<string, unknown> } }) => {
      if (opts?.method === "PUT" && opts.body) saved.push(opts.body);
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { MilestonePolicyForm } from "./milestone-policy-form";

const ROLES = [
  { code: "CEO", name: "CEO", people: 1 },
  { code: "OPERATIONS", name: "Operations", people: 3 },
  { code: "SALES", name: "Sales", people: 1 },
  { code: "TRANSIT_AGENT", name: "Transit Agent", people: 0 },
];
const policy = (value: unknown) => ({ "/settings/operations/milestone_policy": { value }, "/milestones/alert-roles": ROLES });
const ROUTES = policy({});

beforeEach(() => {
  fixtures.current = {};
  saved.length = 0;
});

describe("MilestonePolicyForm", () => {
  it("prints no option meaning under the selects, and names itself in Title Case", async () => {
    renderScreen(
      <MilestonePolicyForm serviceTypeId="st-1" serviceTypeName="Sea freight" onClose={() => {}} />,
      { routes: ROUTES },
    );
    expect(await screen.findByText("Scheduling Policy: Sea freight")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Policy" })).toBeInTheDocument();
    // The meaning of a choice is in the ⓘ's hidden description, never a
    // visible paragraph of its own.
    const meaning = screen.queryAllByText(/The promised date stands, and the person in charge/);
    for (const el of meaning) expect(el.tagName).not.toBe("P");
    expect(screen.queryByText(/^Scanned twice a day/i)).not.toBeInTheDocument();
  });

  it("asks how soon a date is soon, and nothing about At Risk, which is not a number of hours", async () => {
    renderScreen(<MilestonePolicyForm onClose={() => {}} />, { routes: ROUTES });
    // Two working days, unless the company says otherwise.
    expect(await screen.findByRole("textbox", { name: /^Due Soon Within/ })).toHaveValue("19");
    expect(screen.getByRole("textbox", { name: /^Empty Container Back After/ })).toHaveValue("1");
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
  });

  /** MST-07: it looked ticked when nobody had set it, and the portal showed nothing. */
  describe("what the client sees of the forecast", () => {
    const TICK = "Show the client our estimated dates too";
    it("is unticked until somebody ticks it, as the portal reads it", async () => {
      renderScreen(<MilestonePolicyForm onClose={() => {}} />, { routes: ROUTES });
      const tick = await screen.findByRole("checkbox", { name: TICK });
      expect(tick).not.toBeChecked();
      await userEvent.click(tick);
      await userEvent.click(screen.getByRole("button", { name: "Save Policy" }));
      await waitFor(() => expect(saved[0]?.value.showForecastToClient).toBe(true));
    });

    it("is the company's alone: a service neither offers it nor keeps one", async () => {
      renderScreen(<MilestonePolicyForm serviceTypeId="st-1" serviceTypeName="Sea freight" onClose={() => {}} />, { routes: policy({ showForecastToClient: true }) });
      await userEvent.click(await screen.findByRole("checkbox", { name: "Give this service a policy of its own" }));
      expect(screen.queryByRole("checkbox", { name: TICK })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Save Policy" }));
      await waitFor(() => expect(saved).toHaveLength(1));
      expect((saved[0].value.by_service as Record<string, object>)["st-1"]).not.toHaveProperty("showForecastToClient");
    });
  });

  it("offers only what changes something, and reads an older choice as the one it followed", async () => {
    renderScreen(<MilestonePolicyForm onClose={() => {}} />, { routes: policy({ earlyCompletion: "PULL_ON_CONFIRMATION", onFloorReached: "REQUIRE_REPLAN" }) });
    expect(optionsOf(await screen.findByLabelText(/^When a Stage Finishes Early/))).toEqual(["Hold the promise", "Always pull the promise forward"]);
    expect(optionsOf(screen.getByLabelText(/^When a Promised Date/))).toEqual(["Hold the date and raise the breach", "Release the lock and move the date"]);
  });

  it("reminds of an empty container 2 days before, the day before and the same day, unless the company says otherwise", async () => {
    renderScreen(<MilestonePolicyForm onClose={() => {}} />, { routes: ROUTES });
    const ticked = (name: string) => screen.getByRole("checkbox", { name });
    expect(await screen.findByRole("checkbox", { name: "2 Days Before" })).toBeChecked();
    expect(ticked("The Day Before")).toBeChecked();
    expect(ticked("The Same Day")).toBeChecked();
    expect(ticked("3 Days Before")).not.toBeChecked();
    await userEvent.click(ticked("3 Days Before"));
    await userEvent.click(ticked("The Same Day"));
    await userEvent.click(screen.getByRole("button", { name: "Save Policy" }));
    await waitFor(() => expect(saved[0]?.value.emptyReminders).toEqual([3, 2, 1]));
  });

  // A company that never saved one answered 404, and the window showed "No setting
  // operations.milestone_policy" with nothing to choose and nothing to save.
  it("opens on the shipped policy when the company never saved one, and saves it", async () => {
    renderScreen(<MilestonePolicyForm onClose={() => {}} />, {
      routes: { ...ROUTES, "/settings/operations/milestone_policy": apiError(404, "No setting operations.milestone_policy") },
    });
    expect(await screen.findByRole("checkbox", { name: /^Operations/ })).toBeChecked();
    expect(screen.queryByText(/No setting/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save Policy" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].value).toMatchObject({ onFloorReached: "HOLD_AND_ALERT", alsoTell: ["OPERATIONS", "SALES"] });
  });

  it("says so when the policy could not be read, rather than show the shipped one as theirs", async () => {
    renderScreen(<MilestonePolicyForm onClose={() => {}} />, {
      routes: { ...ROUTES, "/settings/operations/milestone_policy": apiError(500, "The server did not answer") },
    });
    expect(await screen.findByText(/The server did not answer/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /^Operations/ })).not.toBeInTheDocument();
  });

  it("calls onSaved after the save, so the 360 behind it refreshes", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const onClose = vi.fn();
    renderScreen(
      <MilestonePolicyForm onClose={onClose} onSaved={onSaved} />,
      { routes: ROUTES },
    );
    await user.click(await screen.findByRole("button", { name: "Save Policy" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  /** Owner, 24/12/2026: "Each company picks its roles". */
  describe("who else is told that work is late", () => {
    const open = (value: unknown = {}, over: Partial<React.ComponentProps<typeof MilestonePolicyForm>> = {}) =>
      renderScreen(<MilestonePolicyForm onClose={() => {}} {...over} />, { routes: policy(value) });
    const box = (name: RegExp) => screen.getByRole("checkbox", { name });

    it("has Operations and Sales ticked until the company says otherwise, among its own roles", async () => {
      open();
      expect(await screen.findByRole("checkbox", { name: /^Operations 3 people/ })).toBeChecked();
      expect(box(/^Sales 1 person/)).toBeChecked();
      expect(box(/^CEO/)).not.toBeChecked();
      expect(box(/^Transit Agent 0 people/)).not.toBeChecked();
    });

    it("saves the roles ticked, and nobody when none is", async () => {
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("checkbox", { name: /^Transit Agent/ }));
      await user.click(box(/^Sales/));
      await user.click(screen.getByRole("button", { name: "Save Policy" }));
      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0].value.alsoTell).toEqual(["OPERATIONS", "TRANSIT_AGENT"]);

      await user.click(box(/^Operations/));
      await user.click(box(/^Transit Agent/));
      await user.click(screen.getByRole("button", { name: "Save Policy" }));
      await waitFor(() => expect(saved).toHaveLength(2));
      expect(saved[1].value.alsoTell).toEqual([]);
    });

    it("is one list for the company: a service neither shows it nor keeps a copy", async () => {
      const user = userEvent.setup();
      open({ alsoTell: ["SALES"], dueHours: 10 }, { serviceTypeId: "st-1", serviceTypeName: "Sea freight" });
      await user.click(await screen.findByRole("checkbox", { name: "Give this service a policy of its own" }));
      expect(screen.queryByRole("checkbox", { name: /^Sales/ })).toBeNull();
      await user.click(screen.getByRole("button", { name: "Save Policy" }));
      await waitFor(() => expect(saved).toHaveLength(1));
      expect(saved[0].value.alsoTell).toEqual(["SALES"]);
      expect((saved[0].value.by_service as Record<string, object>)["st-1"]).not.toHaveProperty("alsoTell");
    });
  });
});
