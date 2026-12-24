/**
 * Select: what it has to do that the native control it replaced did for free,
 * and the few things the native one got wrong.
 *
 * The keyboard walkthrough on the `options` API is in radix-primitives.test.tsx.
 * Layout (where the dropdown lands, how tall its rows are) needs a real browser:
 * e2e/select.spec.ts.
 */
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

import { choose, optionsOf } from "@/test/choose";
import { Dialog } from "./dialog";
import { Field } from "./modal";
import { isEditing } from "@/lib/is-editing";
import { SEARCH_OVER, Select, type SelectProps } from "./select";

function Harness({ start = "", children, ...props }: Partial<SelectProps> & { start?: string }) {
  const [v, setV] = React.useState(start);
  return (
    <Field label="Priority" required>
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
    <option value="HOLD" disabled>
      On hold
    </option>
  </>
);
const control = () => screen.getByRole("combobox", { name: /^Priority/ });
const many = Array.from({ length: SEARCH_OVER + 1 }, (_, i) => <option key={i} value={`v${i}`}>{`Quai ${i}`}</option>);

describe("Select: the native contract its 400 call sites were written against", () => {
  it("never renders a native select", () => {
    const { container } = render(<Harness>{PRIORITIES}</Harness>);
    expect(container.querySelector("select, option")).toBeNull();
  });

  it("shows the chosen option's words and hands onChange a target with the value and name", () => {
    const onChange = vi.fn();
    render(<Harness name="priority" onChange={onChange}>{PRIORITIES}</Harness>);
    expect(control()).toHaveTextContent("None");
    choose(control(), "High");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].target).toEqual({ value: "HIGH", name: "priority" });
    expect(control()).toHaveTextContent("High");
  });

  it("says nothing when the option already chosen is pressed again", () => {
    const onChange = vi.fn();
    render(<Harness start="LOW" onChange={onChange}>{PRIORITIES}</Harness>);
    choose(control(), "LOW");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reads fragments, arrays, conditionals, groups, numbers and an option with no value", () => {
    render(
      <Select aria-label="All shapes" value={2} onValueChange={() => {}}>
        {null}
        {false}
        <option>Bare</option>
        <optgroup label="Numbers">
          {[1, 2].map((n) => (
            <option key={n} value={n}>
              {n} of {2}
            </option>
          ))}
        </optgroup>
      </Select>,
    );
    const el = screen.getByRole("combobox", { name: "All shapes" });
    expect(el).toHaveTextContent("2 of 2");
    expect(optionsOf(el)).toEqual(["Bare", "1 of 2", "2 of 2"]);
    fireEvent.click(el);
    expect(within(screen.getByRole("group", { name: "Numbers" })).getAllByRole("option")).toHaveLength(2);
  });

  it("refuses a component among its options, whose choices would silently be missing", () => {
    const Extra = () => <option value="x">X</option>;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Select aria-label="Bad" value=""><Extra /></Select>)).toThrow(/reads <option>/);
    quiet.mockRestore();
  });

  it("does not choose a disabled option, by mouse or by key", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness start="HIGH" onChange={onChange}>{PRIORITIES}</Harness>);
    await user.click(control());
    fireEvent.click(screen.getByRole("option", { name: "On hold" }));
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard("{End}{Enter}");
    expect(control()).toHaveTextContent("High");
  });

  it("names the list after the group when its field holds more than one thing", () => {
    render(
      <Field label="Tax code">
        <Select value="">{PRIORITIES}</Select>
        <p>The list is partial.</p>
      </Field>,
    );
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("listbox", { name: "Tax code" })).toBeInTheDocument();
  });

  it("does not open when disabled", () => {
    render(<Harness disabled>{PRIORITIES}</Harness>);
    fireEvent.click(control());
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("Select: a value that is not in the list", () => {
  it("falls back to the list's own blank choice", () => {
    render(<Select aria-label="Type" value="RETIRED">{PRIORITIES}</Select>);
    expect(screen.getByRole("combobox")).toHaveTextContent("None");
  });

  it("shows the placeholder, not the first option, and lets that first option be picked", () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Type" value="" onChange={onChange}>
        <option value="LOW">Low</option>
        <option value="HIGH">High</option>
      </Select>,
    );
    expect(screen.getByRole("combobox")).toHaveTextContent("Select…");
    choose(screen.getByRole("combobox"), "LOW");
    expect(onChange.mock.calls[0][0].target.value).toBe("LOW");
  });
});

describe("Select: keyboard", () => {
  it("opens on an arrow, moves over what cannot be chosen, and takes Space", async () => {
    const user = userEvent.setup();
    render(<Harness start="LOW">{PRIORITIES}</Harness>);
    control().focus();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown} ");
    expect(control()).toHaveTextContent("High");
    await waitFor(() => expect(control()).toHaveFocus());
  });

  it("opens on the letter typed, at the option that starts with it", async () => {
    const user = userEvent.setup();
    render(<Harness>{PRIORITIES}</Harness>);
    control().focus();
    await user.keyboard("h{Enter}");
    expect(control()).toHaveTextContent("High");
  });

  it("keeps its keys to itself: a screen's shortcuts and row handlers do not hear them", async () => {
    const user = userEvent.setup();
    const shortcut = vi.fn();
    const row = vi.fn();
    document.addEventListener("keydown", shortcut);
    render(
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
      <div onClick={row} onKeyDown={row}>
        <Harness>{PRIORITIES}</Harness>
      </div>,
    );
    control().focus();
    await user.keyboard("h{ArrowUp}{Enter}");
    fireEvent.keyDown(control(), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Low" }));
    document.removeEventListener("keydown", shortcut);
    expect(shortcut).not.toHaveBeenCalled();
    expect(row).not.toHaveBeenCalled();
  });

  it("counts as a field being filled in, so a one-key shortcut such as ? leaves it alone", async () => {
    const user = userEvent.setup();
    render(<Harness>{PRIORITIES}</Harness>);
    control().focus();
    await user.keyboard("?");
    expect(isEditing(control())).toBe(true);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("closes alone on Escape inside a dialog", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="New task">
        <Harness>{PRIORITIES}</Harness>
      </Dialog>,
    );
    await user.click(control());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "New task" })).toBeInTheDocument();
  });
});

describe("Select: leaving the field", () => {
  it("does not report a blur while its own list is open, and does once the reader moves on", async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(<Harness onBlur={onBlur}>{PRIORITIES}</Harness>);
    await user.click(control());
    expect(onBlur).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(control()).toHaveFocus());
    await user.tab();
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it("leaves the focus where the screen put it on choosing", async () => {
    const next = React.createRef<HTMLInputElement>();
    render(
      <>
        <Harness onChange={() => next.current?.focus()}>{PRIORITIES}</Harness>
        <input ref={next} aria-label="Next" />
      </>,
    );
    choose(control(), "Low");
    await new Promise((r) => setTimeout(r, 20));
    expect(next.current).toHaveFocus();
  });
});

describe("Select: a long list", () => {
  it("has no search box up to the limit, and one above it", () => {
    const { rerender } = render(<Select aria-label="Berth" value="">{many.slice(1)}</Select>);
    fireEvent.click(screen.getByRole("combobox", { name: "Berth" }));
    expect(screen.queryByRole("combobox", { name: "Search" })).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "Berth" }));
    rerender(<Select aria-label="Berth" value="">{many}</Select>);
    fireEvent.click(screen.getByRole("combobox", { name: "Berth" }));
    expect(screen.getByRole("combobox", { name: "Search" })).toHaveFocus();
  });

  it("finds without accents, in any order of words, and Enter takes the first match", async () => {
    const user = userEvent.setup();
    render(
      <Harness>
        {many}
        <option value="depot">Dépôt Central</option>
      </Harness>,
    );
    await user.click(control());
    await user.keyboard("central depot");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("1 result.");
    await user.keyboard("{Enter}");
    expect(control()).toHaveTextContent("Dépôt Central");
  });

  it("says so when nothing matches", async () => {
    const user = userEvent.setup();
    render(<Harness>{many}</Harness>);
    await user.click(control());
    await user.keyboard("zzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getAllByText("No matches.").length).toBeGreaterThan(0);
  });
});

describe("Select: on a phone", () => {
  const real = window.matchMedia;
  afterEach(() => {
    window.matchMedia = real;
    delete (window as { CloseWatcher?: unknown }).CloseWatcher;
  });
  const phone = () => {
    window.matchMedia = ((query: string) => ({ matches: query === "(pointer: coarse)", media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  };

  it("opens the same dropdown, named by the field without its asterisk, and closes on choosing", async () => {
    phone();
    render(<Harness>{PRIORITIES}</Harness>);
    fireEvent.click(control());
    const list = screen.getByRole("listbox", { name: "Priority" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(list).getByRole("option", { name: "Low" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(control()).toHaveTextContent("Low");
    await waitFor(() => expect(control()).toHaveFocus());
  });

  it("does not raise the keyboard: the list has the focus, not the search box", () => {
    phone();
    render(<Harness>{many}</Harness>);
    fireEvent.click(control());
    expect(screen.getByRole("listbox")).toHaveFocus();
  });

  it("closes on the phone's Back instead of leaving the screen", async () => {
    phone();
    let watcher: { onclose: (() => void) | null } | undefined;
    const destroy = vi.fn();
    (window as { CloseWatcher?: unknown }).CloseWatcher = class {
      onclose: (() => void) | null = null;
      destroy = destroy;
      constructor() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        watcher = this;
      }
    };
    render(<Harness>{PRIORITIES}</Harness>);
    fireEvent.click(control());
    React.act(() => watcher?.onclose?.());
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(destroy).toHaveBeenCalled();
  });

  it("has no axe violations open, under a mouse or a finger", async () => {
    render(<Harness>{many}</Harness>);
    fireEvent.click(control());
    expect(await axe(document.body, { rules: { region: { enabled: false } } })).toHaveNoViolations();
    fireEvent.click(control());
    phone();
    fireEvent.click(control());
    expect(await axe(document.body, { rules: { region: { enabled: false } } })).toHaveNoViolations();
  });
});
