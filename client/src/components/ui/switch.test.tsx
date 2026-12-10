/**
 * Switch: the one on/off control.
 *
 * The defect that created it was geometric (a knob drawn outside its track), so
 * the structural test below is the one that matters most: the knob must be a
 * CHILD of the track. The rest pin what a button-with-a-role has to keep
 * getting right: the keyboard, the disabled and busy states, and the name.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { Switch } from "./switch";
import { Toggle } from "@/components/settings/controls";

function Harness({ initial = false, onSpy }: { initial?: boolean; onSpy?: (v: boolean) => void }) {
  const [on, setOn] = React.useState(initial);
  return (
    <Switch
      label="Email alerts"
      checked={on}
      onChange={(v) => {
        onSpy?.(v);
        setOn(v);
      }}
    />
  );
}

describe("Switch", () => {
  it("is a switch with its state in aria-checked", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const sw = screen.getByRole("switch", { name: "Email alerts" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    await user.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "true");
  });

  it("toggles on Space and on Enter, and passes the next value", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Harness onSpy={spy} />);
    const sw = screen.getByRole("switch");
    await user.tab();
    expect(sw).toHaveFocus();
    await user.keyboard(" ");
    expect(spy).toHaveBeenLastCalledWith(true);
    await user.keyboard("{Enter}");
    expect(spy).toHaveBeenLastCalledWith(false);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("draws the knob INSIDE the track", () => {
    render(<Harness initial />);
    const sw = screen.getByRole("switch");
    const knob = sw.querySelector("[data-switch-knob]");
    expect(knob).not.toBeNull();
    expect(knob?.parentElement).toBe(sw);
    // On and off place the knob with a translate inside the same track.
    expect(knob?.className).toContain("translate-x-6");
  });

  it("moves the knob and keeps it a child when switched off", async () => {
    const user = userEvent.setup();
    render(<Harness initial />);
    const sw = screen.getByRole("switch");
    await user.click(sw);
    const knob = sw.querySelector("[data-switch-knob]");
    expect(knob?.parentElement).toBe(sw);
    expect(knob?.className).toContain("translate-x-1");
    expect(knob?.className).not.toContain("translate-x-6");
  });

  it("does not fire when disabled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} disabled label="Locked" />);
    const sw = screen.getByRole("switch", { name: "Locked" });
    expect(sw).toBeDisabled();
    await user.click(sw);
    sw.focus();
    await user.keyboard(" ");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not fire while busy, and says so", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked busy onChange={onChange} label="Saving" />);
    const sw = screen.getByRole("switch", { name: "Saving" });
    expect(sw).toHaveAttribute("aria-busy", "true");
    expect(sw).toBeDisabled();
    await user.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is not aria-busy when idle", () => {
    render(<Switch checked={false} onChange={() => {}} label="Idle" />);
    expect(screen.getByRole("switch")).not.toHaveAttribute("aria-busy");
  });

  it("takes its name from aria-labelledby and its description from aria-describedby", () => {
    render(
      <div>
        <span id="n">Weekly digest</span>
        <span id="d">Sent on Monday</span>
        <Switch
          checked={false}
          onChange={() => {}}
          aria-labelledby="n"
          aria-describedby="d"
        />
      </div>,
    );
    const sw = screen.getByRole("switch", { name: "Weekly digest" });
    expect(sw).toHaveAccessibleDescription("Sent on Monday");
  });

  it("has no axe violations", async () => {
    const { container } = render(<Harness />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("Toggle (the labelled settings row)", () => {
  function Row({ onSpy }: { onSpy: (v: boolean) => void }) {
    const [on, setOn] = React.useState(false);
    return (
      <Toggle
        label="Show tracking"
        hint="Visitors see a status page."
        checked={on}
        onChange={(v) => {
          onSpy(v);
          setOn(v);
        }}
      />
    );
  }

  it("is named by the label text alone, with the hint as its description", () => {
    render(<Row onSpy={() => {}} />);
    const sw = screen.getByRole("switch", { name: "Show tracking" });
    expect(sw).toHaveAccessibleDescription("Visitors see a status page.");
  });

  it("toggles exactly once when the label text is clicked", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Row onSpy={spy} />);
    await user.click(screen.getByText("Show tracking"));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(true);
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  });

  it("toggles exactly once when the switch itself is clicked", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Row onSpy={spy} />);
    await user.click(screen.getByRole("switch"));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
