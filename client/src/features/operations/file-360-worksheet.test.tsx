/**
 * An operations file is a worksheet like the others (owner, 31/12/2026): one main
 * button, View, the pencil and the three dots. And what somebody typed on one of
 * its tabs is asked about before it is lost.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const report = vi.hoisted(() => vi.fn(async () => new Blob(["%PDF"])));
vi.mock("@/lib/api-client", async () => ({ ...(await apiClientMock()), tenantBlob: report }));
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/components/pdf-pages", () => ({ PdfPages: () => null }));

import { OperationFile360Modal, OperationFile360Page } from "./file-360";

const ID = "d-1";
const FILE = { dossier_id: ID, ref: "OPS-2027-0001", status: "IN_PROGRESS", client_id: "cl-1", milestone_total: 10, milestone_done: 4, milestone_left: 6 };
const OVERVIEW = {
  dossier: FILE, readiness: null, costing: { count: 0 }, costs: { gl_entries: 0 }, invoicing: { count: 0 }, milestones: {},
  procurement: { po_count: 0 }, documents: { transit_orders: 0, delivery_notes: 0 },
};
const DONE = { ...FILE, milestone_done: 10, milestone_left: 0 };
const READY = { milestones_complete: true, fully_collected: false, ready_to_complete: true };
/** The file's own route, which a new leg goes before or after. */
const ROUTE = { itinerary_leg_id: "leg-0", leg_type: "MAIN_CARRIAGE", mode: "SEA", source: "TEMPLATE", origin: "Ningbo", destination: "Douala", status: "PLANNED" };
const LEG = { itinerary_leg_id: "leg-1", leg_type: "PICKUP", mode: "ROAD", source: "MANUAL", origin: "Warehouse", destination: "Port", status: "PLANNED", notes: "Gate 2" };

const HISTORY = [
  { what: "MILESTONE_OFF", by: "Awa Ndongo", at: "2027-01-01T09:00:00Z", note: "Not asked for", stage: { en: "Customs inspection", fr: "Visite douanière" } },
  { what: "FILE_OPENED", by: "Awa Ndongo", at: "2026-12-30T09:00:00Z", note: null, stage: null },
  // From an accepted quotation: the app did it, and the answer was the client's.
  { what: "CONTAINERS", by: null, at: "2026-12-29T09:00:00Z", note: null, stage: null },
  { what: "CLIENT_ANSWERED", by: null, at: "2026-12-28T09:00:00Z", note: null, stage: null },
];

const ALL = ["read", "create", "edit", "approve", "delete"];
function show(dossier: object, over: object = {}, { actions = ALL, tab = "?tab=tasks", sheet = null as (() => void) | null } = {}) {
  const access = {
    modules: ["MOD-29", "MOD-31", "MOD-64C"], groups: [], byGroup: {}, isCeo: false, version: "v",
    actions: { "MOD-29": actions, "MOD-31": ["read"], "MOD-64C": ["read"] },
  } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider
      value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}
    >
      {sheet ? <OperationFile360Modal fileId={ID} onClose={sheet} /> : <OperationFile360Page />}
    </ShellContext.Provider>,
    {
      routes: { [`/operations/${ID}/360`]: { ...OVERVIEW, dossier, ...over }, [`/operations/${ID}/itinerary`]: [ROUTE, LEG], [`/operations/${ID}/history`]: HISTORY },
      path: `/operations/files/${ID}${tab}`,
      pattern: "/operations/files/:fileId",
    },
  );
}
/** The buttons beside the reference, in their order. */
async function offered() {
  const heading = await screen.findByRole("heading", { level: 1, name: "OPS-2027-0001" });
  const card = heading.closest("div.rounded-lg, section, header, [class*='rounded']")!;
  return [...card.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") || b.textContent);
}

beforeEach(() => report.mockClear());

describe("the buttons of an operations file", () => {
  it("while its milestones are not done: completing it is offered, not as the strong button", async () => {
    show(FILE);
    expect(await offered()).toEqual(["Complete the File", "Edit", "Operations file actions"]);
    expect(screen.getByRole("button", { name: "Complete the File" }).className).not.toMatch(/btn-primary/);
    await userEvent.setup().click(screen.getByRole("button", { name: "Operations file actions" }));
    expect((await screen.findAllByRole("menuitem")).at(-1)).toHaveTextContent("Cancel File");
  });

  it("once they are done: complete it, said once, and its report is there to view", async () => {
    show(DONE, { readiness: READY });
    expect(await offered()).toEqual(["Complete the File", "View", "Edit", "Operations file actions"]);
    expect(screen.getByRole("button", { name: "Complete the File" }).className).toMatch(/btn-primary/);
    expect(screen.getByText("This file can be completed.")).toBeInTheDocument();
  });

  it.each([
    ["OPEN", "Open"],
    ["IN_PROGRESS", "In Progress"],
    ["COMPLETED", "Completed"],
    ["CANCELLED", null],
  ])("%s: where it is on its road", async (status, step) => {
    show({ ...FILE, status });
    await screen.findByRole("heading", { level: 1, name: "OPS-2027-0001" });
    expect(document.querySelector('[aria-current="step"]')?.textContent ?? null).toBe(step);
  });

  it("with no milestones: start it", async () => {
    show({ ...FILE, status: "OPEN", milestone_total: 0, milestone_done: 0, milestone_left: 0 });
    expect((await offered())[0]).toBe("Start the File");
  });

  it("once closed: its report, and its history", async () => {
    show({ ...DONE, status: "COMPLETED" });
    expect(await offered()).toEqual(["View", "Operations file actions"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "View" }));
    expect(await screen.findByRole("dialog", { name: "Report of OPS-2027-0001" })).toBeInTheDocument();
    expect(report).toHaveBeenCalledWith("/operations/d-1/report?for=us&lang=en", expect.anything());
  });

  it("a reader who may change nothing is offered its history alone", async () => {
    show(FILE, {}, { actions: ["read"] });
    expect(await offered()).toEqual(["Operations file actions"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Operations file actions" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["History"]);
  });

  it("its history says who did what, when, on which milestone and why, as on its papers (APP-50)", async () => {
    const user = userEvent.setup();
    show(FILE);
    await user.click(await screen.findByRole("button", { name: "Operations file actions" }));
    const items = (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
    // Where the two papers have it: after what can be done, before what cannot be taken back.
    expect(items.slice(-2)).toEqual(["History", "Cancel File"]);
    await user.click(screen.getByRole("menuitem", { name: "History" }));
    const box = await screen.findByRole("dialog", { name: "Operations File History" });
    const lines = (await screen.findAllByRole("listitem")).filter((li) => box.contains(li));
    expect(lines.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Milestone taken off, not needed · Customs inspectionNot asked forAwa Ndongo, /),
      expect.stringMatching(/^File openedAwa Ndongo, /),
      expect.stringMatching(/^Containers changedSystem, /),
      expect.stringMatching(/^Shipment details given at acceptance\d/),
    ]);
  });
});

describe("something typed on a tab", () => {
  it("is asked about before another tab closes it, and kept when they stay", async () => {
    const user = userEvent.setup();
    show(FILE, {}, { tab: "?tab=itinerary" });
    await user.click(await screen.findByRole("button", { name: /^Edit Pickup/ }));
    const milestones = screen.getByRole("button", { name: /^Milestones/ });

    const notes = screen.getByDisplayValue("Gate 2");
    await user.type(notes, ", before noon");
    await user.click(milestones);
    expect(await screen.findByText("Leave without saving?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(screen.getByDisplayValue("Gate 2, before noon")).toBeInTheDocument();

    await user.click(milestones);
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(screen.queryByDisplayValue("Gate 2, before noon")).toBeNull());
    expect(screen.getByRole("button", { name: /^Milestones/ })).toHaveAttribute("aria-current", "page");
  });

  it("nothing typed, nothing asked", async () => {
    const user = userEvent.setup();
    show(FILE, {}, { tab: "?tab=itinerary" });
    await user.click(await screen.findByRole("button", { name: /^Edit Pickup/ }));
    await user.click(screen.getByRole("button", { name: /^Milestones/ }));
    expect(screen.queryByText("Leave without saving?")).toBeNull();
    expect(screen.getByRole("button", { name: /^Milestones/ })).toHaveAttribute("aria-current", "page");
  });
});

/** OPS-19: only a leg that was there before was watched. */
describe("a new leg on its Itinerary tab", () => {
  const open = async () => {
    const user = userEvent.setup();
    show(FILE, {}, { tab: "?tab=itinerary" });
    await user.click(await screen.findByRole("button", { name: "Add Leg" }));
    return user;
  };
  const day = () => screen.getByLabelText(/^Planned Departure/);
  const milestones = () => screen.getByRole("button", { name: /^Milestones/ });

  it("is asked about before another tab closes it, and kept when they stay", async () => {
    const user = await open();
    await user.type(day(), "04012027");
    await user.click(milestones());
    expect(await screen.findByText("Leave without saving?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(day()).toHaveValue("04/01/2027");
    await user.click(milestones());
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(milestones()).toHaveAttribute("aria-current", "page"));
  });

  it("is left at once while it holds only what was filled in for them", async () => {
    const user = await open();
    await user.click(screen.getByRole("radio", { name: "Before the Route" }));
    await user.click(milestones());
    expect(screen.queryByText("Leave without saving?")).toBeNull();
    expect(milestones()).toHaveAttribute("aria-current", "page");
  });

  it("is asked about before another leg is opened in its place", async () => {
    const user = await open();
    await user.type(day(), "04012027");
    await user.click(screen.getByRole("button", { name: /^Edit Pickup/ }));
    await user.click(await screen.findByRole("button", { name: "Keep Editing" }));
    expect(day()).toHaveValue("04/01/2027");
    expect(screen.queryByDisplayValue("Gate 2")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Edit Pickup/ }));
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    expect(await screen.findByDisplayValue("Gate 2")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "New Leg" })).toBeNull();
  });
});

/** On a phone the file is a sheet over the list: one question, the window's own. */
describe("the sheet of a phone", () => {
  const open = async () => {
    const user = userEvent.setup();
    const closed = vi.fn();
    show(FILE, {}, { tab: "?tab=itinerary", sheet: closed });
    await user.click(await screen.findByRole("button", { name: /^Edit Pickup/ }));
    return { user, closed };
  };
  const shut = () => screen.getAllByRole("button", { name: "Close" })[0];

  it("asks once before it closes on something typed, and keeps it", async () => {
    const { user, closed } = await open();
    await user.type(screen.getByDisplayValue("Gate 2"), ", before noon");
    await user.click(shut());
    expect(await screen.findAllByText("Close without saving?")).toHaveLength(1);
    expect(screen.queryByText("Leave without saving?")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(screen.getByDisplayValue("Gate 2, before noon")).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
  });

  it("closes at once with nothing typed, and after what was typed was left on purpose", async () => {
    const { user, closed } = await open();
    await user.click(shut());
    expect(closed).toHaveBeenCalledTimes(1);

    await user.type(screen.getByDisplayValue("Gate 2"), ", before noon");
    await user.click(screen.getByRole("button", { name: /^Milestones/ }));
    await user.click(await screen.findByRole("button", { name: "Leave Without Saving" }));
    await waitFor(() => expect(screen.queryByDisplayValue("Gate 2, before noon")).toBeNull());
    await user.click(shut());
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
