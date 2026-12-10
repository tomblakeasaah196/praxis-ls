/**
 * A DELIVERABILITY REGRESSION IS FOUND, RETURNED, AND TOLD TO NOBODY IN THE TENANT.
 *
 * `mail-deliverability.test.js` proves the `regression()` predicate is right.
 * This file runs `checkOne` for real (with the network leaves mocked) and pins
 * what it does with a PASS to FAIL transition.
 *
 * Until SET-04 (owner decision 10/12/2026) it emitted `deliverability.regressed`
 * and notified the tenant's CEOs. The owner's answer was "Praxis only; the
 * tenant no longer receives any deliverability alert or notification", so the
 * service now RETURNS the regressions and the callers that run it (the daily
 * job and the console's Check Now) hand them to Praxis's morning summary. That
 * half is tested in tests/unit/platform-deliverability-monitor.test.js.
 */
"use strict";

const dnsPromises = require("dns").promises;

jest.mock("../../src/modules/mail/mail/dns-check", () => ({
  checkDomain: jest.fn(async () => ({ mx: { ok: true }, spf: { ok: true }, dkim: { ok: true } })),
}));
jest.mock("../../src/modules/mail/deliverability/ptr", () => ({
  checkPtr: jest.fn(async () => ({ ok: true })),
}));
jest.mock("../../src/modules/mail/deliverability/rbl", () => ({
  checkRbl: jest.fn(async () => ({ ok: true })),
  hostsFrom: jest.fn(() => ["zen.spamhaus.org"]),
}));
jest.mock("../../src/modules/mail/deliverability/deliverability.repo", () => ({
  previous: jest.fn(async () => ({ verdict: "PASS", checked_at: new Date("2026-08-18T10:00:00Z") })),
  insertCheck: jest.fn(async (_c, row) => row),
  sendingDomains: jest.fn(async () => ["maersk.cm"]),
  sendingIp: jest.fn(async () => null),
}));
jest.mock("../../src/modules/notification/notification.service", () => ({
  notifyMany: jest.fn(async () => ({})),
  notify: jest.fn(async () => ({})),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => ({})),
  audit: jest.fn(async () => ({})),
}));

const fs = require("fs");
const path = require("path");
const { checkPtr } = require("../../src/modules/mail/deliverability/ptr");
const repo = require("../../src/modules/mail/deliverability/deliverability.repo");
const { emitEvent } = require("../../src/shared/events/emit");
const notify = require("../../src/modules/notification/notification.service");
const svc = require("../../src/modules/mail/deliverability/deliverability.service");

/** A tenant client that answers nothing: the service must not need one. */
const client = { query: jest.fn(async () => ({ rows: [] })) };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(dnsPromises, "resolveTxt").mockResolvedValue([["v=DMARC1; p=reject; rua=mailto:postmaster@maersk.cm"]]);
  checkPtr.mockResolvedValue({ ok: true });
  repo.previous.mockResolvedValue({ verdict: "PASS", checked_at: new Date("2026-08-18T10:00:00Z") });
});

afterAll(() => jest.restoreAllMocks());

describe("a PASS to FAIL transition", () => {
  beforeEach(() => {
    checkPtr.mockResolvedValue({ ok: false, hint: "PTR mismatch: banner says mail.maersk.cm, reverse says an ISP pool." });
  });

  test("is returned to the caller with the transition", async () => {
    const out = await svc.checkOne(client, "maersk.cm", { ip: "203.0.113.7" });
    expect(out.regressions).toEqual([
      expect.objectContaining({ domain: "maersk.cm", record: "PTR", from: "PASS", to: "FAIL" }),
    ]);
  });

  test("the FAIL row is stored: the record of the regression is the row", async () => {
    const out = await svc.checkOne(client, "maersk.cm", { ip: "203.0.113.7" });
    expect(out.checks).toContainEqual(expect.objectContaining({ record: "PTR", verdict: "FAIL" }));
    expect(repo.insertCheck).toHaveBeenCalled();
  });

  test("tells nobody in the tenant: no event, no notification (SET-04)", async () => {
    await svc.checkOne(client, "maersk.cm", { ip: "203.0.113.7" });
    expect(emitEvent).not.toHaveBeenCalled();
    expect(notify.notifyMany).not.toHaveBeenCalled();
    expect(notify.notify).not.toHaveBeenCalled();
    // Not even a lookup of who the tenant's CEOs are.
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe("a check that did not regress", () => {
  test("returns no regressions: FAIL to FAIL and PASS to PASS are not regressions", async () => {
    repo.previous.mockResolvedValue({ verdict: "FAIL", checked_at: new Date("2026-08-18T10:00:00Z") });
    const out = await svc.checkOne(client, "maersk.cm", { ip: "203.0.113.7" });
    expect(out.regressions).toEqual([]);
  });
});

describe("the service cannot reach a tenant's people", () => {
  test("it requires neither the notification service nor the event emitter", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../../src/modules/mail/deliverability/deliverability.service.js"),
      "utf8",
    );
    expect(src).not.toMatch(/notification\.service/);
    expect(src).not.toMatch(/shared\/events\/emit/);
    expect(src).not.toMatch(/deliverability\.regressed/);
  });
});
