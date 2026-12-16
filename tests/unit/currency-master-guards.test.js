"use strict";

/**
 * Currencies audit of 15/12/2026: the server refuses what the screen stops
 * offering, in plain words.
 *
 *   D3 / C-04  Set as Base only before the first posted entry (BASE_CURRENCY_LOCKED).
 *   C-05       Delete refused on a currency in use, asked before the foreign key.
 *   C-06       Decimals fixed once a currency is in use (CURRENCY_DECIMALS_LOCKED).
 *   A-06       No em dash, secret or env var name in a refusal of this module.
 *   C-09       A ⌘K provider opens the currency, gated on MOD-08.
 */
const fs = require("fs");
const path = require("path");
const service = require("../../src/modules/master/currency/currency.service");
const repo = require("../../src/modules/master/currency/currency.repo");

/** Answers the transaction helper, the event/audit writes and nothing else. */
const client = () => ({
  queries: [],
  async query(sql) {
    this.queries.push(sql);
    return { rows: [] };
  },
});

afterEach(() => jest.restoreAllMocks());

describe("Set as Base after the first posted entry (D3)", () => {
  it("is refused with a plain message once anything is posted", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "USD", is_base: false, is_active: true });
    jest.spyOn(repo, "getBaseCode").mockResolvedValue("XAF");
    jest.spyOn(repo, "hasPostedEntries").mockResolvedValue(true);
    const flip = jest.spyOn(repo, "setBase");
    const err = await service.setBase(client(), "USD", {}).catch((e) => e);
    expect(err.code).toBe("BASE_CURRENCY_LOCKED");
    expect(err.status).toBe(409);
    expect(err.message).toBe("The base currency cannot change once journal entries are posted.");
    expect(flip).not.toHaveBeenCalled();
  });

  it("goes ahead before anything is posted", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "USD", is_base: false, is_active: true });
    jest.spyOn(repo, "getBaseCode").mockResolvedValue("XAF");
    jest.spyOn(repo, "hasPostedEntries").mockResolvedValue(false);
    jest.spyOn(repo, "latestRatesFromBase").mockResolvedValue([{ quote_code: "USD", rate: "0.0016" }]);
    jest.spyOn(repo, "upsertRate").mockImplementation(async (_c, r) => ({ rate: r.rate }));
    const flip = jest.spyOn(repo, "setBase").mockResolvedValue([{ code: "USD", is_base: true }]);
    const out = await service.setBase(client(), "USD", {});
    expect(out.base).toBe("USD");
    expect(flip).toHaveBeenCalled();
  });

  it("names the very first base even when entries exist: that is not a change", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "XAF", is_base: false, is_active: true });
    jest.spyOn(repo, "getBaseCode").mockResolvedValue(null);
    jest.spyOn(repo, "hasPostedEntries").mockResolvedValue(true);
    jest.spyOn(repo, "setBase").mockResolvedValue([{ code: "XAF", is_base: true }]);
    expect((await service.setBase(client(), "XAF", {})).base).toBe("XAF");
  });

  it("reads posted entries as a validated entry with a line", async () => {
    const c = { query: jest.fn().mockResolvedValue({ rows: [{ posted: true }] }) };
    expect(await repo.hasPostedEntries(c)).toBe(true);
    const sql = c.query.mock.calls[0][0];
    expect(sql).toMatch(/journal_entry/);
    expect(sql).toMatch(/status = 'validated'/);
    expect(sql).toMatch(/journal_line/);
    c.query.mockResolvedValue({ rows: [] });
    expect(await repo.hasPostedEntries(c)).toBe(false);
  });
});

describe("Delete on a currency in use (C-05)", () => {
  it("is refused before the delete is tried", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "USD", is_base: false });
    jest.spyOn(repo, "usageForCode").mockResolvedValue([{ table: "invoice", label: "Invoices", count: 3 }]);
    const del = jest.spyOn(repo, "deleteCurrency");
    const err = await service.removeCurrency(client(), "USD", {}).catch((e) => e);
    expect(err.code).toBe("CURRENCY_IN_USE");
    expect(err.status).toBe(409);
    expect(err.message).toMatch(/Deactivate it instead/);
    expect(del).not.toHaveBeenCalled();
  });

  it("says rate history, not records, when only rates hold it", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "USD", is_base: false });
    jest.spyOn(repo, "usageForCode").mockResolvedValue([]);
    jest.spyOn(repo, "deleteCurrency").mockRejectedValue(Object.assign(new Error("fk"), { code: "23503", table: "fx_rate_daily" }));
    const err = await service.removeCurrency(client(), "USD", {}).catch((e) => e);
    expect(err.code).toBe("CURRENCY_IN_USE");
    expect(err.message).toMatch(/rate history/);
  });

  it("deletes a currency nothing uses", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "CAD", is_base: false });
    jest.spyOn(repo, "usageForCode").mockResolvedValue([]);
    jest.spyOn(repo, "deleteCurrency").mockResolvedValue({ code: "CAD" });
    expect(await service.removeCurrency(client(), "CAD", {})).toEqual({ code: "CAD" });
  });
});

describe("Decimals of a currency in use (C-06)", () => {
  it("are refused once the currency is used", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "USD", is_base: false, decimals: 2 });
    jest.spyOn(repo, "usageForCode").mockResolvedValue([{ table: "invoice", label: "Invoices", count: 1 }]);
    const upd = jest.spyOn(repo, "updateCurrency");
    const err = await service.editCurrency(client(), "USD", { decimals: 0 }, {}).catch((e) => e);
    expect(err.code).toBe("CURRENCY_DECIMALS_LOCKED");
    expect(err.status).toBe(409);
    expect(upd).not.toHaveBeenCalled();
  });

  it("let the name change, and the same decimals pass, on a currency in use", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "USD", is_base: false, decimals: 2 });
    const usage = jest.spyOn(repo, "usageForCode").mockResolvedValue([{ table: "invoice", label: "Invoices", count: 1 }]);
    jest.spyOn(repo, "updateCurrency").mockResolvedValue({ code: "USD", name: "Dollar", decimals: 2 });
    await expect(service.editCurrency(client(), "USD", { name: "Dollar", decimals: 2 }, {})).resolves.toMatchObject({ name: "Dollar" });
    expect(usage).not.toHaveBeenCalled();
  });

  it("may change on a currency nothing uses", async () => {
    jest.spyOn(repo, "getCurrency").mockResolvedValue({ code: "CAD", is_base: false, decimals: 2 });
    jest.spyOn(repo, "usageForCode").mockResolvedValue([]);
    jest.spyOn(repo, "updateCurrency").mockResolvedValue({ code: "CAD", decimals: 3 });
    await expect(service.editCurrency(client(), "CAD", { decimals: 3 }, {})).resolves.toMatchObject({ decimals: 3 });
  });
});

describe("refusals read as plain words (A-06)", () => {
  const DIR = path.join(__dirname, "../../src/modules/master/currency");
  const FILES = ["currency.service.js", "currency.sync.js", "currency.dossier.js"];
  /** Every message argument of `new AppError(CODE, message, ...)` in a file. */
  function messages(file) {
    const src = fs.readFileSync(path.join(DIR, file), "utf8");
    const out = [];
    const re = /new AppError\(\s*"[A-Z_]+",\s*([`"])((?:\\.|(?!\1).)*)\1/gs;
    let m;
    while ((m = re.exec(src))) out.push(m[2]);
    return out;
  }

  it.each(FILES)("%s has no em dash, secret or env var name in a refusal", (file) => {
    for (const msg of messages(file)) {
      expect(msg).not.toMatch(/—/);
      expect(msg).not.toMatch(/integration_secret|EXCHANGERATE_API_KEY|FX_API_KEY|FX_SYNC_CRON/);
    }
  });

  it("NO_STANDING_OVERRIDE says the pair follows the feed, without a dash", async () => {
    jest.spyOn(repo, "releaseOverrides").mockResolvedValue([]);
    const err = await service.releaseOverride(client(), { base: "XAF", quote: "USD" }).catch((e) => e);
    expect(err.code).toBe("NO_STANDING_OVERRIDE");
    expect(err.message).toBe("No manual XAF→USD rate is standing: the pair already follows the daily feed.");
  });
});

describe("⌘K finds a currency (C-09)", () => {
  const provider = require("../../src/modules/master/currency/currency.search");

  it("is gated on MOD-08 and matches code and name", () => {
    expect(provider.type).toBe("currency");
    expect(provider.module).toBe("MOD-08");
    expect(provider.columns).toEqual(["c.code", "c.name"]);
  });

  it("opens the Currencies screen on that currency", async () => {
    const c = { query: jest.fn().mockResolvedValue({ rows: [{ id: "EUR", ref: "EUR", title: "Euro" }] }) };
    const [hit] = await provider.search(c, { folded: "eur", limit: 5, fuzzy: false });
    expect(hit.url).toBe("/master/currencies?open=EUR");
  });

  it("the controller no longer opts out of search", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/modules/master/currency/currency.controller.js"), "utf8");
    expect(src).not.toMatch(/search:none/);
  });
});
