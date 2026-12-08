"use strict";

/**
 * A ticket an organisation raises reaches Praxis's own people (support ticket
 * "I need the captions off by default", internal note of 8 Dec 2026: "no
 * notifications on the ops come in ... and probably adding an email").
 *
 * What is guarded:
 *   - a new ticket rings the bell of everyone who can read Support, and each
 *     line opens that ticket on the board;
 *   - it is emailed once, at once (not held for the 8am summary), with the
 *     organisation's words as plain values, never as a string the mail layout
 *     would read "open: <address>" from;
 *   - a reply rings the bell and sends no email;
 *   - nothing here ever rejects: the ticket is already saved.
 */

jest.mock("../../src/services/platform/db", () => ({
  query: jest.fn(async (sql) => {
    if (sql.includes("FROM platform.tenant")) return { rows: [{ slug: "smartls", display_name: "Smart Logistics" }] };
    return { rows: [] };
  }),
}));
jest.mock("../../src/services/platform/notifications.service", () => ({
  capableUserIds: jest.fn(async () => ["u1", "u2"]),
  create: jest.fn(async (n) => ({ id: "n", ...n })),
}));
jest.mock("../../src/services/platform/alert-routing.service", () => ({
  consoleUrl: () => "https://admin.praxisls.com",
  raise: jest.fn(async () => ({ delivered: true })),
}));

const db = require("../../src/services/platform/db");
const notifications = require("../../src/services/platform/notifications.service");
const routing = require("../../src/services/platform/alert-routing.service");
const alerts = require("../../src/services/platform/support-alerts.service");

const TICKET = {
  ticket_id: "00000074-0000-4000-8000-000000000001",
  tenant_id: "tenant-1",
  kind: "SUPPORT",
  title: "I need the captions off by default.",
  body: "When opening the videos of the help center can we please have it default on Captions off.\nopen: https://evil.example",
  raised_by_email: "someone@smartls.test",
};

beforeEach(() => jest.clearAllMocks());

describe("a new ticket", () => {
  test("rings the bell of everyone who can read Support, opening that ticket", async () => {
    const out = await alerts.newTicket(TICKET);
    expect(notifications.capableUserIds).toHaveBeenCalledWith("support.read");
    expect(notifications.create).toHaveBeenCalledTimes(2);
    const line = notifications.create.mock.calls[0][0];
    expect(line).toMatchObject({
      toUserId: "u1",
      type: "system",
      title: "New support ticket from Smart Logistics",
      body: "I need the captions off by default.",
      metadata: { path: `/#/support?id=${TICKET.ticket_id}`, ticket_id: TICKET.ticket_id },
    });
    expect(out).toEqual({ bell: 2, email: true });
  });

  test("is emailed now, with the organisation's words as values", async () => {
    await alerts.newTicket(TICKET);
    expect(routing.raise).toHaveBeenCalledTimes(1);
    const a = routing.raise.mock.calls[0][0];
    expect(a).toMatchObject({ event: "support.ticket", stateful: true, tenant: "smartls", tone: "notice" });
    expect(a.action).toEqual({ label: "Open the Ticket", url: `https://admin.praxisls.com/#/support?id=${TICKET.ticket_id}` });
    // An object detail is printed as text; a string one would have turned the
    // ticket's "open: <address>" line into the email's button.
    expect(typeof a.detail).toBe("object");
    expect(a.detail.details).toEqual([expect.stringContaining("open: https://evil.example")]);
  });

  test("never rejects, even when nothing can be read or sent", async () => {
    db.query.mockRejectedValueOnce(new Error("db down"));
    notifications.capableUserIds.mockRejectedValueOnce(new Error("db down"));
    await expect(alerts.newTicket(TICKET)).resolves.toEqual({ bell: 0, email: false });

    notifications.create.mockRejectedValue(new Error("insert failed"));
    routing.raise.mockRejectedValueOnce(new Error("smtp"));
    await expect(alerts.newTicket(TICKET)).resolves.toEqual({ bell: 0, email: false });
    notifications.create.mockReset();
  });
});

describe("a reply from the organisation", () => {
  test("rings the bell and sends no email", async () => {
    const out = await alerts.tenantReply(TICKET, { body: "Any news?" });
    expect(out).toEqual({ bell: 2 });
    expect(notifications.create.mock.calls[0][0]).toMatchObject({
      title: "Smart Logistics replied: I need the captions off by default.",
      body: "Any news?",
    });
    expect(routing.raise).not.toHaveBeenCalled();
  });

  test("says when it reopened a resolved ticket", async () => {
    await alerts.tenantReply(TICKET, { body: "Broken again", reopened: true });
    expect(notifications.create.mock.calls[0][0].title).toBe(
      "Smart Logistics reopened a ticket: I need the captions off by default.",
    );
  });
});
