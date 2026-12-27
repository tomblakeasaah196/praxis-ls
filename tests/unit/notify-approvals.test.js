"use strict";
// Approval-flow notifications (doc/PLAN §4 — first real events through notify()).
// The notification repo + producer are mocked so we prove recipient resolution
// and that the whole thing is best-effort (never throws into the approval flow).

jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/modules/notification/notification.service");

const repo = require("../../src/modules/notification/notification.repo");
const service = require("../../src/modules/notification/notification.service");
const na = require("../../src/services/workflow/notify-approvals");

const client = {};

beforeEach(() => {
  repo.roleRecipients.mockReset();
  repo.requesterFor.mockReset();
  service.notify.mockReset().mockResolvedValue({ notification_id: "n" });
});

describe("onTaskOpened", () => {
  test("notifies every active role holder except the triggering actor", async () => {
    repo.roleRecipients.mockResolvedValue(["a", "b", "actor"]);
    const sent = await na.onTaskOpened(client, {
      entityRef: "invoice:9f8c1234deadbeef",
      roleId: "r1",
      amountXaf: 1500000,
      excludeUserId: "actor",
    });
    expect(sent).toBe(2);
    expect(service.notify).toHaveBeenCalledTimes(2);
    expect(service.notify.mock.calls.map((c) => c[1].userId)).toEqual([
      "a",
      "b",
    ]);
    expect(service.notify.mock.calls[0][1]).toMatchObject({
      category: "approvals",
      eventTypeKey: "approval.pending",
    });
    expect(service.notify.mock.calls[0][1].body).toMatch(
      /Invoice 9f8c1234 is awaiting your approval: 1,500,000\sXAF/,
    );
  });

  test("a leave request says who and when (B-07)", async () => {
    repo.roleRecipients.mockResolvedValue(["hr"]);
    const db = {
      query: jest.fn(async () => ({
        rows: [{ kind: "leave", days: "3", starts_on: "2026-12-08", ends_on: "2026-12-10", full_name: "Ama Nkeng", type_name: "Annual leave" }],
      })),
    };
    await na.onTaskOpened(db, { entityRef: "leave_allowance:1a2b3c4d-0000", roleId: "r1" });
    expect(service.notify.mock.calls[0][1].body).toBe(
      "Ama Nkeng asked for 3 days of Annual leave, 08/12/2026 to 10/12/2026. It is awaiting your approval.",
    );
  });

  test("no role → no notifications", async () => {
    expect(
      await na.onTaskOpened(client, { entityRef: "x:1", roleId: null }),
    ).toBe(0);
    expect(service.notify).not.toHaveBeenCalled();
  });

  test("is best-effort: a producer failure is swallowed", async () => {
    repo.roleRecipients.mockResolvedValue(["a"]);
    service.notify.mockRejectedValue(new Error("boom"));
    await expect(
      na.onTaskOpened(client, { entityRef: "x:1", roleId: "r1" }),
    ).resolves.toBe(0);
  });
});

describe("onOutcome", () => {
  test("notifies the requester on approval (NORMAL)", async () => {
    repo.requesterFor.mockResolvedValue("req");
    await na.onOutcome(client, {
      entityRef: "invoice:9f8c1234",
      approved: true,
      actorUserId: "appr",
    });
    expect(service.notify).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        userId: "req",
        eventTypeKey: "approval.approved",
        priority: "NORMAL",
      }),
    );
  });

  test("notifies the requester on rejection (HIGH)", async () => {
    repo.requesterFor.mockResolvedValue("req");
    await na.onOutcome(client, {
      entityRef: "invoice:9f8c1234",
      approved: false,
      actorUserId: "appr",
    });
    expect(service.notify).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        eventTypeKey: "approval.rejected",
        priority: "HIGH",
      }),
    );
  });

  test("a record that comes back as a draft says what to do with it, and one that ends there does not", async () => {
    repo.requesterFor.mockResolvedValue("req");
    const refused = async (entityRef, note = null) => {
      service.notify.mockClear();
      await na.onOutcome(client, { entityRef, approved: false, actorUserId: "appr", note });
      const { body, about } = service.notify.mock.calls[0][1];
      return { body, variant: about.variant };
    };
    expect(await refused("costing:c-1", "The haulage is last year's")).toEqual({
      body: "Your costing c-1 was rejected. Reason: The haulage is last year's. Correct it and submit it again.", variant: "again",
    });
    // The reason ends as its writer ended it, and a refusal without one still says it.
    expect((await refused("invoice:i-1", "Wrong client!")).body).toMatch(/Reason: Wrong client! Correct it and submit it again\.$/);
    expect((await refused("quotation:q-1")).body).toBe("Your quotation q-1 was rejected. Correct it and submit it again.");
    expect(await refused("purchase_request:p-1", "Not this month")).toEqual({
      body: "Your purchase request p-1 was rejected. Reason: Not this month", variant: undefined,
    });
  });

  test("tells whoever asked this time too: a colleague corrected it and submitted it again", async () => {
    repo.requesterFor.mockResolvedValue("first");
    const told = () => service.notify.mock.calls.map((call) => call[1].userId);
    await na.onOutcome(client, { entityRef: "costing:c-1", approved: false, actorUserId: "boss", note: "Too high", requestedBy: "colleague" });
    expect(told()).toEqual(["first", "colleague"]);

    // One message to one person, and none to whoever decided.
    service.notify.mockClear();
    await na.onOutcome(client, { entityRef: "costing:c-1", approved: true, actorUserId: "boss", requestedBy: "first" });
    await na.onOutcome(client, { entityRef: "costing:c-1", approved: true, actorUserId: "colleague", requestedBy: "colleague" });
    expect(told()).toEqual(["first", "first"]);
  });

  test("skips when the requester is the actor (self-decided) or unknown", async () => {
    repo.requesterFor.mockResolvedValue("self");
    expect(
      await na.onOutcome(client, {
        entityRef: "x:1",
        approved: true,
        actorUserId: "self",
      }),
    ).toBe(0);
    repo.requesterFor.mockResolvedValue(null);
    expect(
      await na.onOutcome(client, {
        entityRef: "x:1",
        approved: true,
        actorUserId: "a",
      }),
    ).toBe(0);
    expect(service.notify).not.toHaveBeenCalled();
  });
});

describe("delivery is the same solid contract for every approval notification", () => {
  const sandbox = { [Symbol.for("praxis.conn.env")]: "sandbox" };

  test("an approver's push is high urgency, one banner per record, emails when no device, waits for commit, opens the approval", async () => {
    repo.roleRecipients.mockResolvedValue(["a"]);
    await na.onTaskOpened(sandbox, { entityRef: "costing:c-1", roleId: "r1", taskId: "t-9" });
    expect(service.notify.mock.calls[0][1]).toMatchObject({
      urgency: "high",
      pushTag: "approval:costing:c-1",
      renotify: true,
      emailFallback: true,
      confirmCommitted: true,
      url: "/approvals?focus=t-9",
      ctx: { env: "sandbox" },
    });
  });

  test("a line manager step tells only that person, with the same contract", async () => {
    await na.onTaskOpened(client, { entityRef: "leave_allowance:l-1", roleId: null, userId: "mgr", taskId: "t-1" });
    expect(repo.roleRecipients).not.toHaveBeenCalled();
    expect(service.notify).toHaveBeenCalledTimes(1);
    expect(service.notify.mock.calls[0][1]).toMatchObject({ userId: "mgr", urgency: "high", ctx: { env: "live" } });
  });

  test("the requester's outcome travels the same way, approved or rejected", async () => {
    repo.requesterFor.mockResolvedValue("req");
    await na.onOutcome(client, { entityRef: "costing:c-1", approved: true, actorUserId: "boss" });
    await na.onOutcome(client, { entityRef: "costing:c-1", approved: false, actorUserId: "boss", note: "Too high" });
    for (const call of service.notify.mock.calls) {
      expect(call[1]).toMatchObject({
        userId: "req", urgency: "high", pushTag: "approval:costing:c-1", renotify: true,
        emailFallback: true, confirmCommitted: true,
      });
    }
  });
});

describe("onStep: the requester hears each step, quietly", () => {
  test("in-app only, and names who has it now", async () => {
    repo.requesterFor.mockResolvedValue("asker");
    const db = { query: jest.fn(async (sql) => (/FROM (live\.)?role WHERE/.test(sql) ? { rows: [{ name: "CEO" }] } : { rows: [] })) };
    expect(await na.onStep(db, { entityRef: "costing:c-1", actorUserId: "boss", nextRoleId: "r-ceo" })).toBe(1);
    const n = service.notify.mock.calls[0][1];
    expect(n).toMatchObject({ userId: "asker", eventTypeKey: "approval.step", title: "Approval step done", inAppOnly: true });
    expect(n.body).toMatch(/passed a step and is now with the CEO\.$/);
    expect(n.urgency).toBeUndefined(); // never a push
  });

  test("not to the person who just acted", async () => {
    repo.requesterFor.mockResolvedValue("boss");
    expect(await na.onStep({}, { entityRef: "costing:c-1", actorUserId: "boss" })).toBe(0);
    expect(service.notify).not.toHaveBeenCalled();
  });
});
