"use strict";
/**
 * Every platform alert is quiet and organised (owner, 8 Dec 2026).
 *
 * WHY. From 6 Dec the nightly restore test failed on a 64 MB memory limit and
 * the hourly "Still happening" reached the owner and a colleague by email AND
 * as a new bell entry for two and a half days: 108 bell entries, 55 emails
 * each, while the servers were fine. The owner's rule for every source: one
 * email when a problem starts, at most one reminder a day, one All Clear; and
 * only what needs action reaches the inbox. A notice goes in the 8am summary.
 *
 * This file covers alert-routing.raise(), which callers without a memory of
 * their own go through, and the per organisation health alert it now tracks.
 * The stored conditions (track) are covered in backup-alerts.test.js,
 * tenant-pool-alert.test.js and monitoring.test.js.
 */

jest.mock("../../src/config/env", () => ({
  config: { ALERT_WEBHOOK_URL: "", ALERT_WEBHOOK_PAGE_URL: "", ALERT_EMAIL: "", APP_BASE_DOMAIN: "praxisls.com" },
}));
jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../src/services/platform/settings.service", () => ({ resolve: jest.fn() }));
jest.mock("../../src/services/platform/platform-mail.service", () => ({ send: jest.fn() }));

// platform.monitor_alert, for toldToday's one row per alert a day.
const mockStore = { rows: new Map(), now: Date.parse("2026-12-08T09:00:00Z") };
const mockQuery = async (sql, params) => {
  const s = String(sql).replace(/\s+/g, " ").trim();
  if (/^INSERT INTO platform\.monitor_alert .* one_shot, first_at, last_sent_at, sends, cleared_at\) VALUES \(\$1, \$2, \$3, true, now\(\), now\(\), 1, now\(\)\)/.test(s)) {
    const [key, kind, title, secs] = params;
    const had = mockStore.rows.get(key);
    if (!had) {
      mockStore.rows.set(key, { alert_key: key, kind, title, one_shot: true, last_sent_at: mockStore.now, sends: 1 });
      return { rows: [{ alert_key: key }] };
    }
    if (had.last_sent_at === null || had.last_sent_at < mockStore.now - secs * 1000) {
      Object.assign(had, { last_sent_at: mockStore.now, sends: had.sends + 1 });
      return { rows: [{ alert_key: key }] };
    }
    return { rows: [] };
  }
  if (/^UPDATE platform\.monitor_alert SET last_sent_at = NULL, sends = GREATEST\(sends - 1, 0\)/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    if (r) Object.assign(r, { last_sent_at: null, sends: Math.max(0, r.sends - 1) });
    return { rows: [] };
  }
  if (/^SELECT alert_key, title FROM platform\.monitor_alert WHERE alert_key LIKE \$1/.test(s)) {
    return { rows: mockStore.open.map((alert_key) => ({ alert_key, title: "x" })) };
  }
  throw new Error(`unexpected statement: ${s}`);
};
jest.mock("../../src/services/platform/db", () => ({ query: (t, p) => mockQuery(t, p) }));

const mockNote = jest.fn(async () => true);
const mockTrack = jest.fn(async () => null);
jest.mock("../../src/services/platform/monitoring-alerts.service", () => ({
  note: (...a) => mockNote(...a),
  track: (...a) => mockTrack(...a),
  REPEAT_MS: 24 * 60 * 60_000 - 5 * 60_000,
}));

const settings = require("../../src/services/platform/settings.service");
const mail = require("../../src/services/platform/platform-mail.service");
const alerts = require("../../src/services/platform/alert-routing.service");

const HOUR = 3_600_000;

function vault({ webhook = null, email = null }) {
  settings.resolve.mockImplementation(async (section, key) => {
    if (section !== "alerts") return null;
    if (key === "default") return webhook ? { value: {}, secret: webhook } : null;
    if (key === "email") return email ? { value: { to: email }, secret: null } : null;
    return null;
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStore.rows.clear();
  mockStore.open = [];
  mockStore.now = Date.parse("2026-12-08T09:00:00Z");
  alerts.mailBrake._reset();
  global.fetch = jest.fn(async () => ({ ok: true, status: 200 }));
  mail.send.mockResolvedValue({ ok: true, message_id: "<test@praxis>" });
  vault({ email: "ops@example.com" });
});

describe("a notice goes in the 8am summary, not the inbox", () => {
  test("a notify event is kept for the summary and emails nobody", async () => {
    const r = await alerts.raise({ event: "comms.call_canary", subject: "The calls check could not place a test call" });
    expect(r).toMatchObject({ delivered: true, summary: true });
    expect(mail.send).not.toHaveBeenCalled();
    expect(mockNote).toHaveBeenCalledWith(expect.objectContaining({ event: "comms.call_canary", subject: "The calls check could not place a test call" }));
  });

  test("a webhook, a machine's channel, still receives it", async () => {
    vault({ webhook: "https://hooks.example.com/x", email: "ops@example.com" });
    const r = await alerts.raise({ event: "comms.call_canary", subject: "The calls check could not place a test call" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(mail.send).not.toHaveBeenCalled();
    expect(r.delivered).toBe(true);
  });

  test("an All Clear a stored condition sends (stateful) is still emailed", async () => {
    await alerts.raise({ event: "backup.failed", severity: "notify", subject: "Backups are working again", tone: "clear", stateful: true });
    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(mockNote).not.toHaveBeenCalled();
  });
});

describe("an urgent alert with no memory of its own is emailed at most once a day", () => {
  const deploy = { event: "deploy.failed", subject: "Deploy aborted at step 3" };

  test("the same words again that day are not sent; numbers are not part of the words", async () => {
    expect((await alerts.raise(deploy)).delivered).toBe(true);
    mockStore.now += 2 * HOUR;
    const r = await alerts.raise({ ...deploy, subject: "Deploy aborted at step 4" });
    expect(r).toMatchObject({ delivered: false, repeat: true });
    expect(mail.send).toHaveBeenCalledTimes(1);
  });

  test("a day later it is sent again", async () => {
    await alerts.raise(deploy);
    mockStore.now += 24 * HOUR;
    await alerts.raise(deploy);
    expect(mail.send).toHaveBeenCalledTimes(2);
  });

  test("different words, or another organisation, are another alert", async () => {
    await alerts.raise(deploy);
    await alerts.raise({ event: "deploy.failed", subject: "Migrations failed" });
    await alerts.raise({ ...deploy, tenant: "acme" });
    expect(mail.send).toHaveBeenCalledTimes(3);
  });

  test("an email that reached nobody gives the day back, so the next one is tried", async () => {
    mail.send.mockResolvedValueOnce({ ok: false, reason: "connection refused" });
    expect((await alerts.raise(deploy)).delivered).toBe(false);
    mockStore.now += 10 * 60_000;
    expect((await alerts.raise(deploy)).delivered).toBe(true);
    expect(mail.send).toHaveBeenCalledTimes(2);
  });

  test("a stored condition's own reminders are never second-guessed here", async () => {
    await alerts.raise({ ...deploy, stateful: true });
    await alerts.raise({ ...deploy, stateful: true });
    expect(mail.send).toHaveBeenCalledTimes(2);
    expect(mockStore.rows.size).toBe(0);
  });
});

describe("an organisation failing its health checks is a condition, not an alert every sweep", () => {
  test("each red organisation is tracked under its own key, and one no longer red gets its All Clear", async () => {
    mockStore.open = ["tenant.red:smartls", "tenant.red:acme"];
    await alerts.redOrganisations([{ slug: "smartls", reasons: ["database unreachable"] }]);
    expect(mockTrack).toHaveBeenCalledTimes(2);
    expect(mockTrack.mock.calls[0][0]).toMatchObject({
      key: "tenant.red:smartls",
      active: true,
      title: "smartls is failing its health checks",
      detail: "database unreachable",
      path: "/#/tenants",
    });
    expect(mockTrack.mock.calls[1][0]).toMatchObject({ key: "tenant.red:acme", active: false, cleared: "acme is healthy again" });
  });
});
