/**
 * An organisation whose database connections run out raises an urgent alert
 * naming it, and an All Clear when the refusals stop (incident 2026-12-07:
 * SmartLS was refused every connection for 20 minutes and nobody was told).
 *
 * The state is platform.monitor_alert, faked by the same small in-memory store
 * as backup-alerts.test.js; the refusals are the `TenantPoolExhausted` faults
 * the tenant registry reports, faked as the rows the burst query returns.
 */
"use strict";

jest.mock("../../src/config/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const mockStore = { rows: new Map(), exhausted: [] };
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
    mockStore.rows.set(alert_key, { alert_key, kind, title, detail, one_shot: false, first_at: new Date().toISOString(), last_sent_at: new Date().toISOString(), sends: 1, cleared_at: null });
    return { rows: [] };
  }
  if (/sends = sends \+ 1/.test(s)) return { rows: [] };
  if (/SET cleared_at = now\(\)/.test(s)) {
    mockStore.rows.get(params[0]).cleared_at = new Date().toISOString();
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
jest.mock("../../src/services/platform/notifications.service", () => ({ capableUserIds: async () => [] }));

const alerts = require("../../src/services/platform/monitoring-alerts.service");

const SMARTLS = { slug: "smartls", display_name: "Smart Logistics & Services Ltd", name: "TenantPoolExhausted", recent: 120 };
const SMARTLS_RESET = { slug: "smartls", display_name: "Smart Logistics & Services Ltd", name: "TenantPoolReset", recent: 1 };

beforeEach(() => {
  mockStore.rows.clear();
  mockStore.exhausted = [];
  mockRaise.mockReset();
  mockRaise.mockResolvedValue({ delivered: true });
});

describe("an organisation out of database connections", () => {
  test("raises one urgent alert that names the organisation", async () => {
    mockStore.exhausted = [SMARTLS];
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:smartls", "urgent"]]);
    const a = mockRaise.mock.calls[0][0];
    expect(a).toMatchObject({ severity: "page", tone: "urgent", subject: "Smart Logistics & Services Ltd cannot reach its database" });
    expect(a.detail).toMatch(/sign-in and Quick PIN/);
    expect(a.detail).toMatch(/Refused in the last hour: 120\./);
    expect(a.detail).not.toMatch(/—/);
  });

  test("is not told again on the next minute while it lasts", async () => {
    mockStore.exhausted = [SMARTLS];
    await alerts.tenantPoolAlerts();
    await alerts.tenantPoolAlerts();
    expect(mockRaise).toHaveBeenCalledTimes(1);
  });

  test("ends with an All Clear once the refusals stop", async () => {
    mockStore.exhausted = [SMARTLS];
    await alerts.tenantPoolAlerts();
    mockStore.exhausted = [];
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:smartls", "clear"]]);
    expect(mockRaise.mock.calls[1][0]).toMatchObject({ tone: "clear", headline: "Smart Logistics & Services Ltd is answering normally again" });
  });

  test("keeps each organisation its own condition", async () => {
    mockStore.exhausted = [SMARTLS, { slug: "acme", display_name: "Acme", name: "TenantPoolExhausted", recent: 4 }];
    await alerts.tenantPoolAlerts();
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

describe("a pool that healed itself", () => {
  test("is one alert that says the connections were reset automatically, and nobody had to act", async () => {
    mockStore.exhausted = [SMARTLS, SMARTLS_RESET];
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:smartls", "urgent"]]);
    const a = mockRaise.mock.calls[0][0];
    expect(a.subject).toBe("Smart Logistics & Services Ltd's database connections were reset automatically");
    expect(a.detail).toMatch(/Nobody had to do anything./);
    expect(mockRaise).toHaveBeenCalledTimes(1);
  });

  test("a reset with no refusals left is still told, then cleared once it has held", async () => {
    mockStore.exhausted = [SMARTLS_RESET];
    await alerts.tenantPoolAlerts();
    mockStore.exhausted = [];
    const sent = await alerts.tenantPoolAlerts();
    expect(sent).toEqual([["tenant.pool:smartls", "clear"]]);
    expect(mockRaise.mock.calls[1][0].headline).toBe("Smart Logistics & Services Ltd is answering normally again");
  });
});
