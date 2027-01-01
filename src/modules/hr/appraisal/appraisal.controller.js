// search:none — appraisals are confidential rows of an employee, read on their 360 under HR grants.
"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler } = require("../../../utils/errors");
const { readPermissions } = require("../../../middleware/rbac");
const { sendList } = require("../../../shared/http/paged");
const service = require("./appraisal.service");
const review = require("./appraisal.review");
const reviewer = require("./appraisal.reviewer");
const round = require("./appraisal.round");
const templates = require("./appraisal.template");
const { MODULE } = require("./appraisal.events");
const { AppError } = require("../../../utils/errors");

const base = makeController(service, "Appraisal");
const actor = (req) => req.user || { user_id: null };

module.exports = {
  ...base,
  // Self-service: the caller's own appraisals (My HR). Guarded so a user with no
  // linked employee never falls through to an unfiltered list.
  mine: asyncHandler(async (req, res) => {
    const employeeId = req.user.employee_id;
    if (!employeeId) return res.json({ data: [] });
    return res.json({ data: await req.tenantDb((c) => service.listMine(c, employeeId)) });
  }),
  /* ── Cycles (0701) ── */
  listCycles: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => review.listCycles(c)) })),
  /** Start a round (the wizard): the cycle, each person's targets from their
   *  template, and a bell to each of them. */
  createCycle: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => round.createRound(c, { data: req.body, actor: actor(req) })) })),

  /** Who a round would reach, for the question asked before it starts. */
  reach: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => round.reach(c, req.body.scope)) })),

  /** The departments a round can be limited to, for the wizard. */
  departments: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => round.departments(c)) })),

  /** The KPI ratings, paged. `rated=1` leaves out the empty lines a round opens. */
  list: asyncHandler(async (req, res, next) =>
    req.query.limit === undefined ? base.list(req, res, next) : sendList(res, await req.tenantDb((c) => service.listPage(c, req.query)))),

  /* ── Targets, per person, while the round is open ── */
  listTargets: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => round.listTargets(c, { cycleId: req.params.cycleId, employeeId: req.query.employee_id || null })) })),
  addTarget: asyncHandler(async (req, res) => {
    const { employee_id: employeeId, ...data } = req.body;
    res.status(201).json({ data: await req.tenantDb((c) => round.addTarget(c, { cycleId: req.params.cycleId, employeeId, data, actor: actor(req) })) });
  }),
  updateTarget: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => round.updateTarget(c, { id: req.params.targetId, patch: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Target not found", 404);
    res.json({ data: row });
  }),
  removeTarget: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => round.removeTarget(c, { id: req.params.targetId, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Target not found", 404);
    res.json({ data: row });
  }),

  /* ── KPI templates ── */
  listTemplates: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => templates.list(c)) })),
  createTemplate: asyncHandler(async (req, res) =>
    res.status(201).json({ data: await req.tenantDb((c) => templates.create(c, { data: req.body, actor: actor(req) })) })),
  updateTemplate: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => templates.update(c, { id: req.params.templateId, data: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Template not found", 404);
    res.json({ data: row });
  }),
  missingRoles: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => templates.missingRoles(c)) })),
  fillRoles: asyncHandler(async (req, res) =>
    res.json({
      data: await req.tenantDb(async (c) => templates.fillRoles(c, { titles: await templates.missingRoles(c), actor: actor(req) })),
    })),
  /** A proposal for HR to edit. Nothing is saved in the company. */
  draftTemplate: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => templates.draftFor(c, { jobTitle: req.body.job_title })) })),
  removeTemplate: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => templates.remove(c, { id: req.params.templateId, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Template not found", 404);
    res.json({ data: row });
  }),

  /** The caller rates one of their own KPI lines while the round is open. */
  selfRate: asyncHandler(async (req, res) => {
    const employeeId = req.user.employee_id;
    const row = await req.tenantDb((c) => round.selfRate(c, {
      appraisalId: req.params.appraisalId, rating: req.body.rating, note: req.body.note ?? null,
      employeeId, actor: actor(req),
    }));
    res.json({ data: row });
  }),
  setCycleStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.setCycleStatus(c, { id: req.params.cycleId, status: req.body.status, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Cycle not found", 404);
    res.json({ data: row });
  }),

  /**
   * Score a cycle from the evidence the system already holds.
   *
   * Without `employee_id` it walks every active employee — which is the normal
   * way to use it, because the point is that a manager starts from evidence
   * rather than a blank grid. Calibrated rows are never touched.
   */
  scoreCycle: asyncHandler(async (req, res) => {
    const cycleId = req.params.cycleId;
    const one = req.body.employee_id;
    const out = await req.tenantDb(async (c) => {
      const ids = one
        ? [one]
        : (await c.query("SELECT employee_id FROM employee WHERE is_active ORDER BY employee_id")).rows.map((r) => r.employee_id);
      const totals = { employees: 0, scored: 0, skipped: 0, submitted: 0 };
      for (const id of ids) {
        const r = await review.scoreEmployee(c, { cycleId, employeeId: id, actor: actor(req) });
        totals.employees += 1;
        totals.scored += r.scored;
        totals.skipped += r.skipped;
        if (r.submitted) totals.submitted += 1;
      }
      return totals;
    });
    res.json({ data: out });
  }),

  /* ── Reviews ── */
  listReviews: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => review.listReviews(c, req.query)) })),
  getReview: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.getReview(c, req.params.reviewId));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    // What a rating pays is for who may read the Ratings list. A line manager
    // with no right on Appraisals rates the review and is not told.
    const [readsRewards] = await readPermissions(req, [[MODULE, "view"]]);
    const lines = readsRewards ? await req.tenantDb((c) => service.withRewards(c, row.lines)) : row.lines;
    // Whether THIS reader may type in it: HR, or the person's line manager.
    res.json({ data: { ...row, lines, may_rate: req.mayRate === true } });
  }),
  /** The caller's own team, what waits for them first (PAY-61). */
  teamReviews: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => reviewer.teamReviews(c, req.user.employee_id)) })),
  openReview: asyncHandler(async (req, res) =>
    res.status(201).json({
      data: await req.tenantDb((c) => review.upsertReview(c, { cycleId: req.params.cycleId, employeeId: req.body.employee_id, actor: actor(req) })),
    })),
  submitReview: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.submitReview(c, { id: req.params.reviewId, managerComment: req.body.manager_comment ?? null, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),

  /** The manager's comment on a draft review, saved as it is written. */
  saveComment: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.saveComment(c, { id: req.params.reviewId, managerComment: req.body.manager_comment, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),
  /** The figure the person reached, on a KPI scored from its target. */
  setActual: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.setActual(c, { reviewId: req.params.reviewId, appraisalId: req.params.appraisalId, actual: req.body.actual_value, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),
  /** HR or the manager answers a disputed review: once, and it is finalised. */
  answerDispute: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.answerDispute(c, { id: req.params.reviewId, answer: req.body.answer, ratings: req.body.ratings || [], actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),
  /** A submitted review goes back to draft, until the round is released. */
  sendBack: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.sendBack(c, { id: req.params.reviewId, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),
  /** Take somebody out of a round that has not been released. */
  removeFromRound: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => review.removeFromRound(c, { id: req.params.reviewId, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),

  /** The manager's own rating for one line (10708). Returns the refreshed
   *  review, so the screen re-renders from the server's state rather than
   *  patching locally and hoping. */
  rateLine: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      review.rateLine(c, {
        reviewId: req.params.reviewId,
        appraisalId: req.params.appraisalId,
        rating: req.body.rating,
        comments: req.body.comments ?? null,
        overrideNote: req.body.override_note ?? null,
        actor: actor(req),
      }),
    );
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),

  /**
   * Draft the narrative.
   *
   * Three short db calls around a model call rather than one long one: the
   * model takes seconds and this deployment runs a 12-connection-per-tenant
   * ceiling — holding a pooled connection across it is how one slow provider
   * takes the tenant's whole pool.
   */
  narrateReview: asyncHandler(async (req, res) => {
    const id = req.params.reviewId;
    const ctx = await req.tenantDb(async (c) => ({
      row: await review.getReview(c, id),
      sopTitles: (await c.query("SELECT title FROM sop_document WHERE is_active ORDER BY title LIMIT 12")).rows.map((r) => r.title),
    }));
    if (!ctx.row) throw new AppError("NOT_FOUND", "Review not found", 404);
    const written = await req.tenantDb((c) => review.narrate(c, { review: ctx.row, sopTitles: ctx.sopTitles }));
    // No draft came back: say so, and keep the one written before (PAY-35).
    if (!written.ai_summary) return res.json({ data: { ...ctx.row, ai_summary: null } });
    const saved = await req.tenantDb((c) => review.saveNarrative(c, { id, ...written }));
    res.json({ data: saved });
  }),

  /** The caller's own reviews, and their answer to one. */
  // `limit` asks for a page and its total (X-Total-Count); without it, all of
  // them, which is what the badge and the Overview read.
  myReviews: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => round.minePage(c, req.user.employee_id, req.query));
    res.set("X-Total-Count", String(out.total));
    return res.json({ data: out.rows });
  }),
  respondToReview: asyncHandler(async (req, res) => {
    const employeeId = req.user.employee_id;
    if (!employeeId) throw new AppError("NOT_FOUND", "Review not found", 404);
    const row = await req.tenantDb((c) => review.respond(c, {
      id: req.params.reviewId, agree: req.body.agree, comment: req.body.comment ?? null,
      employeeId, actor: actor(req),
    }));
    if (!row) throw new AppError("NOT_FOUND", "Review not found", 404);
    res.json({ data: row });
  }),

  // Recommend a performance reward (→ a PENDING payroll earning).
  reward: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.recommendReward(c, { id: req.params.id, amount: req.body.amount, label: req.body.label || null, actor: actor(req) }));
    res.status(201).json({ data: row });
  }),
  withdrawReward: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.withdrawReward(c, { id: req.params.id, actor: actor(req) })) })),
};
