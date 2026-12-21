import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupportListRow } from "@/lib/support-list";
import { SupportList } from "./SupportList";

/**
 * Support as a list (owner, 21/12/2026): it opens on whose turn it is, the
 * tickets waiting on Praxis first and the longest waiting at the top; every
 * column sorts; a row opens its ticket.
 */
const row = (id: string, over: Partial<SupportListRow> = {}): SupportListRow => ({
  ticket_id: id,
  tenant_id: "t1",
  tenant_slug: "acme-logistics",
  tenant_name: "Acme Logistics",
  raised_by_email: "ama@acme.test",
  kind: "BUG",
  title: id,
  body: null,
  context: null,
  status: "NEW",
  csat: null,
  created_at: "2026-12-10T09:00:00Z",
  updated_at: "2026-12-10T09:00:00Z",
  reply_count: 0,
  note_count: 0,
  last_reply_at: null,
  last_reply_side: null,
  attachment_count: 0,
  ...over,
});

const TICKETS = [
  row("Answered by Praxis", { status: "IN_PROGRESS", last_reply_side: "PRAXIS", last_reply_at: "2026-12-12T09:00:00Z", reply_count: 2 }),
  row("They wrote back", { status: "TRIAGED", last_reply_side: "TENANT", last_reply_at: "2026-12-15T09:00:00Z", reply_count: 3, note_count: 1 }),
  row("Shipped", { status: "SHIPPED", csat: 5, last_reply_side: "PRAXIS", last_reply_at: "2026-12-11T09:00:00Z" }),
  row("Nobody answered", { created_at: "2026-12-09T09:00:00Z", attachment_count: 2 }),
];

const titles = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("button")[0].textContent);

function renderList(onOpen = vi.fn()) {
  render(<SupportList tickets={TICKETS} kindTone={() => "mute"} statusTone={() => "info"} onOpen={onOpen} />);
  return onOpen;
}

afterEach(cleanup);

describe("SupportList", () => {
  it("opens on Praxis's turn, the longest waiting first, closed tickets last", () => {
    renderList();
    expect(titles()).toEqual(["Nobody answered", "They wrote back", "Shipped", "Answered by Praxis"]);
    const rows = screen.getAllByRole("row");
    expect(within(rows[1]).getByText("Praxis to Answer")).toBeTruthy();
    expect(within(rows[2]).getByText("Praxis to Answer")).toBeTruthy();
    expect(within(rows[3]).getByText("Closed")).toBeTruthy();
    expect(within(rows[4]).getByText("Waiting on Them")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /Next/ }).getAttribute("aria-sort")).toBe("ascending");
  });

  it("shows the conversation on each row: replies, notes, screenshots and who spoke last", () => {
    renderList();
    const wrote = screen.getAllByRole("row")[2];
    expect(within(wrote).getByTitle("Public replies").textContent?.trim()).toBe("3");
    expect(within(wrote).getByTitle("Internal notes").textContent?.trim()).toBe("1");
    expect(within(wrote).getByText("They replied")).toBeTruthy();
    expect(within(screen.getAllByRole("row")[1]).getByTitle("Screenshots").textContent?.trim()).toBe("2");
    expect(screen.getByLabelText("5 of 5")).toBeTruthy();
  });

  it("sorts by a column, newest first for dates, and flips on a second press", async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(screen.getByRole("button", { name: "Last Activity" }));
    expect(screen.getByRole("columnheader", { name: /Last Activity/ }).getAttribute("aria-sort")).toBe("descending");
    expect(titles()).toEqual(["They wrote back", "Answered by Praxis", "Shipped", "Nobody answered"]);
    await user.click(screen.getByRole("button", { name: "Last Activity" }));
    expect(titles()).toEqual(["Nobody answered", "Shipped", "Answered by Praxis", "They wrote back"]);
    await user.click(screen.getByRole("button", { name: "Ticket" }));
    expect(titles()).toEqual(["Answered by Praxis", "Nobody answered", "Shipped", "They wrote back"]);
  });

  it("opens the ticket from its title or its row", async () => {
    const user = userEvent.setup();
    const onOpen = renderList();
    await user.click(screen.getByRole("button", { name: "Shipped" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].ticket_id).toBe("Shipped");
    await user.click(screen.getAllByRole("row")[1]);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("says so when nothing matches", () => {
    render(<SupportList tickets={[]} kindTone={() => "mute"} statusTone={() => "info"} onOpen={vi.fn()} />);
    expect(screen.getByText("No ticket matches that.")).toBeTruthy();
  });
});
