/**
 * Corporate entities · Working Calendar (audit E-10).
 *
 * "Follow the tenant default" deleted the entity's own hours on the first
 * click; Save said nothing; and the hours were free text compared as strings,
 * so "9:00" closed before "17:00" opened.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { WorkingCalendarTab } from "./working-calendar-tab";
import { minutesOf } from "./entity-labels";

const OWN = {
  working_calendar_id: "wc1",
  inherited: false,
  name: "Douala branch",
  timezone: "Africa/Douala",
  days: [{ weekday: 1, opens_at: "07:30:00", closes_at: "17:00:00" }],
  holidays: [],
};

function mount() {
  const writes: { path: string; method?: string }[] = [];
  const readThrough = apiClient.tenant;
  vi.spyOn(apiClient, "tenant").mockImplementation((async (
    path: string,
    init?: { method?: string },
  ) => {
    if (init?.method && init.method !== "GET") {
      writes.push({ path, method: init.method });
      return OWN;
    }
    return (readThrough as (p: string, i?: unknown) => Promise<unknown>)(path, init);
  }) as typeof apiClient.tenant);
  renderScreen(<WorkingCalendarTab entityId="e1" canEdit />, {
    routes: { "/entities/e1/working-calendar": OWN },
  });
  return writes;
}

afterEach(() => vi.restoreAllMocks());

describe("Working Calendar · E-10", () => {
  it("asks before following the tenant default, and Keep sends nothing", async () => {
    const user = userEvent.setup();
    const writes = mount();
    await user.click(
      await screen.findByRole("button", { name: "Follow the Tenant Default Instead" }),
    );
    expect(await screen.findByText("Follow the tenant default?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep Own Calendar" }));
    expect(writes).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Follow the Tenant Default Instead" }));
    await user.click(await screen.findByRole("button", { name: "Use Tenant Default" }));
    await waitFor(() =>
      expect(writes).toEqual([
        { path: "/entities/e1/working-calendar/reset", method: "POST" },
      ]),
    );
  });

  it("takes the hours in a time control and says when it saved", async () => {
    const user = userEvent.setup();
    const writes = mount();
    const opens = await screen.findByLabelText("Monday opening time");
    expect(opens).toHaveAttribute("type", "time");
    await user.click(screen.getByRole("button", { name: "Save Calendar" }));
    await waitFor(() => expect(writes[0]?.method).toBe("PUT"));
    expect(await screen.findByText("Working calendar saved.")).toBeInTheDocument();
  });

  it("compares times as times, not strings", () => {
    expect(minutesOf("9:00")).toBeLessThan(minutesOf("17:00"));
    expect(minutesOf("07:30:00")).toBe(450);
    expect(Number.isNaN(minutesOf("7h30"))).toBe(true);
  });
});
