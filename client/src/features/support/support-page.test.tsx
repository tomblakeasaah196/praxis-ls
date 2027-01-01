/**
 * Support & Feedback: the status cards filter the list, and a search finds a
 * ticket by its words.
 *
 * Support ticket 08/12 asked for exactly this: "please let us filter", by open
 * and shipped (Resolved since 09/12), "probably using KPI cards", plus a search
 * by name. The cards partition the list (Open + Resolved + Declined = Total), so a card's figure is
 * always the number of rows it leaves on screen.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SupportPage } from "./support-page";
import { rowOffers } from "@/test/register-row";
import { Where } from "@/test/where";
import { where } from "@/test/record-page";

const ticket = (id: string, title: string, status: string, kind = "BUG", by = "Brice Ngono") => ({
  ticket_id: id,
  kind,
  title,
  body: null,
  status,
  raised_by_email: "brice@example.test",
  raised_by_name: by,
  csat: null,
  created_at: "2026-12-08T10:00:00.000Z",
});

const TICKETS = [
  ticket("t1", "Mails not sending from info", "SHIPPED"),
  ticket("t2", "Leg stays on a greyed button", "NEW"),
  ticket("t3", "Customer name on the Control Tower", "IN_PROGRESS", "FEATURE"),
  ticket("t4", "Facturé twice", "DECLINED", "BILLING", "Serge Mbida"),
];

function renderPage() {
  return renderScreen(<SupportPage />, {
    routes: { "/support/tickets": TICKETS },
  });
}

/** The ticket titles the list is showing, in order. */
const titles = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).queryAllByRole("button")[0]?.textContent ?? "");

beforeEach(() => {
  fixtures.current = {};
});

describe("a ticket", () => {
  const THREAD = { ...TICKETS[0], attachments: [], replies: [] };
  const open = (path: string) =>
    renderScreen(<><SupportPage /><Where /></>, { path, routes: { "/support/tickets": TICKETS, "/support/tickets/t1": THREAD } });

  it("opens from its row, which carries no button, and is rated there", async () => {
    const user = userEvent.setup();
    open("/support");
    const { open: row, buttons } = await rowOffers("Mails not sending from info");
    expect(buttons).toEqual([]);
    await user.click(row);
    expect(where()).toBe("/support?ticket=t1");
    await user.click(await screen.findByRole("button", { name: "Rate the Fix" }));
    expect(await screen.findByRole("dialog", { name: "Rate This Resolution" })).toBeInTheDocument();
  });

  it("opens from the link of an alert", async () => {
    open("/support?ticket=t1");
    expect(await screen.findByRole("button", { name: "Rate the Fix" })).toBeInTheDocument();
  });
});

describe("SupportPage filters", () => {
  it("counts each status on its card, and the cards add up to the total", async () => {
    renderPage();
    await screen.findAllByText("Mails not sending from info");
    for (const name of ["Open: 2", "Resolved: 1", "Declined: 1"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Total Tickets: 4" })).toHaveAttribute("aria-pressed", "true");
  });

  it("a card narrows the list, and pressing it again clears it", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("Mails not sending from info");

    const open = screen.getByRole("button", { name: "Open: 2" });
    await user.click(open);
    expect(open).toHaveAttribute("aria-pressed", "true");
    // In progress is still open: Praxis has not closed it.
    expect(titles()).toEqual([
      expect.stringContaining("Leg stays on a greyed button"),
      expect.stringContaining("Customer name on the Control Tower"),
    ]);

    await user.click(screen.getByRole("button", { name: "Resolved: 1" }));
    expect(titles()).toEqual([expect.stringContaining("Mails not sending from info")]);

    await user.click(screen.getByRole("button", { name: "Resolved: 1" }));
    expect(titles()).toHaveLength(4);
  });

  it("search finds a ticket by its words, accents and case ignored", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("Mails not sending from info");

    await user.type(screen.getByRole("searchbox", { name: "Search tickets" }), "FACTURE");
    await waitFor(() => expect(titles()).toEqual([expect.stringContaining("Facturé twice")]));
  });

  it("says who raised each ticket, and finds a ticket by who raised it", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("Mails not sending from info");
    expect(screen.getByRole("columnheader", { name: "Raised By" })).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search tickets" }), "serge");
    await waitFor(() => expect(titles()).toEqual([expect.stringContaining("Facturé twice")]));
  });

  it("names the statuses in plain words: Resolved, not Shipped", async () => {
    renderPage();
    await screen.findAllByText("Mails not sending from info");
    expect(screen.queryByText("Shipped")).not.toBeInTheDocument();
    expect(screen.getAllByText("Resolved").length).toBeGreaterThan(0);
    expect(screen.getAllByText("In Progress").length).toBeGreaterThan(0);
  });

  it("says nothing matched and offers the way back", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText("Mails not sending from info");

    await user.click(screen.getByRole("button", { name: "Declined: 1" }));
    await user.type(screen.getByRole("searchbox", { name: "Search tickets" }), "mails");
    expect((await screen.findAllByText("No ticket matches that")).length).toBeGreaterThan(0);

    await user.click(screen.getAllByRole("button", { name: "Clear Filters" })[0]);
    expect(titles()).toHaveLength(4);
    expect(screen.getByRole("searchbox", { name: "Search tickets" })).toHaveValue("");
  });

  it("has no axe violations", async () => {
    const { container } = renderPage();
    await screen.findAllByText("Mails not sending from info");
    expect(await axe(container)).toHaveNoViolations();
  });
});
