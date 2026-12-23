"use strict";
/**
 * House rules a company can actually use (HIR-08, HIR-33, HIR-40; 22 Dec 2026).
 *
 * A Reward or a Conduct rule could be written and switched on, and did nothing.
 * A second lateness rule read On and was ignored. A rule made by mistake could
 * never be removed. Each of those is now said in words, or done.
 */
jest.mock("../../src/shared/events/emit", () => ({ audit: jest.fn() }));

const { audit } = require("../../src/shared/events/emit");
const rules = require("../../src/modules/hr/sop_onboarding/hr_rule.service");

const RULE = { hr_rule_id: "r-1", code: "LATE", name: "Late arrival", kind: "LATENESS", is_active: false, is_system: false };

/** `on` is the rule of that kind already switched on, `used` whether anybody's
 *  day or query cites the one being deleted. */
function clientFor({ rule = RULE, on = null, used = false } = {}) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, " ");
      calls.push({ s, params });
      if (/SELECT name FROM hr_rule WHERE kind/.test(s)) return { rows: on ? [on] : [] };
      if (/WHERE code =|WHERE upper\(code\)|lower\(code\)/i.test(s)) return { rows: [] };
      if (/SELECT EXISTS/.test(s)) return { rows: [{ used }] };
      if (/^\s*(INSERT|UPDATE)/.test(s)) return { rows: [{ ...rule, is_active: true }] };
      if (/^\s*DELETE/.test(s)) return { rows: [] };
      return { rows: [rule] };
    }),
  };
}

beforeEach(() => jest.clearAllMocks());

test.each(["REWARD", "CONDUCT"])("a %s rule is refused, because Praxis would not apply it", async (kind) => {
  const c = clientFor();
  await expect(rules.create(c, { data: { ...RULE, kind } })).rejects.toMatchObject({
    code: "RULE_KIND_UNAVAILABLE", status: 422, message: expect.stringContaining("does not apply"),
  });
  const old = clientFor({ rule: { ...RULE, kind } });
  await expect(rules.update(old, { id: "r-1", patch: { is_active: true } })).rejects.toMatchObject({ code: "RULE_KIND_UNAVAILABLE" });
  // One already on can still be switched off.
  const live = clientFor({ rule: { ...RULE, kind, is_active: true } });
  await expect(rules.update(live, { id: "r-1", patch: { is_active: false } })).resolves.toBeTruthy();
});

test("the list offers only the kinds that work", async () => {
  const c = clientFor();
  await rules.list(c, {});
  expect(c.calls[0].s).toContain("r.kind = ANY($1::text[])");
  expect(c.calls[0].params[0]).toEqual(["LATENESS", "ABSENCE"]);
});

test("a second rule of a kind is refused by the name of the one that is on", async () => {
  const on = { name: "Late: standard" };
  await expect(rules.update(clientFor({ on }), { id: "r-1", patch: { is_active: true } })).rejects.toMatchObject({
    code: "RULE_KIND_TAKEN", status: 409, message: expect.stringContaining("\"Late: standard\" is already on"),
  });
  await expect(rules.create(clientFor({ on }), { data: { ...RULE, is_active: true } })).rejects.toMatchObject({ code: "RULE_KIND_TAKEN" });
  await expect(rules.create(clientFor({ on }), { data: RULE })).resolves.toBeTruthy(); // saved switched off
});

describe("deleting", () => {
  test("a rule nobody was ever charged or asked under goes for good", async () => {
    const c = clientFor();
    await expect(rules.archive(c, { id: "r-1" })).resolves.toMatchObject({ archived: true });
    expect(c.calls.some((q) => /^DELETE FROM hr_rule WHERE hr_rule_id = \$1/.test(q.s))).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "hr_rule.deleted", before: RULE }));
  });

  test("one that has been applied stays, and says so", async () => {
    const c = clientFor({ used: true });
    await expect(rules.archive(c, { id: "r-1" })).rejects.toMatchObject({ code: "RULE_IN_USE", status: 409 });
    expect(c.calls.some((q) => /^DELETE/.test(q.s))).toBe(false);
  });
});
