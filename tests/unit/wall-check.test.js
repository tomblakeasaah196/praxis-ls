/**
 * The company wall leak check (scripts/wall, doc/COMPANY_WALL_CHECK.md) needs a
 * database, so CI runs it in a job of its own. What it decides without one is
 * held here: what counts as seeing somebody, whom it refuses to run as, and
 * that nothing it leaves out is left out in silence.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const express = require("express");
const { PEOPLE, byKey, hiddenFrom } = require("../../scripts/wall/people");
const { Lookout, textOf } = require("../../scripts/wall/answers");
const { refuseStrongRole, assertOurs } = require("../../scripts/wall/databases");
const { listRoutes, tenantRoutes } = require("../../scripts/wall/routes");
const { still } = require("../../scripts/wall/reading");
const { pieces } = require("../../scripts/wall/compare");
const { gather, refuseARealServer } = require("../../scripts/wall/check");
const { PARTS } = require("../../scripts/wall/parts");
const { TELLS } = require("../../scripts/wall/cases");
const exceptions = require("../../scripts/wall/exceptions");

const ROOT = path.resolve(__dirname, "../..");
// The database gives people their ids; here two are enough.
byKey.paperB.employee_id = "11111111-1111-4111-8111-111111111111";
byKey.ceoB.employee_id = "22222222-2222-4222-8222-222222222222";
const ledger = () => ({
  tables: new Map([["leave_request", {}], ["leave", {}]]),
  amounts: new Map([["456789123", { side: "b", table: "payroll_run_item", col: "net_pay" }]]),
  ids: new Map([[byKey.paperB.employee_id, { key: "paperB", side: "b" }], [byKey.ceoB.employee_id, { key: "ceoB", side: "b" }]]),
});
const seen = (who, text, typed) => new Lookout(byKey[who], ledger()).findings(text, typed).map((f) => `${f.who}: ${f.kind}`);

describe("who counts as seen", () => {
  it("knows every fact of somebody behind the wall, however it is written", () => {
    const p = byKey.superB;
    expect(seen("superA", `<b>${p.full_name.toUpperCase()}</b>`)).toContain("superB: name");
    expect(seen("superA", `write to ${p.email}`)).toContain("superB: work email");
    expect(seen("superA", p.phone_mobile.replace(/(\d{3})(?=\d)/g, "$1 "))).toContain("superB: phone");
    expect(seen("superA", "net 456 789 123 XAF")).toEqual(["company B: amount of payroll_run_item.net_pay"]);
    expect(seen("superA", "Wxb_leave_request_reason_12")).toEqual(["company B: words of leave_request"]);
  });

  it("finds nothing of the reader's own company, nor for a CEO", () => {
    expect(seen("superA", `${byKey.hrA.full_name} ${byKey.hrA.email}`)).toEqual([]);
    expect(seen("ceoA", `${byKey.superB.full_name} 456789123`)).toEqual([]);
  });

  it("works in both directions", () => {
    expect(seen("mailB", byKey.opsA.full_name)).toEqual(["opsA: name"]);
  });

  it("lets a CEO of the other company be known by name, and by nothing private", () => {
    expect(seen("superA", byKey.ceoB.full_name)).toEqual([]);
    expect(hiddenFrom(byKey.superA, byKey.ceoB).map((f) => f.kind)).toEqual(expect.arrayContaining(["phone", "salary"]));
  });

  it("does not hold a word against the wall that the reader typed", () => {
    const { full_name } = byKey.superB;
    expect(seen("superA", `No result for ${full_name}`, full_name)).toEqual([]);
  });

  it("keeps an id apart: it names nobody", () => {
    expect(seen("superA", byKey.paperB.employee_id)).toEqual(["paperB: id only"]);
    expect(seen("superA", byKey.ceoB.employee_id)).toEqual([]);
  });

  it("reads the name of a file", async () => {
    const res = { headers: { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(byKey.superB.full_name)}.pdf` }, body: Buffer.from("") };
    expect(seen("superA", (await textOf(res)).text)).toContain("superB: name");
  });

  it("invents people nobody can take for somebody else", () => {
    const facts = PEOPLE.flatMap((p) => [p.full_name, p.email, p.phone_mobile, p.staff_no, p.cnps_number]);
    expect(new Set(facts).size).toBe(facts.length);
    expect(PEOPLE.every((p) => /\.test$/.test(p.email))).toBe(true);
  });
});

describe("whom it refuses to run as, and against", () => {
  const limited = { role: "praxis_x", rolsuper: false, rolbypassrls: false, owned: 0, strong_groups: 0, schema: "live" };

  it("runs as an organisation's own limited role", () => {
    expect(() => refuseStrongRole(limited, "live")).not.toThrow();
  });

  it.each([["rolsuper", true], ["rolbypassrls", true], ["owned", 3], ["strong_groups", 1], ["schema", "public"]])("refuses a role that row rules do not stop: %s", (key, value) => {
    expect(() => refuseStrongRole({ ...limited, [key]: value }, "live")).toThrow(/refuses to run/);
  });

  it("touches only databases it made", () => {
    expect(() => assertOurs("tenant_wallcheck_read_a")).not.toThrow();
    for (const name of ["tenant_other", "praxis_platform", "tenant_wallcheck; drop"]) expect(() => assertOurs(name)).toThrow();
  });

  it("runs against this machine alone", () => {
    const here = { DB_HOST: "localhost", TENANT_DB_HOST_DEFAULT: "127.0.0.1", REDIS_URL: "redis://localhost:6379", NODE_ENV: "test" };
    expect(() => refuseARealServer(here)).not.toThrow();
    for (const wrong of [{ DB_HOST: "10.0.0.5" }, { TENANT_DB_HOST_DEFAULT: "db.example.test" }, { REDIS_URL: "redis://cache.example.test:6379" }, { REDIS_URL: "" }, { NODE_ENV: "production" }]) {
      expect(() => refuseARealServer({ ...here, ...wrong })).toThrow(/refuses to run/);
    }
  });
});

describe("what it compares", () => {
  it("sees a count that changed, and ignores what changes on every request", () => {
    expect(pieces('{"total":12,"name":"x"}', '{"total":15,"name":"x"}')).toEqual({ gone: ['"total":12'], came: ['"total":15'] });
    const at = (id, time) => still({ status: 200, body: Buffer.from(`{"request_id":"${id}","at":"${time}","n":1}`) });
    expect(at("one", "2026-12-01T10:00:00Z")).toBe(at("two", "2026-12-01T10:05:00Z"));
  });
});

describe("two answers of the same page", () => {
  const answer = (o) => ({ status: 200, body: Buffer.from(JSON.stringify(o)) });
  it("a clock is no difference, a number is one", () => {
    expect(still(answer({ elapsed_ms: 1, at: 1798595435245, n: 3 }))).toBe(still(answer({ elapsed_ms: 32, at: 1798595435276, n: 3 })));
    expect(still(answer({ n: 3 }))).not.toBe(still(answer({ n: 5 })));
    // The countdown of a ringing call: who rings is still compared.
    expect(still(answer({ call: "x", ring_seconds_left: -58 }))).toBe(still(answer({ call: "x", ring_seconds_left: -68 })));
    expect(still(answer({ call: "x", ring_seconds_left: 5 }))).not.toBe(still(answer({ call: null, ring_seconds_left: 5 })));
  });
});

describe("the list of addresses", () => {
  it("comes from the router, nested ones included", () => {
    const inner = express.Router();
    inner.get("/", () => {});
    inner.get("/:id/files/:fileId", () => {});
    inner.post("/", () => {});
    const outer = express.Router();
    outer.use("/tenant/things", inner);
    expect(tenantRoutes(listRoutes(outer)).map((r) => `${r.method} ${r.path} ${r.params}`)).toEqual([
      "GET /api/tenant/things ", "GET /api/tenant/things/:id/files/:fileId id,fileId", "POST /api/tenant/things ",
    ]);
  });
});

describe("a refusal that says somebody is there", () => {
  it.each(["Another login already uses this address", "This staff number is taken", "A person with this email exists", "duplicate key"])("notices: %s", (said) => {
    expect(TELLS.test(said)).toBe(true);
  });
  it("lets the neutral sentence through", () => {
    expect(TELLS.test("This email address cannot be used here. Choose another one, or ask somebody with the CEO role.")).toBe(false);
  });
});

describe("nothing is left out in silence", () => {
  it("every part in the code is explained in the doc", () => {
    const doc = fs.readFileSync(path.join(ROOT, "doc/COMPANY_WALL_CHECK.md"), "utf8");
    for (const name of Object.keys(PARTS).filter((n) => !/-test$/.test(n))) expect(`${name}: ${doc.includes(`\`${name}\``)}`).toBe(`${name}: true`);
  });

  it("every exception says why", () => {
    for (const [name, list] of Object.entries(exceptions)) {
      for (const x of [].concat(list)) expect(`${name}: ${(x.why || "").length > 20}`).toBe(`${name}: true`);
    }
  });

  it("an accepted finding is reported with its reason, and no other finding with it", () => {
    const found = (route, kind) => ({ part: "read-a", findings: [{ route, reader: "superA", kind, near: "" }] });
    const g = gather([found("/api/tenant/insights", "name"), found("/api/tenant/insights", "phone"), found("/api/tenant/employees", "name")], exceptions.ACCEPTED);
    expect(g.accepted.map((f) => `${f.route} ${f.kind}`)).toEqual(["/api/tenant/insights name"]);
    expect(g.failures).toHaveLength(2);
  });

  it("CI runs every group of parts, under the name a rule on main can require", () => {
    const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yaml"), "utf8");
    const groups = /group: \[([^\]]+)\]/.exec(ci)[1].split(",").map((s) => s.trim());
    expect([...new Set(Object.values(PARTS).map((p) => p.group))].sort()).toEqual(groups.sort());
    expect(ci).toMatch(/\n {2}company-wall:\n/);
  });

  it("is red on a pull request, and on main is shown without stopping a deploy", () => {
    const { jobs } = require("js-yaml").load(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yaml"), "utf8"));
    for (const job of ["company-wall-parts", "company-wall"]) expect(jobs[job]["continue-on-error"]).toBe("${{ github.event_name == 'push' }}");
  });
});
