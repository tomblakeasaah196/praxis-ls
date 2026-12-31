/**
 * The employee picker's list stays open when the field it belongs to is
 * pressed. It used to close: the input is the popover's anchor, not its
 * trigger, so Radix read a press on it as a press outside the list. The field
 * kept focus, nothing reopened it, and the list came back only once the user
 * typed. Every picker in Tasks, Calendar and HR shared the bug.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { EmployeePicker } from "./employee-picker";
import { Dialog } from "@/components/ui/dialog";

vi.mock("@/lib/api-client", async () => apiClientMock());

const ROSTER = [
  { employee_id: "e1", full_name: "Awa Nde", staff_no: "A-01", job_title: "Accountant" },
  { employee_id: "e2", full_name: "Paul Eko", job_title: "Driver" },
];

function setup(onPick = vi.fn()) {
  const user = userEvent.setup();
  renderScreen(
    <div>
      <button type="button">Elsewhere</button>
      <EmployeePicker onPick={onPick} label="Employee" />
    </div>,
    { routes: { "/employees": ROSTER } },
  );
  return { user, onPick, field: screen.getByRole("combobox") };
}

describe("EmployeePicker", () => {
  it("opens on the first press and lists the roster", async () => {
    const { user, field } = setup();
    await user.click(field);
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    expect(field).toHaveAttribute("aria-expanded", "true");
  });

  it("gives the name its own line, with the staff number under it", async () => {
    const { user, field } = setup();
    await user.click(field);
    expect(await screen.findByText("Awa Nde")).toBeInTheDocument();
    expect(screen.getByText("A-01 · Accountant")).toBeInTheDocument();
  });

  it("stays open when the field is pressed again", async () => {
    const { user, field } = setup();
    await user.click(field);
    await screen.findAllByRole("option");
    await user.click(field);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-expanded", "true");
  });

  it("opens again on a press after Escape, without typing", async () => {
    const { user, field } = setup();
    await user.click(field);
    await screen.findAllByRole("option");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(field).toHaveFocus();
    await user.click(field);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
  });

  it("still closes on a press outside, and picks a person", async () => {
    const { user, field, onPick } = setup();
    await user.click(field);
    await screen.findAllByRole("option");
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());

    await user.click(field);
    await user.click(await screen.findByRole("option", { name: /Paul Eko/ }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ employee_id: "e2" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  });
});

/*
 * Inside a modal Dialog the panel is portaled outside the dialog's content,
 * where the dialog's scroll lock cancels the wheel. The list replays a
 * cancelled wheel itself (owner report, 08/12/2026: the file picker's list
 * could not be scrolled with the mouse in a dialog; this picker shares the
 * layout).
 */
describe("EmployeePicker in a Dialog", () => {
  it("still scrolls its list with the wheel", async () => {
    const user = userEvent.setup();
    renderScreen(
      <Dialog open onClose={() => {}} title="New Task">
        <EmployeePicker onPick={vi.fn()} label="Employee" />
      </Dialog>,
      { routes: { "/employees": ROSTER } },
    );
    await user.click(screen.getByRole("combobox"));
    const options = await screen.findAllByRole("option");
    const list = screen.getByRole("listbox");
    expect(screen.getByRole("dialog", { name: "New Task" }).contains(list)).toBe(false);
    let top = 0;
    // The box around the list scrolls: it holds Load More as well.
    Object.defineProperty(list.parentElement, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    const wheel = new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
    options[1].dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    await waitFor(() => expect(top).toBe(40));
  });
});
