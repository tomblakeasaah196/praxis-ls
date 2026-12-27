"use strict";

/**
 * Budget Reconciliation — the money rules (MOD-76).
 *
 * Every function under test decides something about money and has to keep
 * deciding it the same way years later: a file settled in 2026 must be
 * reproducible in 2028 in front of an auditor. The owner's own worked example
 * runs through these as the first block, deliberately — if that stops behaving
 * the way it was described, the module is wrong no matter what else passes.
 */

const rules = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.rules");

/** A grid row as `repo.gridFor` returns it. Budget 119 250 TTC = 100 000 net +
 *  19 250 VAT, which is the owner's own example under Q4. */
const row = (over = {}) => ({
  costing_line_id: "cl-1",
  line_no: 1,
  label: "Port Charges",
  is_disbursement: false,
  qty: 1,
  unit_cost: 100000,
  net: 100000,
  vat: 19250,
  budget_ttc: 119250,
  committed: 119250,
  pending: 0,
  disbursed: 119250,
  advanced: 119250,
  paid_on: "2026-09-10",
  justification_required: false,
  document_count: 0,
  line_id: null,
  ...over,
});

describe("the pre-fill — 'we gave you 119 250, is that what you spent?'", () => {
  test("an untouched line shows what was DISBURSED, and says nobody has looked", () => {
    const v = rules.lineView(row());
    expect(v.actual_ttc).toBe(119250);
    expect(v.actual_source).toBe("DERIVED");
    expect(v.variance).toBe(0);
  });

  test("a line budgeted but never funded pre-fills 0, not its budget", () => {
    // Unused budget is not a saving anybody achieved (Q14). Pre-filling the
    // budget would report a file as fully spent because nobody opened it.
    const v = rules.lineView(row({ committed: 0, disbursed: 0 }));
    expect(v.actual_ttc).toBe(0);
    expect(v.funded).toBe(false);
    expect(v.variance).toBe(119250);
  });

  test("once touched, the stored actual wins over the pre-fill", () => {
    const v = rules.lineView(row({ line_id: "rl-1", actual_ttc: 131250, actual_source: "OVERRIDDEN" }));
    expect(v.actual_ttc).toBe(131250);
    expect(v.variance).toBe(-12000);
    expect(v.over_budget).toBe(true);
  });

  test("a stored zero is a real answer, not an absent one", () => {
    // The line was funded and the money came back. `line_id` present means a
    // person said so; falling back to `disbursed` here would overwrite them.
    const v = rules.lineView(row({ line_id: "rl-1", actual_ttc: 0, actual_source: "OVERRIDDEN" }));
    expect(v.actual_ttc).toBe(0);
    expect(v.outstanding).toBe(119250);
  });
});

/* A receipt attached before the amount is typed, or a day, or a reason, stores a
   row whose amount is 0 and whose source is DERIVED. It read as "0 spent". */
describe("a line somebody touched without saying what was spent", () => {
  test("keeps the amount offered, and still waits for somebody to confirm it", () => {
    const v = rules.lineView(row({ line_id: "rl-1", actual_ttc: 0, actual_source: "DERIVED", document_count: 1 }));
    expect(v.actual_ttc).toBe(119250);
    expect(v.actual_source).toBe("DERIVED");
    expect(v.outstanding).toBe(0);
  });
});

describe("what a supplier's bill recorded is not cash somebody held", () => {
  const billed = { posted_ttc: 59625, recorded_ttc: 59625 };

  test("a line with a bill alone: its cost is known, and no cash is asked back", () => {
    const v = rules.lineView(row({ ...billed, committed: 0, disbursed: 0, advanced: 0, paid_on: null }));
    expect(v.actual_ttc).toBe(59625);
    expect(v.outstanding).toBe(0);
    expect(v.day_missing).toBe(false);
  });

  test("a bill and cash on one line add up", () => {
    const v = rules.lineView(row({ ...billed, disbursed: 30000, advanced: 30000 }));
    expect(v.actual_ttc).toBe(89625);
    expect(v.outstanding).toBe(0);
  });

  test("a bill on one line does not hide cash missing on another", () => {
    const lines = [
      rules.lineView(row({ ...billed, committed: 0, disbursed: 0, advanced: 0, paid_on: null })),
      rules.lineView(row({ line_id: "b", actual_ttc: 60000, actual_source: "OVERRIDDEN" })),
    ];
    const { totals, grades } = rules.summarise(lines);
    expect(totals.outstanding).toBe(59250);
    expect(grades.accountability.key).toBe("OUTSTANDING");
  });

  test("an advance answers for the cash alone, not for a bill nor for what an account paid", () => {
    const spent = (over) => rules.spentFromAdvance(rules.lineView(row({ line_id: "x", actual_source: "OVERRIDDEN", ...over })));
    expect(spent({ actual_ttc: 100000 })).toBe(100000);
    expect(spent({ ...billed, disbursed: 0, advanced: 0, actual_ttc: 59625 })).toBe(0);
    expect(spent({ disbursed: 200000, advanced: 0, actual_ttc: 200000 })).toBe(0);
    // 200,000 by transfer, 30,000 more out of the holder's pocket money.
    expect(spent({ disbursed: 200000, advanced: 0, actual_ttc: 230000 })).toBe(30000);
    expect(spent({ disbursed: 200000, advanced: 0, actual_ttc: 190000 })).toBe(0);
  });

  test("once the sheet was settled, what it recorded replaces the cash paid out", () => {
    const v = rules.lineView(row({ posted_ttc: 159625, recorded_ttc: 59625 }));
    expect(v.actual_ttc).toBe(159625);
  });
});

describe("whose cash paid for what", () => {
  const on = (id, over) => rules.lineView(row({ costing_line_id: id, line_id: id, actual_source: "OVERRIDDEN", disbursed: 0, advanced: 0, ...over }));
  const cash = (paid, over = {}) => {
    const total = Object.values(paid).reduce((a, n) => a + n, 0);
    const { justified = 0, returned = 0 } = over;
    return {
      cash_request_id: over.id || "q1", justified, returned, open: total - justified - returned,
      paid: Object.entries(paid).map(([costing_line_id, n]) => ({ costing_line_id, paid: n })),
    };
  };
  const told = (lines, requests) => {
    const out = rules.cashByRequest(lines, requests);
    return { ...out, requests: out.requests.map((r) => [Object.fromEntries(r.spent), r.back, r.open]) };
  };

  test("each request answers for the lines it paid for", () => {
    const lines = [on("a", { actual_ttc: 24000, disbursed: 30000, advanced: 30000 }), on("b", { actual_ttc: 40000, disbursed: 40000, advanced: 40000 })];
    expect(told(lines, [cash({ a: 30000 }), cash({ b: 40000 }, { id: "q2" })]).requests).toEqual([[{ a: 24000 }, 0, 6000], [{ b: 40000 }, 0, 0]]);
  });

  test("cash left on one line may have paid for another", () => {
    const lines = [on("a", { actual_ttc: 35000, disbursed: 30000, advanced: 30000 }), on("b", { actual_ttc: 5000, disbursed: 10000, advanced: 10000 })];
    expect(told(lines, [cash({ a: 30000, b: 10000 })]).requests).toEqual([[{ a: 35000, b: 5000 }, 0, 0]]);
  });

  test("cash handed back reaches the till before a receipt above the advance is counted", () => {
    const lines = [on("a", { actual_ttc: 25000, disbursed: 30000, advanced: 30000, returned_amount: 8000 })];
    const out = told(lines, [cash({ a: 30000 })]);
    expect(out.requests).toEqual([[{ a: 22000 }, 8000, 0]]);
    expect(out.too_much_back).toBe(0);
    expect(told([on("a", { actual_ttc: 0, disbursed: 30000, advanced: 30000, returned_amount: 31000 })], [cash({ a: 30000 })]).too_much_back).toBe(1000);
  });

  test("what the books hold comes off first, and a sheet that says less is found", () => {
    const line = (actual_ttc, returned_amount) => [on("a", { actual_ttc, returned_amount, disbursed: 30000, advanced: 30000 })];
    const known = [cash({ a: 30000 }, { justified: 10000, returned: 5000 })];
    expect(told(line(22000, 8000), known).requests).toEqual([[{ a: 12000 }, 3000, 0]]);
    expect(rules.cashByRequest(line(9000, 5000), known).requests[0].missing).toEqual({ spent: 1000, back: 0 });
    expect(rules.cashByRequest(line(22000, 3000), known).requests[0].missing).toEqual({ spent: 0, back: 2000 });
  });

  test("money a supplier paid by transfer gives back is not cash of the holder's", () => {
    const lines = [on("a", { actual_ttc: 190000, disbursed: 200000, advanced: 0, returned_amount: 10000 }), on("b", { actual_ttc: 30000, disbursed: 30000, advanced: 30000 })];
    expect(told(lines, [cash({ b: 30000 })])).toMatchObject({ too_much_back: 0, requests: [[{ b: 30000 }, 0, 0]] });
  });
});

describe("a request paid in instalments", () => {
  const over = (opens, spent, back) => rules.overInstalments({
    advances: opens.map((open, i) => ({ id: i + 1, open })), spent: new Map(Object.entries(spent)), back,
  }).map((p) => [p.advance.id, p.receipt, p.returned, p.left]);

  test("closes the oldest first: what was spent, then what came back, and the rest stays open", () => {
    expect(over([20000, 10000], { a: 12000, b: 10000 }, 3000)).toEqual([[1, 20000, 0, 0], [2, 2000, 3000, 5000]]);
    expect(over([20000, 10000], { a: 22000 }, 8000)).toEqual([[1, 20000, 0, 0], [2, 2000, 8000, 0]]);
    expect(over([90.9], { a: 50.55 }, 0)).toEqual([[1, 50.55, 0, 40.35]]);
  });

  test("asks nothing of an advance that is closed already, or that answered for more than it was", () => {
    expect(over([0, 10000], { a: 4000 }, 0)).toEqual([[1, 0, 0, 0], [2, 4000, 0, 6000]]);
    expect(over([-500, 10000], { a: 4000 }, 0)).toEqual([[1, 0, 0, 0], [2, 4000, 0, 6000]]);
  });
});

describe("the day the money left", () => {
  test("is the day it was paid, until somebody gives another", () => {
    expect(rules.lineView(row()).spent_on).toBe("2026-09-10");
    expect(rules.lineView(row({ line_id: "rl", spent_on: "2026-09-08" })).spent_on).toBe("2026-09-08");
  });

  test("is asked for before the sheet leaves Operations, not by a refusal at settlement", () => {
    const line = rules.lineView(row({ line_id: "rl", actual_ttc: 5000, disbursed: 0, advanced: 0, paid_on: null }));
    expect(line.day_missing).toBe(true);
    expect(rules.submissionBlockers([line]).map((b) => b.kind)).toEqual(["DAY"]);
  });
});

describe("the overspend allowance — BOTH thresholds, or neither (Q13)", () => {
  const allowance = { amount: 1000, percent: 2 };

  test("2% of a 2 500 000 customs line is 50 000, and 60 000 over must be explained", () => {
    const line = rules.lineView(
      row({ line_id: "rl", budget_ttc: 2500000, net: 2500000, vat: 0, actual_ttc: 2560000 }),
      allowance,
    );
    expect(line.reason_required).toBe(true);
  });

  test("2% of a 5 000 line is 100, and 900 over must NOT nag — the floor decides", () => {
    const line = rules.lineView(
      row({ line_id: "rl", budget_ttc: 5000, net: 5000, vat: 0, actual_ttc: 5900 }),
      allowance,
    );
    expect(line.reason_required).toBe(false);
  });

  test("a large absolute overrun on a large line is caught by the percentage", () => {
    // 1 500 over clears the 1 000 floor but is 0.06% of the line — the
    // percentage is what stops this being a nag on a big number.
    const line = rules.lineView(
      row({ line_id: "rl", budget_ttc: 2500000, net: 2500000, vat: 0, actual_ttc: 2501500 }),
      allowance,
    );
    expect(line.reason_required).toBe(false);
  });

  test("exactly at each edge is inside the allowance, not over it", () => {
    const atFloor = rules.lineView(
      row({ line_id: "rl", budget_ttc: 10000, net: 10000, vat: 0, actual_ttc: 11000 }),
      allowance,
    );
    expect(atFloor.reason_required).toBe(false);
    const atPercent = rules.lineView(
      row({ line_id: "rl", budget_ttc: 100000, net: 100000, vat: 0, actual_ttc: 102000 }),
      allowance,
    );
    expect(atPercent.reason_required).toBe(false);
  });

  test("spending against a line with no budget always needs a reason", () => {
    // A percentage of zero is not a test, and money spent against a line worth
    // nothing is the largest overrun there is.
    const line = rules.lineView(
      row({ line_id: "rl", budget_ttc: 0, net: 0, vat: 0, actual_ttc: 4000 }),
      allowance,
    );
    expect(line.reason_required).toBe(true);
  });

  test("under budget never needs a reason — 'if we spent less it is good'", () => {
    const line = rules.lineView(row({ line_id: "rl", actual_ttc: 80000 }), allowance);
    expect(line.reason_required).toBe(false);
    expect(line.variance).toBeGreaterThan(0);
  });

  test("a malformed tenant setting falls back to the defaults rather than to zero", () => {
    // An allowance of 0/0 would demand a reason for a one-franc rounding.
    expect(rules.allowanceFrom({})).toEqual(rules.DEFAULT_ALLOWANCE);
    expect(rules.allowanceFrom({ overspend_allowance_amount: "nonsense" }).amount)
      .toBe(rules.DEFAULT_ALLOWANCE.amount);
  });
});

describe("proof — who owes a receipt (Q9, Q10)", () => {
  test("a ticked line with spend and no document owes one", () => {
    const v = rules.lineView(row({ line_id: "rl", actual_ttc: 119250, justification_required: true }));
    expect(v.proof_missing).toBe(true);
  });

  test("a ticked line that was never spent owes nothing", () => {
    // The legacy had this condition and it was the one part of its gate that
    // was right: a budgeted line nobody spent has no receipt to produce.
    const v = rules.lineView(row({ line_id: "rl", actual_ttc: 0, justification_required: true, disbursed: 0 }));
    expect(v.proof_missing).toBe(false);
  });

  test("one document clears it — and a second is still allowed", () => {
    const v = rules.lineView(row({ line_id: "rl", actual_ttc: 119250, justification_required: true, document_count: 2 }));
    expect(v.proof_missing).toBe(false);
  });

  test("an unticked line owes nothing however much was spent", () => {
    const v = rules.lineView(row({ line_id: "rl", actual_ttc: 500000, justification_required: false }));
    expect(v.proof_missing).toBe(false);
  });
});

describe("outstanding — the cash a person still has to account for (Q14)", () => {
  test("disbursed, partly spent, nothing returned", () => {
    const v = rules.lineView(row({ line_id: "rl", disbursed: 119250, actual_ttc: 100000 }));
    expect(v.outstanding).toBe(19250);
  });

  test("returning the balance clears it", () => {
    const v = rules.lineView(row({ line_id: "rl", disbursed: 119250, actual_ttc: 100000, returned_amount: 19250 }));
    expect(v.outstanding).toBe(0);
  });

  test("spending more than was disbursed puts the file in credit, not in debt", () => {
    const v = rules.lineView(row({ line_id: "rl", disbursed: 100000, actual_ttc: 119250 }));
    expect(v.outstanding).toBe(-19250);
  });
});

describe("the HT margin indicator — one figure, derived (Q4)", () => {
  test("strips the line's own VAT back off its TTC actual", () => {
    // 119 250 TTC on a 100 000 + 19 250 line is 100 000 HT.
    expect(rules.actualHt([rules.lineView(row({ line_id: "rl", actual_ttc: 119250 }))])).toBe(100000);
  });

  test("débours are excluded entirely — pass-through is neither revenue nor cost", () => {
    const debours = rules.lineView(row({ line_id: "rl", is_disbursement: true, actual_ttc: 2500000, net: 2500000, vat: 0 }));
    const service = rules.lineView(row({ line_id: "rl", actual_ttc: 119250 }));
    expect(rules.actualHt([debours, service])).toBe(100000);
  });

  test("a zero-net line cannot imply a rate, so its actual is read as HT already", () => {
    const v = rules.lineView(row({ line_id: "rl", net: 0, vat: 0, budget_ttc: 0, actual_ttc: 5000 }));
    expect(rules.actualHt([v])).toBe(5000);
  });
});

describe("the footer and the three grades (Q17)", () => {
  const lines = () => [
    rules.lineView(row({ line_id: "a", label: "Port Charges", actual_ttc: 131250, actual_source: "OVERRIDDEN", justification_required: true, document_count: 1 })),
    rules.lineView(row({ line_id: "b", label: "Customs", budget_ttc: 2500000, net: 2500000, vat: 0, committed: 2500000, disbursed: 2500000, actual_ttc: 2480000, actual_source: "CONFIRMED", is_disbursement: true })),
    rules.lineView(row({ label: "THC", budget_ttc: 236115, net: 198000, vat: 38115, committed: 0, disbursed: 0 })),
  ];

  test("totals foot across the grid", () => {
    const { totals } = rules.summarise(lines());
    expect(totals.budget_ttc).toBe(119250 + 2500000 + 236115);
    expect(totals.actual_ttc).toBe(131250 + 2480000 + 0);
    expect(totals.variance).toBe(totals.budget_ttc - totals.actual_ttc);
    expect(totals.lines_over_budget).toBe(1);
  });

  test("execution and commercial come apart, which is why there are two", () => {
    // Under budget overall, but quoted below what it cost: EFFICIENT and a
    // loss at once. One number would tell somebody something untrue.
    const { grades } = rules.summarise(lines(), { quotedHt: 50000 });
    expect(grades.execution.key).toBe("WITHIN_BUDGET");
    expect(grades.margin.key).toBe("LOSS");
  });

  test("no accepted quotation → no commercial verdict rather than a fake red", () => {
    const { grades, totals } = rules.summarise(lines());
    expect(grades.margin.key).toBe("NO_QUOTE");
    expect(totals.margin_ht).toBeNull();
  });

  test("a supplier's bill says what was spent: nobody has to confirm it", () => {
    const { grades } = rules.summarise(
      [rules.lineView(row({ posted_ttc: 119250, recorded_ttc: 119250, disbursed: 0, advanced: 0 }))], { quotedHt: 150000 },
    );
    expect(grades.execution.key).toBe("WITHIN_BUDGET");
    expect(grades.margin).toMatchObject({ key: "PROFITABLE" });
  });

  test("nobody has confirmed a cost: the margin waits, it is not the whole quoted price", () => {
    // It read "Margin earned" against a cost of nothing.
    const { grades, totals } = rules.summarise([rules.lineView(row({ disbursed: 0, committed: 0 }))], { quotedHt: 787500 });
    expect(grades.margin).toEqual({ key: "PENDING", label: "Awaiting inputs", percent: null });
    expect(totals.margin_ht).toBeNull();
  });

  test("a grid nobody has touched is PENDING, not 'within budget'", () => {
    const untouched = [rules.lineView(row())];
    expect(rules.summarise(untouched).grades.execution.key).toBe("PENDING");
  });

  test("accountability nets across the file, because the holder holds one purse", () => {
    // Port Charges went 12 000 OVER what was disbursed for it; Customs came in
    // 20 000 under. The holder took 2 619 250 and spent 2 611 250, so 8 000 is
    // what Finance should see back — netting is the honest answer here because
    // the cash was handed to one person against one file, not ring-fenced per
    // line. The per-line figures stay visible for the line that overran.
    const ls = lines();
    expect(ls[0].outstanding).toBe(-12000);
    expect(ls[1].outstanding).toBe(20000);
    const { grades } = rules.summarise(ls);
    expect(grades.accountability.key).toBe("OUTSTANDING");
    expect(grades.accountability.amount).toBe(8000);
  });

  test("a percentage of nothing is null, never 0%", () => {
    expect(rules.pct(5, 0)).toBeNull();
    expect(rules.pct(5, 100)).toBe(5);
  });
});

describe("submission blockers — one list, not five rounds of 422", () => {
  test("reasons and proofs are reported together", () => {
    const lines = [
      rules.lineView(row({ line_id: "a", label: "Port Charges", actual_ttc: 131250 })),
      rules.lineView(row({ line_id: "b", label: "Customs", actual_ttc: 50000, justification_required: true })),
    ];
    const blockers = rules.submissionBlockers(lines);
    expect(blockers.map((b) => b.kind).sort()).toEqual(["PROOF", "REASON"]);
    expect(blockers.every((b) => b.label && b.costing_line_id)).toBe(true);
  });

  test("a clean sheet blocks nothing", () => {
    const lines = [rules.lineView(row({ line_id: "a", actual_ttc: 100000 }))];
    expect(rules.submissionBlockers(lines)).toEqual([]);
  });
});
