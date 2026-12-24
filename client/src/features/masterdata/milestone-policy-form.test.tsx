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

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { MilestonePolicyForm } from "./milestone-policy-form";

const ROUTES = { "/settings/operations/milestone_policy": { value: {} } };

beforeEach(() => {
  fixtures.current = {};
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
    const meaning = screen.queryAllByText(/No further automatic movement until a human decides\.$/);
    for (const el of meaning) expect(el.tagName).not.toBe("P");
    expect(screen.queryByText(/^Scanned twice a day/i)).not.toBeInTheDocument();
  });

  it("asks how soon a date is soon, and nothing about At Risk, which is not a number of hours", async () => {
    renderScreen(<MilestonePolicyForm onClose={() => {}} />, { routes: ROUTES });
    // Two working days, unless the company says otherwise.
    expect(await screen.findByRole("textbox", { name: /^Due Soon Within/ })).toHaveValue("19");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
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
});
