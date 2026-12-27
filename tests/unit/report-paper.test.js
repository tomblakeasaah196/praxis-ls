"use strict";

/**
 * A report handed to a bank or an auditor says by itself which days its figures
 * cover, what its accounts are called and, for a group, whose they are. Six of
 * the ten printed no period, and an account was a bare number.
 */

jest.mock("../../src/services/documents/numbering.service", () => ({ companyToday: jest.fn(async () => "2026-12-26") }));

const { toPaper } = require("../../src/modules/vault/report/report.paper");
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const { text } = require("../helpers/printed-paper");

const ACCOUNTS = [{ code: "5211", label_fr: "Banque principale", label_en: "Main bank account" }, { code: "40110001", label_fr: "Exemple Transit SARL", label_en: null }];
const COMPANIES = [{ entity_id: "e-2", legal_name: "Exemple Transit SARL" }, { entity_id: "e-1", legal_name: "Exemple Logistique SARL" }];
/** Answers the three questions a paper asks, and refuses any other. */
const client = {
  query: async (sql, [asked, from, to]) => {
    if (/FROM chart_of_accounts/.test(sql)) return { rows: ACCOUNTS.filter((a) => asked.includes(a.code)) };
    if (/FROM accounting_period/.test(sql)) return { rows: asked === "p-1" ? [{ entity_id: "e-2", code: "2026-11", first_day: from || "2026-11-01", last_day: to || "2026-11-30" }] : [] };
    if (/FROM corporate_entity/.test(sql)) return { rows: COMPANIES.filter((c) => asked.includes(c.entity_id)) };
    throw new Error(`unexpected query: ${sql}`);
  },
};
const RESULT = { produits: 900, charges: 400, result: 500 };
const BALANCE = { rows: [{ account_code: "40110001", debit: 0, credit: 700 }, { account_code: "5211", debit: 700, credit: 0 }], totals: { debit: 700, credit: 700 } };

async function print(report_key, data, params, language) {
  const paper = await toPaper(client, { report_key, data, params });
  return { ...paper, said: text(registry.get(paper.docType).build(paper.data, { ...kit.defaults(), language }, { legal_name: "Exemple Logistique SARL" }, null)) };
}

describe("the days a printed report covers", () => {
  test.each([
    ["those asked for", "income_statement", RESULT, { from: "2026-12-01", to: "2026-12-31" }, "01/12/2026 to 31/12/2026", "Du 01/12/2026 au 31/12/2026"],
    ["a month of the books, in words", "trial_balance", BALANCE, { periodId: "p-1" }, "November 2026", "Novembre 2026"],
    ["the days asked for within a month of the books", "trial_balance", BALANCE, { periodId: "p-1", from: "2026-11-10" }, "10/11/2026 to 30/11/2026", "Du 10/11/2026 au 30/11/2026"],
    ["today, where the company is, when nobody asked", "balance_sheet", { active: 900, passif: 900, result: 500 }, {}, "As of 26/12/2026", "Au 26/12/2026"],
    ["today for what stands now, whatever was asked", "cash_position", { accounts: [], total_cash: 0 }, { from: "2026-01-01", to: "2026-03-31" }, "As of 26/12/2026", "Au 26/12/2026"],
    ["its own day", "receivables_ageing", { as_of: "2026-12-20", total: 0, open_count: 0 }, { to: "2026-12-31" }, "As of 20/12/2026", "Au 20/12/2026"],
    ["the same for a list of files", "dossier_margin_portfolio", [{ ref: "OPS-1", billed_ht: 900, actual_cost: 400, gross_margin: 500, margin_percent: 55.56 }], {}, "As of 26/12/2026", "Au 26/12/2026"],
  ])("%s", async (_, key, data, params, english, french) => {
    expect((await print(key, data, params, "en")).said).toContain(english);
    expect((await print(key, data, params, "fr")).said).toContain(french);
  });

  test("a month of the books goes on its own company's letterhead, and one that does not exist prints nothing", async () => {
    expect((await print("trial_balance", BALANCE, { periodId: "p-1" }, "en")).entityId).toBe("e-2");
    // What stands now is read for every company, whatever month was asked for.
    expect((await print("cash_position", { accounts: [], total_cash: 0 }, { periodId: "p-1" }, "en")).entityId).toBeNull();
    await expect(print("trial_balance", BALANCE, { periodId: "p-9" }, "en")).rejects.toMatchObject({ code: "NO_PERIOD", status: 404 });
  });

  test("one file's summary is known by its number", async () => {
    const { data, said } = await print("dossier_360", { dossier: { ref: "OPS-2026-0001" }, money: { service_ht: 900 } }, { dossier_id: "d-1" }, "en");
    expect(data.period).toBeUndefined();
    expect(said).toContain("OPS-2026-0001");
  });
});

// The revised SYSCOHADA (2018) replaced the TAFIRE with this statement, and it is what the screens call it.
test("the cash flow statement goes by the name it has on screen", async () => {
  const figures = { opening_cash: 100, operating: 50, investing: 0, financing: 0, net_change: 50, closing_cash: 150 };
  for (const [language, name] of [["en", "Cash Flow Statement"], ["fr", "Tableau des flux de trésorerie"]]) {
    const { said } = await print("cash_flow", figures, {}, language);
    expect(said).toContain(name);
    expect(said).not.toMatch(/tafire/i);
  }
});

test("an account is named beside its number, in the paper's language when the books have it", async () => {
  expect((await print("trial_balance", BALANCE, {}, "en")).said).toMatch(/40110001 Exemple Transit SARL .*5211 Main bank account/);
  expect((await print("trial_balance", BALANCE, {}, "fr")).said).toContain("5211 Banque principale");
  const cash = { accounts: [{ account_code: "5211", balance: 700 }], total_cash: 700 };
  expect((await print("cash_position", cash, {}, "fr")).said).toContain("5211 Banque principale");
  // The figures a screen or an export reads are left as they were.
  expect(cash.accounts[0]).toEqual({ account_code: "5211", balance: 700 });
});

describe("a group of companies", () => {
  const group = { ...RESULT, members: ["e-1", "e-2"] };
  test.each([["en", "Consolidated Income Statement", "Companies Included"], ["fr", "Compte de résultat consolidé", "Sociétés incluses"]])("says so, and names the companies, the first one first (%s)", async (language, title, label) => {
    const { docType, entityId, said } = await print("consolidated_income_statement", group, { entityId: "e-1" }, language);
    expect([docType, entityId]).toEqual(["income_statement", "e-1"]);
    expect(said).toContain(title);
    expect(said).toContain(`${label} Exemple Logistique SARL, Exemple Transit SARL`);
  });

  test("a company alone in its group prints its own statement", async () => {
    const { said } = await print("consolidated_income_statement", RESULT, { entityId: "e-1" }, "en");
    expect(said).toContain("Income Statement");
    expect(said).not.toMatch(/Consolidated|Companies Included/);
  });

  test("every report of the catalogue has a paper", () => {
    const { catalogue } = require("../../src/modules/vault/report/report.service");
    for (const { report_key } of catalogue()) expect([report_key, Boolean(registry.get(report_key.replace(/^consolidated_/, "")))]).toEqual([report_key, true]);
  });
});
