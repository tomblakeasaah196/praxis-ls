"use strict";
// Domain-event notifications to RBAC permission-holders (doc/PLAN §4). Curated
// allowlist + best-effort. Repo + producer mocked so we prove audience resolution
// (module permission-holders minus the actor), allowlist gating, and safety.

jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/modules/notification/notification.service");

const repo = require("../../src/modules/notification/notification.repo");
const service = require("../../src/modules/notification/notification.service");
const ne = require("../../src/shared/notifications/notify-events");

const client = {};

// PERF S5 replaced the per-recipient `notify` loop with ONE batched
// `notifyMany` call, and this file was never updated — it kept asserting
// `service.notify`, which the code no longer calls. Under the auto-mock that
// made `onEvent` return undefined and the assertions fail against `undefined`
// rather than against a wrong value, so it read like a product bug.
beforeEach(() => {
  repo.recipientsWithPermission.mockReset();
  service.notifyMany
    .mockReset()
    .mockImplementation(async (c, ids) => (ids || []).length);
});

test("allowlisted finance event notifies module permission-holders (view), excluding the actor", async () => {
  repo.recipientsWithPermission.mockResolvedValue(["fin1", "fin2", "actor"]);
  const sent = await ne.onEvent(client, {
    // The key the receipt service really emits. The list used to say
    // "payment.received", which nothing emits, so nobody was ever told.
    eventTypeKey: "receipt.posted",
    moduleKey: "MOD-51",
    entityRef: "payment_receipt:abcd1234eeee",
    actorUserId: "actor",
    payload: { amount_xaf: 250000 },
  });
  expect(sent).toBe(2);
  expect(repo.recipientsWithPermission).toHaveBeenCalledWith(
    client,
    "MOD-51",
    "view",
  );
  // ONE batched call, and the actor is excluded from its recipient list —
  // "do not tell me about my own action" is this fan-out's rule.
  expect(service.notifyMany).toHaveBeenCalledTimes(1);
  expect(service.notifyMany.mock.calls[0][1]).toEqual(["fin1", "fin2"]);
  expect(service.notifyMany.mock.calls[0][2]).toMatchObject({
    category: "finance",
    title: "Payment received",
  });
  expect(service.notifyMany.mock.calls[0][2].body).toMatch(/250,000\sXAF/);
});

test("one decision is one bell: whoever the approval answered is left out of the news of it", async () => {
  repo.recipientsWithPermission.mockResolvedValue(["asked", "ops", "boss"]);
  repo.answeredBy.mockResolvedValue(["asked"]);
  const news = (eventTypeKey) => ne.onEvent(client, { eventTypeKey, moduleKey: "MOD-46", entityRef: "costing:c-1", actorUserId: "boss" });
  await news("costing.approved");
  expect(service.notifyMany.mock.calls[0][1]).toEqual(["ops"]);
  expect(repo.answeredBy).toHaveBeenCalledWith(client, {
    userIds: ["asked", "ops", "boss"], entityRef: "costing:c-1", answer: "approval.approved",
  });

  // News that is not of a decision asks nothing and reaches everybody.
  repo.answeredBy.mockClear();
  await news("reconciliation.submitted");
  expect(repo.answeredBy).not.toHaveBeenCalled();
  expect(service.notifyMany.mock.calls[1][1]).toEqual(["asked", "ops"]);
});

test("non-allowlisted event is a no-op (no query, no notify)", async () => {
  const sent = await ne.onEvent(client, {
    eventTypeKey: "attendance.clocked_in",
    moduleKey: "MOD-70",
    entityRef: "att:1",
  });
  expect(sent).toBe(0);
  expect(repo.recipientsWithPermission).not.toHaveBeenCalled();
  expect(service.notifyMany).not.toHaveBeenCalled();
});

test("missing module key is a no-op", async () => {
  expect(
    await ne.onEvent(client, {
      eventTypeKey: "invoice.posted",
      moduleKey: null,
    }),
  ).toBe(0);
  expect(repo.recipientsWithPermission).not.toHaveBeenCalled();
});

/**
 * MOD-76, guide §6.5: a settled sheet re-opening means new facts landed on a
 * file Finance thought done — the event is emitted at reopen() with actor and
 * audit, and the allowlist entry is what actually tells the people who can
 * settle. PR 2 shipped the emission; this entry is the half that made it
 * reachable. HIGH matches rejected / proof_owed.
 */
test("reconciliation.reopened is allowlisted, HIGH, on the view audience", () => {
  const cfg = ne.NOTIFIABLE["reconciliation.reopened"];
  expect(cfg).toBeDefined();
  expect(cfg.action).toBe("view");
  expect(cfg.title).toBe("Reconciliation re-opened");
  expect(cfg.priority).toBe("HIGH");
});

test("reconciliation.reopened notifies the module audience like any allowlisted event", async () => {
  repo.recipientsWithPermission.mockResolvedValue(["ops1", "fin1", "actor"]);
  const sent = await ne.onEvent(client, {
    eventTypeKey: "reconciliation.reopened",
    moduleKey: "MOD-76",
    entityRef: "dossier_reconciliation:00000001-0000-4000-8000-000000000000",
    actorUserId: "actor",
  });
  expect(sent).toBe(2);
  expect(repo.recipientsWithPermission).toHaveBeenCalledWith(client, "MOD-76", "view");
  expect(service.notifyMany.mock.calls[0][2]).toMatchObject({
    title: "Reconciliation re-opened",
    priority: "HIGH",
  });
  // The emission passes no payload, and this connection reads no record: the
  // title says what happened, and it is not said again under itself.
  expect(service.notifyMany.mock.calls[0][2]).toMatchObject({ title: "Reconciliation re-opened", body: null });
});

test("is best-effort: a producer failure is swallowed", async () => {
  repo.recipientsWithPermission.mockResolvedValue(["fin1"]);
  service.notifyMany.mockRejectedValue(new Error("boom"));
  await expect(
    ne.onEvent(client, {
      eventTypeKey: "invoice.posted",
      moduleKey: "MOD-51",
      entityRef: "invoice:1",
    }),
  ).resolves.toBe(0);
});

test("a client-portal event names the person at the client who did it", async () => {
  repo.recipientsWithPermission.mockResolvedValue(["ops1"]);
  await ne.onEvent(client, {
    eventTypeKey: "client_request.submitted",
    moduleKey: "MOD-29",
    entityRef: "client_request:abc",
    payload: { kind: "DOCUMENT", by: { name: "Paul Atiock", email: "paul@goum.cm" } },
  });
  const [, , msg] = service.notifyMany.mock.calls[0];
  expect(msg.body).toMatch(/From Paul Atiock \(paul@goum\.cm\)\.$/);
});

test("the sender line falls back to the address, and is absent when nobody is named", () => {
  expect(ne.byLine({ name: null, email: "paul@goum.cm" })).toBe("From paul@goum.cm.");
  expect(ne.byLine({ name: "Paul Atiock", email: null })).toBe("From Paul Atiock.");
  expect(ne.byLine(null)).toBeNull();
  expect(ne.byLine({})).toBeNull();
});

/**
 * Two entries of the list named events nothing in the product emits
 * ("payment.received", "document.signed"), so what they promised was never sent
 * and no test could tell (23/12/2026). Every key in it is held to an event the
 * source emits, and every link it gives to a real address of its own.
 */
describe("the list only promises what is really announced", () => {
  const fs = require("node:fs");
  const { walk, SRC } = require("../helpers/alert-keys");
  // Written into approval_task transitions as `${entity}.${status}`.
  const COMPUTED = new Set(["cash_request.approved", "cash_request.rejected"]);
  const source = walk(SRC)
    .filter((f) => !/shared[\\/]notifications[\\/]/.test(f))
    .map((f) => fs.readFileSync(f, "utf8")).join("\n");

  test.each(Object.keys(ne.NOTIFIABLE))("%s is emitted somewhere", (key) => {
    expect([key, COMPUTED.has(key) || source.includes(`"${key}"`)]).toEqual([key, true]);
  });

  test("a payment opens the receivables on the row, and a reconciliation opens by its file", () => {
    const { NOTIFIABLE } = ne;
    expect(NOTIFIABLE["receipt.posted"].link({ entityRef: "payment_receipt:r-1", payload: {} })).toBe("/billing/invoices?view=ageing&focus=r-1");
    expect(NOTIFIABLE["reconciliation.submitted"].link({ entityRef: "dossier_reconciliation:x", payload: { dossier_id: "d-1" } }))
      .toBe("/costing/reconciliation?dossier=d-1");
    // Without the file it falls back to the shared address book, never to a broken link.
    expect(NOTIFIABLE["reconciliation.submitted"].link({ entityRef: "dossier_reconciliation:x", payload: {} })).toBeNull();
  });
});

describe("the email gets who did it and what the event knows", () => {
  test("the actor and the event's own facts reach the producer", async () => {
    repo.recipientsWithPermission.mockResolvedValue(["fin1"]);
    await ne.onEvent(client, {
      eventTypeKey: "receipt.posted", moduleKey: "MOD-52", entityRef: "payment_receipt:r-1", actorUserId: "actor", payload: {},
    });
    const sent = service.notifyMany.mock.calls[0][2];
    expect(sent.about.actorUserId).toBe("actor");
    expect(sent.url).toBe("/billing/invoices?view=ageing&focus=r-1");
  });
});
