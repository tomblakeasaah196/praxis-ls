/**
 * The leave queue — the screen where leave is approved.
 *
 * WHAT THESE PIN
 *
 *   - The approver can SEE THE BALANCE. Before 0696 this screen showed a name
 *     and two dates and offered an Approve button, and nothing in the product
 *     knew whether that person had a day left. The Days and Balance columns are
 *     the whole point of the change, and a regression that quietly drops either
 *     would restore approving-against-nothing without failing anything else.
 *   - An overdraw is legible BEFORE the click, not in the 422 after it.
 *   - The balance comes with the row, for the year of the leave.
 *   - A request in an approval chain is decided on the reader's own step of it.
 *   - An approved request can be cancelled; a rejected one cannot.
 *   - The queue is read a page at a time and searched on the SERVER, with
 *     advances left out there too. A queue that fetched the newest fifty and
 *     filtered them in the browser could not show the fifty-first request.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { rowOffers } from "@/test/register-row";

/** What the server says is behind the page it sent; a test raises it for a long queue. */
let serverTotal: number | null = null;
/** What the screen sent straight to the server, outside the helpers mocked below. */
const sent: { path: string; body?: unknown }[] = [];
vi.mock("@/lib/api-client", async () => {
  const m = await apiClientMock();
  return {
    ...m,
    tenant: (path: string, o: { method?: string; body?: unknown } = {}) => {
      if (o.method) sent.push({ path, body: o.body });
      return m.tenant(path);
    },
    // The queue reads `/leave` through the paged route: the rows are whatever
    // `listLeave` is told to return, and the URL it asked with is what is pinned.
    tenantPaged: async (url: string) => {
      const rows = (await listLeave(url)) as unknown[];
      return { data: rows, total: serverTotal ?? rows.length, limit: 25, offset: 0, hasMore: false, meta: { figures: { all: 9, requested: 4, approved: 2, rejected: 2, cancelled: 1 } } };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const listLeave = vi.fn();
const getLeave = vi.fn();
const leaveTypes = vi.fn();
const decideLeave = vi.fn();
const cancelLeave = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    listLeave: (...a: unknown[]) => listLeave(...a),
    getLeave: (...a: unknown[]) => getLeave(...a),
    leaveTypes: (...a: unknown[]) => leaveTypes(...a),
    decideLeave: (...a: unknown[]) => decideLeave(...a),
    cancelLeave: (...a: unknown[]) => cancelLeave(...a),
  };
});

import { ApiError } from "@/lib/api-client";
import { LeavePage } from "./leave";
import type { LeaveRequest, LeaveStanding } from "@/lib/hr-api";

const ANNUAL_ID = "type-annual";

const standing = (over: Partial<LeaveStanding> = {}) =>
  ({ year: 2026, limited: true, allow_negative: false, available: 9, left: 4, projected: false, ...over }) as LeaveStanding;

const REQUEST: LeaveRequest = {
  leave_request_id: "r1",
  employee_id: "e1",
  employee_name: "Ada Mbarga",
  kind: "leave",
  leave_type_id: ANNUAL_ID,
  leave_type_name: "Annual leave",
  starts_on: "2026-08-03",
  ends_on: "2026-08-07",
  days: 5,
  status: "REQUESTED",
  standing: standing(),
};

/**
 * Every query below is scoped to the TABLE.
 *
 * `DataList` renders the same rows twice — a table for the desktop breakpoint
 * and a stack of cards for the phone — so an unscoped `getByText` finds two of
 * everything and fails on the ambiguity rather than on the assertion.
 */
const table = async () => within(await screen.findByRole("table"));
/** The row for one employee, so a column assertion cannot match the header. */
const rowFor = async (name: string) =>
  within((await table()).getByText(name).closest("tr") as HTMLElement);

/** The row opens the request, where every act on it is (APP-51). */
const openRequest = async (name: string) => {
  await userEvent.click((await table()).getByText(name));
  const dialog = await screen.findByRole("dialog", { name });
  await within(dialog).findByText("Period");
  return within(dialog);
};

beforeEach(() => {
  vi.clearAllMocks();
  // One request is read as the list has it.
  getLeave.mockImplementation(async (id: string) =>
    ((await listLeave.getMockImplementation()?.()) as LeaveRequest[]).find((r) => r.leave_request_id === id));
  serverTotal = null;
  sent.length = 0;
  listLeave.mockResolvedValue([REQUEST]);
  leaveTypes.mockResolvedValue([
    {
      leave_type_id: ANNUAL_ID,
      code: "ANNUAL",
      name: "Annual leave",
      is_paid: true,
      requires_document: false,
      counts_working_days: true,
      allow_negative: false,
      is_active: true,
      is_system: true,
    },
  ]);
  decideLeave.mockResolvedValue({ ...REQUEST, status: "APPROVED" });
  cancelLeave.mockResolvedValue({ ...REQUEST, status: "CANCELLED" });
});

describe("the leave queue", () => {
  it("asks the server for one page of twenty-five, with advances left out there", async () => {
    renderScreen(<LeavePage />, {});

    await rowFor("Ada Mbarga");
    const url = String(listLeave.mock.calls[0][0]);
    expect(url).toMatch(/^\/leave\?/);
    expect(url).toMatch(/limit=25/);
    expect(url).toMatch(/offset=0/);
    // Excluded by the server: dropping them in the browser would show fewer
    // rows than a page and call that the whole queue.
    expect(url).toMatch(/exclude_kind=salary_advance/);
    // Opens on what is waiting for a decision.
    expect(url).toMatch(/status=REQUESTED/);
  });

  it("searches on the server, and starts again from the first page", async () => {
    serverTotal = 60;
    renderScreen(<LeavePage />, {});

    await rowFor("Ada Mbarga");
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    await vi.waitFor(() => expect(listLeave.mock.calls.some((c) => /offset=25/.test(String(c[0])))).toBe(true));

    await userEvent.type(screen.getByLabelText("Search requests"), "Ada");
    await vi.waitFor(() =>
      expect(listLeave.mock.calls.some((c) => /q=Ada/.test(String(c[0])) && /offset=0/.test(String(c[0])))).toBe(true),
    );
  });

  it("shows the true count and a way to the next page when the queue is longer than one", async () => {
    serverTotal = 60;
    renderScreen(<LeavePage />, {});

    await rowFor("Ada Mbarga");
    expect(screen.getByText(/1 to 25 of 60/)).toBeInTheDocument();
  });

  it("drops the pending filter when All is chosen", async () => {
    renderScreen(<LeavePage />, {});

    await rowFor("Ada Mbarga");
    await userEvent.click(screen.getByRole("button", { name: /^All Requests/ }));
    await vi.waitFor(() =>
      expect(listLeave.mock.calls.some((c) => !/status=/.test(String(c[0])) && /exclude_kind/.test(String(c[0])))).toBe(true),
    );
  });

  it("has its totals above it, and a press shows only those", async () => {
    renderScreen(<LeavePage />, {});

    await rowFor("Ada Mbarga");
    expect(screen.getByRole("button", { name: "Pending: 4" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Rejected: 2" }));
    await vi.waitFor(() => expect(listLeave.mock.calls.some((c) => /status=REJECTED/.test(String(c[0])))).toBe(true));
  });

  it("carries no button on a row: the row opens the request", async () => {
    renderScreen(<LeavePage />, {});

    const { buttons } = await rowOffers("Ada Mbarga");
    expect(buttons).toEqual([]);
    const request = await openRequest("Ada Mbarga");
    expect(request.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(request.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("shows what the request costs and what the employee has", async () => {
    renderScreen(<LeavePage />, {});

    const row = await rowFor("Ada Mbarga");
    // Days: the working-day count frozen when the request was raised.
    expect(row.getByText("5")).toBeInTheDocument();
    // Balance: for the year of the leave, sent with the row.
    expect(row.getByText("9")).toBeInTheDocument();
  });

  it("marks a request that would overdraw the balance", async () => {
    listLeave.mockResolvedValue([{ ...REQUEST, standing: standing({ available: 2, left: -3 }) }]);
    renderScreen(<LeavePage />, {});

    const cell = await (await table()).findByTitle(/overdraw/i);
    // Legible before the click: the server still refuses it, but the approver
    // should not have to discover that from a 422.
    expect(cell).toHaveTextContent("2");
  });

  it("does not mark an overdraw on a type that is allowed to go negative", async () => {
    listLeave.mockResolvedValue([{ ...REQUEST, standing: standing({ available: -3, left: -8, allow_negative: true }) }]);
    renderScreen(<LeavePage />, {});

    const tbl = await table();
    expect(await tbl.findByText("-3")).toBeInTheDocument();
    expect(tbl.queryByTitle(/overdraw/i)).not.toBeInTheDocument();
  });

  it("leaves the balance blank for a type with no set number of days (TIM-43)", async () => {
    listLeave.mockResolvedValue([
      { ...REQUEST, leave_type_name: "Unpaid leave", standing: standing({ limited: false, available: null, left: null }) },
    ]);
    renderScreen(<LeavePage />, {});

    const cells = (await rowFor("Ada Mbarga")).getAllByRole("cell");
    expect(cells[4]).toHaveTextContent(/^$/);
  });

  it("offers Cancel on an approved request and nothing on a rejected one", async () => {
    listLeave.mockResolvedValue([
      { ...REQUEST, status: "APPROVED" },
      { ...REQUEST, leave_request_id: "r9", employee_id: "e2", employee_name: "Bo Nkemi", status: "REJECTED" },
    ]);
    renderScreen(<LeavePage />, {});

    // APPROVED used to be terminal, so a booking nobody wanted stood forever.
    const booked = await openRequest("Ada Mbarga");
    expect(booked.getByRole("button", { name: /cancel leave|end early/i })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    // A rejected request has nothing to give back.
    const refused = await openRequest("Bo Nkemi");
    expect(refused.queryByRole("button", { name: /cancel|end early|approve|reject/i })).toBeNull();
  });

  it("gives the days back when leave still ahead is cancelled", async () => {
    listLeave.mockResolvedValue([{ ...REQUEST, status: "APPROVED", starts_on: "2099-08-03", ends_on: "2099-08-07" }]);
    renderScreen(<LeavePage />, {});

    await userEvent.click((await openRequest("Ada Mbarga")).getByRole("button", { name: "Cancel Leave" }));

    // A note is required: the button stays inert until there is one.
    const dialog = await screen.findByRole("dialog", { name: "Cancel leave for Ada Mbarga?" });
    expect(within(dialog).getByText("Back on the balance: 5 days. The employee is told.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: /cancel leave/i }));
    expect(cancelLeave).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByRole("textbox"), "Plans changed");
    await userEvent.click(within(dialog).getByRole("button", { name: /cancel leave/i }));

    expect(cancelLeave).toHaveBeenCalledWith("r1", "Plans changed", "UNTAKEN");
  });

  it("ends leave that is under way early, and does not call that cancelling", async () => {
    listLeave.mockResolvedValue([{ ...REQUEST, status: "APPROVED", starts_on: "2020-08-03", ends_on: "2099-08-07" }]);
    renderScreen(<LeavePage />, {});

    await userEvent.click((await openRequest("Ada Mbarga")).getByRole("button", { name: "End Early" }));
    const dialog = await screen.findByRole("dialog", { name: "End leave early for Ada Mbarga?" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Reason for Ending It" }), "Called back");
    await userEvent.click(within(dialog).getByRole("button", { name: "End Early" }));
    expect(cancelLeave).toHaveBeenCalledWith("r1", "Called back", "UNTAKEN");
  });

  it("cancels leave that is over only when it was never taken (TIM-07)", async () => {
    listLeave.mockResolvedValue([{ ...REQUEST, status: "APPROVED", starts_on: "2020-08-03", ends_on: "2020-08-07" }]);
    renderScreen(<LeavePage />, {});

    await userEvent.click((await openRequest("Ada Mbarga")).getByRole("button", { name: "Cancel Leave" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel leave for Ada Mbarga?" });
    await userEvent.type(within(dialog).getByRole("textbox"), "Never went");
    expect(within(dialog).getByRole("button", { name: /cancel leave/i })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole("checkbox"));
    await userEvent.click(within(dialog).getByRole("button", { name: /cancel leave/i }));
    expect(cancelLeave).toHaveBeenCalledWith("r1", "Never went", "ALL");
  });

  it("asks why before HR rejects a request (TIM-26)", async () => {
    renderScreen(<LeavePage />, {});

    await userEvent.click((await openRequest("Ada Mbarga")).getByRole("button", { name: "Reject" }));
    const send = await screen.findByRole("button", { name: "Reject Request" });
    expect(send).toBeDisabled();
    expect(decideLeave).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/Reason for Rejection/), "Year end closing");
    await userEvent.click(send);
    expect(decideLeave).toHaveBeenCalledWith("r1", "REJECTED", "Year end closing");
  });

  it("surfaces the server's refusal when an approval is short", async () => {
    // A real INSUFFICIENT_LEAVE from the server — a 422 whose useful half is
    // the per-field detail, which `errMsg` renders in preference to the
    // sentence (API F-2).
    decideLeave.mockRejectedValue(
      new ApiError(
        "INSUFFICIENT_LEAVE",
        "Not enough annual leave: 2 days available, 5 days requested",
        422,
        { days: ["Only 2 days of annual leave are left for 2026."] },
      ),
    );
    renderScreen(<LeavePage />, {});

    await userEvent.click((await openRequest("Ada Mbarga")).getByRole("button", { name: "Approve" }));

    expect(await screen.findByText("Only 2 days of annual leave are left for 2026.")).toBeInTheDocument();
  });
});

describe("a request in an approval chain (TIM-01)", () => {
  const step = (over: Partial<NonNullable<LeaveRequest["approval"]>>) =>
    ({
      approval_task_id: "t1", on_chain: true, can_act: true, can_override: false, action: "approve",
      waiting_for: "Bo Nkemi", line_manager: true, ...over,
    }) as NonNullable<LeaveRequest["approval"]>;

  it("acts on the reader's own step, never around the chain", async () => {
    listLeave.mockResolvedValue([{ ...REQUEST, approval: step({}) }]);
    renderScreen(<LeavePage />, { routes: { "/approvals/t1/act": { approved: true } } });

    await userEvent.click((await openRequest("Ada Mbarga")).getByRole("button", { name: "Approve" }));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: "/approvals/t1/act", body: { action: "approve" } });
    expect(decideLeave).not.toHaveBeenCalled();
  });

  it("names whose turn it is, with the way to Approvals, when it is somebody else's", async () => {
    listLeave.mockResolvedValue([{ ...REQUEST, approval: step({ can_act: false }) }]);
    renderScreen(<LeavePage />, {});

    const row = await rowFor("Ada Mbarga");
    expect(row.getByText("Waiting for Bo Nkemi")).toBeInTheDocument();
    const request = await openRequest("Ada Mbarga");
    expect(request.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(request.getByRole("link", { name: "Open in Approvals" })).toHaveAttribute("href", "/approvals?focus=t1");
  });
});

describe("opened from an alert", () => {
  it("opens the request named in ?request, whatever its status, and closing it leaves the list", async () => {
    getLeave.mockResolvedValue({ ...REQUEST, leave_request_id: "r7", employee_name: "Bo Nkemi", status: "REJECTED", decision_note: "Year end" });
    const Where = () => <output data-testid="where">{useLocation().search}</output>;
    renderScreen(<><LeavePage /><Where /></>, { path: "/hr/leave?request=r7" });

    // The queue opens on Pending; the request asked for is not pending any more.
    const request = within(await screen.findByRole("dialog", { name: "Bo Nkemi" }));
    expect(getLeave).toHaveBeenCalledWith("r7");
    await request.findByText("Year end");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("where")).toHaveTextContent(/^$/);
    await rowFor("Ada Mbarga");
  });
});
