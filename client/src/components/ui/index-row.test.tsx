/**
 * The open-record bond: `<IndexRow>` and `<SplitPane activeKind>`.
 *
 * WHY THESE ASSERTIONS. The defect this pair fixes was not a crash and no test
 * could have caught it by exercising behaviour — every one of the sixteen 360
 * screens "worked", clicked, fetched and rendered. What was broken was whether
 * a person could SEE which record was open, and the failing state was
 * `bg-primary/10`: a class that compiles to NO CSS at all, because `primary` is
 * an opaque `var(--primary)` with no `<alpha-value>` slot for the `/10` to go
 * in. The markup looked correct and the row had no ground.
 *
 * So the assertions are about the two things that can actually be regressed
 * back: the accessibility state (`aria-current`, which was absent on all
 * thirteen and is what a screen reader has instead of a colour), and the
 * presence of a REAL ground with the name in the accent's ink. A test that only
 * checked "renders children" would have passed against the broken version.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { IndexRow } from "@/components/ui/index-row";
import { SplitPane } from "@/components/ui/split-pane";

describe("IndexRow", () => {
  it("MARKS THE OPEN ROW IN THE ACCESSIBILITY TREE — absent before this", async () => {
    render(
      <>
        <IndexRow selected onClick={vi.fn()}>
          Project &amp; Break-bulk
        </IndexRow>
        <IndexRow selected={false} onClick={vi.fn()}>
          Warehousing
        </IndexRow>
      </>,
    );
    expect(
      screen.getByRole("button", { name: "Project & Break-bulk" }),
    ).toHaveAttribute("aria-current", "true");
    // Not "false" — an unselected row must be absent from the state, not
    // announced as "not current" on every row the reader passes.
    expect(
      screen.getByRole("button", { name: "Warehousing" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("gives the open row a real ground and a heavier name, and no line (owner, 29/12/2026)", () => {
    render(
      <IndexRow selected onClick={vi.fn()}>
        <span className="font-medium">Open one</span>
      </IndexRow>,
    );
    const row = screen.getByRole("button");
    // The ground and the ink are one class, in index.css: the accent at 14%
    // over the card, and `--primary-ink`, which is derived against that ground.
    expect(row.className).toContain("index-row-open");
    // The name inherits the ink, so nothing here may colour it back…
    expect(row.className).not.toContain("text-foreground");
    // …and its weight is the half of the mark that is not colour.
    expect(row.className).toContain("[&_.font-medium]:font-semibold");
    // The 3px rail and the 2px outline are both gone.
    expect(row.className).not.toMatch(/before:/);
    const css = readFileSync(join(process.cwd(), "src/index.css"), "utf8");
    const open = css.match(/\n {2}\.index-row-open \{([^}]*)\}/)?.[1] ?? "";
    expect(open).toContain("background-color: color-mix(in srgb, var(--primary-visible) 14%, var(--card))");
    expect(open).toContain("color: var(--primary-ink)");
    expect(open).not.toMatch(/box-shadow|border|outline/);
    // The class that rendered NOTHING is gone for good. Any `/NN` on a core
    // token is silently dropped by Tailwind (only ok/warn/bad/brand-* declare
    // `<alpha-value>`), so a ground expressed that way is not a faint ground —
    // it is no ground. Reach for color-mix in index.css instead.
    expect(row.className).not.toMatch(
      /\b(bg|text|border)-(primary|accent|muted|card)\/\d+/,
    );
  });

  it("leaves the closed row in plain ink on no ground", () => {
    render(
      <IndexRow selected={false} onClick={vi.fn()}>
        Closed one
      </IndexRow>,
    );
    const row = screen.getByRole("button");
    expect(row.className).toContain("text-foreground");
    expect(row.className).not.toContain("index-row-open");
  });

  it("is a button, so it opens from the keyboard", async () => {
    const onClick = vi.fn();
    render(
      <IndexRow selected={false} onClick={onClick}>
        Row
      </IndexRow>,
    );
    await userEvent.tab();
    expect(screen.getByRole("button")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalled();
  });

  it("takes LAYOUT from the caller without losing its own state classes", () => {
    render(
      <IndexRow selected onClick={vi.fn()} className="flex-col gap-0.5">
        Stacked
      </IndexRow>,
    );
    const row = screen.getByRole("button");
    expect(row.className).toContain("flex-col");
    expect(row.className).toContain("index-row-open");
  });

  it("says when a person last changed the record, on a line under the name and the status", () => {
    render(
      <IndexRow selected onClick={vi.fn()} changedAt="2027-01-16T09:00:00Z" className="items-center justify-between">
        <span className="truncate font-medium">Kribi Freight</span>
        <span>Pending review</span>
      </IndexRow>,
    );
    // The date's own spaces do not break, so a small screen never cuts it in two.
    const row = screen.getByRole("button", { name: /Kribi Freight.*Pending review.*Updated 16\u00a0Jan\u00a02027/ });
    const line = screen.getByText("Updated 16 Jan 2027");
    // The line is the row's own: beside the name it ran under a long status.
    expect(line.parentElement).toBe(row);
    expect(screen.getByText("Kribi Freight").parentElement).toBe(screen.getByText("Pending review").parentElement);
    expect(screen.getByText("Kribi Freight").parentElement).toHaveClass("flex", "items-center", "justify-between");
    expect(row.className).toContain("index-row-open");
  });

  it("draws no line for a record that keeps no day", () => {
    render(
      <IndexRow selected={false} onClick={vi.fn()} changedAt={null}>
        Kribi Freight
      </IndexRow>,
    );
    expect(screen.getByRole("button")).toHaveTextContent(/^Kribi Freight$/);
  });

  it("has no axe violations in either state", async () => {
    const { container } = render(
      <div>
        <IndexRow selected onClick={vi.fn()} changedAt="2027-01-16T09:00:00Z">
          A
        </IndexRow>
        <IndexRow selected={false} onClick={vi.fn()}>
          B
        </IndexRow>
      </div>,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("SplitPane — the pane's half of the bond", () => {
  const renderPane = (props: Partial<React.ComponentProps<typeof SplitPane>>) =>
    render(
      <SplitPane storageKey="bond-test" label="Index width" {...props}>
        {[<div key="a">Index</div>, <div key="b">Detail</div>]}
      </SplitPane>,
    );

  it("names the KIND of record the pane holds", () => {
    renderPane({ activeKind: "Service type", active: true });
    expect(screen.getByText("Service type")).toBeInTheDocument();
  });

  it("says nothing when no record is open", () => {
    renderPane({ activeKind: "Service type", active: false });
    expect(screen.queryByText("Service type")).not.toBeInTheDocument();
  });

  it("keeps the rail's gutter reserved while the pane is empty", () => {
    // Otherwise the detail content jumps 16px sideways the first time a record
    // is opened, which is a worse tell than the one this feature adds.
    const { container } = renderPane({
      activeKind: "Service type",
      active: false,
    });
    const detail = container.querySelector(".lg\\:pl-4");
    expect(detail).not.toBeNull();
  });

  it("draws the accent down the pane's edge, beside the open row's tint", () => {
    const { container } = renderPane({
      activeKind: "Service type",
      active: true,
    });
    const railed = container.querySelector('[class*="before:from-primary"]');
    expect(railed).not.toBeNull();
  });

  it("is inert on a screen that never opted in", () => {
    const { container } = renderPane({});
    expect(container.querySelector(".lg\\:pl-4")).toBeNull();
  });
});
