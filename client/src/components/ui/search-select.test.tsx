/**
 * Opening a SearchSelect asks for "all", not for "matches for nothing".
 *
 * It sent `?q=&limit=20` before anything was typed. List endpoints whose `q`
 * is `min(1)` refuse that with a 422, which this control swallows as "no
 * results", so the costing picker on Quotation Lines opened empty every time
 * (VALIDATION_ERROR: q in the Faults screen, 21 Nov 2026).
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const tenantMock = vi.fn(async (_path: string) => [] as unknown[]);
vi.mock("@/lib/api-client", async (importOriginal) => ({
  // The real module for ApiError and friends, which the error wording reads.
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  tenant: (path: string) => tenantMock(path),
}));

import { SearchSelect } from "./search-select";
import { Dialog } from "./dialog";

const renderIt = () =>
  render(
    <SearchSelect
      path="/costings"
      label="Costing"
      getLabel={(r) => String(r.doc_number ?? "")}
      getKey={(r) => String(r.costing_id ?? "")}
      onSelect={() => {}}
    />,
  );

beforeEach(() => tenantMock.mockClear());

describe("SearchSelect query", () => {
  it("sends no q on opening", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "Costing" }));
    await waitFor(() => expect(tenantMock).toHaveBeenCalled());
    expect(tenantMock).toHaveBeenLastCalledWith("/costings?limit=51");
  });

  it("sends the trimmed search word once one is typed", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "Costing" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Costing" }), { target: { value: "  CST 12 " } });
    await waitFor(() => expect(tenantMock).toHaveBeenLastCalledWith("/costings?q=CST%2012&limit=51"));
  });

  it("treats spaces alone as no search word", async () => {
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: "Costing" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Costing" }), { target: { value: "   " } });
    await waitFor(() => expect(tenantMock).toHaveBeenCalled());
    expect(tenantMock.mock.calls.every(([p]) => !p.includes("q="))).toBe(true);
  });
});

/*
 * The results list is a portaled Radix Popover (live QA, 08/12/2026).
 *
 * QA-1: as an `absolute` div inside the New Task dialog's scrolling body, the
 * Assigned To list was clipped to one name of four. QA-2: Escape with the list
 * open closed the whole dialog and lost the form, because Radix Dialog hears
 * Escape on the document before any React handler in the field can stop it.
 */
const PEOPLE = [
  { user_id: "u1", full_name: "Ama Mensah" },
  { user_id: "u2", full_name: "Brice Nkoulou" },
  { user_id: "u3", full_name: "Chantal Ewane" },
  { user_id: "u4", full_name: "Didier Fotso" },
];

const person = {
  path: "/workspace/assignees",
  label: "Assigned To",
  getLabel: (r: Record<string, unknown>) => String(r.full_name ?? ""),
  getKey: (r: Record<string, unknown>) => String(r.user_id ?? ""),
};

function InDialog({ onClose, onSelect = () => {} }: { onClose: () => void; onSelect?: (r: Record<string, unknown>) => void }) {
  const [open, setOpen] = React.useState(true);
  return (
    <Dialog
      open={open}
      title="New Task"
      onClose={() => {
        onClose();
        setOpen(false);
      }}
    >
      <SearchSelect {...person} onSelect={onSelect} />
    </Dialog>
  );
}

async function openList() {
  fireEvent.click(screen.getByRole("button", { name: "Assigned To" }));
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(4));
  return screen.getByRole("listbox", { name: "Assigned To results" });
}

describe("SearchSelect list placement and dismissal", () => {
  beforeEach(() => tenantMock.mockImplementation(async () => PEOPLE));
  afterEach(() => tenantMock.mockImplementation(async () => []));

  it("renders the list in a portal, outside any scroll container around the field", async () => {
    render(
      <div data-testid="scroller" style={{ overflow: "auto", maxHeight: 120 }}>
        <SearchSelect {...person} onSelect={() => {}} />
      </div>,
    );
    const list = await openList();
    expect(screen.getByTestId("scroller").contains(list)).toBe(false);
    expect(document.body.contains(list)).toBe(true);
    // Still wired as the combobox's popup.
    expect(screen.getByRole("combobox", { name: "Assigned To" })).toHaveAttribute("aria-controls", list.id);
  });

  it("inside a Dialog, the list is not inside the dialog's scrolling body", async () => {
    render(<InDialog onClose={() => {}} />);
    const list = await openList();
    expect(screen.getByRole("dialog", { name: "New Task" }).contains(list)).toBe(false);
    // The wrapper does not announce itself as a second dialog.
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("inside a Dialog, the first Escape closes only the list and the second closes the dialog", async () => {
    const onClose = vi.fn();
    render(<InDialog onClose={onClose} />);
    await openList();
    fireEvent.change(screen.getByRole("combobox", { name: "Assigned To" }), { target: { value: "a" } });

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Assigned To" }), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("dialog", { name: "New Task" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    // Focus goes back to the field, not to <body>.
    await waitFor(() => expect(screen.getByRole("button", { name: "Assigned To" })).toHaveFocus());

    fireEvent.keyDown(screen.getByRole("button", { name: "Assigned To" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps arrows and Enter working, and picking a row closes only the list", async () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<InDialog onClose={onClose} onSelect={onSelect} />);
    await openList();
    const input = screen.getByRole("combobox", { name: "Assigned To" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[2].id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(PEOPLE[2]);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on a press outside, but not on a press in its own field", async () => {
    render(
      <div>
        <p>Elsewhere</p>
        <SearchSelect {...person} onSelect={() => {}} />
      </div>,
    );
    await openList();
    // Radix arms its outside-press listener on the next tick.
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.pointerDown(screen.getByRole("combobox", { name: "Assigned To" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByText("Elsewhere"));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  });

  /*
   * A modal Dialog's scroll lock cancels wheel events outside its own content,
   * and the portaled list is outside it. The list replays a cancelled wheel
   * itself; where nothing cancelled it, the browser's own scrolling is left alone.
   */
  function trackScroll(el: HTMLElement) {
    let top = 0;
    Object.defineProperty(el, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    return () => top;
  }

  it("still scrolls with the wheel inside a modal Dialog", async () => {
    render(<InDialog onClose={() => {}} />);
    const list = await openList();
    const panel = list.parentElement as HTMLElement;
    const top = trackScroll(panel);
    const wheel = new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
    screen.getAllByRole("option")[1].dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    await waitFor(() => expect(top()).toBe(40));
  });

  it("leaves native wheel scrolling alone where nothing locks it", async () => {
    render(<SearchSelect {...person} onSelect={() => {}} />);
    const list = await openList();
    const top = trackScroll(list.parentElement as HTMLElement);
    const wheel = new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
    screen.getAllByRole("option")[1].dispatchEvent(wheel);
    await new Promise((r) => setTimeout(r, 5));
    expect(wheel.defaultPrevented).toBe(false);
    expect(top()).toBe(0);
  });
});

/*
 * A failed read is not "No matches." (08/12/2026). The users and dictionary
 * pickers answered a person without the managing screen with a refusal, and
 * this control showed it as an empty list: "the colleague you want does not
 * exist". The reason is shown now, with a Retry.
 */
describe("SearchSelect when the list cannot be read", () => {
  it("says it could not load, shows why, and never says No matches.", async () => {
    const { ApiError } = await import("@/lib/api-client");
    tenantMock.mockRejectedValueOnce(new ApiError("PERMISSION_DENIED", "No permission for MOD-67.view", 403));
    render(<SearchSelect {...person} onSelect={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Assigned To" }));
    // Once on screen and once in the polite status line a reader hears.
    expect((await screen.findAllByText("Couldn't load the choices.")).length).toBeGreaterThan(0);
    expect(screen.getByText("You do not have the right to do this in Control: Users & Roles. Ask an administrator.")).toBeTruthy();
    expect(screen.queryAllByText("No matches.")).toHaveLength(0);
  });

  it("asks again on Retry and shows the list it gets", async () => {
    tenantMock.mockRejectedValueOnce(new Error("Network unavailable"));
    tenantMock.mockResolvedValueOnce(PEOPLE);
    render(<SearchSelect {...person} onSelect={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Assigned To" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("option", { name: "Ama Mensah" })).toBeTruthy();
    expect(screen.queryAllByText("Couldn't load the choices.")).toHaveLength(0);
  });

  it("still says No matches. when the list really is empty", async () => {
    tenantMock.mockResolvedValueOnce([]);
    render(<SearchSelect {...person} onSelect={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Assigned To" }));
    expect((await screen.findAllByText("No matches.")).length).toBeGreaterThan(0);
    expect(screen.queryAllByText("Couldn't load the choices.")).toHaveLength(0);
  });
});
