/**
 * A new role does not see salaries (PEO-59), and every word that hides a field
 * hides it (PEO-60). Owner decision, 24/12/2026.
 *
 * A field with no rule is shown. So a role an organisation made for its
 * accountant read every salary as soon as it could open Staff.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const mockSeen = [];
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  invalidateGrants: jest.fn(async () => { mockSeen.push("invalidated"); }),
}));
const roles = require("../../src/modules/security/iam_role/iam_role.service");
const identity = require("../../src/shared/cache/identity-cache");
const payrollPay = require("../../src/modules/hr/payroll/payroll.pay");

/** A tiny database: enough of `role`, `permission` and `field_visibility` to create a role in. */
function db({ sourceRules = [], failOn } = {}) {
  const rules = new Map(sourceRules.map(([key, v]) => [`src|${key}`, v]));
  const log = [];
  return {
    log,
    of: (role) => Object.fromEntries([...rules].filter(([k]) => k.startsWith(`${role}|`)).map(([k, v]) => [k.split("|")[1], v])),
    query: jest.fn(async (text, params = []) => {
      const sql = String(text);
      log.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
      if (failOn && failOn.test(sql)) throw new Error("refused");
      if (/SELECT code FROM role/.test(sql)) return { rows: [{ code: "FINANCE" }] };
      if (/INSERT INTO role/.test(sql)) return { rows: [{ role_id: "new", name: "Payroll Clerk", code: "PAYROLL_CLERK" }] };
      if (/DELETE FROM field_visibility WHERE role_id/.test(sql)) {
        for (const k of [...rules.keys()]) if (k.startsWith(`${params[0]}|`)) rules.delete(k);
        return { rows: [], rowCount: 0 };
      }
      if (/INSERT INTO field_visibility/.test(sql) && /SELECT \$2/.test(sql)) {
        for (const [k, v] of [...rules]) if (k.startsWith(`${params[0]}|`)) rules.set(`${params[1]}|${k.split("|")[1]}`, v);
        return { rows: [], rowCount: 1 };
      }
      if (/INSERT INTO field_visibility/.test(sql)) {
        const k = `${params[0]}|${params[1]}`;
        if (!rules.has(k)) rules.set(k, "masked");
        return { rows: [], rowCount: 1 };
      }
      if (/FROM role/.test(sql)) return { rows: [{ role_id: "src", name: "Accountant", code: "ACCOUNTANT", is_system: true }] };
      return { rows: [], rowCount: 0 };
    }),
  };
}
const CEO = { user_id: "u1", is_ceo: true };

describe("a new role starts with the salary hidden", () => {
  it("made empty: the rule is written in the same transaction as the role", async () => {
    const client = db();
    await roles.create(client, { data: { name: "Payroll Clerk" }, actor: CEO });
    expect(client.of("new")).toEqual({ "employee.salary": "masked" });
    const at = (re) => client.log.findIndex((l) => re.test(l));
    expect(at(/^BEGIN/)).toBeLessThan(at(/INSERT INTO role/));
    expect(at(/INSERT INTO field_visibility/)).toBeLessThan(at(/^COMMIT/));
  });

  it("is not made at all when the rule cannot be written", async () => {
    const client = db({ failOn: /INSERT INTO field_visibility/ });
    await expect(roles.create(client, { data: { name: "Payroll Clerk" }, actor: CEO })).rejects.toThrow("refused");
    expect(client.log).toContain("ROLLBACK");
    expect(client.log).not.toContain("COMMIT");
  });

  it("copied from a role with no rule: still hidden, and the copy's own rules are kept", async () => {
    const client = db({ sourceRules: [["dossier.margin", "masked"]] });
    await roles.create(client, { data: { name: "Payroll Clerk", from_role_id: "src" }, actor: CEO });
    expect(client.of("new")).toEqual({ "dossier.margin": "masked", "employee.salary": "masked" });
  });

  it("copied from a role somebody chose to show salaries to: shown", async () => {
    const client = db({ sourceRules: [["employee.salary", "visible"]] });
    await roles.create(client, { data: { name: "Payroll Clerk", from_role_id: "src" }, actor: CEO });
    expect(client.of("new")).toEqual({ "employee.salary": "visible" });
  });
});

describe("the starter roles start the same", () => {
  const seeds = path.join(__dirname, "../../migrations/seeds");
  const read = (f) => fs.readFileSync(path.join(seeds, f), "utf8");
  it("every starter role but CEO, HR and Super Admin is given the rule", () => {
    const events = read("9020_seed_rbac_events.sql");
    const block = events.slice(events.indexOf("INSERT INTO role (code"), events.indexOf("INSERT INTO field_visibility"));
    const starters = [...block.matchAll(/^\s*\('([A-Z_]+)'/gm)].map((m) => m[1]);
    const already = [...events.matchAll(/\('([A-Z_]+)','employee\.salary'\)/g)].map((m) => m[1]);
    const seed = read("90999994_seed_salary_hidden_starter_roles.sql").split("-- DOWN")[0];
    const now = [...seed.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
    expect(starters).toContain("ACCOUNTANT");
    expect([...already, ...now, "CEO", "HR", "SUPER_ADMIN"].sort()).toEqual([...starters].sort());
  });
});

describe("a field set to Hidden is hidden (PEO-60)", () => {
  // What Postgres would answer, for the two spellings of the rule.
  const rowsFor = (sql, visibility) => {
    const hides = /visibility <> 'visible'/.test(sql) ? visibility !== "visible" : visibility === "masked";
    return { rows: hides ? [{ field_key: "employee.salary" }] : [] };
  };
  it.each([["masked", true], ["hidden", true], ["visible", false]])("%s", async (visibility, hides) => {
    const client = { query: jest.fn(async (sql) => rowsFor(String(sql), visibility)) };
    const keys = await identity.getMaskedFieldKeys(client, "u-clerk");
    expect(keys.includes("employee.salary")).toBe(hides);
  });
  it("for Praxis AI reading a payroll too", async () => {
    const client = { query: jest.fn(async (sql) => (/field_visibility/.test(String(sql)) ? rowsFor(String(sql), "hidden") : { rows: [] })) };
    const run = { items: [{ employee_id: "e1", employee_name: "A", gross: 100, net_pay: 80 }] };
    const out = await payrollPay.forAssistant(client, run, { user_id: "u-clerk" });
    expect(out.pay_hidden).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/100|80/);
  });
});
