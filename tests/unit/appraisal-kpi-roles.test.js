"use strict";
/**
 * Appraisals, 16 and 17 Dec 2026 (PRF-01 to PRF-05): a KPI is a number or
 * words, each with a weight that adds up to 100; a target has a unit; a role is
 * filled from the shared role library (or drafted once by Praxis AI from the
 * role name alone); the company default is never given up; and Sales is scored
 * from the leads a person owns.
 */

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async () => "user-1"),
}));
jest.mock("../../src/services/ai/llm.service", () => ({ chat: jest.fn() }));

const llm = require("../../src/services/ai/llm.service");
const kpi = require("../../src/modules/hr/appraisal/appraisal.kpi");
const roles = require("../../src/modules/hr/appraisal/appraisal.roles");
const templates = require("../../src/modules/hr/appraisal/appraisal.template");
const ev = require("../../src/modules/hr/appraisal/appraisal.evidence");
const validator = require("../../src/modules/hr/appraisal/appraisal.validator");
const manifest = require("../../src/modules/hr/appraisal/appraisal.ai");

function fake(handlers) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params = []) => {
      calls.push({ sql, params });
      for (const [re, answer] of handlers) {
        if (re.test(sql)) return typeof answer === "function" ? answer(sql, params) : answer;
      }
      throw new Error(`unexpected query: ${sql.replace(/\s+/g, " ").slice(0, 90)}`);
    }),
  };
}

beforeEach(() => llm.chat.mockReset());

/* ── KPI lines ───────────────────────────────────────────────────────────── */

describe("a KPI line", () => {
  it("in words drops any figure, unit and evidence source", () => {
    expect(kpi.cleanLine({ metric: " Client care ", kind: "text", target_text: "Keeps clients informed", target_value: 5, target_unit: "hours", auto_source: "rule_breaches", weight: 20 }))
      .toEqual({ metric: "Client care", kind: "text", weight: 20, scale_max: 5, target_value: null, target_unit: null, target_text: "Keeps clients informed", auto_source: null });
  });

  it("as a number keeps a known unit and source only, and no words", () => {
    expect(kpi.cleanLine({ metric: "Response", target_value: "1", target_unit: "hours", target_text: "x", auto_source: "nonsense", weight: 30 }))
      .toMatchObject({ kind: "numeric", target_value: 1, target_unit: "hours", target_text: null, auto_source: null });
    expect(kpi.cleanLine({ metric: "Response", target_unit: "fortnights" }).target_unit).toBeNull();
  });

  it("folds role names so spelling and spacing never split one role in two", () => {
    expect(kpi.roleKey("  Opérations   officer ")).toBe(kpi.roleKey("Operations Officer"));
    expect(kpi.roleKey(null)).toBe("");
  });

  it("balances weights to whole numbers that add up to exactly 100", () => {
    expect(kpi.balanceWeights([25, 25, 25, 30])).toEqual([24, 24, 24, 28]);
    expect(kpi.balanceWeights([1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
    expect(kpi.balanceWeights([null, 0, undefined])).toEqual([34, 33, 33]);
  });

  it("a proposal from outside the company has no money target and at least three lines", () => {
    const out = kpi.shapeProposal([
      { metric: "Revenue", target_value: 1000000, target_unit: "XAF", weight: 50 },
      { metric: "Calls made", target_value: 40, target_unit: "count", weight: 30 },
      { metric: "Courtesy", kind: "text", target_text: "Polite and clear", weight: 20 },
    ]);
    expect(out.map((l) => l.target_unit)).toEqual([null, "count", null]);
    expect(kpi.shapeProposal([{ metric: "Only one", weight: 100 }])).toBeNull();
    expect(kpi.shapeProposal("not lines")).toBeNull();
  });
});

describe("the validator", () => {
  const line = (weight, extra = {}) => ({ metric: "Deliveries", weight, ...extra });
  it("refuses a template whose weights do not add up to 100, and says the total", () => {
    const bad = validator.schemas.template.safeParse({ name: "Drivers", job_title: "Driver", lines: [line(40), line(40)] });
    expect(bad.success).toBe(false);
    expect(bad.error.flatten().fieldErrors.lines[0]).toMatch(/add up to 80/);
    expect(validator.schemas.template.safeParse({ name: "Drivers", job_title: "Driver", lines: [line(60), line(40)] }).success).toBe(true);
  });
  it("knows the units, the kinds and the two Sales sources", () => {
    const ok = validator.schemas.target.safeParse({
      employee_id: "6f1e1b8e-0c1a-4d6e-9d55-0f6f8f1a2b3c", metric: "Prospects", kind: "numeric",
      target_value: 10, target_unit: "count", auto_source: "crm_prospects_converted",
    });
    expect(ok.success).toBe(true);
    expect(validator.schemas.targetUpdate.safeParse({ target_unit: "parsecs" }).success).toBe(false);
  });
});

/* ── The role library ────────────────────────────────────────────────────── */

describe("the roles Praxis ships", () => {
  it.each(roles.ROLES.map((r) => [r.name, r]))("%s has weights that add up to 100 and only known sources", (_n, r) => {
    expect(kpi.weightTotal(r.lines)).toBe(100);
    for (const l of r.lines) {
      expect(kpi.KINDS).toContain(l.kind);
      if (l.auto_source) expect(kpi.SOURCES).toContain(l.auto_source);
      if (l.target_unit) expect(kpi.UNITS).toContain(l.target_unit);
      expect(`${l.metric} ${l.target_text || ""}`).not.toMatch(/—|--/);
    }
  });

  it("answers to a role's other names, with no AI and no database", async () => {
    const db = { query: jest.fn() };
    const found = await roles.lookup("  bookkeeper ", db);
    expect(found).toMatchObject({ role_name: "Accountant", origin: "library" });
    expect(db.query).not.toHaveBeenCalled();
  });

  it("scores a sales role from the CRM", () => {
    const sales = roles.ROLES.find((r) => r.name === "Sales Executive");
    expect(sales.lines.map((l) => l.auto_source)).toEqual(expect.arrayContaining(["crm_prospects_gained", "crm_prospects_converted"]));
  });
});

describe("a role nobody has yet", () => {
  const db = (rows = []) => ({ query: jest.fn(async (sql) => (/^SELECT/.test(sql.trim()) ? { rows } : { rows: [] })) });

  it("comes from the shared library when another company's round drafted it", async () => {
    const lib = db([{ role_name: "Fleet Planner", lines: [
      { metric: "Routes planned on time", target_value: 95, target_unit: "percent", weight: 50 },
      { metric: "Fuel per kilometre", target_value: 3, target_unit: "count", weight: 30 },
      { metric: "Planning notes", kind: "text", target_text: "Plans are shared the day before", weight: 20 },
    ] }]);
    const p = await roles.proposalFor({}, "fleet planner", { db: lib, ask: jest.fn() });
    expect(p).toMatchObject({ role_name: "Fleet Planner", origin: "library" });
    expect(p.lines).toHaveLength(3);
  });

  it("is drafted by Praxis AI from the role name ALONE, then kept for every company", async () => {
    llm.chat.mockResolvedValue({
      provider: "claude",
      text: JSON.stringify({ lines: [
        { metric: "Containers Tracked", kind: "numeric", target_value: 100, target_unit: "percent", weight: 40 },
        { metric: "Handover Notes", kind: "text", target_text: "Every shift ends with a written handover", weight: 40 },
        { metric: "Punctuality", kind: "numeric", target_value: 95, target_unit: "percent", auto_source: "attendance_punctuality", weight: 40 },
      ] }),
    });
    const lib = db([]);
    const tenant = { query: jest.fn() };
    const p = await roles.proposalFor(tenant, "Yard Controller", { db: lib });
    expect(p.origin).toBe("ai");
    expect(kpi.weightTotal(p.lines)).toBe(100);
    // The model is told the role and nothing about the company.
    const sent = llm.chat.mock.calls[0][0].messages;
    expect(sent[1]).toEqual({ role: "user", content: "Role: Yard Controller" });
    const stored = lib.query.mock.calls.find(([sql]) => /INSERT INTO platform\.kpi_role_library/.test(sql));
    expect(stored[1][0]).toBe("yard controller");
    expect(stored[0]).toMatch(/ON CONFLICT \(role_key\) DO NOTHING/);
  });

  it("comes back null, not an error, when the model is down", async () => {
    llm.chat.mockRejectedValue(new Error("no vendor"));
    await expect(roles.proposalFor({}, "Yard Controller", { db: db([]) })).resolves.toBeNull();
  });
});

/* ── Templates ───────────────────────────────────────────────────────────── */

describe("templates", () => {
  const LINES = [{ metric: "Deliveries", weight: 60 }, { metric: "Care", kind: "text", target_text: "Polite", weight: 40 }];
  const listed = (rows) => [/FROM kpi_template t/, { rows }];

  it("refuses weights that do not add up to 100 in the service too (the AI path)", async () => {
    const client = fake([]);
    await expect(templates.create(client, { data: { name: "Drivers", job_title: "Driver", lines: [{ metric: "X", weight: 50 }] } }))
      .rejects.toMatchObject({ code: "WEIGHTS_NOT_100", status: 422 });
    expect(client.calls).toHaveLength(0);
  });

  it("writes each line's kind, unit and words", async () => {
    const client = fake([
      [/^(BEGIN|COMMIT)$/, { rows: [] }],
      [/INSERT INTO kpi_template \(/, { rows: [{ kpi_template_id: "t-1" }] }],
      [/DELETE FROM kpi_template_line/, { rows: [] }],
      [/INSERT INTO kpi_template_line/, { rows: [] }],
      listed([{ kpi_template_id: "t-1", lines: [] }]),
    ]);
    await templates.create(client, { data: { name: "Drivers", job_title: "Driver", origin: "ai", lines: LINES } });
    const head = client.calls.find((c) => /INSERT INTO kpi_template \(/.test(c.sql));
    expect(head.params[3]).toBe("ai");
    const lines = client.calls.filter((c) => /INSERT INTO kpi_template_line/.test(c.sql)).map((c) => c.params.slice(1, 6));
    expect(lines).toEqual([
      ["Deliveries", "numeric", null, null, null],
      ["Care", "text", null, null, "Polite"],
    ]);
  });

  it("never lets the company default be deleted or stop being the default", async () => {
    const client = fake([listed([{ kpi_template_id: "t-d", is_default: true, lines: [{ metric: "x" }] }])]);
    await expect(templates.remove(client, { id: "t-d" })).rejects.toMatchObject({ code: "DEFAULT_TEMPLATE" });
    await expect(templates.update(client, { id: "t-d", data: { name: "D", is_default: false, job_title: "Driver", lines: LINES } }))
      .rejects.toMatchObject({ code: "DEFAULT_TEMPLATE" });
  });

  it("lists each role without a template once, in the spelling staff use", () => {
    const list = [{ is_default: false, job_title: "Driver", lines: [{}] }, { is_default: true, job_title: null, lines: [{}] }];
    const people = [{ job_title: "driver " }, { job_title: "Accountant" }, { job_title: "accountant" }, { job_title: "" }, { job_title: null }];
    expect(templates.rolesWithout(list, people)).toEqual(["Accountant"]);
  });

  it("fills roles side by side and keeps a template someone saved a moment earlier", async () => {
    const client = fake([
      [/^(BEGIN|COMMIT|ROLLBACK)$/, { rows: [] }],
      [/INSERT INTO kpi_template \(/, (_s, p) => {
        if (p[1] === "Clerk") throw Object.assign(new Error("dup"), { code: "23505", constraint: "ux_kpi_template_title" });
        return { rows: [{ kpi_template_id: `t-${p[1]}` }] };
      }],
      [/DELETE FROM kpi_template_line/, { rows: [] }],
      [/INSERT INTO kpi_template_line/, { rows: [] }],
      listed([]),
    ]);
    const proposalFor = jest.fn(async (_c, t) => (t === "Juggler" ? null : { origin: t === "Driver" ? "library" : "ai", lines: LINES }));
    const out = await templates.fillRoles(client, { titles: ["Driver", "Clerk", "Juggler"], actor: { user_id: "u-1" }, proposalFor });
    expect(out).toEqual({ added: [{ job_title: "Driver", origin: "library" }], unfilled: ["Juggler"] });
  });

  it("Draft with AI proposes and saves nothing", async () => {
    const client = fake([]);
    const proposalFor = jest.fn(async () => ({ origin: "ai", lines: LINES }));
    const out = await templates.draftFor(client, { jobTitle: " Yard Controller ", proposalFor });
    expect(out).toEqual({ name: "Yard Controller", job_title: "Yard Controller", origin: "ai", lines: LINES });
    expect(client.calls).toHaveLength(0);
    await expect(templates.draftFor(client, { jobTitle: "X", proposalFor: async () => null }))
      .rejects.toMatchObject({ code: "AI_UNAVAILABLE", status: 503 });
  });
});

/* ── Sales from the CRM ──────────────────────────────────────────────────── */

describe("Sales KPIs scored from leads", () => {
  it("rate prospects gained and turned into clients against the target, with the working", () => {
    const gained = ev.scoreTarget({ auto_source: "crm_prospects_gained", target_value: 10, scale_max: 5 }, { has_login: true, prospects_gained: 8, target: 10 });
    expect(gained).toEqual({ rating: 4, evidence: { source: "crm_prospects_gained", prospects_gained: 8, target: 10, attainment_pct: 80 } });
    const won = ev.scoreTarget({ auto_source: "crm_prospects_converted", scale_max: 5 }, { has_login: true, prospects_converted: 3, target: 2 });
    expect(won.rating).toBe(5);
  });

  it("a person with no Praxis account is not scored zero: the CRM cannot see them", () => {
    expect(ev.prospectsGained({ has_login: false, prospects_gained: 0, target: 10 })).toMatchObject({ rating: null, reason: "no_login" });
  });

  it("someone with an account and no leads did gain none: that is a zero", () => {
    expect(ev.prospectsGained({ has_login: true, prospects_gained: 0, target: 10 }).rating).toBe(0);
  });

  it("a KPI in words is the reviewer's to rate, whatever source it carries", () => {
    expect(ev.scoreTarget({ kind: "text", auto_source: "rule_breaches" }, { breaches: 0 })).toMatchObject({ rating: null, reason: "manual" });
  });
});

/* ── Praxis AI ───────────────────────────────────────────────────────────── */

describe("the AI manifest", () => {
  it("saves a template only with a confirmation, forwarding the actor", () => {
    const w = manifest.writes.find((x) => x.key === "create_kpi_template");
    expect(w.confirm).toBe(true);
    expect(w.permission).toEqual({ module: "MOD-13", action: "edit" });
    expect(w.service.length).toBe(3);
  });
});
