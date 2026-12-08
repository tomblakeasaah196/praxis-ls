/**
 * An organisation whose database connections run out raises an urgent alert
 * naming it, and an All Clear when the refusals stop (incident 2026-12-07:
 * SmartLS was refused every connection for 20 minutes and nobody was told).
 *
 * Since 8 Dec 2026 (owner): a pool that reset itself and held is not emailed.
 * It goes in the 8am summary as fixed itself; one still failing once its
 * 15 minute hold is up is told, once, and reminded once a day.
 *
 * The state is platform.monitor_alert, faked by the same small in-memory store
 * as backup-alerts.test.js; the refusals are the `TenantPoolExhausted` faults
 * the tenant registry reports, faked as the rows the burst query returns.
 */
"use strict";

jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const mockStore = { rows: new Map(), exhausted: [], now: Date.parse("2026-12-07T09:00:00Z") };
const mockIso = () => new Date(mockStore.now).toISOString();
const mockQuery = async (sql, params) => {
  const s = String(sql).replace(/\s+/g, " ");
  if (/e\.name = 'TenantPoolExhausted'/.test(s)) return { rows: mockStore.exhausted };
  if (/WHERE alert_key LIKE/.test(s)) {
    const prefix = params[0].replace(/%$/, "");
    return {
      rows: [...mockStore.rows.values()].filter((r) => r.alert_key.startsWith(prefix) && !r.cleared_at && !r.one_shot).map((r) => ({ ...r })),
    };
  }
  if (/^SELECT \* FROM platform\.monitor_alert WHERE alert_key/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    return { rows: r ? [{ ...r }] : [] };
  }
  if (/^INSERT INTO platform\.monitor_alert/.test(s)) {
    const [alert_key, kind, title, detail] = params;
    const had = mockStore.rows.get(alert_key);
    if (had && !had.cleared_at) return { rows: [] };
    const row = { alert_key, kind, title, detail, one_shot: false, first_at: mockIso(), last_sent_at: null, sends: 0, cleared_at: null };
    mockStore.rows.set(alert_key, row);
    return { rows: [{ ...row }] };
  }
  if (/sends = sends \+ 1/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    Object.assign(r, { title: params[1], detail: params[2], last_sent_at: mockIso(), sends: r.sends + 1 });
    return { rows: [] };
  }
  if (/SET cleared_at = now\(\)/.test(s)) {
    const r = mockStore.rows.get(params[0]);
    if (r && !r.cleared_at) r.cleared_at = mockIso();
    return { rows: [] };
  }
  throw new Error(`unexpected statement: ${s}`);
};
jest.mock("../../src/services/platform/db", () => ({
  query: (t, p) => mockQuery(t, p),
  opsQuery: (t, p) => mockQuery(t, p),
}));

const mockRaise = jest.fn();
jest.mock("../../src/services/platform/alert-routing.service", () => ({
  raise: (...a) => mockRaise(...a),
  consoleUrl: () => "https://admin.praxisls.com",
}));
jest.mock("../../src/services/platform/notifications.service", () => ({
  capableUserIds: async () => [],
  mergeAlertRepeats: async () => ({ merged: 0, removed: 0 }),
}));

const alerts = require("../../src/services/platform/monitoring-alerts.service");

const SMARTLS = { slug: "smartls", display_name: "Smart Logistics & Services Ltd", name: "TenantPoolExhausted", recent: 120 };
const SMARTLS_RESET = { slug: "smartls", display_name: "Smart Logistics & Services Ltd", name: "TenantPoolReset", recent: 1 };

const MIN = 60_000;
const later = (ms) => {
  mockStore.now += ms;
};
/** The minute sample, run every minute for `minutes`. */
async function everyMinute(minutes) {
  const sent = [];
  for (let i = 0; i < minutes; i += 1) {
    sent.push(...(await alerts.tenantPoolAlerts()));
    later(MIN);
  }
  return sent;
}

beforeEach(() => {
  mockStore.rows.clear();
  mockStore.exhausted = [];
  mockStore.now = Date.parse("2026-12-07T09:00:00Z");
  jest.spyOn(Date, "now").mockImplementation(() => mockStore.now);
  mockRaise.mockReset();
  mockRaise.mockResolvedValue({ delivered: true });
});
afterEach(() => jest.restoreAllMocks());

describe("an organisation out of database connections", () => {
  test("still refused after 15 minutes: one urgent alert that names the organisation", async () => {
    mockStore.exhausted = [SMARTLS];
    expect(await everyMinute(alerts.POOL_HOLD_MIN)).toEqual([]);
    expect(mockRaise).not.toHaveBeenCalled();
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:smartls", "urgent"]]);
    const a = mockRaise.mock.calls[0][0];
    expect(a).toMatchObject({ severity: "page", tone: "urgent", subject: "Smart Logistics & Services Ltd cannot reach its database" });
    expect(a.detail).toMatch(/sign-in and Quick PIN/);
    expect(a.detail).toMatch(/Refused in the last hour: 120\./);
    expect(a.detail).not.toMatch(/—/);
  });

  test("is not told again while it lasts, until a day has passed", async () => {
    mockStore.exhausted = [SMARTLS];
    await everyMinute(alerts.POOL_HOLD_MIN + 60);
    expect(mockRaise).toHaveBeenCalledTimes(1);
    later(24 * 60 * MIN);
    await alerts.tenantPoolAlerts();
    expect(mockRaise.mock.calls.map(([a]) => a.tone)).toEqual(["urgent", "still"]);
  });

  test("ends with an All Clear once the refusals stop", async () => {
    mockStore.exhausted = [SMARTLS];
    await everyMinute(alerts.POOL_HOLD_MIN + 1);
    mockStore.exhausted = [];
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:smartls", "clear"]]);
    expect(mockRaise.mock.calls[1][0]).toMatchObject({ tone: "clear", headline: "Smart Logistics & Services Ltd is answering normally again" });
  });

  test("keeps each organisation its own condition", async () => {
    mockStore.exhausted = [SMARTLS, { slug: "acme", display_name: "Acme", name: "TenantPoolExhausted", recent: 4 }];
    await everyMinute(alerts.POOL_HOLD_MIN + 1);
    mockStore.exhausted = [SMARTLS];
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:acme", "clear"]]);
  });
});

describe("the burst", () => {
  test("a refusal or two is not an alert, three in the window is", async () => {
    mockStore.exhausted = [
      { slug: "a", display_name: "A", name: "TenantPoolExhausted", recent: 2 },
      { slug: "b", display_name: "B", name: "TenantPoolExhausted", recent: 3 },
    ];
    const rows = await alerts.tenantPoolExhausted();
    expect(rows.map((r) => r.slug)).toEqual(["b"]);
  });
});

describe("a pool that healed itself is not emailed (owner, 8 Dec 2026)", () => {
  test("refused, reset, then quiet: no email, no bell, and it is in the summary as fixed itself", async () => {
    mockStore.exhausted = [SMARTLS];
    await everyMinute(2);
    mockStore.exhausted = [SMARTLS, SMARTLS_RESET];
    await everyMinute(3);
    // The refusals stop at the reset; the reset keeps it open 10 minutes.
    mockStore.exhausted = [SMARTLS_RESET];
    await everyMinute(9);
    mockStore.exhausted = [];
    expect(await everyMinute(2)).toEqual([]);
    expect(mockRaise).not.toHaveBeenCalled();
    const row = mockStore.rows.get("tenant.pool:smartls");
    expect(row).toMatchObject({ sends: 0, one_shot: false });
    expect(row.cleared_at).not.toBeNull();
  });

  test("a reset that did not fix it is told once its hold is up, and says the reset did not help", async () => {
    mockStore.exhausted = [SMARTLS, SMARTLS_RESET];
    await everyMinute(alerts.POOL_HOLD_MIN);
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:smartls", "urgent"]]);
    const a = mockRaise.mock.calls[0][0];
    expect(a.subject).toBe("Smart Logistics & Services Ltd cannot reach its database");
    expect(a.detail).toMatch(/already reset its connections automatically, and that did not fix it/);
  });
});
