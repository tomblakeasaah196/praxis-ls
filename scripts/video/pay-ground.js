"use strict";
/**
 * What the Pay and Performance chapter is pictured on (doc/manual/hr-pay.md): a payroll at each stage, the
 * deductions and advance requests beside it, and two appraisal rounds, one being scored and one released.
 *
 * Everything is in TEST. The rules of people-ground.js hold: every person, amount and reason is invented, records are
 * made through the product's own services wherever one exists, and each is made once.
 *
 * The first company's payroll is December 2026, computed and not yet submitted. The sample company beside it has
 * September paid and October validated, so the pictures show what each stage offers. The first company's November held
 * one payslip, Brice's, made by ground.js for My HR: the others are added, so December has a month to compare with.
 */
const { DOMAIN } = require("./cast");
const ground = require("./ground");
const { ensurePeopleData, silently, colleague } = require("./people-ground");

/** The cast's pay in TEST: a copy from LIVE brings none. [base salary, how it is paid, allowances] */
const SALARIES = Object.freeze({
  patrick: [2200000, "BANK_TRANSFER", [["Housing", 300000], ["Transport", 100000]]],
  nadege: [1150000, "BANK_TRANSFER", [["Transport", 60000]]],
  serge: [1050000, "BANK_TRANSFER", [["Transport", 60000]]],
  brice: [850000, "BANK_TRANSFER", []],
  clarisse: [780000, "BANK_TRANSFER", [["Transport", 45000]]],
  carine: [720000, "BANK_TRANSFER", [["Transport", 45000]]],
  josiane: [640000, "BANK_TRANSFER", []],
  arlette: [560000, "MOBILE_MONEY", [["Telephone", 25000]]],
  lydie: [480000, "BANK_TRANSFER", [["Transport", 35000]]],
});

/** What payroll takes back or owes, by the first name of the person. `from` is the first month it comes off. */
const DEDUCTIONS = Object.freeze([
  { who: "Rodrigue Talla", kind: "ACOMPTE", amount: 60000, months: 1, from: "2026-12", out: "2026-11-27" },
  { who: "Lydie Abena", kind: "LOAN", amount: 600000, months: 12, from: "2026-12", out: "2026-11-20", pause: true, note: "Paused until March, agreed with Finance" },
  { who: "Josiane Ekambi", kind: "DAMAGE", amount: 90000, months: 3, from: "2026-12", reason: "Tablet dropped at the front desk", incident: "2026-11-12", basis: "ASSIGNMENT", ref: "Voluntary assignment signed on 20/11/2026" },
  { who: "Arlette Nkoulou", kind: "ADVANCE", amount: 200000, months: 4, from: "2026-12" },
  { who: "Cédric Mballa", kind: "GARNISHMENT", amount: 300000, months: 6, from: "2026-10", reason: "Family maintenance", basis: "COURT_ORDER", ref: "Court order 214/2026, Douala" },
  { who: "Emmanuel Tchoua", kind: "DAMAGE", amount: 45000, months: 3, from: "2026-10", reason: "Side mirror of truck LT 482 AB", incident: "2026-09-22" },
]);

/** What colleagues have asked for from My HR: one signed and waiting for HR, one not signed yet. */
const REQUESTS = Object.freeze([
  { who: "carine", amount: 240000, months: 4, from: "2027-01", signed: true },
  { who: "nadege", amount: 300000, months: 3, from: "2027-01", signed: false },
]);

const ROUNDS = Object.freeze({
  scoring: "Second half review 2026",
  released: "First half review 2026",
});

const byName = async (client, name) => {
  const { rows } = await client.query("SELECT employee_id, full_name, entity_id FROM employee WHERE full_name = $1", [name]);
  if (!rows[0]) throw new Error(`No employee called ${name} in TEST: run the prepare step first.`);
  return rows[0];
};

async function ensureSalaries(client) {
  for (const [i, [key, [base, method, allowances]]] of Object.entries(SALARIES).entries()) {
    const { employee_id: id } = await colleague(client, key);
    await client.query(
      `UPDATE employee SET base_salary = $2, salary_currency = 'XAF', payment_method = $3, cnps_number = coalesce(cnps_number, $4)
        WHERE employee_id = $1 AND (base_salary IS NULL OR payment_method IS NULL OR cnps_number IS NULL)`,
      [id, base, method, `094-22${String(31407 + i * 113)}-${i}`],
    );
    for (const [label, amount] of allowances) {
      await client.query(
        `INSERT INTO employee_allowance (employee_id, label, kind, amount, currency, is_taxable, in_cnps_base)
         SELECT $1, $2, 'ALLOWANCE', $3, 'XAF', true, true WHERE NOT EXISTS (SELECT 1 FROM employee_allowance WHERE employee_id = $1 AND label = $2)`,
        [id, label, amount],
      );
    }
  }
  // The sample company's people have no email and no way of being paid: its Pay List and Payslip Emails said nothing.
  // Francis keeps none, so the page has somebody to list.
  await client.query(
    `UPDATE employee SET email = lower(translate(replace(full_name, ' ', '.'), 'éèêëàîïôûç', 'eeeeaiiouc')) || '@' || $2
      WHERE email IS NULL AND full_name = ANY($1)`,
    [["Amara Nkeng", "Brigitte Fotso", "Cédric Mballa", "Diane Ngo", "Emmanuel Tchoua", "Grace Abena"], DOMAIN],
  );
  await client.query("UPDATE employee SET payment_method = 'BANK_TRANSFER' WHERE payment_method IS NULL AND bank_block IS NOT NULL");
  await client.query(
    `UPDATE employee e SET bank_block = coalesce(e.bank_block, '{}'::jsonb) || jsonb_build_object(
              'bank_name', 'Sample Bank Cameroon', 'account_name', e.full_name, 'account_number', '00417 ' || (61000 + n.i * 137) || ' 01')
       FROM (SELECT employee_id, row_number() OVER (ORDER BY full_name) AS i FROM employee) n
      WHERE n.employee_id = e.employee_id AND e.payment_method = 'BANK_TRANSFER' AND e.full_name <> 'Francis Ekwalla'
        AND coalesce(e.bank_block->>'account_number', e.bank_block->>'iban', e.bank_block->>'account') IS NULL`,
  );
}

async function ensureDeductions(client, { actor, log }) {
  const advances = require("../../src/modules/hr/payroll/salary_advance.service");
  for (const d of DEDUCTIONS) {
    const who = await byName(client, d.who);
    const known = await client.query("SELECT 1 FROM salary_advance WHERE employee_id = $1 AND kind = $2 LIMIT 1", [who.employee_id, d.kind]);
    if (known.rows[0]) continue;
    log(`TEST data: ${d.who}, a deduction of ${d.amount} XAF`);
    await advances.create(client, {
      data: {
        employee_id: who.employee_id, entity_id: who.entity_id, kind: d.kind, amount: d.amount, instalments: d.months, first_period_code: d.from,
        reason: d.reason, incident_on: d.incident, legal_basis: d.basis, legal_ref: d.ref, note: d.note,
        paid_outside: Boolean(d.out), paid_outside_on: d.out, status: d.pause ? "SUSPENDED" : undefined,
      },
      actor,
    });
  }

  const requests = require("../../src/modules/hr/payroll/advance_request.service");
  const repo = require("../../src/modules/hr/payroll/advance_request.repo");
  for (const r of REQUESTS) {
    const who = await colleague(client, r.who);
    const known = await client.query("SELECT 1 FROM salary_advance_request WHERE employee_id = $1 LIMIT 1", [who.employee_id]);
    if (known.rows[0]) continue;
    const row = await requests.requestMine(client, {
      data: { amount: r.amount, instalments: r.months, first_period_code: r.from }, actor: { user_id: who.user_id, employee_id: who.employee_id },
    });
    // Signing needs the person's own fingerprint or password, which a script does not have.
    if (r.signed) await repo.transition(client, row.salary_advance_request_id, { from: ["AWAITING_SIGNATURE"], patch: { status: "REQUESTED", signed_at: "2026-11-30T15:24:00Z" } });
    await client.query("UPDATE salary_advance_request SET created_at = '2026-11-30 16:20+01', requested_on = '2026-11-30' WHERE salary_advance_request_id = $1", [row.salary_advance_request_id]);
  }
}

/** The sample company: September paid, then October validated with what September did not know yet. */
async function ensureSampleMonths(client, { actor, log }) {
  const payroll = require("../../src/modules/hr/payroll/payroll.service");
  const executor = require("../../src/services/workflow/executor");
  const { entity_id: entityId } = await byName(client, "Emmanuel Tchoua");
  // Whoever submits a payroll does not approve it.
  const { user_id: md } = await colleague(client, "patrick");
  const has = async (period) => (await client.query("SELECT 1 FROM payroll_run WHERE entity_id = $1 AND period_code = $2", [entityId, period])).rows[0];
  const validated = async (period) => {
    const { payroll_run_id: id } = await payroll.createRun(client, { data: { entity_id: entityId, period_code: period }, actor });
    await payroll.compute(client, { id, actor });
    await payroll.setStatus(client, { id, status: "SUBMITTED", actor });
    await executor.closeForEntity(client, `payroll_run:${id}`, { note: "Approved" });
    await payroll.setStatus(client, { id, status: "APPROVED", actor: { user_id: md } });
    await payroll.setStatus(client, { id, status: "VALIDATED", actor });
    return id;
  };

  if (!(await has("2026-09"))) {
    log("TEST data: the sample company's September payroll, paid");
    const id = await validated("2026-09");
    await payroll.markPaid(client, { id, actor });
    await client.query("UPDATE payroll_run_item SET payslip_emailed_at = '2026-09-28 16:40+01' WHERE payroll_run_id = $1 AND employee_id NOT IN (SELECT employee_id FROM employee WHERE full_name = 'Francis Ekwalla')", [id]);
    await client.query("UPDATE payroll_run_item SET payslip_email_error = 'NO_EMAIL' WHERE payroll_run_id = $1 AND payslip_emailed_at IS NULL", [id]);
  }
  if (!(await has("2026-10"))) {
    log("TEST data: the sample company's October payroll, validated and not paid");
    // Known only after September was paid: Emmanuel's late morning on the 29th. October takes it, on its own line.
    const emmanuel = await byName(client, "Emmanuel Tchoua");
    await client.query(
      `INSERT INTO attendance_day (employee_id, work_date, status, expected_start_time, grace_minutes, minutes_late, daily_rate, deduction_pct, deduction_amount)
       VALUES ($1, '2026-09-29', 'LATE', '08:00', 10, 95, 19090, 25, 4773) ON CONFLICT (employee_id, work_date) DO NOTHING`,
      [emmanuel.employee_id],
    );
    // Grace took two days of unpaid leave in October.
    const grace = await byName(client, "Grace Abena");
    const leave = require("../../src/modules/hr/leave_allowance/leave_allowance.service");
    const unpaid = (await client.query("SELECT leave_type_id FROM leave_type WHERE code = 'UNPAID'")).rows[0];
    const before = await client.query("SELECT leave_request_id FROM leave_request WHERE employee_id = $1 AND starts_on = '2026-10-15'", [grace.employee_id]);
    const asked = before.rows[0] || await leave.create(client, {
      data: { employee_id: grace.employee_id, kind: "leave", leave_type_id: unpaid.leave_type_id, starts_on: "2026-10-15", ends_on: "2026-10-16", reason: "House move" }, actor,
    });
    await executor.closeForEntity(client, `leave_allowance:${asked.leave_request_id}`, { note: "Approved" });
    // Whoever raises a request may not decide it, so the Managing Director does.
    await leave.decide(client, { id: asked.leave_request_id, status: "APPROVED", actor: { user_id: md } });
    await client.query("UPDATE leave_request SET created_at = '2026-10-08 10:20+01', decided_at = '2026-10-09 09:05+01' WHERE leave_request_id = $1", [asked.leave_request_id]);
    await validated("2026-10");
  }
}

/** A year of ordinary days in TEST for the people under review, so Punctuality and Attendance have something to count. */
async function ensureReviewedDays(client, people) {
  for (const { employee_id: id, late, from, to } of people) {
    await client.query(
      `INSERT INTO attendance_day (employee_id, work_date, status, expected_start_time, grace_minutes, minutes_late)
       SELECT $1, d::date, CASE WHEN to_char(d, 'YYYY-MM-DD') = ANY($2::text[]) THEN 'LATE' ELSE 'PRESENT' END, '08:00', 10,
              CASE WHEN to_char(d, 'YYYY-MM-DD') = ANY($2::text[]) THEN 24 ELSE 0 END
         FROM generate_series($3::date, $4::date, interval '1 day') d WHERE extract(isodow FROM d) < 6
       ON CONFLICT (employee_id, work_date) DO NOTHING`,
      [id, late, from, to],
    );
  }
}

async function ensureRounds(client, { actor, log }) {
  const round = require("../../src/modules/hr/appraisal/appraisal.round");
  const review = require("../../src/modules/hr/appraisal/appraisal.review");
  const appraisal = require("../../src/modules/hr/appraisal/appraisal.service");
  const known = async (name) => (await client.query("SELECT 1 FROM appraisal_cycle WHERE name = $1", [name])).rows[0];
  const who = {};
  for (const key of ["carine", "arlette", "josiane", "lydie", "serge", "nadege", "patrick"]) who[key] = await colleague(client, key);
  const as = (key) => ({ user_id: who[key].user_id });
  // Without a template for each role, everyone here gets the company default: the role library is a picture of its own.
  const start = (name, from, to, keys) => round.createRound(client, {
    data: { name, starts_on: from, ends_on: to, scope: { mode: "people", employee_ids: keys.map((k) => who[k].employee_id) } },
    actor, fillRoles: async () => ({ added: [], unfilled: [] }),
  });
  const reviewOf = async (cycle, key) => {
    const { rows } = await client.query("SELECT appraisal_review_id FROM appraisal_review WHERE appraisal_cycle_id = $1 AND employee_id = $2", [cycle.appraisal_cycle_id, who[key].employee_id]);
    return review.getReview(client, rows[0].appraisal_review_id);
  };
  const line = (r, metric) => r.lines.find((l) => l.metric === metric);
  const rateSelf = async (cycle, key, ratings) => {
    const r = await reviewOf(cycle, key);
    for (const [metric, [rating, note]] of Object.entries(ratings)) {
      await round.selfRate(client, { appraisalId: line(r, metric).appraisal_id, rating, note, employeeId: who[key].employee_id, actor: as(key) });
    }
  };
  const rate = async (cycle, key, by, ratings) => {
    const r = await reviewOf(cycle, key);
    for (const [metric, rating] of Object.entries(ratings)) await review.rateLine(client, { reviewId: r.appraisal_review_id, appraisalId: line(r, metric).appraisal_id, rating, actor: as(by) });
    return r.appraisal_review_id;
  };

  if (!(await known(ROUNDS.released))) {
    log(`TEST data: ${ROUNDS.released}, released, with an answer to give`);
    await ensureReviewedDays(client, ["lydie", "serge", "josiane"].map((k) => ({ employee_id: who[k].employee_id, late: k === "lydie" ? ["2026-02-10", "2026-04-22", "2026-05-06"] : [], from: "2026-01-05", to: "2026-06-30" })));
    const { cycle } = await start(ROUNDS.released, "2026-01-01", "2026-06-30", ["lydie", "serge", "josiane"]);
    await rateSelf(cycle, "lydie", { "Quality of Work": [4, "Books closed on time every month but March."], "Teamwork and Communication": [4, null] });
    await rateSelf(cycle, "serge", { "Quality of Work": [4, null], "Teamwork and Communication": [4, null] });
    await rateSelf(cycle, "josiane", { "Quality of Work": [4, null], "Teamwork and Communication": [5, null] });
    for (const key of ["lydie", "serge", "josiane"]) await review.scoreEmployee(client, { cycleId: cycle.appraisal_cycle_id, employeeId: who[key].employee_id, actor });
    await review.setCycleStatus(client, { id: cycle.appraisal_cycle_id, status: "SCORING", actor });
    const given = {
      lydie: ["serge", { "Quality of Work": 3, "Teamwork and Communication": 3.5 }, "Accurate work. The March closing was six days late and clients waited for their statements."],
      serge: ["patrick", { "Quality of Work": 4.5, "Teamwork and Communication": 4 }, "The books were ready for the auditors on the first day. Share more of it with the operations team."],
      josiane: ["patrick", { "Quality of Work": 4, "Teamwork and Communication": 4.5 }, "Everyone knows who to call. Write the restart procedure down."],
    };
    for (const [key, [by, ratings, comment]] of Object.entries(given)) {
      await review.submitReview(client, { id: await rate(cycle, key, by, ratings), managerComment: comment, actor: as(by) });
    }
    await review.setCycleStatus(client, { id: cycle.appraisal_cycle_id, status: "RELEASED", actor });
    const answer = async (key, agree, comment) => review.respond(client, { id: (await reviewOf(cycle, key)).appraisal_review_id, agree, comment, employeeId: who[key].employee_id, actor: as(key) });
    await answer("serge", true, null);
    await answer("lydie", false, "The bank sent the March statement on the 9th. I closed the books the day after.");
    await answer("josiane", false, "The restart procedure was already in the library in May.");
    await review.answerDispute(client, {
      id: (await reviewOf(cycle, "josiane")).appraisal_review_id, answer: "You are right, it was published on 12/05/2026. Your rating for quality of work is corrected.",
      ratings: [{ appraisal_id: line(await reviewOf(cycle, "josiane"), "Quality of Work").appraisal_id, rating: 4.5 }], actor,
    });
    const good = line(await reviewOf(cycle, "serge"), "Quality of Work").appraisal_id;
    const reward = await appraisal.recommendReward(client, { id: good, amount: 150000, label: "Half-year bonus", actor: as("patrick") });
    await client.query("UPDATE employee_earning SET period_code = '2026-12' WHERE employee_earning_id = $1", [reward.employee_earning_id]);
  }

  if (!(await known(ROUNDS.scoring))) {
    log(`TEST data: ${ROUNDS.scoring}, being scored`);
    await ensureReviewedDays(client, [
      { employee_id: who.carine.employee_id, late: ["2026-07-14", "2026-09-08", "2026-11-10", "2026-11-24", "2026-11-25", "2026-11-27"], from: "2026-07-01", to: "2026-11-30" },
      { employee_id: who.arlette.employee_id, late: ["2026-08-19"], from: "2026-07-01", to: "2026-11-30" },
      { employee_id: who.josiane.employee_id, late: [], from: "2026-07-01", to: "2026-11-30" },
    ]);
    const { cycle } = await start(ROUNDS.scoring, "2026-07-01", "2026-12-31", ["carine", "arlette", "josiane"]);
    // Carine has a figure of her own to reach, for 20 of the 100 points.
    const targets = (await round.listTargets(client, { cycleId: cycle.appraisal_cycle_id, employeeId: who.carine.employee_id }));
    const quality = targets.find((t) => t.metric === "Quality of Work");
    await round.updateTarget(client, { id: quality.kpi_target_id, patch: { weight: 10 }, actor });
    await round.addTarget(client, {
      cycleId: cycle.appraisal_cycle_id, employeeId: who.carine.employee_id,
      data: { metric: "Export files closed within ten days", kind: "numeric", target_value: 120, target_unit: "count", weight: 20, auto_source: "kpi_attainment", scale_max: 5 }, actor,
    });
    await rateSelf(cycle, "carine", {
      Punctuality: [4, "The road works at Ndokoti in November."], Attendance: [5, null], Conduct: [5, null], "Quality of Work": [4, null],
      "Teamwork and Communication": [4, "I now send the vessel list every Monday."], "Export files closed within ten days": [4, "108 of 120, the strike in August."],
    });
    await rateSelf(cycle, "arlette", { "Quality of Work": [4, null], "Teamwork and Communication": [4, null] });
    await review.setCycleStatus(client, { id: cycle.appraisal_cycle_id, status: "SCORING", actor });
    for (const key of ["carine", "arlette", "josiane"]) await review.scoreEmployee(client, { cycleId: cycle.appraisal_cycle_id, employeeId: who[key].employee_id, actor });
    const carine = await reviewOf(cycle, "carine");
    await review.setActual(client, { reviewId: carine.appraisal_review_id, appraisalId: line(carine, "Export files closed within ten days").appraisal_id, actual: 108, actor: as("nadege") });
    await rate(cycle, "carine", "nadege", { "Quality of Work": 4 });
    await review.saveComment(client, { id: carine.appraisal_review_id, managerComment: "Clients ask for Carine by name. The export desk kept its promises through a difficult August.", actor: as("nadege") });
    await review.submitReview(client, { id: await rate(cycle, "arlette", "patrick", { "Quality of Work": 4, "Teamwork and Communication": 4 }), managerComment: "Eleven new prospects, four of them signed.", actor: as("patrick") });
  }
}

/** December for the first company, last: it takes the deductions and pays the reward made above. */
async function ensureDecember(client, { actor, log }) {
  const payroll = require("../../src/modules/hr/payroll/payroll.service");
  const { entity_id: entityId } = await colleague(client, "clarisse");
  const known = await client.query("SELECT 1 FROM payroll_run WHERE entity_id = $1 AND period_code = '2026-12'", [entityId]);
  if (known.rows[0]) return;
  log("TEST data: the December payroll, computed");
  // November was paid to everybody, not to Brice alone: December is compared with it. His own payslip stays.
  const { prepare } = require("../../src/modules/hr/payroll/payroll.prepare");
  const repo = require("../../src/modules/hr/payroll/payroll.repo");
  const november = (await client.query("SELECT * FROM payroll_run WHERE entity_id = $1 AND period_code = '2026-11'", [entityId])).rows[0];
  if (november) {
    const there = new Set((await repo.listItems(client, november.payroll_run_id)).map((i) => i.employee_id));
    for (const { emp, slip } of (await prepare(client, november)).lines) {
      if (!there.has(emp.employee_id)) await repo.insertItem(client, { payroll_run_id: november.payroll_run_id, employee_id: emp.employee_id, gross: slip.gross, net_pay: slip.net_pay, breakdown: slip });
    }
  }
  const { payroll_run_id: id } = await payroll.createRun(client, { data: { entity_id: entityId, period_code: "2026-12" }, actor });
  await payroll.compute(client, { id, actor });
}

async function ensurePayData(log = console.warn, { people = null } = {}) {
  if (!people) await ensurePeopleData(log);
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    return await silently(async () => {
      const { user_id: userId, full_name: name } = await colleague(client, "clarisse");
      const actor = { user_id: userId, display_name: name };
      await ensureSalaries(client);
      await ensureDeductions(client, { actor, log });
      await ensureSampleMonths(client, { actor, log });
      await ensureRounds(client, { actor, log });
      await ensureDecember(client, { actor, log });
      return { rounds: ROUNDS };
    });
  } finally {
    await client.end();
  }
}

module.exports = { ensurePayData, SALARIES, DEDUCTIONS, REQUESTS, ROUNDS };
