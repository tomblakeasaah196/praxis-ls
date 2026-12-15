/**
 * PageActionsMenu: the `⋮` in a list page's header.
 *
 * It exists so a phone header is the main button, the gear and one menu rather
 * than four controls in a row. What has to hold: it draws nothing when the
 * reader has nothing to put in it, a waiting count is visible without opening
 * it, and every item runs its own action.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PageActionsMenu } from "@/components/page-actions-menu";

describe("PageActionsMenu", () => {
  it("draws nothing when every item is withheld", () => {
    const { container } = render(
      <PageActionsMenu items={[false, null, undefined]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("opens to the items it was given, in order, and runs the one chosen", async () => {
    const user = userEvent.setup();
    const importIt = vi.fn();
    const review = vi.fn();
    render(
      <PageActionsMenu
        items={[
          { key: "review", label: "To review", onSelect: review },
          false,
          { key: "import", label: "Import", onSelect: importIt },
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "More Actions" }));
    const names = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(names).toEqual(["To review", "Import"]);

    await user.click(screen.getByRole("menuitem", { name: "Import" }));
    expect(importIt).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
  });

  it("shows a waiting count on the trigger and in the item, and says it in words", async () => {
    const user = userEvent.setup();
    render(
      <PageActionsMenu
        items={[{ key: "review", label: "To review", count: 3, onSelect: () => {} }]}
      />,
    );

    // The name carries the number, so a screen reader hears what the badge shows.
    const trigger = screen.getByRole("button", { name: "More Actions, 3 waiting" });
    expect(trigger).toHaveTextContent("3");

    await user.click(trigger);
    expect(screen.getByRole("menuitem", { name: /to review/i })).toHaveTextContent("3");
  });

  it("draws no badge for a queue with nothing in it", () => {
    render(
      <PageActionsMenu
        items={[{ key: "review", label: "To review", count: 0, onSelect: () => {} }]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "More Actions" });
    expect(trigger).not.toHaveTextContent(/\d/);
  });

  it("adds the counts of every item and stops at 99+", () => {
    render(
      <PageActionsMenu
        items={[
          { key: "a", label: "A", count: 70, onSelect: () => {} },
          { key: "b", label: "B", count: 60, onSelect: () => {} },
        ]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "More Actions, 130 waiting" }),
    ).toHaveTextContent("99+");
  });
});
