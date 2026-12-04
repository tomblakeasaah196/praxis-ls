"use strict";
/**
 * Praxis AI access is a role permission, and the monthly cap warns at 80% and
 * stops at 100% (owner decisions, 3 Dec 2026; tracker A-09 and I-08).
 *
 *   HTTP     every assistant route needs View on MOD-78; confirming a prepared
 *            change also needs Create or Edit on it; the controller tells the
 *            orchestrator whether it may prepare changes at all (allowWrites).
 *   Budget   one monthly cap; WARN from 80% of it, BLOCK at 100%; the people
 *            who look after the budget are told once per level per month; the
 *            refusal says the budget is used up, when it comes back and who can
 *            raise it; no per-person grant is consulted.
 */
const express = require("express");
const request = require("supertest");

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, _res, next) => {
    req.user = { user_id: "11111111-1111-1111-1111-111111111111", role_ids: ["r1"] };
    next();
  },
}));
// The caller's grants travel in a header, checked the way rbac.js checks them.
jest.mock("../../src/middleware/rbac", () => {
  const { AppError } = jest.requireActual("../../src/utils/errors");
  const held = (req) => String(req.headers["x-grants"] || "").split(",").filter(Boolean);
  return {
    requirePermission: (mod, action) => (req, _res, next) =>
      held(req).includes(`${mod}:${action}`)
        ? next()
        : next(new AppError("PERMISSION_DENIED", `No permission for ${mod}.${action}`, 403)),
    requireAnyPermission: (specs) => (req, _res, next) =>
      specs.some(([m, a]) => held(req).includes(`${m}:${a}`))
        ? next()
        : next(new AppError("PERMISSION_DENIED", "No permission", 403)),
    readPermissions: async (req, specs) => specs.map(([m, a]) => held(req).includes(`${m}:${a}`)),
  };
});
jest.mock("rate-limit-redis", () => {
  const { MemoryStore } = jest.requireActual("express-rate-limit");
  return {
    RedisStore: class {
      constructor() { this.m = new MemoryStore(); }
      init(o) { this.m.init(o); }
      increment(k) { return this.m.increment(k); }
      decrement(k) { return this.m.decrement(k); }
      resetKey(k) { return this.m.resetKey(k); }
    },
  };
});
jest.mock("../../src/config/redis", () => ({ getClient: () => ({ call: jest.fn() }) }));
jest.mock("../../src/modules/ai/assistant/assistant.service", () => ({
  ask: jest.fn(async () => ({ answer: "ok", actions: [] })),
  askStream: jest.fn(async function* stream() { yield { type: "done" }; }),
  confirm: jest.fn(async () => ({ ok: true })),
  confirmBatch: jest.fn(async () => ({ ok: true })),
  history: jest.fn(async () => []),
  conversations: jest.fn(async () => []),
  updateConversation: jest.fn(async () => ({})),
  removeConversation: jest.fn(async () => ({})),
  clearHistory: jest.fn(async () => ({})),
  options: jest.fn(async () => []),
}));
jest.mock("../../src/services/platform/entitlement.service", () => ({ guard: jest.fn(async () => true) }));
jest.mock("../../src/services/tenant/registry.service", () => ({ tenantIdOf: () => "t1" }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notifyMany: jest.fn(async () => 1) }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => {}),
  audit: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const rateLimit = require("../../src/shared/http/rate-limit");
const service = require("../../src/modules/ai/assistant/assistant.service");
const { router, MODULE, WRITE_GRANTS } = require("../../src/modules/ai/assistant/assistant.routes");
const { errorHandler } = require("../../src/middleware/error-handler");
const governance = require("../../src/modules/ai/governance/governance.service");
const repo = require("../../src/modules/ai/governance/governance.repo");
const notifications = require("../../src/modules/notification/notification.service");

const VIEW = "MOD-78:view";
const CREATE = "MOD-78:create";
const EDIT = "MOD-78:edit";

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.tenant = { slug: "acme" };
    req.env = "live";
    const db = (fn) => fn({ query: async () => ({ rows: [] }) });
    req.tenantDb = db;
    req.identityDb = db;
    next();
  });
  a.use(router);
  a.use(errorHandler);
  return a;
}

beforeAll(() => rateLimit.initRateLimitStore());

describe("Praxis AI is the MOD-78 line in role permissions", () => {
  it("is MOD-78, and confirming needs create or edit on it", () => {
    expect(MODULE).toBe("MOD-78");
    expect(WRITE_GRANTS).toEqual([["MOD-78", "create"], ["MOD-78", "edit"]]);
  });

  const READS = [
    ["post", "/ask", { message: "how many open files?" }],
    ["get", "/conversations", null],
    ["get", "/history", null],
    ["get", "/options", null],
    ["post", "/history/clear", {}],
  ];

  it.each(READS)("%s %s is refused without View on MOD-78", async (method, path, body) => {
    const res = await request(app())[method](path).set("x-grants", "MOD-00A:view").send(body || undefined);
    expect(res.status).toBe(403);
  });

  it.each(READS)("%s %s is served with View on MOD-78", async (method, path, body) => {
    const res = await request(app())[method](path).set("x-grants", VIEW).send(body || undefined);
    expect(res.status).toBe(200);
  });

  it("View alone: the assistant answers but may not prepare changes", async () => {
    await request(app()).post("/ask").set("x-grants", VIEW).send({ message: "hi" });
    expect(service.ask).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ allowWrites: false }));
  });

  it.each([[CREATE], [EDIT]])("View + %s: the assistant may prepare changes", async (grant) => {
    await request(app()).post("/ask").set("x-grants", `${VIEW},${grant}`).send({ message: "hi" });
    expect(service.ask).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ allowWrites: true }));
  });

  it("the streaming ask carries the same answer", async () => {
    await request(app()).post("/ask/stream").set("x-grants", `${VIEW},${EDIT}`).send({ message: "hi" });
    expect(service.askStream).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ allowWrites: true }));
    await request(app()).post("/ask/stream").set("x-grants", VIEW).send({ message: "hi" });
    expect(service.askStream).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ allowWrites: false }));
  });

  const RUN = "22222222-2222-2222-2222-222222222222";
  const CONFIRMS = [
    ["/actions/" + RUN + "/confirm", "confirm"],
    ["/batches/" + RUN + "/confirm", "confirmBatch"],
  ];

  it.each(CONFIRMS)("%s is refused with View alone, and nothing runs", async (path, fn) => {
    const res = await request(app()).post(path).set("x-grants", VIEW).send({});
    expect(res.status).toBe(403);
    expect(service[fn]).not.toHaveBeenCalled();
  });

  it.each(CONFIRMS)("%s runs with View + Create", async (path, fn) => {
    const res = await request(app()).post(path).set("x-grants", `${VIEW},${CREATE}`).send({});
    expect(res.status).toBe(200);
    expect(service[fn]).toHaveBeenCalledTimes(1);
  });

  it.each(CONFIRMS)("%s runs with View + Edit", async (path, fn) => {
    const res = await request(app()).post(path).set("x-grants", `${VIEW},${EDIT}`).send({});
    expect(res.status).toBe(200);
    expect(service[fn]).toHaveBeenCalledTimes(1);
  });

  it("Create without View still cannot reach the assistant at all", async () => {
    const res = await request(app()).post("/actions/" + RUN + "/confirm").set("x-grants", CREATE).send({});
    expect(res.status).toBe(403);
  });
});

/* ── The monthly cap ──────────────────────────────────────────────────────── */

const CAP = 100000;
const ADMINS = [
  { user_id: "a1", full_name: "Awa Mbarga", email: "awa@example.test" },
  { user_id: "a2", full_name: null, email: "boss@example.test" },
];

/** A tenant with AI on, a cap of CAP and `spent` this month. */
function tenantWith({ spent, cap = CAP, admins = ADMINS } = {}) {
  const claimed = new Set();
  jest.spyOn(repo, "featureStateOn").mockResolvedValue(true);
  jest.spyOn(repo, "getFlag").mockResolvedValue(null);
  jest.spyOn(repo, "currentCap").mockResolvedValue(cap === null ? null : { period_id: "p1", hard_cap_xaf: cap });
  jest.spyOn(repo, "spentBetween").mockImplementation(async () => spent.value);
  jest.spyOn(repo, "claimBudgetAlert").mockImplementation(async (_c, { month, level }) => {
    const key = `${month}:${level}`;
    if (claimed.has(key)) return false;
    claimed.add(key);
    return true;
  });
  jest.spyOn(repo, "budgetAdmins").mockResolvedValue(admins);
  return claimed;
}

const ask = (onDate = "2026-12-15") =>
  governance.canUseFeature({}, { userId: "u1", featureKey: "assistant", onDate });

afterEach(() => jest.restoreAllMocks());

describe("the monthly AI cap: warn at 80%, stop at 100%", () => {
  it("below 80%: allowed, nobody is told", async () => {
    tenantWith({ spent: { value: 79999 } });
    const v = await ask();
    expect(v.allowed).toBe(true);
    expect(v.budget_state).toBe("OK");
    expect(notifications.notifyMany).not.toHaveBeenCalled();
  });

  it("at 80%: still allowed, and the administrators are warned exactly once that month", async () => {
    const spent = { value: 80000 };
    tenantWith({ spent });
    const v = await ask();
    expect(v.allowed).toBe(true);
    expect(v.budget_state).toBe("WARN");
    expect(notifications.notifyMany).toHaveBeenCalledTimes(1);
    const [, ids, msg] = notifications.notifyMany.mock.calls[0];
    expect(ids).toEqual(["a1", "a2"]);
    expect(msg.title).toBe("Praxis AI has used 80% of this month's AI budget");
    expect(msg.body).toContain("80 000 CFA spent of 100 000 CFA");
    expect(msg.body).toContain("01/01/2027");
    expect(msg.url).toBe("/ai-control/overview");

    spent.value = 90000;
    await ask();
    await ask();
    expect(notifications.notifyMany).toHaveBeenCalledTimes(1);
  });

  it("at 100%: stopped, the refusal says what happened, when it ends and who can raise it", async () => {
    tenantWith({ spent: { value: 100000 } });
    const v = await ask();
    expect(v.allowed).toBe(false);
    expect(v.budget_state).toBe("BLOCK");
    expect(v.budget_used_up).toBe(true);
    expect(v.reason).toBe(
      "this month's AI budget for your organisation is used up. It starts again on 01/01/2027, or Awa Mbarga or boss@example.test can raise it in AI Control, Settings",
    );
    expect(v.reason).not.toMatch(/—|--/);
  });

  it("at 100%: the stop is announced once, separately from the 80% warning", async () => {
    const spent = { value: 85000 };
    tenantWith({ spent });
    await ask();
    spent.value = 120000;
    await ask();
    await ask();
    expect(notifications.notifyMany).toHaveBeenCalledTimes(2);
    const stop = notifications.notifyMany.mock.calls[1][2];
    expect(stop.title).toBe("Praxis AI has stopped: this month's AI budget is used up");
    expect(stop.priority).toBe("HIGH");
    expect(stop.url).toBe("/ai-control/settings");
  });

  it("a new month starts clean: the same levels alert again", async () => {
    const claimed = tenantWith({ spent: { value: 80000 } });
    await ask("2026-12-20");
    await ask("2027-01-20");
    expect([...claimed].sort()).toEqual(["2026-12-01:80", "2027-01-01:80"]);
    expect(notifications.notifyMany).toHaveBeenCalledTimes(2);
  });

  it("with many people able to raise it, the refusal says an administrator", async () => {
    tenantWith({
      spent: { value: CAP },
      admins: ["A", "B", "C", "D"].map((n, i) => ({ user_id: `x${i}`, full_name: n })),
    });
    expect((await ask()).reason).toContain("or an administrator can raise it");
  });

  it("an alert that cannot be sent never costs the person their answer", async () => {
    tenantWith({ spent: { value: 90000 } });
    notifications.notifyMany.mockRejectedValueOnce(new Error("mail down"));
    const v = await ask();
    expect(v.allowed).toBe(true);
  });

  it("no cap set: no limit and no alert, whatever is spent", async () => {
    tenantWith({ spent: { value: 10 ** 9 }, cap: null });
    const v = await ask();
    expect(v.allowed).toBe(true);
    expect(notifications.notifyMany).not.toHaveBeenCalled();
  });

  it("no per-person grant is consulted, and no per-person limit applies", async () => {
    tenantWith({ spent: { value: 0 } });
    const grantFor = jest.fn();
    repo.grantFor = grantFor;
    const v = await ask();
    expect(v.allowed).toBe(true);
    expect(grantFor).not.toHaveBeenCalled();
    delete repo.grantFor;
  });

  it("the spend counted is the calendar month the day falls in", async () => {
    tenantWith({ spent: { value: 0 } });
    await governance.budgetStatus({}, { onDate: "2026-02-10" });
    expect(repo.spentBetween).toHaveBeenCalledWith({}, "2026-02-01", "2026-03-01");
  });
});

describe("setting the cap: one number", () => {
  it("retires the old cap and sets this month's, with the warning at 80% of it", async () => {
    tenantWith({ spent: { value: 0 } });
    jest.spyOn(repo, "deactivateBudgets").mockResolvedValue();
    const insert = jest.spyOn(repo, "insertBudget").mockResolvedValue({ period_id: "p2" });
    await governance.setMonthlyCap({}, { capXaf: 50000, actor: { user_id: "u9" } });
    expect(repo.deactivateBudgets).toHaveBeenCalled();
    const row = insert.mock.calls[0][1];
    expect(row.hard_cap_xaf).toBe(50000);
    expect(row.soft_cap_xaf).toBe(40000);
    expect(row.period_start).toMatch(/^\d{4}-\d{2}-01$/);
    expect(row.period_end).toBe("9999-12-31");
  });

  it("refuses a negative cap", async () => {
    await expect(governance.setMonthlyCap({}, { capXaf: -1 })).rejects.toMatchObject({ code: "BAD_CAP" });
  });
});

describe("what one question cost", () => {
  it("sums the calls that share a turn_id first, then a saved question, then counts a lone call alone", async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    await repo.questionsBetween({ query }, "2026-12-01", "2027-01-01", { limit: 5 });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/COALESCE\(c\.turn_id::text, c\.question_id::text, 'call:' \|\| c\.usage_id\) AS turn_key/);
    expect(sql).toMatch(/GROUP BY 1/);
    expect(params).toEqual(["2026-12-01", "2027-01-01", 5]);
  });
});

describe("AI Control overview", () => {
  it("counts questions, not model calls, and averages the cost of one", async () => {
    tenantWith({ spent: { value: 900 } });
    jest.spyOn(repo, "spendByPerson").mockResolvedValue([
      { user_id: "u1", full_name: "Awa Mbarga", questions: 2, spent_xaf: "600" },
      { user_id: "u2", full_name: null, email: "jo@example.test", questions: 1, spent_xaf: "300" },
    ]);
    jest.spyOn(repo, "questionsBetween").mockResolvedValue([
      { turn_key: "m1", user_id: "u1", full_name: "Awa Mbarga", question: "How many open files?", asked_at: "2026-12-04T09:00:00Z", cost_xaf: "450.5", calls: 3 },
    ]);
    const o = await governance.overview({}, { onDate: "2026-12-15" });
    expect(o.questions).toBe(3);
    expect(o.avg_cost_per_question_xaf).toBe(300);
    expect(o.people.map((p) => [p.name, p.questions, p.spent_xaf])).toEqual([
      ["Awa Mbarga", 2, 600],
      ["jo@example.test", 1, 300],
    ]);
    expect(o.recent[0]).toMatchObject({ name: "Awa Mbarga", question: "How many open files?", cost_xaf: 450.5 });
    expect(o.budget).toMatchObject({ cap_xaf: CAP, warn_at_xaf: 80000, state: "OK" });
  });
});
