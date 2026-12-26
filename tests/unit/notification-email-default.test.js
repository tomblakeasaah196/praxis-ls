"use strict";
// The tasks EMAIL exception (packages/shared/rules/notification-email-default).
//
// Email is opt-in for most categories: an inbox nobody asked to be written to
// is spam with a product logo on it. Tasks, client activity, approvals and one's
// own files are the opt-out ones, because somebody is waiting on the reader, and
// these tests pin the three halves of that decision so they cannot drift:
//
//   1. the RULE itself (emailDefaultFor),
//   2. its CONSISTENCY with the catalog (a key that is not a category can
//      never match a preference row the Preferences screen would write), and
//   3. its ENFORCEMENT — the default notify() hands to the preference read,
//      and that an explicit opt-out row still beats it.

const rule = require("../../packages/shared/rules/notification-email-default");
const cats = require("../../src/shared/notifications/categories");

describe("emailDefaultFor: email is on where somebody is waiting on you", () => {
  test("tasks, client activity, approvals, files, being named in a note and an answered ticket email by default; every other known category does not", () => {
    expect(rule.emailDefaultFor("tasks")).toBe(true);
    // Tenant review 29 Sep 2026 (D3/D7): the people named on a client are
    // emailed about its activity unless they opt out.
    expect(rule.emailDefaultFor("clients")).toBe(true);
    // Owner, 23/12/2026: decisions too. The money news that used to share the
    // category moved to "cash", so this is decisions and nothing else.
    expect(rule.emailDefaultFor("approvals")).toBe(true);
    // Owner, 24/12/2026: a file in your charge, and what is late on it.
    expect(rule.emailDefaultFor("files")).toBe(true);
    // Owner, 25/12/2026, about notes: "Bell and phone, email if named".
    expect(rule.emailDefaultFor("mentions")).toBe(true);
    expect(rule.emailDefaultFor("notes")).toBe(false);
    // Year-end review, MLB-07: Praxis answered a ticket they raised. Mail itself
    // stays off: it would email about an email.
    expect(rule.emailDefaultFor("support")).toBe(true);
    expect(rule.emailDefaultFor("comms")).toBe(false);
    for (const c of cats.CATEGORIES) {
      if (["tasks", "clients", "approvals", "files", "mentions", "support"].includes(c.key)) continue;
      expect(rule.emailDefaultFor(c.key)).toBe(false);
    }
  });

  test("unknown, empty and case-variant inputs are opt-in, never a throw", () => {
    expect(rule.emailDefaultFor("nosuch")).toBe(false);
    expect(rule.emailDefaultFor("")).toBe(false);
    expect(rule.emailDefaultFor(null)).toBe(false);
    expect(rule.emailDefaultFor(undefined)).toBe(false);
    expect(rule.emailDefaultFor("TASKS")).toBe(true); // case-insensitive, like every category lookup
  });

  test("every opt-out key exists in the catalog — a typo here is a silent no-op", () => {
    const known = new Set(cats.CATEGORIES.map((c) => c.key));
    for (const key of rule.EMAIL_DEFAULT_CATEGORIES) {
      expect(known.has(key)).toBe(true);
    }
  });
});

describe("notify() — the default handed to the EMAIL preference read", () => {
  jest.resetModules();
  jest.doMock("../../src/modules/notification/notification.repo");
  const repo = require("../../src/modules/notification/notification.repo");
  const svc = require("../../src/modules/notification/notification.service");
  const client = {};

  beforeEach(() => {
    repo.insertForUser.mockReset().mockResolvedValue({ notification_id: "n-1" });
    repo.isChannelEnabled.mockReset();
    repo.unreadCount.mockReset().mockResolvedValue(0);
    repo.activeEmailsFor.mockReset().mockResolvedValue(new Map());
  });

  test("a task notification consults EMAIL with default ON (opt-out)", async () => {
    repo.isChannelEnabled.mockResolvedValue(true); // no row → the default we handed down
    await svc.notify(client, {
      userId: "u",
      eventTypeKey: "task.pinged",
      title: "T",
    });
    expect(repo.isChannelEnabled).toHaveBeenCalledWith(
      client,
      "u",
      "EMAIL",
      "tasks",
      true,
    );
  });

  test("a non-task category keeps the opt-in default (false)", async () => {
    repo.isChannelEnabled.mockResolvedValue(false);
    await svc.notify(client, {
      userId: "u",
      eventTypeKey: "invoice.posted",
      title: "T",
    });
    expect(repo.isChannelEnabled).toHaveBeenCalledWith(
      client,
      "u",
      "EMAIL",
      "finance",
      false,
    );
  });

  test("an explicit opt-out row beats the tasks default", async () => {
    // IN_APP on, EMAIL off — the stored row a user who unticked Email for
    // Tasks in Preferences would have.
    repo.isChannelEnabled.mockImplementation(async (_c, _u, ch) => ch === "IN_APP");
    const r = await svc.notify(client, {
      userId: "u",
      eventTypeKey: "task.pinged",
      title: "T",
    });
    // The in-app row is still written — email is one channel, not the record.
    expect(r).toEqual({ notification_id: "n-1" });
  });
});
