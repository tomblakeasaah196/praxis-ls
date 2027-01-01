/**
 * Starting, completing and cancelling a file: who is offered it, what the window
 * says is still open, when it asks why, and that a refusal is read rather than
 * lost.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, apiError, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const h = vi.hoisted(() => ({ moves: [] as { path: string; body: unknown }[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method) h.moves.push({ path, body: opts.body });
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { isClosed, nextMove, useFileMoves } from "./use-file-moves";

const FILE = { dossier_id: "d-1", ref: "F-1", status: "IN_PROGRESS", milestone_total: 14, milestone_left: 9 };
const onMoved = vi.fn();

const stage = (id: string, name: string) => ({ milestone_instance_id: id, code: name.toUpperCase(), label_fr: `${name} (fr)`, label_en: name, status: "PENDING" });
/** What the server answers about a file with nothing left open. */
const CLEAR = {
  to: "COMPLETED", needs_reason: false, needs_approval: false, may_close: true,
  milestones: { total: 14, open: [] }, documents: [], papers: [], money: [], money_hidden: false, tasks: 0, events: 0, approvals: 0, queries: 0,
};
/** One with a little of everything. */
const OPEN = {
  ...CLEAR,
  needs_reason: true, needs_approval: true,
  milestones: { total: 14, open: ["Pickup", "Export", "Loading", "Sailing", "Arrival", "Import", "Delivery"].map((n, i) => stage(`m-${i}`, n)) },
  documents: [{ code: "BL", ref_id: "r-1", name_en: "Bill of Lading", name_fr: "Connaissement", stage: stage("m-3", "Sailing"), reason: "The carrier is late with it." }],
  papers: [
    { kind: "TRANSIT_ORDER_NOT_SIGNED", id: "to-1", ref: "TO-7" },
    { kind: "GOODS_LEFT", delivered: 2, total: 5 },
  ],
  money: [
    { kind: "INVOICE_UNPAID", records: [{ id: "i-1", ref: "INV-3", amount: 1500, currency: "XAF" }] },
    { kind: "INVOICE_NOT_ISSUED", records: [{ id: "i-2", ref: null, amount: 900, currency: "XAF" }] },
    { kind: "ADVANCE_LEFT", records: [{ id: "a-1", ref: null, amount: 700, currency: null }] },
  ],
  tasks: 2, events: 1, approvals: 1,
};

function Moves({ file }: { file: typeof FILE }) {
  const { mayMove, move, error, dialog } = useFileMoves(onMoved);
  return (
    <>
      {mayMove("IN_PROGRESS") ? <button onClick={() => void move(file, "IN_PROGRESS")}>Start</button> : null}
      {mayMove("COMPLETED") ? <button onClick={() => void move(file, "COMPLETED")}>Complete</button> : null}
      {mayMove("CANCELLED") ? <button onClick={() => void move(file, "CANCELLED")}>Cancel</button> : null}
      <p>{error}</p>
      {dialog}
    </>
  );
}

function show(actions: string[], file = FILE, routes: Record<string, RouteFixture> = {}) {
  const access = { modules: ["MOD-29", "MOD-30"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-29": actions } } as unknown as NavAccess;
  renderScreen(
    <ShellContext.Provider
      value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}
    >
      <Moves file={file} />
    </ShellContext.Provider>,
    { routes },
  );
}

beforeEach(() => {
  h.moves.length = 0;
  onMoved.mockClear();
});

const CLOSING = "/operations/d-1/closing";
const press = async (name: string) => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name }));
  return { user, asked: await screen.findByRole("dialog") };
};

describe("the step that comes next", () => {
  it("lets a file with milestones start by itself, and offers nothing on a finished one", () => {
    expect(nextMove({ status: "OPEN", milestone_total: 14 })).toBeNull();
    expect(nextMove({ status: "OPEN", milestone_total: 0 })).toBe("IN_PROGRESS");
    expect(nextMove({ status: "IN_PROGRESS", milestone_total: 14 })).toBe("COMPLETED");
    for (const done of ["COMPLETED", "CANCELLED"]) {
      expect(nextMove({ status: done, milestone_total: 14 })).toBeNull();
      expect(isClosed(done)).toBe(true);
    }
    expect(isClosed("IN_PROGRESS")).toBe(false);
  });
});

describe("moving a file", () => {
  it("offers Operations everything but cancelling", () => {
    show(["read", "create", "edit"]);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Start", "Complete"]);
  });

  it("asks before it starts, as before any step", async () => {
    const user = userEvent.setup();
    show(["read", "edit"], { ...FILE, status: "OPEN" });
    await user.click(screen.getByRole("button", { name: "Start" }));
    await user.click(await screen.findByRole("button", { name: "Not Yet" }));
    expect(h.moves).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText("F-1 goes from Open to In Progress.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start the File" }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(h.moves).toEqual([{ path: "/operations/d-1/transition", body: { to: "IN_PROGRESS" } }]);
  });

  it("asks one quiet question when nothing is left open", async () => {
    show(["read", "edit"], { ...FILE, milestone_left: 0 }, { [CLOSING]: CLEAR });
    const { user, asked } = await press("Complete");
    expect(await within(asked).findByText("Its milestones are done and nothing is left open. Once completed, it cannot be opened again.")).toBeInTheDocument();
    expect(within(asked).queryByRole("textbox")).toBeNull();
    await user.click(within(asked).getByRole("button", { name: "Complete the File" }));
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(h.moves).toEqual([{ path: "/operations/d-1/transition", body: { to: "COMPLETED" } }]);
  });

  it("does not say nothing is open while a client waits for an answer", async () => {
    show(["read", "edit"], { ...FILE, milestone_left: 0 }, { [CLOSING]: { ...CLEAR, queries: 1 } });
    const { asked } = await press("Complete");
    expect(await within(asked).findByText("1 question with no answer yet")).toBeInTheDocument();
    expect(asked).toHaveTextContent("Its milestones are done. Once completed, it cannot be opened again.");
    expect(within(asked).getByRole("button", { name: "Complete the File" })).toBeEnabled();
  });

  it("says everything that is still open, and closes only with a reason", async () => {
    show(["read", "edit", "approve"], FILE, { [CLOSING]: OPEN });
    const { user, asked } = await press("Complete");
    expect(await within(asked).findByText("This file is not finished.")).toBeInTheDocument();
    expect(asked).toHaveTextContent("7 of its 14 milestones are not done. Once completed, it cannot be opened again.");
    // The first five, then all of them.
    expect(within(asked).queryByText("Delivery")).toBeNull();
    await user.click(within(asked).getByRole("button", { name: "Show All 7" }));
    expect(within(asked).getByText("Delivery")).toBeInTheDocument();
    expect(asked).toHaveTextContent("Bill of Lading: Sailing, done without it: The carrier is late with it.");
    expect(within(asked).getByRole("link", { name: "Transit order TO-7: not signed by the client" })).toHaveAttribute("href", "/operations/transit-orders/to-1");
    expect(asked).toHaveTextContent("2 of 5 containers delivered");
    expect(asked).toHaveTextContent("Invoices the client has not fully paid: INV-3");
    // With no number yet, one is a draft; the other's money is already out.
    expect(asked).toHaveTextContent("Invoices not issued: Draft (900 XAF)");
    expect(asked).toHaveTextContent("Cash advances not cleared: No number yet (700 XAF)");
    expect(asked).toHaveTextContent("2 open tasks will be closed");
    expect(asked).toHaveTextContent("1 coming event will be closed");
    expect(asked).toHaveTextContent("1 approval request will be withdrawn");

    const go = within(asked).getByRole("button", { name: "Complete It Anyway" });
    const why = within(asked).getByRole("textbox", { name: /Why Is It Being Completed Like This/ });
    expect(go).toBeDisabled();
    await user.type(why, "ok");
    await user.tab();
    expect(within(asked).getByText("Say why, in at least 10 characters.")).toBeInTheDocument();
    expect(go).toBeDisabled();
    await user.type(why, ", the client took over");
    await user.click(go);
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(h.moves).toEqual([{ path: "/operations/d-1/transition", body: { to: "COMPLETED", reason: "ok, the client took over" } }]);
  });

  it("shows somebody who may not close it what is left, and no way to go on", async () => {
    show(["read", "edit"], FILE, { [CLOSING]: { ...OPEN, may_close: false, money: [], money_hidden: true } });
    const { user, asked } = await press("Complete");
    expect(await within(asked).findByText("You cannot complete it like this.")).toBeInTheDocument();
    expect(asked).toHaveTextContent("Some of its money is not settled");
    expect(within(asked).queryByRole("textbox")).toBeNull();
    expect(within(asked).queryByRole("button", { name: /Complete/ })).toBeNull();
    await user.click(within(asked).getByRole("button", { name: "Keep the File Open" }));
    expect(h.moves).toEqual([]);
  });

  it("reads the file again when a step is refused, and keeps what was typed", async () => {
    show(["read", "edit", "approve"], FILE, {
      [CLOSING]: { ...OPEN, to: "CANCELLED" },
      "/operations/d-1/transition": apiError(409, "This file was already cancelled."),
    });
    const { user, asked } = await press("Cancel");
    expect(await within(asked).findByText("A cancelled file cannot be opened again.")).toBeInTheDocument();
    const why = within(asked).getByRole("textbox", { name: /Why Is It Being Cancelled/ });
    await user.type(why, "The client withdrew the booking");
    await user.click(within(asked).getByRole("button", { name: "Cancel the File" }));
    expect(await within(asked).findByText("This file was already cancelled.")).toBeInTheDocument();
    expect(why).toHaveValue("The client withdrew the booking");
    expect(onMoved).not.toHaveBeenCalled();
  });

  it("closes nothing while the file cannot be read", async () => {
    show(["read", "edit", "approve"], FILE, { [CLOSING]: apiError(500, "Try again in a moment.") });
    const { asked } = await press("Complete");
    expect(await within(asked).findByText("Try again in a moment.")).toBeInTheDocument();
    expect(within(asked).getByRole("button", { name: "Complete the File" })).toBeDisabled();
  });
});
