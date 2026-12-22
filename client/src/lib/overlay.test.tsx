/**
 * Dismissing a notice must not close the window under it (22/12/2026): closing
 * "New version available" while adding an employee closed the form and lost
 * everything typed. Both cases press for real, through Radix's own listeners.
 */
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Dialog } from "@/components/ui/dialog";

async function press(el: Element) {
  // Radix starts listening for outside presses one tick after it opens.
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  fireEvent.pointerDown(el, { button: 0 });
  fireEvent.click(el);
}

function Screen({ onClose }: { onClose: () => void }) {
  return (
    <>
      <div data-transient="">
        <button type="button">Dismiss</button>
      </div>
      <button type="button">Elsewhere</button>
      <Dialog open onClose={onClose} title="New Employee">
        <input aria-label="Full name" />
      </Dialog>
    </>
  );
}

describe("an open window", () => {
  it("stays open when a notice above it is dismissed", async () => {
    const onClose = vi.fn();
    render(<Screen onClose={onClose} />);
    await press(screen.getByText("Dismiss"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("still closes on a press outside it", async () => {
    const onClose = vi.fn();
    render(<Screen onClose={onClose} />);
    await press(screen.getByText("Elsewhere"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
