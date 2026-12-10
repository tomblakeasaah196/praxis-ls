import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Switch } from "./switch";

/**
 * The console's copy of the shared switch. The geometry lives in styles.css, so
 * what is pinned here is the structure and the behaviour: a named switch whose
 * knob is a child of the track, that fires with the NEXT value from the
 * keyboard, and that does nothing while disabled or busy.
 */
describe("Switch (console copy)", () => {
  // This app runs vitest without globals, so Testing Library cannot unmount
  // between tests by itself; a leftover switch would be found by the next one.
  afterEach(cleanup);

  it("is a named switch with the knob inside the track", () => {
    render(<Switch checked label="Alerts" onChange={() => {}} />);
    const sw = screen.getByRole("switch", { name: "Alerts" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.querySelector("[data-switch-knob]")?.parentElement).toBe(sw);
  });

  it("toggles on Space and Enter with the next value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch checked={false} label="Alerts" onChange={onChange} />);
    await user.tab();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(true);
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("does not fire when disabled or busy", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<Switch checked={false} label="Alerts" disabled onChange={onChange} />);
    await user.click(screen.getByRole("switch"));
    rerender(<Switch checked={false} label="Alerts" busy onChange={onChange} />);
    expect(screen.getByRole("switch").getAttribute("aria-busy")).toBe("true");
    await user.click(screen.getByRole("switch"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
