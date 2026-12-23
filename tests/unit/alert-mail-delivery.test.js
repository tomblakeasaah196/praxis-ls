"use strict";

/**
 * One reader's alert email, from the notification to the finished page: the
 * record read once for the whole fan-out, the person's own language, the
 * company's frame (modules/notification/notification.mail.js, owner 23/12/2026).
 */

const mockEmailSend = jest.fn(async () => ({}));
jest.mock("../../src/modules/notification/notification.repo");
jest.mock("../../src/shared/push/push.service", () => ({ sendToUser: jest.fn(async () => ({ sent: 1, failed: 0, total: 1 })), getPublicKey: jest.fn() }));
jest.mock("../../src/services/email.service", () => ({ send: (...a) => mockEmailSend(...a) }));
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: jest.fn(async () => ({ id: "job-1" })) }));
jest.mock("../../src/services/tenant/registry.service", () => ({ resolveBySlug: jest.fn(async () => null) }));
jest.mock("../../src/config/request-context", () => ({ getTenant: () => null, get: () => undefined, getUserId: () => null, getRequestId: () => null, run: (_c, f) => f() }));
jest.mock("../../src/services/mail-brand", () => ({
  PRODUCT: { name: "Praxis LS", primary: null, onPrimary: null, logo: null },
  contextOrigin: jest.fn(async () => "https://acme.app.test"),
  mailBrand: jest.fn(async () => ({ name: "Acme Freight", primary: "#0B1F3A", onPrimary: null, logo: "https://acme.app.test/logo.png" })),
}));

const repo = require("../../src/modules/notification/notification.repo");
const alertMail = require("../../src/modules/notification/notification.mail");
const svc = require("../../src/modules/notification/notification.service");

const ID = "91ccc9ef-0000-4000-8000-000000000001";
const INVOICE = { ref: "INV-7", client: "Baobab SARL", total: "1450000", currency: "XAF", due: "2027-01-05" };
function db({ language = null } = {}) {
  return {
    query: jest.fn(async (sql, params = []) => {
      if (/FROM invoice t/.test(sql)) return { rows: [INVOICE] };
      if (/setting/.test(sql) && language && params.includes("language")) return { rows: [{ key: "language", value: language }] };
      return { rows: [] };
    }),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  repo.insertForUsers.mockResolvedValue([{ user_id: "u-en" }, { user_id: "u-fr" }]);
  repo.insertForUser.mockResolvedValue({ notification_id: "n-1" });
  repo.unreadCountsFor.mockResolvedValue(new Map());
  repo.unreadCount.mockResolvedValue(1);
  repo.namesOf.mockResolvedValue(["Kofi Owusu"]);
  repo.preferencesFor.mockResolvedValue(new Map([["u-en:EMAIL", true], ["u-fr:EMAIL", true]]));
  repo.isChannelEnabled.mockResolvedValue(true);
  repo.activeEmailsFor.mockResolvedValue(new Map([
    ["u-en", { user_id: "u-en", email: "en@acme.test", full_name: "E", language: "en" }],
    ["u-fr", { user_id: "u-fr", email: "fr@acme.test", full_name: "F", language: "fr" }],
  ]));
});

describe("gather: what the email will need", () => {
  it("reads the record and the name of who did it, and passes no id on", async () => {
    const got = await alertMail.gather(db(), { entityRef: `invoice:${ID}`, about: { actorUserId: "u-9", note: "n" } });
    expect(got.record).toEqual({ type: "invoice", row: INVOICE });
    expect(got.about).toEqual({ actor: "Kofi Owusu", note: "n" });
  });
  it("shows another record's facts when the producer names one", async () => {
    const got = await alertMail.gather(db(), { entityRef: "vacancy:v-1", about: { ref: `invoice:${ID}` } });
    expect(got.record.type).toBe("invoice");
    expect(got.about).toEqual({});
  });
  it("never prints an address as a name, and never throws", async () => {
    repo.namesOf.mockResolvedValue(["kofi@acme.test"]);
    expect((await alertMail.gather(db(), { about: { actorUserId: "u-9" } })).about.actor).toBe("");
    const down = { query: jest.fn(async () => { throw new Error("down"); }) };
    await expect(alertMail.gather(down, { entityRef: `invoice:${ID}`, about: null })).resolves.toEqual({ about: {}, record: null });
  });
});

describe("a fan-out", () => {
  it("writes to each person in their own language, from one read of the record", async () => {
    const client = db();
    await svc.notifyMany(client, ["u-en", "u-fr"], {
      eventTypeKey: "invoice.posted", title: "Invoice posted", body: "INV-7", entityRef: `invoice:${ID}`, category: "finance", about: { actorUserId: "u-9" },
    });
    expect(client.query.mock.calls.filter(([s]) => /FROM invoice t/.test(s))).toHaveLength(1);
    const sent = Object.fromEntries(mockEmailSend.mock.calls.map(([, m]) => [m.to, m]));
    expect(Object.keys(sent).sort()).toEqual(["en@acme.test", "fr@acme.test"]);
    expect(sent["en@acme.test"].language).toBe("en");
    expect(sent["fr@acme.test"].language).toBe("fr");
    for (const m of Object.values(sent)) {
      expect(m.subject).toMatch(/ · INV-7 · Acme Freight$/);
      expect(m.html).toContain(`href="https://acme.app.test/billing/invoices?focus=${ID}"`);
      expect(m.text).toContain(`https://acme.app.test/billing/invoices?focus=${ID}`);
      expect(m.html).toContain("https://acme.app.test/logo.png");
      // The reader's own email signature has no place under an alert.
      expect(m.signature).toBe("none");
    }
    expect(sent["en@acme.test"].html).toContain("1,450,000");
    expect(sent["fr@acme.test"].html).not.toMatch(/Payment due/);
  });

  it("reads nothing about the record when nobody will be emailed", async () => {
    repo.preferencesFor.mockResolvedValue(new Map([["u-en:EMAIL", false], ["u-fr:EMAIL", false]]));
    const client = db();
    await svc.notifyMany(client, ["u-en", "u-fr"], { eventTypeKey: "invoice.posted", title: "Invoice posted", entityRef: `invoice:${ID}`, category: "finance" });
    expect(client.query.mock.calls.filter(([s]) => /FROM invoice t LEFT JOIN treasury|amount/.test(s))).toHaveLength(0);
    expect(mockEmailSend).not.toHaveBeenCalled();
  });
});
