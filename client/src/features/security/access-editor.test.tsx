/**
 * The access editor (4 Dec 2026; SmartLS tracker I-01): one family is one
 * choice, several modules are one choice, and Give All is one confirm. The
 * clicks this saves are the point of the screen, so they are what is pinned.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { renderScreen } from "@/test/screen-harness";
import { AccessEditor } from "./access-editor";
import type { AccessRow } from "@/lib/access-api";

const ROWS: AccessRow[] = [
  { module_key: "MOD-51", group_key: "transact", name: "Final Invoice", level: "work" },
  { module_key: "MOD-55", group_key: "transact", name: "Journal Entries", level: "work" },
  { module_key: "MOD-29", group_key: "fulfill", name: "Dossier", level: "view" },
  {
    module_key: "MOD-30",
    group_key: "fulfill",
    name: "Transit Order",
    level: "custom",
    flags: { can_read: true, can_delete: true },
  },
];

function setup(rows = ROWS) {
  const onSet = vi.fn(async () => undefined);
  renderScreen(<AccessEditor rows={rows} subject="Finance" onSet={onSet} />);
  return onSet;
}

describe("the families view", () => {
  it("reads a family as its one level, or Mixed when its modules disagree", () => {
    setup();
    expect(screen.getByRole("combobox", { name: /Transact/ })).toHaveAttribute("value", "work");
    // Fulfil holds a View and a Custom module.
    const fulfil = screen.getByRole("combobox", { name: /Fulfil/ });
    expect(fulfil).toHaveAttribute("value", "");
    expect(fulfil).toHaveTextContent("Mixed");
  });

  it("gives a whole family in one choice", async () => {
    const onSet = setup();
    choose(screen.getByRole("combobox", { name: /Transact/ }), "approve");
    expect(onSet).toHaveBeenCalledWith({ family: "transact" }, "approve");
  });
});

describe("the modules view", () => {
  it("sets one level on several modules from different families", async () => {
    const onSet = setup();
    await userEvent.click(screen.getByRole("radio", { name: "Modules" }));
    // The rows read the menu's own names (packages/shared/data/modules.js),
    // not the catalogue's internal ones.
    await userEvent.click(screen.getByRole("checkbox", { name: "Billing: Invoices" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Operations: Files" }));
    choose(
      screen.getByRole("combobox", { name: "Level for the selected modules" }),
      "full",
    );
    await userEvent.click(screen.getByRole("button", { name: "Set Selected" }));
    expect(onSet).toHaveBeenCalledWith({ modules: ["MOD-51", "MOD-29"] }, "full");
  });

  it("offers Pay on payment requests, and drops it when another module is ticked beside them", async () => {
    const onSet = setup([
      ...ROWS,
      { module_key: "MOD-49", group_key: "transact", name: "Cash Request", level: "work" },
    ]);
    await userEvent.click(screen.getByRole("radio", { name: "Modules" }));
    const level = () => screen.getByRole("combobox", { name: "Level for the selected modules" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Payments: Payment Requests and Cash Advances" }));
    choose(level(), "pay");
    expect(level()).toHaveAttribute("value", "pay");
    await userEvent.click(screen.getByRole("checkbox", { name: "Billing: Invoices" }));
    expect(level()).toHaveAttribute("value", "work");
    await userEvent.click(screen.getByRole("checkbox", { name: "Billing: Invoices" }));
    await userEvent.click(screen.getByRole("button", { name: "Set Selected" }));
    expect(onSet).toHaveBeenCalledWith({ modules: ["MOD-49"] }, "pay");
  });

  it("names a Custom module's ticks behind its ⓘ", async () => {
    setup();
    await userEvent.click(screen.getByRole("radio", { name: "Modules" }));
    expect(screen.getByRole("button", { name: "Custom: Operations: Transit Orders" })).toBeInTheDocument();
  });

  it("explains every row behind an ⓘ beside it, never inside its label (owner, 08/12/2026)", async () => {
    setup();
    await userEvent.click(screen.getByRole("radio", { name: "Modules" }));
    const about = screen.getByRole("button", { name: "About Billing: Invoices" });
    // A sibling of the checkbox's label, so the label still reads as the name alone.
    expect(about.closest("label")).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Billing: Invoices" })).toBeInTheDocument();
  });
});

describe("Give All and Withdraw All", () => {
  it("ask first, then write everything", async () => {
    const onSet = setup();
    await userEvent.click(screen.getByRole("button", { name: "Give All" }));
    expect(onSet).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Give All" }));
    expect(onSet).toHaveBeenCalledWith({ all: true }, "full");
  });

  it("are not offered read-only", () => {
    renderScreen(<AccessEditor rows={ROWS} subject="CEO" readOnly onSet={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Give All" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});

describe("Search modules (10/12/2026)", () => {
  it("jumps to Modules and narrows the list, forgiving a typo", async () => {
    setup();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search modules" }), "invoces");
    expect(screen.getByRole("radio", { name: "Modules" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Billing: Invoices" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Operations: Files" })).not.toBeInTheDocument();
  });

  it("ticks only the matches when a family is ticked during a search", async () => {
    const onSet = setup();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search modules" }), "invoices");
    const family = screen.getByRole("checkbox", { name: "Transact" });
    await userEvent.click(family);
    const visible = screen
      .getAllByRole("checkbox")
      .filter((c) => c !== family)
      .map((c) => c.getAttribute("aria-checked") ?? String((c as HTMLInputElement).checked));
    expect(visible.every((v) => v === "true")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Set Selected" }));
    const [[target]] = onSet.mock.calls as unknown as [[{ modules: string[] }]];
    expect(target.modules).toContain("MOD-51");
    expect(target.modules).not.toContain("MOD-29");
  });

  it("says so when nothing matches, and clears in one click", async () => {
    setup();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search modules" }), "zzzzqqq");
    expect(screen.getByText("No module matches this search.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear Search" }));
    expect(screen.getByRole("checkbox", { name: "Operations: Files" })).toBeInTheDocument();
  });
});
