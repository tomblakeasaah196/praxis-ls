/**
 * WORK ORDERS: the row opens the job and carries no button; everything that can
 * be done to it is on its page, for the same people as before (APP-51).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, pageOf } from "@/test/screen-harness";
// Before the helpers that load the app: the mocks below are built from it.
import { recordingClientMock, sent } from "@/test/recording-client";
import { menuOf, showAs, where } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";

vi.mock("@/lib/api-client", async () => recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { WorkOrdersPage } from "./work-orders";
import { WorkOrder360Page } from "./work-order-360";

const ORDER = {
  work_order_id: "wo-1", doc_number: "WO-0007", registration: "LT-482-CM", vehicle_id: "v-1", kind: "CORRECTIVE",
  status: "OPEN", description: "Front brakes", cost: "0", opened_on: "2026-12-30", paper: { state: "OPEN" }, approval: null,
};
const SCREENS = { "/fleet/work-orders": <WorkOrdersPage />, "/fleet/work-orders/:orderId": <WorkOrder360Page /> };
const asked: string[] = [];
const list = (figures = {}) => (path: string) => {
  asked.push(path);
  return pageOf([ORDER], { all: 3, open: 1, in_progress: 0, done: 2, cancelled: 0, ...figures });
};
const page = (order: object, actions: string[], extra = {}) =>
  showAs({ actions: { "MOD-41": actions } }, "/fleet/work-orders/wo-1",
    { "/work-orders/wo-1": { ...ORDER, ...order }, "/work-orders/wo-1/parts": [], ...extra }, SCREENS);
const press = (name: string) => userEvent.setup({ delay: null }).click(screen.getByRole("button", { name }));
const heading = () => screen.findByRole("heading", { level: 1, name: "WO-0007" });

beforeEach(() => {
  sent.length = 0;
  asked.length = 0;
});

describe("the list", () => {
  it("opens the job from its row, which carries no button", async () => {
    showAs({ actions: { "MOD-41": ["edit", "approve"] } }, "/fleet/work-orders", { "/work-orders": list(), "/work-orders/wo-1": ORDER, "/work-orders/wo-1/parts": [] }, SCREENS);
    const { open, buttons } = await rowOffers("WO-0007");
    expect(buttons).toEqual([]);
    await userEvent.click(open);
    expect(await heading()).toBeInTheDocument();
    expect(where()).toBe("/fleet/work-orders/wo-1");
  });

  it("is searched, and filtered by its totals, on the server", async () => {
    showAs({ actions: { "MOD-41": [] } }, "/fleet/work-orders", { "/work-orders": list() }, SCREENS);
    await rowOffers("WO-0007");
    await press("Done: 2");
    await waitFor(() => expect(asked.at(-1)).toContain("status=DONE"));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search work orders" }), "brakes");
    await waitFor(() => expect(asked.at(-1)).toMatch(/q=brakes/));
    expect(asked.at(-1)).toContain("status=DONE");
  });
});

describe("the page: who is offered what", () => {
  it.each([
    ["OPEN", [], [], []],
    ["OPEN", ["edit"], ["Start Work"], []],
    ["OPEN", ["edit", "approve"], ["Start Work"], ["Cancel Work Order"]],
    // Completing a job is `approve` on the server: it was never offered for `edit` alone.
    ["IN_PROGRESS", ["edit"], [], []],
    ["IN_PROGRESS", ["approve"], ["Complete the Job"], ["Cancel Work Order"]],
    ["CANCELLED", ["edit", "approve"], [], []],
  ])("%s, holding %j", async (status, held, main, dots) => {
    page({ status }, held);
    await heading();
    for (const name of ["Start Work", "Complete the Job", "Send for Approval"])
      expect(screen.queryAllByRole("button", { name }).length).toBe(main.includes(name) ? 1 : 0);
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
    expect((await menuOf("Work order actions")).filter((i) => i === "Cancel Work Order")).toEqual(dots);
  });

  it("asks before it starts the job, and sends nothing when the answer is no", async () => {
    page({}, ["edit"]);
    await heading();
    await press("Start Work");
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Start this job?" })).getByRole("button", { name: "Go Back" }));
    expect(sent).toEqual([]);
    await press("Start Work");
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Start this job?" })).getByRole("button", { name: "Start Work" }));
    await waitFor(() => expect(sent).toEqual([{ method: "POST", path: "/work-orders/wo-1/status", body: { status: "IN_PROGRESS" } }]));
  });

  it("logs a part while the job is open, for whoever may edit it", async () => {
    page({}, ["edit"]);
    await userEvent.type(await screen.findByLabelText("Part or Labour"), "Brake pads");
    await userEvent.type(screen.getByLabelText("Unit Cost"), "45000");
    await press("Add");
    await waitFor(() => expect(sent).toEqual([{ method: "POST", path: "/work-orders/wo-1/parts", body: { label: "Brake pads", qty: 1, unit_cost: 45000 } }]));
  });

  it("takes no part from a reader, nor once it is done", async () => {
    page({ status: "DONE", paper: { state: "APPROVED", by: "Approver", at: "2026-12-31" } }, ["edit"]);
    await heading();
    expect(screen.queryByLabelText("Part or Labour")).toBeNull();
    expect(screen.getByText(/Approved by Approver on 31 Dec 2026/)).toBeInTheDocument();
  });
});

describe("its paper, once the job is done", () => {
  it("a refused one says why and is sent again by whoever may edit", async () => {
    page({ status: "DONE", paper: { state: "REFUSED", by: "Approver", at: "2026-12-31", note: "The hours are missing" } }, ["edit"]);
    await heading();
    expect(screen.getByText("The hours are missing")).toBeInTheDocument();
    await press("Send for Approval");
    await waitFor(() => expect(sent).toMatchObject([{ method: "POST", path: "/document-templates/WORK_ORDER/wo-1/ask-approval" }]));
  });

  it("a waiting one is answered here by whoever decides, and names them to the others", async () => {
    const approval = { approval_task_id: "t-1", decision: "approve", waits_for: "Fleet Manager", may_decide: true, can_override: false };
    page({ status: "DONE", paper: { state: "WAITING" }, approval }, []);
    await heading();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("somebody else's turn draws no Approve", async () => {
    const approval = { approval_task_id: "t-1", decision: "approve", waits_for: "Fleet Manager", may_decide: false, can_override: false };
    page({ status: "DONE", paper: { state: "WAITING" }, approval }, ["edit"]);
    await heading();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText(/Fleet Manager/)).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("opens over the list, under its own name, even when the list does not hold it", async () => {
    showAs({ actions: { "MOD-41": ["edit"] } }, "/fleet/work-orders?focus=wo-1", { "/work-orders": [], "/work-orders/wo-1": ORDER, "/work-orders/wo-1/parts": [] }, SCREENS);
    const sheet = within(await screen.findByRole("dialog", { name: "WO-0007" }));
    expect(sheet.getByRole("button", { name: "Start Work" })).toBeInTheDocument();
    expect(sheet.getByText(/Front brakes · LT-482-CM/)).toBeInTheDocument();
  });
});
