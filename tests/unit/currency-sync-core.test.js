"use strict";

/**
 * C-PR-02 — the shared FX sync CORE (currency.sync.syncRates), audit #6.
 *
 * The provider HTTP is mocked; the tenant client is a fake that records queries.
 * Pins:
 *   - the daily run is wrapped in ONE transaction (BEGIN/COMMIT around the
 *     upserts), so a mid-run DB failure cannot leave a partial day silently;
 *   - feed rows are written is_override=false (source 'exchangerate-api'), so a
 *     manual override is never overwritten by the feed;
 *   - quotes the provider returned no rate for land on `unsupported`, not as a
 *     zero/garbage rate;
 *   - a non-200 / provider-error response throws (recorded by syncNow as an
 *     error run) and never mentions the URL (the API key is a path segment).
 */

jest.mock("axios");
const axios = require("axios");
jest.mock("../../src/shared/config/settings", () => ({ getSetting: jest.fn().mockResolvedValue(null) }));
jest.mock("../../src/modules/security/setting/setting.service", () => ({ readSecret: jest.fn().mockResolvedValue("TESTKEY") }));

const sync = require("../../src/modules/master/currency/currency.sync");

function fakeClient({ base = "XAF", active = ["USD", "EUR", "ZZZ"] } = {}) {
  const queries = [];
  const upserts = [];
  return {
    queries,
    upserts,
    async query(sql, params) {
      queries.push({ sql, params });
      // A connection NOT already in a transaction: the tx-helper's SAVEPOINT
      // probe fails (25P01), so atomically() opens its own BEGIN/COMMIT.
      if (/SAVEPOINT/i.test(sql)) throw Object.assign(new Error("25P01"), { code: "25P01" });
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql)) return { rows: [] };
      if (/WHERE is_base = true ORDER BY code/i.test(sql)) return { rows: [{ code: base }] };
      if (/SELECT code FROM currency WHERE is_active = true/i.test(sql)) return { rows: active.map((code) => ({ code })) };
      if (/INSERT INTO fx_rate_daily/i.test(sql)) {
        upserts.push(params);
        return { rows: [{ base_code: params[0], quote_code: params[1] }] };
      }
      return { rows: [] };
    },
  };
}

afterEach(() => jest.clearAllMocks());

describe("syncRates — provider success", () => {
  it("wraps the upserts in a single transaction and writes feed rows", async () => {
    axios.get.mockResolvedValue({ status: 200, data: { result: "success", conversion_rates: { USD: 0.0016, GBP: 0.0013 } } });
    const c = fakeClient({ active: ["USD", "GBP", "ZZZ"] });
    const out = await sync.syncRates(c, {});

    const sqls = c.queries.map((q) => q.sql);
    expect(sqls.some((s) => /^\s*BEGIN/i.test(s))).toBe(true);
    expect(sqls.some((s) => /^\s*COMMIT/i.test(s))).toBe(true);

    // Two written, ZZZ unsupported.
    expect(out.updated.map((u) => u.quote).sort()).toEqual(["GBP", "USD"]);
    expect(out.unsupported).toEqual(["ZZZ"]);

    // Every write is a feed row (is_override=false, source exchangerate-api).
    for (const p of c.upserts) {
      expect(p[4]).toBe("exchangerate-api"); // source
      expect(p[5]).toBe(false); // is_override
    }
  });

  it("never writes a fixed parity: XAF→EUR and XAF→XOF are reported, not synced (meeting 6, F1)", async () => {
    // The provider's rounded 0.001524 is exactly how 656.168 got onto the screen.
    axios.get.mockResolvedValue({ status: 200, data: { result: "success", conversion_rates: { USD: 0.0016, EUR: 0.001524, XOF: 1.0001 } } });
    const c = fakeClient({ active: ["USD", "EUR", "XOF"] });
    const out = await sync.syncRates(c, {});
    expect(out.updated.map((u) => u.quote)).toEqual(["USD"]);
    expect(out.fixed.map((f) => f.quote).sort()).toEqual(["EUR", "XOF"]);
    expect(out.fixed.find((f) => f.quote === "EUR")).toEqual({ quote: "EUR", rate: 1 / 655.957, authority: "BEAC" });
    expect(c.upserts.map((p) => p[1])).toEqual(["USD"]);
    expect(sync.fixedNote(out)).toBe("EUR (BEAC), XOF (BEAC / BCEAO) at fixed parity: not synced");
  });

  it("skips (no HTTP) when every quote is at a fixed parity, and says so", async () => {
    const c = fakeClient({ active: ["EUR"] });
    const out = await sync.syncRates(c, {});
    expect(out.skipped).toBe(true);
    expect(out.reason).toMatch(/fixed parity/);
    expect(axios.get).not.toHaveBeenCalled();
  });

  it("skips (no HTTP) when there are no active quote currencies", async () => {
    const c = fakeClient({ active: ["XAF"] }); // only the base
    const out = await sync.syncRates(c, {});
    expect(out.skipped).toBe(true);
    expect(axios.get).not.toHaveBeenCalled();
  });
});

describe("syncRates — provider failure (audit C-01: coded, plain, no secret names)", () => {
  /** Nothing a tenant reads may name the secret, the setting or the env var. */
  const ENGINEER = /integration_secret|fx_exchangerate|exchangerate_api_key|EXCHANGERATE_API_KEY|FX_API_KEY|HTTP \d|—/;

  it("a provider fault is FX_PROVIDER_UNAVAILABLE, not a plain Error the handler turns into a 500", async () => {
    axios.get.mockResolvedValue({ status: 500, data: { "error-type": "server-error" } });
    const c = fakeClient();
    const err = await sync.syncRates(c, {}).catch((e) => e);
    expect(err.name).toBe("AppError");
    expect(err.code).toBe("FX_PROVIDER_UNAVAILABLE");
    expect(err.status).toBe(424);
    expect(err.message).toBe("The exchange-rate provider could not be reached. Try again in a few minutes.");
    expect(err.message).not.toMatch(/TESTKEY/);
    expect(c.upserts).toHaveLength(0); // nothing written on failure
  });

  it("a refused key (404, or invalid-key) is FX_KEY_REFUSED and says to check it under Settings", async () => {
    for (const res of [{ status: 404, data: {} }, { status: 200, data: { result: "error", "error-type": "invalid-key" } }, { status: 403, data: {} }]) {
      axios.get.mockResolvedValue(res);
      const err = await sync.syncRates(fakeClient(), {}).catch((e) => e);
      expect(err.code).toBe("FX_KEY_REFUSED");
      expect(err.status).toBe(422);
      expect(err.message).toBe("The exchange-rate provider refused the key. Check it under Settings.");
      expect(err.message).not.toMatch(ENGINEER);
      expect(err.message).not.toMatch(/TESTKEY/);
    }
  });

  it("an unreachable provider (network error) is FX_PROVIDER_UNAVAILABLE", async () => {
    axios.get.mockRejectedValue(Object.assign(new Error("connect ECONNREFUSED https://v6.exchangerate-api.com/v6/TESTKEY"), { code: "ECONNREFUSED" }));
    const err = await sync.syncRates(fakeClient(), {}).catch((e) => e);
    expect(err.code).toBe("FX_PROVIDER_UNAVAILABLE");
    expect(err.message).not.toMatch(/TESTKEY/);
  });

  it("a used-up key and an unsupported base say so in plain words", async () => {
    axios.get.mockResolvedValue({ status: 200, data: { result: "error", "error-type": "quota-reached" } });
    expect((await sync.syncRates(fakeClient(), {}).catch((e) => e)).code).toBe("FX_PROVIDER_LIMIT");
    axios.get.mockResolvedValue({ status: 200, data: { result: "error", "error-type": "unsupported-code" } });
    expect((await sync.syncRates(fakeClient(), {}).catch((e) => e)).code).toBe("FX_BASE_UNSUPPORTED");
  });

  it("every message a person may read is plain", () => {
    for (const m of Object.values(sync.MESSAGES)) expect(m).not.toMatch(ENGINEER);
  });

  it("a skip with no key says so without naming the secret or the env var", async () => {
    const settings = require("../../src/modules/security/setting/setting.service");
    settings.readSecret.mockResolvedValueOnce(null);
    const out = await sync.syncRates(fakeClient(), {});
    expect(out.skipped).toBe(true);
    expect(out.reason).toBe(sync.MESSAGES.NO_KEY);
    expect(out.reason).not.toMatch(ENGINEER);
  });
});

describe("publicReason: what the banner may print about a stored run (C-01)", () => {
  it("maps the provider's own words, stored by older runs, onto a plain line", () => {
    const raw =
      "exchangerate-api: 404 — the API key in the request path was not recognised. Check integration_secret 'fx_exchangerate', the fx.exchangerate_api_key setting, or EXCHANGERATE_API_KEY (base was XAF).";
    expect(sync.publicReason({ status: "error", reason: raw })).toBe(sync.MESSAGES.FX_KEY_REFUSED);
    expect(sync.publicReason({ status: "error", reason: "exchangerate-api: HTTP 500 — server-error" })).toBe(sync.MESSAGES.FAILED);
    expect(sync.publicReason({ status: "error", reason: "connection terminated unexpectedly" })).toBe(sync.MESSAGES.FAILED);
  });

  it("maps older skip reasons and keeps today's plain ones", () => {
    expect(sync.publicReason({ status: "skipped", reason: "No exchangerate-api key configured (integration_secret 'fx_exchangerate', fx.exchangerate_api_key, EXCHANGERATE_API_KEY, or FX_API_KEY)." })).toBe(sync.MESSAGES.NO_KEY);
    expect(sync.publicReason({ status: "skipped", reason: "no active quote currencies" })).toBe(sync.MESSAGES.NO_QUOTES);
    expect(sync.publicReason({ status: "skipped", reason: "every active quote currency is at a fixed parity" })).toBe(sync.MESSAGES.ALL_FIXED);
    expect(sync.publicReason({ status: "error", reason: sync.MESSAGES.FX_KEY_REFUSED })).toBe(sync.MESSAGES.FX_KEY_REFUSED);
  });

  it("keeps a successful run's fixed-parity note, without the dash older runs wrote", () => {
    expect(sync.publicReason({ status: "ok", reason: "EUR (BEAC) at fixed parity — not synced" })).toBe("EUR (BEAC) at fixed parity: not synced");
    expect(sync.publicReason({ status: "ok", reason: null })).toBeNull();
  });

  it("stores our own refusal on a failed run, and a generic line for anything else", () => {
    const { AppError } = require("../../src/utils/errors");
    expect(sync.storedFailure(new AppError("FX_KEY_REFUSED", sync.MESSAGES.FX_KEY_REFUSED, 422))).toBe(sync.MESSAGES.FX_KEY_REFUSED);
    expect(sync.storedFailure(new Error("exchangerate-api: HTTP 500"))).toBe(sync.MESSAGES.FAILED);
  });
});
