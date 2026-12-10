import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Modal } from "@/components/ui";

/**
 * A console window moves focus to its first field once, when it opens. Callers
 * pass a new inline onClose on every render, and typing re-renders them, so a
 * focus effect that depended on onClose pulled the cursor back to the first box
 * on every keystroke.
 */
function TwoFields({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  return (
    <Modal title="Two fields" onClose={() => onClose()}>
      <label>First<input value={a} onChange={(e) => setA(e.target.value)} /></label>
      <label>Second<input value={b} onChange={(e) => setB(e.target.value)} /></label>
    </Modal>
  );
}

afterEach(cleanup);

describe("Modal focus", () => {
  it("focuses the first field when it opens, then leaves focus where the person put it", async () => {
    const user = userEvent.setup();
    render(<TwoFields onClose={() => undefined} />);
    const first = screen.getByLabelText("First") as HTMLInputElement;
    const second = screen.getByLabelText("Second") as HTMLInputElement;
    expect(document.activeElement).toBe(first);

    await user.type(first, "abc");
    await user.click(second);
    await user.type(second, "hunter2");

    expect(document.activeElement).toBe(second);
    expect(first.value).toBe("abc");
    expect(second.value).toBe("hunter2");
  });

  it("still closes on Escape with the latest onClose", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<TwoFields onClose={onClose} />);
    await user.type(screen.getByLabelText("First"), "x");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
