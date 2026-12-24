/**
 * Select: the native contract its call sites were written against, and what this
 * copy does by hand where the client's uses Radix (Escape and Tab in a window,
 * a press elsewhere, Back, the focus). Where the list lands on the screen needs a
 * real browser and is not tested here.
 */
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Field, Modal } from "@/components/ui";
import { choose, optionsOf } from "@/test/choose";
import { Select, type SelectProps } from "./select";
import { SEARCH_OVER } from "./select-list";

afterEach(cleanup);

function Harness({ start = "", children, ...props }: Partial<SelectProps> & { start?: string }) {
  const [v, setV] = React.useState(start);
  return (
    <Field label="Priority">
      <Select
        {...props}
        value={v}
        onChange={(e) => {
          props.onChange?.(e);
          setV(e.target.value);
        }}
      >
        {children}
      </Select>
    </Field>
  );
}

const PRIORITIES = (
  <>
    <option value="">None</option>
    <option value="LOW">Low</option>
    <option value="HIGH">High</option>
    <option value="HOLD" disabled>On hold</option>
  </>
);
const control = () => screen.getByRole("combobox", { name: "Priority" });
const list = () => screen.queryByRole("listbox");
const many = Array.from({ length: SEARCH_OVER + 1 }, (_, i) => <option key={i} value={`v${i}`}>{`Quai ${i}`}</option>);

describe("Select", () => {
  it("never renders a native select, and hands onChange a target with the value and name", () => {
    const onChange = vi.fn();
    const { container } = render(<Harness name="priority" onChange={onChange}>{PRIORITIES}</Harness>);
    expect(container.querySelector("select, option")).toBeNull();
    expect(control().textContent).toBe("None");
    choose(control(), "High");
    expect(onChange.mock.calls[0][0].target).toEqual({ value: "HIGH", name: "priority" });
    expect(control().textContent).toBe("High");
    choose(control(), "HIGH");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("reads fragments, arrays, groups, numbers and an option with no value", () => {
    render(
      <Select aria-label="All shapes" value={2}>
        {null}
        <option>Bare</option>
        <optgroup label="Numbers">
          {[1, 2].map((n) => <option key={n} value={n}>{n} of {2}</option>)}
        </optgroup>
      </Select>,
    );
    const el = screen.getByRole("combobox", { name: "All shapes" });
    expect(optionsOf(el)).toEqual(["Bare", "1 of 2", "2 of 2"]);
    fireEvent.click(el);
    expect(within(screen.getByRole("group", { name: "Numbers" })).getAllByRole("option")).toHaveLength(2);
  });

  it("shows the placeholder, not the first option, for a value that is not in the list", () => {
    render(<Select aria-label="Plan" value="gone"><option value="core">Core</option></Select>);
    expect(screen.getByRole("combobox").textContent).toBe("Select…");
  });

  it("opens from the keyboard, passes over what cannot be chosen, and gives the focus back", async () => {
    const user = userEvent.setup();
    render(<Harness start="LOW">{PRIORITIES}</Harness>);
    control().focus();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown} ");
    expect(control().textContent).toBe("High");
    expect(document.activeElement).toBe(control());
    await user.keyboard("l{Enter}");
    expect(control().textContent).toBe("Low");
  });

  it("closes alone on Escape inside a window", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Modal title="New Rule" onClose={onClose}><Harness>{PRIORITIES}</Harness></Modal>);
    await user.click(control());
    await user.keyboard("{Escape}");
    expect(list()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(control());
  });

  it("leaves by Tab without escaping the window it is in", async () => {
    const user = userEvent.setup();
    render(<Modal title="New Rule" onClose={() => {}}><input aria-label="First" /><Harness>{PRIORITIES}</Harness></Modal>);
    await user.click(control());
    await user.tab();
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("First"));
  });

  it("closes on a press elsewhere, and does not call that leaving the field early", async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<><Harness onBlur={onBlur}>{PRIORITIES}</Harness><input aria-label="Next" /></>);
    await user.click(control());
    expect(onBlur).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText("Next"));
    expect(list()).toBeNull();
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByLabelText("Next"));
  });

  it("searches a long list, without accents, and only a long one", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness>{many.slice(1)}</Harness>);
    await user.click(control());
    expect(screen.queryByRole("combobox", { name: "Search" })).toBeNull();
    unmount();
    render(<Harness>{many}<option value="depot">Dépôt Central</option></Harness>);
    await user.click(control());
    await user.keyboard("zzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    await user.clear(screen.getByRole("combobox", { name: "Search" }));
    await user.keyboard("central depot{Enter}");
    expect(control().textContent).toBe("Dépôt Central");
  });
});

describe("Select, under a finger", () => {
  const real = window.matchMedia;
  afterEach(() => {
    window.matchMedia = real;
    delete (window as { CloseWatcher?: unknown }).CloseWatcher;
  });
  const phone = () => {
    window.matchMedia = ((q: string) => ({ matches: q === "(pointer: coarse)" })) as unknown as typeof window.matchMedia;
  };

  it("does not raise the keyboard, and a tap outside only closes the list", () => {
    phone();
    const onChange = vi.fn();
    render(<Harness onChange={onChange}>{many}</Harness>);
    fireEvent.click(control());
    expect(document.activeElement).toBe(list());
    fireEvent.click(document.querySelector(".select-shield") as Element);
    expect(list()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes on the phone's Back instead of leaving the screen", () => {
    phone();
    const made: { onclose: (() => void) | null }[] = [];
    (window as { CloseWatcher?: unknown }).CloseWatcher = class {
      onclose: (() => void) | null = null;
      constructor() { made.push(this); }
      destroy() {}
    };
    render(<Harness>{PRIORITIES}</Harness>);
    fireEvent.click(control());
    act(() => made[0].onclose?.());
    expect(list()).toBeNull();
  });
});
