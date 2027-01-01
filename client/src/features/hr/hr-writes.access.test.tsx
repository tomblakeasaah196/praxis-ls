/**
 * WHAT HR CAN DO TO A REQUEST IS OFFERED ONLY TO A ROLE THAT HOLDS THE GRANT.
 *
 * One real screen, end to end: the leave queue. The row opens the request, and
 * what it offers asks for two different grants on MOD-15, because the routes do:
 *
 *   Approve / Reject   POST /leave/:id/decision   requirePermission("MOD-15", "approve")
 *   Cancel             POST /leave/:id/cancel     requirePermission("MOD-15", "edit")
 *   New Request        POST /leave                requirePermission("MOD-15", "create")
 *
 * Opening the queue needs `view`. Until the 08/12/2026 sweep a View role saw
 * every one of those buttons and found out on the click. No row carries a button
 * since 31/12/2026 (APP-51).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { rowOffers } from "@/test/register-row";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return {
    ...m,
    tenantPaged: async (url: string) => {
      const rows = (await listLeave(url)) as unknown[];
      return { data: rows, total: rows.length, limit: 25, offset: 0, hasMore: false, meta: null };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const listLeave = vi.fn();
const leaveBalances = vi.fn();
const leaveTypes = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    listLeave: (...a: unknown[]) => listLeave(...a),
    getLeave: async (id: string) => [WAITING, BOOKED].find((r) => r.leave_request_id === id),
    leaveBalances: (...a: unknown[]) => leaveBalances(...a),
    leaveTypes: (...a: unknown[]) => leaveTypes(...a),
  };
});

import { LeavePage } from "./leave";
import type { LeaveRequest } from "@/lib/hr-api";

const WAITING: LeaveRequest = {
  leave_request_id: "r1",
  employee_id: "e1",
  employee_name: "Ada Mbarga",
  kind: "leave",
  leave_type_id: "type-annual",
  leave_type_name: "Annual leave",
  starts_on: "2026-08-03",
  ends_on: "2026-08-07",
  days: 5,
  status: "REQUESTED",
};
const BOOKED: LeaveRequest = {
  ...WAITING,
  leave_request_id: "r2",
  employee_id: "e2",
  employee_name: "Ben Fotso",
  status: "APPROVED",
};

beforeEach(() => {
  vi.clearAllMocks();
  listLeave.mockResolvedValue([WAITING, BOOKED]);
  leaveBalances.mockResolvedValue([]);
  leaveTypes.mockResolvedValue([]);
});

function open(access: Partial<NavAccess>, resolved = true) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-15"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
        },
        ready: true,
        resolved,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <LeavePage />
    </ShellContext.Provider>,
    { path: "/hr/leave" },
  );
}

/** `DataList` draws a table and a phone stack; the table alone is asked. */
const table = async () => within(await screen.findByRole("table"));
const rowOf = async (name: string) => within((await table()).getByText(name).closest("tr") as HTMLElement);

/** What each request's window offers, opened from its row. */
async function offeredOn(name: string, act: RegExp) {
  await userEvent.click((await table()).getByText(name));
  const dialog = await screen.findByRole("dialog", { name });
  await within(dialog).findByText("Period");
  const offered = within(dialog).queryAllByRole("button", { name: act }).map((b) => b.textContent);
  await userEvent.keyboard("{Escape}");
  return offered;
}

async function buttonsSeen() {
  const newRequest = Boolean((await rowOf("Ada Mbarga")) && screen.queryByRole("button", { name: "New Request" }));
  expect((await rowOffers("Ada Mbarga")).buttons).toEqual([]);
  expect((await rowOffers("Ben Fotso")).buttons).toEqual([]);
  return {
    waiting: await offeredOn("Ada Mbarga", /^(Approve|Reject)$/),
    booked: await offeredOn("Ben Fotso", /^(Cancel Leave|End Early)$/),
    newRequest,
  };
}

describe("Leave queue: each write follows its own grant", () => {
  it("draws the Leave Settings gear for `edit` only (15450)", async () => {
    open({ actions: { "MOD-15": ["approve", "create"] } });
    await rowOf("Ada Mbarga");
    expect(screen.queryByRole("button", { name: "Leave Settings" })).not.toBeInTheDocument();
  });

  it("draws the Leave Settings gear for `edit`", async () => {
    open({ actions: { "MOD-15": ["edit"] } });
    await rowOf("Ada Mbarga");
    expect(screen.getByRole("button", { name: "Leave Settings" })).toBeInTheDocument();
  });

  it("DRAWS NONE OF THEM for a role that can only read the queue", async () => {
    open({ actions: {} });
    const b = await buttonsSeen();
    expect(b).toEqual({ waiting: [], booked: [], newRequest: false });
  });

  it("draws Approve and Reject for `approve`, and not Cancel", async () => {
    open({ actions: { "MOD-15": ["approve"] } });
    const b = await buttonsSeen();
    expect(b).toEqual({ waiting: ["Reject", "Approve"], booked: [], newRequest: false });
  });

  it("draws Cancel for `edit`, and not the decision", async () => {
    open({ actions: { "MOD-15": ["edit"] } });
    const b = await buttonsSeen();
    expect(b).toEqual({ waiting: [], booked: [expect.stringMatching(/Cancel Leave|End Early/)], newRequest: false });
  });

  it("draws every one for a role that holds them all", async () => {
    open({ actions: { "MOD-15": ["create", "edit", "approve"] } });
    const b = await buttonsSeen();
    expect(b.waiting).toEqual(["Reject", "Approve"]);
    expect(b.booked).toHaveLength(1);
    expect(b.newRequest).toBe(true);
  });

  it("is not satisfied by the same actions on a different module", async () => {
    open({ actions: { "MOD-14": ["create", "edit", "approve"] } });
    const b = await buttonsSeen();
    expect(b).toEqual({ waiting: [], booked: [], newRequest: false });
  });

  it("draws them all while access is still unknown", async () => {
    open({ actions: {} }, false);
    const b = await buttonsSeen();
    expect(b.waiting).toEqual(["Reject", "Approve"]);
    expect(b.booked).toHaveLength(1);
  });
});
