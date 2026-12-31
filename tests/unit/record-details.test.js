"use strict";

/**
 * A record's details (src/modules/record_details): who created it and when, who
 * changed it last, who approved or posted it, and a client's last activity.
 *
 * "This field is seen only by those with approval rights on that module. Normal
 * work or view do not see these new fields we are displaying." (owner, 30/12/2026)
 *
 * So the server is asked, through the real login and the real gate, by people who
 * hold every other right there is. What a database answers is in
 * tests/integration/record-details.test.js.
 */

let mockGrants = {};
let mockAuthUser = null;
let mockBranches = [];

jest.mock("../../src/shared/cache/identity-cache", () => ({
  getAuthUser: async () => mockAuthUser,
  getGrants: async (_client, { module }) => mockGrants[module] || [],
  getUserScopeClosure: async () => mockBranches,
  getUserCapabilities: async () => ({ capabilities: [], is_line_manager: false }),
}));

require("../../src/shared/http/async-safe");
const express = require("express");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { config } = require("../../src/config/env");
const { errorHandler } = require("../../src/middleware/error-handler");
const { ACTION_COLUMN } = require("../../src/middleware/rbac");
const features = require("../../src/shared/http/feature-modules");
const { KINDS } = require("../../src/shared/records/kinds");
const { MODULE_NAMES } = require("@praxis/shared").moduleNames;
const { buildCatalogue } = require("../../scripts/db/check-query-columns");
const { router, basePath } = require("../../src/modules/record_details/record_details.routes");
const { hasDetails } = require("../../src/modules/record_details/record_details.service");
const { ENTERED_BY, namesOf } = require("../../src/modules/record_details/record_details.repo");
const DECISIONS = require("../../src/modules/record_details/record_details.decisions");
const activity = require("../../src/modules/record_details/record_details.activity");

const ID = "91ccc9ef-0000-4000-8000-000000000001";
const DAY = "2027-01-05T09:00:00.000Z";

/** A company whose every record was entered on that day, with these features off. */
let asked;
let off;
let candidate;
const db = {
  query: async (sql) => {
    asked.push(sql);
    if (/FROM feature_state/.test(sql)) return { rows: off.map((feature_key) => ({ feature_key, state: "off" })) };
    if (/ AS entered_by/.test(sql)) return { rows: [{ created_at: new Date(DAY), entered_by: null, decided: false }] };
    if (/FROM job_applicant/.test(sql)) return { rows: [candidate] };
    return { rows: [] };
  },
};
/** Whether anything about a record was read, rather than about the person asking. */
const readARecord = () => asked.some((sql) => / AS entered_by|ledger_seen|record_change|email_message/.test(sql));

const app = express();
app.use((req, _res, next) => {
  req.identityDb = (fn) => fn(db);
  req.tenantDb = (fn) => fn(db);
  next();
});
app.use(basePath, router);
app.use(errorHandler);

const ask = (kind, id = ID) => request(app).get(`${basePath}/${kind}/${id}`)
  .set("Authorization", `Bearer ${jwt.sign({ sub: "u-1", typ: "access" }, config.JWT_ACCESS_SECRET, { expiresIn: "5m" })}`);

const EVERYTHING = Object.fromEntries(Object.values(ACTION_COLUMN).map((column) => [column, true]));
const ALL_BUT_APPROVE = { ...EVERYTHING, can_approve: false };
const signIn = (grants, { ceo = false } = {}) => {
  mockGrants = grants;
  mockAuthUser = { user_id: "u-1", email: "staff@tenant.test", status: "ACTIVE", role_ids: ["r-1"], is_ceo: ceo };
};

beforeEach(() => {
  asked = [];
  off = [];
  candidate = { applicant_id: ID, vacancy_id: null, vacancy_scope_id: null };
  mockGrants = {};
  mockAuthUser = null;
  mockBranches = [];
});

const shown = Object.keys(KINDS).filter(hasDetails);

describe("who may read a record's details", () => {
  it.each(shown)("%s: whoever approves there, and nobody without that right, whatever else they hold", async (kind) => {
    const id = KINDS[kind].pk === "code" ? "XAF" : ID;
    const everywhere = Object.fromEntries(Object.keys(MODULE_NAMES).map((key) => [key, [EVERYTHING]]));

    signIn({ ...everywhere, [KINDS[kind].module]: [ALL_BUT_APPROVE] });
    const refused = await ask(kind, id);
    expect([refused.status, refused.body.error.code]).toEqual([403, "PERMISSION_DENIED"]);
    expect(refused.body).not.toHaveProperty("data");
    expect(readARecord()).toBe(false);

    signIn({ [KINDS[kind].module]: [{ can_read: true, can_approve: true }] });
    const answered = await ask(kind, id);
    expect(answered.status).toBe(200);
    expect(answered.body.data).toMatchObject({ created: { at: DAY, by: null }, changed: { at: DAY, by: null, outside: false }, decided: null });
  });

  it("the CEO, who holds no right by name", async () => {
    signIn({}, { ceo: true });
    expect((await ask("invoice")).status).toBe(200);
  });

  it("nobody who is not signed in", async () => {
    const res = await request(app).get(`${basePath}/client/${ID}`);
    expect(res.status).toBe(401);
    expect(asked).toEqual([]);
  });

  it("somebody kept to their branches: no candidate for another branch's vacancy, as on the candidate's page", async () => {
    signIn({ "MOD-11": [EVERYTHING] });
    mockBranches = ["branch-douala"];
    for (const [branch, status] of [["branch-douala", 200], ["branch-kribi", 404], [null, 200]]) {
      candidate = { applicant_id: ID, vacancy_id: "v-1", vacancy_scope_id: branch };
      expect([branch, (await ask("applicant")).status]).toEqual([branch, status]);
    }
  });

  // The first request here loads the whole app, which alone passes 15 seconds on a slow machine.
  it("nobody at all, for a module switched off for the company", async () => {
    const fleet = [...features.featureGates().get("MOD-39")].filter(Boolean);
    expect(fleet.length).toBeGreaterThan(0);
    signIn({ "MOD-39": [EVERYTHING] });
    expect((await ask("vehicle")).status).toBe(200);
    asked = [];
    off = fleet;
    for (const ceo of [false, true]) {
      signIn({ "MOD-39": [EVERYTHING] }, { ceo });
      expect((await ask("vehicle")).status).toBe(403);
    }
    expect(readARecord()).toBe(false);
  }, 60_000);

  /**
   * A module is off when all its routes sit behind features that are off
   * (shared/http/feature-modules.js). This route sits behind none and serves every
   * module, so naming them on it would switch them all back on.
   */
  it("and the route names no module, so none reads as switched on because of it", () => {
    expect([...features.moduleKeysOfRouter(router)]).toEqual([]);
  });
});

describe("what is a record here", () => {
  beforeEach(() => signIn({}, { ceo: true }));

  it.each(["nothing", "final_invoice", "constructor", "document_vault", "app_user"])("%s is not one: 404", async (kind) => {
    expect((await ask(kind)).status).toBe(404);
    expect(readARecord()).toBe(false);
  });

  it("an id that cannot be one is 404, and never a query that fails", async () => {
    for (const id of ["1", "abc", "91ccc9ef", "XAF"]) expect((await ask("client", id)).status).toBe(404);
    expect(readARecord()).toBe(false);
    expect((await ask("currency", "XAF")).status).toBe(200);
  });

  it("goes by every name its papers have in the trail", () => {
    expect(namesOf("invoice", ID)).toEqual(expect.arrayContaining([`invoice:${ID}`, `final_invoice:${ID}`, `credit_note:${ID}`]));
    expect(namesOf("client", ID)[0]).toBe(`client:${ID}`);
  });
});

describe("a client's and a supplier's last activity", () => {
  const sourcesRead = () => asked.filter((sql) => / AS what/.test(sql)).join(" ");

  it("is asked of the modules the reader may open, and of no other", async () => {
    signIn({ "MOD-03": [EVERYTHING], "MOD-29": [{ can_read: true }], "MOD-51": [{ can_read: false, can_create: true }] });
    // Nothing found, but there are others they may not open: "none" would be a guess.
    expect((await ask("client")).body.data).not.toHaveProperty("last_activity");
    expect(sourcesRead()).toMatch(/dossier_visible/);
    expect(sourcesRead()).not.toMatch(/invoice|quotation|payment_receipt|client_message/);
    // Email is a module of its own, and nobody named it.
    expect(asked.join(" ")).not.toMatch(/email_message/);
  });

  it("asks nothing when they may open none, and still says the rest", async () => {
    signIn({ "MOD-04": [EVERYTHING] });
    const { body } = await ask("supplier");
    expect(body.data).toMatchObject({ created: { at: DAY } });
    expect(body.data).not.toHaveProperty("last_activity");
    expect(sourcesRead()).toBe("");
  });

  it("is none, once every one of them was looked at", async () => {
    signIn({}, { ceo: true });
    for (const kind of Object.keys(activity.SOURCES)) expect((await ask(kind)).body.data).toHaveProperty("last_activity", null);
  });

  it("is said of them alone", async () => {
    signIn({}, { ceo: true });
    expect(Object.keys(activity.SOURCES)).toEqual(["client", "supplier"]);
    expect((await ask("invoice")).body.data).not.toHaveProperty("last_activity");
  });

  it.each(Object.values(activity.SOURCES).flat())("$what is told by a module that exists ($module)", ({ module }) => {
    expect(Object.keys(MODULE_NAMES)).toContain(module);
  });
});

/**
 * A table, a column or an act misspelt here would fail on nobody's screen: the
 * page would only stop saying who approved. The statuses are checked against the
 * database's own list in the integration suite.
 */
describe("what is read of a record", () => {
  const cat = buildCatalogue();
  const at = (p) => require(`../../src/modules/${p}`);

  it.each(Object.entries(ENTERED_BY))("%s keeps who entered it in %s", (kind, column) => {
    expect([kind, cat.tables.get(KINDS[kind].table).has(column)]).toEqual([kind, true]);
  });

  it.each(Object.entries(DECISIONS))("%s: its approval stands on a column it has", (kind, { stands, says }) => {
    expect(["APPROVED", "POSTED"]).toContain(says);
    const [, column] = /(\w+) (?:IN|=) /.exec(stands);
    expect([kind, column, cat.tables.get(KINDS[kind].table).has(column)]).toEqual([kind, column, true]);
  });

  /** The acts whose name the module makes from the new status. */
  const MADE = {
    "costing.approved_locked": () => at("costing/costing/costing.events").statusChange("APPROVED_LOCKED"),
    "cash_request.approved": () => at("costing/cash_request/cash_request.events").transition("APPROVED"),
    "purchase_request.approved": () => at("procurement/purchase_request/purchase_request.events").transition("APPROVED"),
    "purchase_order.approved_locked": () => at("procurement/purchase_order/purchase_order.events").transition("APPROVED_LOCKED"),
    "treasury_transfer.approved": () => at("treasury/treasury_transfer/treasury_transfer.events").APPROVED,
    "client.application_approved": () => at("master/client_application/client_application.events").APPROVED,
    "costing.version_approved": () => at("costing/costing/costing.events").VERSION_APPROVED,
    "supplier_invoice.posted": () => at("procurement/supplier_invoice/supplier_invoice.events").POSTED,
    "invoice.posted": () => at("finance/final_invoice/final_invoice.events").POSTED,
    "credit_note.posted": () => at("finance/credit_note/credit_note.events").POSTED,
    "receipt.posted": () => at("finance/smart_receivables/smart_receivables.events").POSTED,
    "journal.posted": () => at("finance/journal_entry/journal_entry.events").POSTED,
    "journal.reversed": () => at("finance/journal_entry/journal_entry.events").REVERSED,
    "debt.approved": () => at("finance/debt/debt.events").APPROVED,
    "leave_allowance.decided": () => at("hr/leave_allowance/leave_allowance.events").DECIDED,
    "payroll.status_changed": () => at("hr/payroll/payroll.events").STATUS_CHANGED,
    "hr_sanction.approved": () => at("hr/hr_sanction/hr_sanction.events").APPROVED,
  };
  /** The others are written out where they happen, or put together from the paper's name (operations/_shared/paper-approval.js). */
  const WRITTEN = {
    "quotation.approved": "commercial/quotation/quotation.service.js",
    "tax_declaration.approved": "finance/tax_declaration/tax_declaration.service.js",
    "payroll.advance_request_approved": "hr/payroll/advance_request.service.js",
  };
  const PUT_TOGETHER = ["transit_order.approved", "delivery_note.approved"];

  it.each(Object.values(DECISIONS).flatMap((d) => d.acts))("the trail has a line called %s", (act) => {
    if (MADE[act]) return expect(MADE[act]()).toBe(act);
    if (WRITTEN[act]) {
      const source = require("fs").readFileSync(require.resolve(`../../src/modules/${WRITTEN[act]}`), "utf8");
      return expect(source).toContain(`"${act}"`);
    }
    return expect(PUT_TOGETHER).toContain(act);
  });
});
