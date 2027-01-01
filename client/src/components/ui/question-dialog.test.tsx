/**
 * The question and its road (owner, 01/01/2027): which button is the main one,
 * where the cursor starts, and that pointing at an answer plays it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import i18n, { tr } from "@/lib/i18n";
import { ConfirmDialog } from "./dialog";

afterEach(() => void act(() => void i18n.changeLanguage("en")));

const road = () => document.querySelector<HTMLElement>("[data-road]")!;
const button = (name: string) => screen.getByRole("button", { name });

function Ask(props: Partial<React.ComponentProps<typeof ConfirmDialog>>) {
  return <ConfirmDialog open onClose={vi.fn()} onConfirm={vi.fn()} title="Delete this rule?" body="It stops applying." confirmLabel={tr("Delete Rule")} {...props} />;
}

describe("a question", () => {
  it("opens on the way out, with the road at rest", () => {
    render(<Ask destructive />);
    expect(button("Cancel")).toHaveFocus();
    expect(road()).toHaveAttribute("data-lean", "rest");
  });

  it("plays the answer pointed at, by mouse and by keyboard", async () => {
    const user = userEvent.setup();
    render(<Ask destructive />);
    await user.hover(button("Delete Rule"));
    expect(road()).toHaveAttribute("data-lean", "go");
    await user.hover(button("Cancel"));
    expect(road()).toHaveAttribute("data-lean", "stay");
    await user.hover(screen.getByText("It stops applying."));
    expect(road()).toHaveAttribute("data-lean", "rest");
    await user.tab();
    expect(button("Delete Rule")).toHaveFocus();
    expect(road()).toHaveAttribute("data-lean", "go");
  });

  it("answers at once: nothing waits for the truck", async () => {
    const onConfirm = vi.fn();
    render(<Ask destructive onConfirm={onConfirm} />);
    await userEvent.click(button("Delete Rule"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("starts before what it asks to fill in, not past it", async () => {
    render(<Ask body={<input aria-label="Reason" />} />);
    expect(screen.getByRole("dialog")).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByLabelText("Reason")).toHaveFocus();
  });

  it("makes Keep Editing the main button when work is not saved", () => {
    render(<Ask destructive from="New Client" confirmLabel={tr("Close Without Saving")} cancelLabel={tr("Keep Editing")} />);
    expect(button("Keep Editing")).toHaveClass("btn-primary");
    expect(button("Close Without Saving")).not.toHaveClass("btn-primary");
    expect(road()).toHaveTextContent("New Client");
  });

  it("follows the language switch, the words in the picture included", async () => {
    const { rerender } = render(<Ask destructive confirmLabel={tr("Close Without Saving")} />);
    expect(road()).toHaveTextContent("Not Saved");
    await act(async () => void (await i18n.changeLanguage("fr")));
    rerender(<Ask destructive confirmLabel={tr("Close Without Saving")} />);
    expect(road()).toHaveTextContent("Non enregistré");
    expect(road()).not.toHaveTextContent("Not Saved");
  });

  it("is accessible, and the picture is not read out", async () => {
    render(<Ask destructive />);
    expect(road()).toHaveAttribute("aria-hidden", "true");
    expect(await axe(screen.getByRole("dialog"))).toHaveNoViolations();
  });
});
