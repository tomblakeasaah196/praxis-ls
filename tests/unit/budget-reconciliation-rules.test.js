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

  /** Settled at 380,000 and corrected to 370,000: only Settle said no, and no screen takes it back (01/01/2027). */
  test("a sheet that goes under what the books hold says so on the line that was lowered", () => {
    const cashOn = (id, was, now) => on(id, { actual_ttc: now, disbursed: was, advanced: was, posted_ttc: was });
    const under = (lines, requests) => rules.underBooks(lines, requests);
    const held = [cash({ a: 380000, b: 477000 }, { justified: 857000 })];
    expect(under([cashOn("a", 380000, 370000), cashOn("b", 477000, 477000)], held)).toEqual([
      { cash_request_id: "q1", cash_request_ref: held[0].ref || null, justified: 857000, accounted: 847000, missing: 10000, costing_line_ids: ["a"] },
    ]);
    // Put on the line it was really spent on, the file accounts for all of it again.
    expect(under([cashOn("a", 380000, 370000), cashOn("b", 477000, 487000)], held)).toEqual([]);
    // Cash already handed back is typed when Finance settles: nothing to say to Operations.
    expect(under([cashOn("a", 380000, 380000)], [cash({ a: 400000 }, { justified: 380000, returned: 20000 })])).toEqual([]);
    // Justified by its holder before any settlement: on the lines their cash paid for.
    expect(under([on("a", { actual_ttc: 9000, disbursed: 30000, advanced: 30000 }), on("b", { actual_ttc: 0 })], [cash({ a: 30000 }, { justified: 10000 })]))
      .toMatchObject([{ missing: 1000, costing_line_ids: ["a"] }]);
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

describe("the overspend allowance: an amount, whatever the size of the line (CST-28)", () => {
  const allowance = { amount: 1000 };
  const spent = (budget, actual, over = allowance) =>
    rules.lineView(row({ line_id: "rl", budget_ttc: budget, net: budget, vat: 0, actual_ttc: actual }), over).reason_required;

  test("1,500 over on a line of 2,500,000 is explained, though it is a small share of it", () => {
    expect(spent(2500000, 2501500)).toBe(true);
    expect(spent(2500000, 2540000)).toBe(true);
  });

  test("up to 1,000 over, a line of any size needs no reason", () => {
    expect(spent(5000, 5900)).toBe(false);
    expect(spent(10000, 11000)).toBe(false);
    expect(spent(10000, 11001)).toBe(true);
  });

  test("a line with no budget is judged like any other", () => {
    expect(spent(0, 4000)).toBe(true);
    expect(spent(0, 800)).toBe(false);
  });

  test("under budget never needs a reason: 'if we spent less it is good'", () => {
    const line = rules.lineView(row({ line_id: "rl", actual_ttc: 80000 }), allowance);
    expect(line.reason_required).toBe(false);
    expect(line.variance).toBeGreaterThan(0);
  });

  test("the company's own amount counts, zero included, and nonsense is the 1,000 of everybody", () => {
    expect(rules.allowanceFrom({ overspend_allowance_amount: 5000, overspend_allowance_percent: 2 })).toEqual({ amount: 5000 });
    expect(rules.allowanceFrom({ overspend_allowance_amount: 0 })).toEqual({ amount: 0 });
    for (const setting of [{}, { overspend_allowance_amount: "nonsense" }, { overspend_allowance_amount: null }, { overspend_allowance_amount: -5 }]) {
      expect(rules.allowanceFrom(setting)).toEqual(rules.DEFAULT_ALLOWANCE);
    }
  });

  test("it is an amount in francs: a file in euros compares with what that is in euros", () => {
    const inEuros = rules.allowanceFrom({}, 655.957);
    expect(inEuros).toEqual({ amount: 1.52 });
    expect(spent(100, 101, inEuros)).toBe(false);
    expect(spent(100, 103, inEuros)).toBe(true);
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

/* INV-61: the supplier's invoice attached to what was paid says its VAT, and it is deducted whole. */
describe("the VAT of a supplier's invoice attached to a line", () => {
  const spent = (over) => rules.lineView(row({ line_id: "rl", actual_ttc: 119250, actual_source: "OVERRIDDEN", ...over }));

  test("is what the invoice shows; without one, the share the budget has, as before", () => {
    expect([rules.carriedFor(spent(), 119250, 0), rules.vatOnCash(spent(), 0)]).toEqual([100000, 19250]);
    expect([rules.carriedFor(spent({ invoice_vat: "9000" }), 119250, 0), rules.vatOnCash(spent({ invoice_vat: "9000" }), 0)]).toEqual([110250, 9000]);
    // An invoice with no VAT has none to deduct, whatever the budget thought.
    expect(rules.carriedFor(spent({ invoice_vat: "0" }), 119250, 0)).toBe(119250);
  });

  test("is never ours on a charge paid for the client, nor more than the cash", () => {
    const passedOn = spent({ is_disbursement: true, invoice_vat: "9000" });
    expect([rules.carriedFor(passedOn, 119250, 0), rules.vatOnCash(passedOn, 0), rules.vatDue(passedOn)]).toEqual([119250, 0, 0]);
    expect(rules.invoicedVat(spent({ actual_ttc: 5000, invoice_vat: "9000" }))).toBe(5000);
  });

  test("beside a bill entered in Payables, each keeps its own VAT", () => {
    // 59,625 of a bill at the budget's rate (50,000 before VAT), and 59,625 in cash whose invoice shows 2,000.
    const both = spent({ recorded_ttc: 59625, posted_ttc: 59625, invoice_vat: "2000" });
    expect(rules.carriedFor(both, 119250, 0)).toBe(50000 + 57625);
  });

  test("the books take it on the cash we paid, and not on what somebody spent of their own", () => {
    expect(rules.vatDue(spent({ invoice_vat: "9000" }))).toBe(9000);
    expect(rules.vatDue(spent({ invoice_vat: "9000", disbursed: 59625, advanced: 59625 }))).toBe(4500);
  });

  test("a settlement moves only what is not on the VAT account yet, and gives back what should not be", () => {
    const line = spent({ invoice_vat: "9000" });
    expect(rules.vatToMove({ line, due: 9000, booked: 0 })).toBe(9000);
    expect(rules.vatToMove({ line, due: 9000, booked: 8999 })).toBe(0);
    expect(rules.vatToMove({ line, due: 9000, booked: 0, paid: 4000 })).toBe(5000);
    expect(rules.vatToMove({ line: spent({ vat_booked: "9000" }), due: 0, booked: 9000 })).toBe(-9000);
    // No invoice, and never settled since: nothing is touched.
    expect(rules.vatToMove({ line: spent(), due: 0, booked: 19250 })).toBe(0);
  });

  test("a line settled already is settled again only when its VAT changed", () => {
    const settled = { posted_ttc: 119250, settled_net: "110250", vat_recovered: "9000", vat_booked: "9000" };
    expect(spent({ ...settled, invoice_vat: "9000" }).posted_ttc).toBe(119250);
    expect(rules.sameVat(spent({ ...settled, invoice_vat: "9000" }), 0)).toBe(true);
    expect(rules.sameVat(spent({ ...settled, invoice_vat: "8000" }), 0)).toBe(false);
    expect(rules.sameVat(spent(settled), 0)).toBe(false);
    expect(rules.sameVat(spent(), 0)).toBe(true);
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

  test("what was spent above the cash somebody took is given apart, not lost in 'fully accounted for'", () => {
    const line = (over) => rules.lineView(row({ line_id: "x", actual_source: "TALLY", disbursed: 400000, advanced: 400000, actual_ttc: 401500, ...over }));
    const above = (...ls) => rules.summarise(ls).totals.spent_above_cash;
    expect(above(line())).toBe(1500);
    expect(rules.summarise([line()]).grades.accountability.key).toBe("ACCOUNTED");
    expect(above(line({ actual_ttc: 400000 }))).toBe(0);
    // One purse: what is left of the cash of another line paid for it.
    expect(above(line(), line({ actual_ttc: 398000 }))).toBe(0);
    // Paid straight from an account, or by a supplier's invoice: nobody took cash.
    expect(above(line({ advanced: 0 }))).toBe(0);
    expect(above(line({ recorded_ttc: 1500 }))).toBe(0);
  });

  test("what no payment request covers is given apart, with or without cash on the file", () => {
    const line = (over) => rules.lineView(row({ line_id: "x", actual_source: "TALLY", disbursed: 400000, advanced: 400000, actual_ttc: 400000, ...over }));
    const typed = line({ disbursed: 0, advanced: 0, actual_ttc: 401500 });
    const said = (...ls) => { const t = rules.summarise(ls).totals; return [t.spent_above_cash, t.spent_unpaid]; };
    expect(said(line(), typed)).toEqual([0, 401500]);
    expect(said(typed)).toEqual([0, 401500]);
    expect(said(line({ actual_ttc: 401500 }), typed)).toEqual([1500, 401500]);
    // More than the transfer that paid the line: nobody's purse, and no entry either.
    expect(said(line({ advanced: 0, actual_ttc: 401500 }))).toEqual([0, 1500]);
    // Cash left on another line pays for it, and its settlement takes it to the books.
    expect(said(line({ actual_ttc: 100000 }), typed)).toEqual([0, 101500]);
    expect(said(line({ actual_ttc: 100000, returned_amount: 300000 }), typed)).toEqual([0, 401500]);
    // A supplier's bill put it in the books.
    expect(said(line({ disbursed: 0, advanced: 0, actual_ttc: 401500, recorded_ttc: 401500 }))).toEqual([0, 0]);
    // What a transfer paid and nobody spent is no cash in anybody's hands.
    expect(said(line({ advanced: 0, actual_ttc: 300000 }), typed)).toEqual([0, 401500]);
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

  test("what the books already hold is part of the same list", () => {
    const lines = [rules.lineView(row({ line_id: "a", actual_ttc: 100000 }))];
    const underBooks = [{ cash_request_id: "q1", cash_request_ref: "CR-1", justified: 110000, accounted: 100000, missing: 10000, costing_line_ids: [lines[0].costing_line_id] }];
    expect(rules.submissionBlockers(lines, { underBooks })).toMatchObject([{ kind: "BOOKS", costing_line_id: lines[0].costing_line_id, label: lines[0].label }]);
  });

  test("a clean sheet blocks nothing", () => {
    const lines = [rules.lineView(row({ line_id: "a", actual_ttc: 100000 }))];
    expect(rules.submissionBlockers(lines)).toEqual([]);
  });
});
