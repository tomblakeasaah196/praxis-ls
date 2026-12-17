/**
 * HR'S ROW ACTIONS ARE OFFERED ONLY TO A ROLE THAT HOLDS THE GRANT.
 *
 * One real screen, end to end: the leave queue. Its row actions ask for two
 * different grants on MOD-15, because the routes do:
 *
 *   Approve / Reject   POST /leave/:id/decision   requirePermission("MOD-15", "approve")
 *   Cancel             POST /leave/:id/cancel     requirePermission("MOD-15", "edit")
 *   New Request        POST /leave                requirePermission("MOD-15", "create")
 *
 * Opening the queue needs `view`. Until the 08/12/2026 sweep a View role saw
 * every one of those buttons and found out on the click. A role with neither
 * `approve` nor `edit` gets no actions column at all, not an empty one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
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

async function buttonsSeen() {
  const waiting = await rowOf("Ada Mbarga");
  const booked = await rowOf("Ben Fotso");
  return {
    approve: waiting.queryByRole("button", { name: "Approve" }),
    reject: waiting.queryByRole("button", { name: "Reject" }),
    cancel: booked.queryByRole("button", { name: "Cancel" }),
    newRequest: screen.queryByRole("button", { name: "New Request" }),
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
    expect(b.approve).not.toBeInTheDocument();
    expect(b.reject).not.toBeInTheDocument();
    expect(b.cancel).not.toBeInTheDocument();
    expect(b.newRequest).not.toBeInTheDocument();
    // No empty actions column either: the header row has no "Actions" cell.
    expect((await table()).queryByRole("columnheader", { name: "Actions" })).not.toBeInTheDocument();
  });

  it("draws Approve and Reject for `approve`, and not Cancel", async () => {
    open({ actions: { "MOD-15": ["approve"] } });
    const b = await buttonsSeen();
    expect(b.approve).toBeInTheDocument();
    expect(b.reject).toBeInTheDocument();
    expect(b.cancel).not.toBeInTheDocument();
    expect(b.newRequest).not.toBeInTheDocument();
  });

  it("draws Cancel for `edit`, and not the decision", async () => {
    open({ actions: { "MOD-15": ["edit"] } });
    const b = await buttonsSeen();
    expect(b.cancel).toBeInTheDocument();
    expect(b.approve).not.toBeInTheDocument();
    expect(b.reject).not.toBeInTheDocument();
  });

  it("draws every one for a role that holds them all", async () => {
    open({ actions: { "MOD-15": ["create", "edit", "approve"] } });
    const b = await buttonsSeen();
    expect(b.approve).toBeInTheDocument();
    expect(b.reject).toBeInTheDocument();
    expect(b.cancel).toBeInTheDocument();
    expect(b.newRequest).toBeInTheDocument();
    expect((await table()).getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
  });

  it("is not satisfied by the same actions on a different module", async () => {
    open({ actions: { "MOD-14": ["create", "edit", "approve"] } });
    const b = await buttonsSeen();
    expect(b.approve).not.toBeInTheDocument();
    expect(b.cancel).not.toBeInTheDocument();
  });

  it("draws them all while access is still unknown", async () => {
    open({ actions: {} }, false);
    const b = await buttonsSeen();
    expect(b.approve).toBeInTheDocument();
    expect(b.cancel).toBeInTheDocument();
  });
});
