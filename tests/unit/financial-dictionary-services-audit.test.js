"use strict";
/**
 * Financial Dictionary, services audit of 15/12/2026 (doc/MASTER_DATA_SERVICES_AUDIT_2026-12-15.md).
 *
 * What is pinned here, row by row:
 *
 *   FD-01 / D4  a billable line needs a Sale rule: in the shared schema (so the
 *               form, the API, the AI write and the import agree), in the
 *               service (a patch that only ticks Billable), in the import, and
 *               the posting suggestion proposes the Sale rule a billable line needs;
 *   FD-02       one rule per context;
 *   FD-13       both accounts, and postable ones;
 *   FD-03       a provider kind is checked against the company's own list;
 *   FD-04       a retired client heading does not block an edit of something else;
 *   FD-05/12    the import checks names already in the dictionary and the
 *               company's reference lists;
 *   FD-10 / D5  the Spend tab reads only the lenses the reader holds, in one currency;
 *   X-01        GET /financial-dictionary pages when `limit` is sent.
 */
const express = require("express");
const request = require("supertest");

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: "11111111-1111-1111-1111-111111111111" };
    next();
  },
}));
jest.mock("../../src/middleware/rbac", () => {
  const { AppError } = jest.requireActual("../../src/utils/errors");
  const held = (req) => String(req.headers["x-grants"] || "").split(",");
  return {
    requirePermission: (mod, action) => (req, _res, next) =>
      held(req).includes(`${mod}:${action}`)
        ? next()
        : next(new AppError("PERMISSION_DENIED", `No permission for ${mod}.${action}`, 403)),
    readPermissions: async (req, specs) => specs.map(([m, a]) => held(req).includes(`${m}:${a}`)),
    requireAnyPermission: (specs) => (req, _res, next) =>
      specs.some(([m, a]) => held(req).includes(`${m}:${a}`))
        ? next()
        : next(new AppError("PERMISSION_DENIED", "No permission", 403)),
  };
});

const { dictionaryPosting } = require("@praxis/shared");
const service = require("../../src/modules/master/financial_dictionary/financial_dictionary.service");
const rules = require("../../src/modules/master/financial_dictionary/financial_dictionary.rules");
const validator = require("../../src/modules/master/financial_dictionary/financial_dictionary.validator");
const { router } = require("../../src/modules/master/financial_dictionary/financial_dictionary.routes");
const controller = require("../../src/modules/master/financial_dictionary/financial_dictionary.controller");
const { errorHandler } = require("../../src/middleware/error-handler");

const sale = (debit = "4111", credit = "7061") => ({ applies_context: "sale", debit_account: debit, credit_account: credit });
const purchase = (debit = "6271", credit = "4011") => ({ applies_context: "purchase", debit_account: debit, credit_account: credit });

/* ── the shared schema ──────────────────────────────────────────────────── */

describe("shared posting rules (FD-01, FD-02, FD-13)", () => {
  const line = (over) => ({ label_fr: "Frais bancaires", direction: "EXPENSE", category: "overhead", ...over });

  test("a billable line with no Sale rule is refused, with a sentence that says what to do", () => {
    const r = validator.schemas.create.safeParse(line({ is_billable: true, posting_rules: [purchase()] }));
    expect(r.success).toBe(false);
    expect(r.error.issues.map((i) => i.message)).toContain(dictionaryPosting.RULE_MESSAGES.saleNeeded);
  });

  test("the same line, not billable, is accepted", () => {
    expect(validator.schemas.create.safeParse(line({ is_billable: false, posting_rules: [purchase()] })).success).toBe(true);
  });

  test("two rules of one context are refused", () => {
    expect(dictionaryPosting.ruleProblems([sale(), sale("4111", "7062")])).toEqual([dictionaryPosting.RULE_MESSAGES.duplicate("sale")]);
    expect(validator.schemas.create.safeParse(line({ is_billable: true, posting_rules: [sale(), sale()] })).success).toBe(false);
  });

  test("a rule with one account missing is refused by the API and the AI schema alike", () => {
    const rulesIn = [{ applies_context: "purchase", debit_account: "6271", credit_account: "" }];
    expect(validator.schemas.create.safeParse(line({ is_billable: false, posting_rules: rulesIn })).success).toBe(false);
    expect(validator.schemas.aiUpdate.safeParse({ dictionary_item_id: "22222222-2222-2222-2222-222222222222", posting_rules: rulesIn }).success).toBe(false);
  });

  test("billable defaults to whether the line has a Sale rule", () => {
    expect(dictionaryPosting.billableDefault([purchase()])).toBe(false);
    expect(dictionaryPosting.billableDefault([purchase(), sale()])).toBe(true);
  });

  test("the HTTP middleware answers with the rule's own sentence, not 'Invalid body'", async () => {
    const res = await request(appFor(() => fakeClient()))
      .post("/")
      .set("x-grants", "MOD-05:create")
      .send(line({ is_billable: true, posting_rules: [purchase()] }));
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe(dictionaryPosting.RULE_MESSAGES.saleNeeded);
  });
});

describe("the posting suggestion proposes the Sale rule a billable line needs (D4)", () => {
  const answer = { direction: "EXPENSE", is_disbursement: false, vat_treatment: "STANDARD", postings: [{ context: "purchase", debit: "6271", credit: "4011" }] };

  test("a billable own cost gets debit the client, credit class 7 revenue", () => {
    const out = dictionaryPosting.withSaleRule(answer, true);
    expect(out.postings).toContainEqual({ context: "sale", debit: "4111", credit: "706" });
    expect(answer.postings).toHaveLength(1); // the cached answer is not mutated
  });

  test("a billable débours is re-billed through 4731", () => {
    const out = dictionaryPosting.withSaleRule({ ...answer, direction: "DISBURSEMENT", is_disbursement: true }, true);
    expect(out.postings).toContainEqual({ context: "sale", debit: "4111", credit: "4731" });
  });

  test("not billable, or a Sale rule already there: unchanged", () => {
    expect(dictionaryPosting.withSaleRule(answer, false)).toBe(answer);
    const withSale = { ...answer, postings: [...answer.postings, { context: "sale", debit: "4111", credit: "7061" }] };
    expect(dictionaryPosting.withSaleRule(withSale, true)).toBe(withSale);
  });

  test("the suggestion request carries is_billable", () => {
    const r = dictionaryPosting.request.safeParse({ label_fr: "Frais", category: "overhead", is_billable: true });
    expect(r.success).toBe(true);
    expect(r.data.is_billable).toBe(true);
  });
});

/* ── the service ────────────────────────────────────────────────────────── */

/**
 * A pg stand-in: `opts` says which accounts can be posted to, which provider
 * kinds and headings exist, and what the stored line and its rules are.
 */
function fakeClient(opts = {}) {
  const seen = [];
  const postable = new Set(opts.postable || ["4111", "4011", "6271", "7061", "4731"]);
  return {
    seen,
    query: async (sql, params = []) => {
      seen.push({ sql, params });
      if (/FROM chart_of_accounts/.test(sql)) return { rows: params[0].filter((c) => postable.has(c)).map((code) => ({ code })) };
      if (/kind = 'PROVIDER_KIND'/.test(sql)) return { rows: (opts.kinds || ["OTHER"]).includes(params[0]) ? [{ 1: 1 }] : [] };
      if (/kind = 'CLIENT_HEADING'/.test(sql)) return { rows: (opts.headings || []).includes(params[0]) ? [{ 1: 1 }] : [] };
      if (/FROM currency WHERE is_base/.test(sql)) return { rows: [{ code: opts.base || "XAF" }] };
      if (/FROM dictionary_item WHERE "?dictionary_item_id"? = \$1/.test(sql)) return { rows: opts.before ? [opts.before] : [] };
      if (/FROM posting_rule/.test(sql)) return { rows: opts.storedRules || [] };
      return { rows: [] };
    },
  };
}

function appFor(makeClient) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.tenantDb = (fn) => fn(makeClient());
    next();
  });
  a.use(router);
  a.use(errorHandler);
  return a;
}

describe("service checks on create and update", () => {
  const data = (over) => ({ label_fr: "Frais", direction: "EXPENSE", category: "overhead", posting_rules: [purchase()], ...over });

  test("a heading account (706) cannot be posted to, and is named", async () => {
    const c = fakeClient();
    await expect(service.create(c, { data: data({ is_billable: true, posting_rules: [purchase(), sale("4111", "706")] }), actor: {} }))
      .rejects.toMatchObject({ code: "ACCOUNT_NOT_POSTABLE", message: expect.stringContaining("Account 706 cannot be posted to") });
  });

  test("a provider kind added in Settings is accepted; one not in the list is refused in plain words (FD-03)", async () => {
    await expect(service.create(fakeClient({ kinds: ["OTHER"] }), { data: data({ provider_kind: "WAREHOUSE" }), actor: {} }))
      .rejects.toMatchObject({ code: "PROVIDER_KIND_UNKNOWN" });
    // Past the check: it fails later, on the fake's empty insert, not on the kind.
    await expect(service.create(fakeClient({ kinds: ["WAREHOUSE"] }), { data: data({ provider_kind: "WAREHOUSE" }), actor: {} }))
      .rejects.not.toMatchObject({ code: "PROVIDER_KIND_UNKNOWN" });
  });

  test("a patch that only ticks Billable is checked against the rules on file (FD-01)", async () => {
    const before = { dictionary_item_id: "i1", code: "#E002", direction: "EXPENSE", is_billable: false, label_fr: "Frais bancaires" };
    const c = fakeClient({ before, storedRules: [purchase()] });
    await expect(service.update(c, { id: "i1", patch: { is_billable: true }, actor: {} }))
      .rejects.toMatchObject({ code: "POSTING_RULES_INVALID", message: dictionaryPosting.RULE_MESSAGES.saleNeeded });
  });

  test("a heading retired since does not block an edit of the name (FD-04)", async () => {
    const before = { dictionary_item_id: "i1", code: "#E002", direction: "EXPENSE", is_billable: false, label_fr: "Frais", client_heading_ref_id: "h-retired" };
    const c = fakeClient({ before, headings: [] });
    await service.update(c, { id: "i1", patch: { label_fr: "Frais bancaires", client_heading_ref_id: "h-retired" }, actor: {} }).catch(() => {});
    expect(c.seen.some((q) => /CLIENT_HEADING/.test(q.sql))).toBe(false);
    // A heading that CHANGED to a retired one is refused, in plain words.
    await expect(service.update(fakeClient({ before, headings: [] }), { id: "i1", patch: { client_heading_ref_id: "h-other" }, actor: {} }))
      .rejects.toMatchObject({ code: "CLIENT_HEADING_RETIRED", message: expect.stringMatching(/^That client heading is no longer in use/) });
  });
});

/* ── the import ─────────────────────────────────────────────────────────── */

describe("import rows (FD-01, FD-05, FD-12)", () => {
  const ctx = {
    accounts: new Set(["6271", "4011", "4111", "7061", "4731"]),
    refs: { UNIT: new Set(["CONTAINER_20"]), SUBCATEGORY: new Set(["THC"]), PROOF_SOURCE: new Set(["PORT_TERMINAL"]), PROVIDER_KIND: new Set(["OTHER", "WAREHOUSE"]) },
    existingLabels: new Map([["frais bancaires", "#E002"]]),
  };
  const row = (over) => ({ label_fr: "Frais portuaires", category: "overhead", direction: "EXPENSE", purchase_debit: "6271", purchase_credit: "4011", ...over });

  test("Billable Y with no Sale rule is rejected; blank follows the rules", () => {
    expect(rules.validateImportRow(row({ is_billable: "Y" }), ctx).reasons.join(" ")).toMatch(/Billable is Y but there is no Sale rule/);
    expect(rules.validateImportRow(row({}), ctx).data.is_billable).toBe(false);
    expect(rules.validateImportRow(row({ sale_debit: "4111", sale_credit: "7061" }), ctx).data.is_billable).toBe(true);
  });

  test("a name already in the dictionary is reported with its code", () => {
    expect(rules.validateImportRow(row({ label_fr: "Frais Bancaires" }), ctx).reasons).toContain("Already in the dictionary as #E002");
  });

  test("units, sub-categories, proof sources and provider kinds come from the company's lists", () => {
    const res = rules.validateImportRow(row({ unit_of_measure: "PALLET", provider_kind: "WAREHOUSE" }), ctx);
    expect(res.reasons).toEqual([expect.stringMatching(/^Unit "PALLET" is not in your list/)]);
    expect(rules.validateImportRow(row({ provider_kind: "WAREHOUSE" }), ctx).data.provider_kind).toBe("WAREHOUSE");
  });

  test("no message a person reads carries a dash", () => {
    const res = rules.validateImportRow(row({ purchase_debit: "", purchase_credit: "" }), ctx);
    for (const m of res.reasons) expect(m).not.toMatch(/[—–]/);
    expect(rules.proofMessage({ code: "#D263", label_en: "Port charges", receipt_requirement: "ALWAYS_REQUIRED" }, { amount: 85000 })).not.toMatch(/[—–]/);
  });
});

/* ── Spend (FD-10, D5) ──────────────────────────────────────────────────── */

describe("spend: only the lenses the reader holds, in one currency", () => {
  function spendClient() {
    const seen = [];
    return {
      seen,
      query: async (sql, params = []) => {
        seen.push({ sql, params });
        if (/FROM currency WHERE is_base/.test(sql)) return { rows: [{ code: "XAF" }] };
        if (/FROM dictionary_item di/.test(sql) && /WHERE di.dictionary_item_id/.test(sql)) return { rows: [{ dictionary_item_id: "i1", code: "#E002", direction: "EXPENSE", currency: "EUR" }] };
        if (/FROM costing_line cl/.test(sql) && /GROUP BY 1, 2, 3/.test(sql)) {
          return { rows: [
            { month: "2026-11", currency: "XAF", rate: "1", amount: "1000", count: "1" },
            { month: "2026-11", currency: "EUR", rate: "655.957", amount: "10", count: "2" },
          ] };
        }
        if (/FROM cost_entry ce/.test(sql) && /GROUP BY 1/.test(sql)) return { rows: [{ month: "2026-11", amount: "500", count: "1" }] };
        return { rows: [] };
      },
    };
  }

  test("costings in EUR are converted at the rate stored on them, and summed with XAF", async () => {
    const c = spendClient();
    const r = await service.spend(c, "i1", { from: "2026-11-01", to: "2026-11-30" }, { costings: true, purchaseOrders: false, cashRequests: false, actual: true });
    expect(r.currency).toBe("XAF");
    expect(r.item.currency).toBe("XAF");
    expect(r.totals.estimated).toBeCloseTo(1000 + 10 * 655.957, 3);
    expect(r.totals.actual).toBe(500);
    expect(r.hidden).toEqual(["committed"]);
    // The committed lens was never read, not read and hidden.
    expect(c.seen.some((q) => /purchase_order_item/.test(q.sql) && /GROUP BY/.test(q.sql))).toBe(false);
  });

  test("without finance visibility the ledger is not read", async () => {
    const c = spendClient();
    const r = await service.spend(c, "i1", {}, { costings: false, purchaseOrders: false, cashRequests: false, actual: false });
    expect(r.hidden).toEqual(["estimated", "committed", "actual"]);
    expect(r.totals).toMatchObject({ estimated: 0, committed: 0, actual: 0 });
    expect(r.documents).toEqual([]);
    expect(c.seen.some((q) => /FROM cost_entry/.test(q.sql))).toBe(false);
  });
});

/* ── X-01: the rail pages ───────────────────────────────────────────────── */

describe("GET /financial-dictionary pages when the rail sends limit (X-01)", () => {
  function listClient(total = 215) {
    const seen = [];
    return {
      seen,
      query: async (sql, params = []) => {
        seen.push({ sql, params });
        return { rows: [{ dictionary_item_id: "a", code: "#D051", full_count: String(total) }, { dictionary_item_id: "b", code: "#D052", full_count: String(total) }] };
      },
    };
  }

  // Through the controller: the route's pick-list gate is pick-list.test.js's.
  async function list(query, client) {
    const headers = {};
    let body;
    const res = { set: (k, v) => { headers[k.toLowerCase()] = v; return res; }, setHeader: (k, v) => { headers[k.toLowerCase()] = v; }, header: (k, v) => { headers[k.toLowerCase()] = v; return res; }, json: (b) => { body = b; return res; } };
    let err = null;
    await controller.list({ query, tenantDb: (fn) => fn(client) }, res, (e) => { err = e; });
    if (err) throw err;
    return { headers, body };
  }

  test("the page, the true total on X-Total-Count, and the bounds bound as parameters", async () => {
    const client = listClient();
    const res = await list({ limit: "50", offset: "50", direction: "expense", include_inactive: "true", q: "bank" }, client);
    expect(res.headers["x-total-count"]).toBe("215");
    expect(res.body.data.map((r) => r.code)).toEqual(["#D051", "#D052"]);
    expect(res.body.data[0]).not.toHaveProperty("full_count");
    const q = client.seen.find((s) => /FROM dictionary_item di/.test(s.sql));
    expect(q.params.slice(0, 2)).toEqual([50, 50]);
    expect(q.params).toContain("EXPENSE");
    expect(q.params).toContain("%bank%");
    // include_inactive lists the deactivated lines too (FD-08).
    expect(q.sql).not.toMatch(/di\.is_active = true/);
  });

  test("without limit, the bare list a picker reads, with no total header", async () => {
    const client = listClient();
    const res = await list({}, client);
    expect(res.headers["x-total-count"]).toBeUndefined();
    expect(Array.isArray(res.body.data)).toBe(true);
    // The WHOLE list: it used to stop at page()'s 50 of 215, so payroll's and
    // any picker's "every line" had none of the Expense or Revenue lines.
    const q = client.seen.find((s) => /FROM dictionary_item di/.test(s.sql));
    expect(q.params.slice(0, 2)).toEqual([null, 0]);
  });
});

/* ── X-04: the renamed seeded lines still read as siblings ──────────────── */

describe("the parenthesised names of seed 909996 are sibling suffixes (X-04)", () => {
  const { dictionarySibling } = require("@praxis/shared");
  test.each([
    ["Bank Caution (Client Account)", "Bank Caution"],
    ["Caution bancaire (pour compte client)", "Caution bancaire"],
    ["Transport (charge propre)", "Transport"],
    ["Permanent Deposit Fees (PDF) (Deposit)", "Permanent Deposit Fees (PDF)"],
    ["Bank Caution — Client Account", "Bank Caution"],
  ])("%s has the base %s", (label, base) => {
    expect(dictionarySibling.hasSiblingSuffix(label)).toBe(true);
    expect(dictionarySibling.baseLabel(label)).toBe(base);
  });

  test("an acronym in parentheses is not a suffix", () => {
    expect(dictionarySibling.hasSiblingSuffix("Permanent Deposit Fees (PDF)")).toBe(false);
  });
});
