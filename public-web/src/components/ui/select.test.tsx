/**
 * Select: what a visitor's form was written against, what this copy does by hand
 * where the client's uses Radix (Escape, a press elsewhere, Back, the focus), and
 * a page a browser has translated. Where the list lands on the screen needs a
 * real browser and is not tested here.
 */
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { en } from "@/lib/i18n-dict";
import "@/lib/i18n";
import { choose, optionsOf } from "@/test/choose";
import { describeTranslated, translatePage } from "@/test/page-translator";
import type { SelectProps } from "./select";
import { SEARCH_OVER } from "./select-list";
import { Select } from "./select-field";

const words = en.common.select;
const DURATIONS = [
  { value: "", label: "Choose a duration" },
  { value: "WEEK", label: "A week" },
  { value: "MONTH", label: "A month" },
  { value: "YEAR", label: "A year", disabled: true },
];
const many = [...Array.from({ length: SEARCH_OVER }, (_, i) => ({ value: `v${i}`, label: `Quai ${i}` })), { value: "depot", label: "Dépôt Central" }];

function Harness({ start = "", options = DURATIONS, error, ...props }: Partial<SelectProps> & { start?: string; error?: string }) {
  const [v, setV] = React.useState(start);
  return (
    <Select
      {...props}
      label="Duration"
      required
      error={error}
      options={options}
      value={v}
      onChange={(e) => {
        props.onChange?.(e);
        setV(e.target.value);
      }}
    />
  );
}
const control = () => screen.getByRole("combobox", { name: /^Duration/ });
const list = () => screen.queryByRole("listbox");

describe("Select", () => {
  it("is named by its label, marked by its error, and never a native select", async () => {
    const { container } = render(<Harness error="Say how long." />);
    expect(container.querySelector("select, option")).toBeNull();
    expect(control()).toBeInvalid();
    expect(control()).toHaveAccessibleDescription("Say how long.");
    fireEvent.click(control());
    expect(await screen.findByRole("listbox", { name: "Duration" })).toBeInTheDocument();
  });

  it("hands onChange a target with the value, and shows the choice", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(await optionsOf(control())).toEqual(DURATIONS.map((d) => d.label));
    await choose(control(), "MONTH");
    expect(onChange.mock.calls[0][0].target.value).toBe("MONTH");
    expect(control()).toHaveTextContent("A month");
  });

  it("works from the keyboard and gives the focus back", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    control().focus();
    await user.keyboard("{ArrowDown}");
    await screen.findByRole("listbox");
    await user.keyboard("{End}{Enter}");
    expect(control()).toHaveTextContent("A month");
    expect(control()).toHaveFocus();
    await user.keyboard("{ArrowDown}{Escape}");
    expect(list()).toBeNull();
    expect(control()).toHaveFocus();
  });

  it("closes on a press elsewhere, and lets that press through", async () => {
    const user = userEvent.setup();
    const pressed = vi.fn();
    render(<><Harness /><button onClick={pressed}>Next</button></>);
    await user.click(control());
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(list()).toBeNull();
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("searches a long list, without accents", async () => {
    const user = userEvent.setup();
    render(<Harness options={many} />);
    await user.click(control());
    await user.keyboard("zzz");
    expect(screen.getAllByText(words.none).length).toBeGreaterThan(0);
    await user.clear(screen.getByRole("combobox", { name: words.search }));
    await user.keyboard("central depot{Enter}");
    expect(control()).toHaveTextContent("Dépôt Central");
  });
});

describeTranslated("Select on a translated page", () => {
  it("opens, searches, chooses and chooses again", async () => {
    render(<Harness options={many} />);
    translatePage();
    fireEvent.click(control());
    await screen.findByRole("listbox");
    translatePage();
    const box = () => screen.getByRole("combobox", { name: words.search });
    fireEvent.change(box(), { target: { value: "zzz" } });
    translatePage();
    fireEvent.change(box(), { target: { value: "quai 3" } });
    translatePage();
    fireEvent.click(screen.getByRole("option"));
    expect(control()).toHaveTextContent("Quai 3");
    translatePage();
    await choose(control(), "depot");
    expect(control()).toHaveTextContent("Dépôt Central");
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

  it("does not raise the keyboard, and a tap outside only closes the list", async () => {
    phone();
    render(<Harness options={many} />);
    fireEvent.click(control());
    expect(await screen.findByRole("listbox")).toHaveFocus();
    fireEvent.click(document.querySelector(".select-shield") as Element);
    expect(list()).toBeNull();
  });

  it("closes on the phone's Back instead of leaving the page", async () => {
    phone();
    const made: { onclose: (() => void) | null }[] = [];
    (window as { CloseWatcher?: unknown }).CloseWatcher = class {
      onclose: (() => void) | null = null;
      constructor() { made.push(this); }
      destroy() {}
    };
    render(<Harness />);
    fireEvent.click(control());
    await screen.findByRole("listbox");
    act(() => made[0].onclose?.());
    expect(list()).toBeNull();
  });
});
