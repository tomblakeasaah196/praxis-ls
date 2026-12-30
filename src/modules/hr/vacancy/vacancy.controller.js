// search:none — vacancies are a short list on HR › Vacancies (scoped by organigramme), and the public ones are on the careers site.
"use strict";
const { makeController } = require("../../../shared/crud/resource");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");
const { withDepartment } = require("../../../shared/rbac/department-scope");
const service = require("./vacancy.service");
const geo = require("../../../services/geoapify.service");
const { enqueue } = require("../../../jobs/queue-producer");
const { logger } = require("../../../config/logger");
// Only for `fileMeta` — the content type and filename a stored document should
// be served with, which has one correct answer and belongs in one place.
const vaultController = require("../../vault/document_vault/document_vault.controller");
// The careers page's own address, resolved once so the link a recruiter copies
// and the link an alert subscriber is emailed cannot disagree.
const careersLink = require("../careers/careers.link");

const actor = (req) => req.user || { user_id: null };
const base = makeController(service, "Vacancy");

/** What the Hire dialog sends beside the stage. */
const hireDetails = (body) => ({
  startsOn: body.starts_on || null,
  entityId: body.entity_id || null,
  jobTitle: body.job_title || null,
  employmentType: body.employment_type || null,
});

/**
 * Hand a recorded run to the worker. When the queue cannot take it (Redis
 * down), run it in this process after the response: slower for this server,
 * and better than a run that says it is going and never moves.
 */
async function queueScoreRun(req, run) {
  const data = {
    tenantMeta: req.tenant,
    env: req.env === "sandbox" ? "sandbox" : "live",
    runId: run.vacancy_score_run_id,
    actorUserId: actor(req).user_id || null,
  };
  try {
    await enqueue("vacancy-score-all", "score", data, { jobId: `vacancy-score-all-${run.vacancy_score_run_id}`, attempts: 3 });
  } catch (err) {
    logger.warn({ err }, "[vacancy] could not queue the re-scoring; running it in-process");
    const { runHere } = require("../../../jobs/run-here");
    setImmediate(() => {
      runHere(require("../../../jobs/handlers/vacancy-score-all"), data).catch((e) => logger.error({ err: e }, "[vacancy] in-process re-scoring failed"));
    });
  }
}

module.exports = {
  ...base,
  // `limit` asks for a page and its true count (X-Total-Count); without it the
  // answer is the list as the shared CRUD kit has always given it.
  list: asyncHandler(async (req, res, next) => {
    if (req.query.limit === undefined) return base.list(req, res, next);
    return sendPaged(res, await req.tenantDb((c) => service.listPage(c, req.query, req.scope_ids ?? null)));
  }),
  boardCounts: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.boardCounts(c, req.scope_ids ?? null)) })),
  // Department is a scope (0490). Overrides the generic create/update so the
  // reference is checked against the mode's own departments (15460) and the
  // text snapshot can't drift from it. Resolved BEFORE the tenant callback
  // opens, not nested inside it: see `withPinned` in middleware/tenant-context.
  create: asyncHandler(async (req, res) => {
    const data = await withDepartment(req, req.body);
    res.status(201).json({
      data: await req.tenantDb((c) => service.create(c, { data, actor: actor(req) })),
    });
  }),
  update: asyncHandler(async (req, res) => {
    const patch = await withDepartment(req, req.body);
    const row = await req.tenantDb((c) =>
      service.update(c, { id: req.params.id, patch, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.json({ data: row });
  }),
  setStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.setStatus(c, { id: req.params.id, status: req.body.status, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.json({ data: row });
  }),
  deletePermanently: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) => service.deletePermanently(c, { id: req.params.id, actor: actor(req) }));
    if (!out) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.json({ data: out });
  }),
  listApplicants: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.listApplicants(c, req.params.id)) });
  }),
  addApplicant: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.addApplicant(c, {
      vacancyId: req.params.id, data: req.body, slug: (req.tenant && req.tenant.slug) || null, actor: actor(req),
    }));
    if (!row) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.status(201).json({ data: row });
  }),
  setApplicantStatus: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.setApplicantStatus(c, {
        vacancyId: req.params.id, applicantId: req.params.applicantId,
        status: req.body.status, ...hireDetails(req.body), actor: actor(req),
      }),
    );
    if (!row) throw new AppError("NOT_FOUND", "Applicant not found", 404);
    res.json({ data: row });
  }),

  /** Put a past candidate or a bench contact in front of this vacancy (0703) —
   *  the action 0525's searchable pool was missing. */
  considerForVacancy: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.considerForVacancy(c, {
        vacancyId: req.params.id,
        applicantId: req.body.applicant_id || null,
        talentPoolId: req.body.talent_pool_id || null,
        actor: actor(req),
      }),
    );
    res.status(201).json({ data: row });
  }),

  /** Re-score everyone still in the running. The run is recorded and answered
   *  at once; the worker does it, and `scoreRun` below says how far it is.
   *  A caller that does not say `background` waits for the end and reads the
   *  counts, which is what this address has always answered. */
  startScoreAll: asyncHandler(async (req, res) => {
    const out = await req.tenantDb((c) =>
      service.startScoreAll(c, { vacancyId: req.params.id, actor: actor(req) }));
    if (!out) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    if (req.body && req.body.background) {
      if (out.started) await queueScoreRun(req, out.run);
      return res.status(202).json({ data: out.run });
    }
    const run = (out.started && (await service.runScoreAll((fn) => req.tenantDb(fn), {
      runId: out.run.vacancy_score_run_id, actor: actor(req),
    }))) || out.run;
    return res.json({ data: { ...run, skipped: Math.max(0, run.total - run.scored - run.failed) } });
  }),
  scoreRun: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.scoreRun(c, req.params.id)) })),

  /**
   * City search for the advert's address (0684).
   *
   * The same Geoapify service the attendance module's worksite picker uses, but
   * mounted HERE with the recruitment grant: that route is gated on attendance
   * `edit`, so a recruiter typing a city into a job advert would have been asked
   * for a permission over the time clock. No `req.tenantDb` — it is an outbound
   * HTTP call with no database work in it.
   */
  placeSearch: asyncHandler(async (req, res) => {
    const { q, country, limit } = req.validatedQuery;
    res.json({ data: await geo.searchPlaces(q, { countryCodes: country ? [country] : null, limit }) });
  }),

  /* ── Drafting from an interview (0526) ── */
  hiringEntities: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.hiringEntities(c)) })),
  intakeQuestions: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.intakeQuestions(c, { entityId: req.query.entity_id || null })) })),
  intakeFollowUps: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.intakeFollowUps(c, { entityId: req.body.entity_id || null, answers: req.body.answers })) })),
  // No `req.tenantDb`: a Whisper call with no database work in it. See the
  // service — holding a pooled connection across it is how a slow provider
  // takes the tenant's whole pool.
  transcribe: asyncHandler(async (req, res) =>
    res.json({ data: await service.transcribeAnswer(req.body.audio_data_url) })),
  draftVacancy: asyncHandler(async (req, res) =>
    res.status(201).json({
      data: await req.tenantDb((c) => service.draftVacancy(c, { entityId: req.body.entity_id || null, answers: req.body.answers, actor: actor(req) })),
    })),

  /* ── AI scoring (0525) ── */
  scoreApplicant: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.scoreApplicant(c, { vacancyId: req.params.id, applicantId: req.params.applicantId, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Applicant not found", 404);
    res.json({ data: row });
  }),

  /** Stream the CV inline, so a click opens it rather than downloading it.
   *  `nosniff` and an explicit content type, exactly as the vault's own
   *  download does — this is the same file taking a shorter, narrower road. */
  applicantCv: asyncHandler(async (req, res) => {
    const found = await req.tenantDb((c) =>
      service.applicantCv(c, { vacancyId: req.params.id, applicantId: req.params.applicantId }));
    if (!found) throw new AppError("NOT_FOUND", "No CV on this application", 404);
    const meta = vaultController.fileMeta(found.doc);
    res.setHeader("Content-Type", meta.contentType);
    res.setHeader("Content-Disposition", `inline; filename="${meta.filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(found.buffer);
  }),

  /* ── The careers photograph (14720) ── */
  setCover: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.setCover(c, {
      vacancyId: req.params.id,
      body: req.body,
      actor: actor(req),
      slug: req.tenant && req.tenant.slug,
    }));
    res.status(201).json({ data });
  }),
  removeCover: asyncHandler(async (req, res) => {
    const data = await req.tenantDb((c) => service.removeCover(c, { vacancyId: req.params.id, actor: actor(req) }));
    res.json({ data });
  }),
  cover: asyncHandler(async (req, res) => {
    const found = await req.tenantDb((c) => service.coverBytes(c, req.params.id));
    if (!found) throw new AppError("NOT_FOUND", "This vacancy has no photograph", 404);
    const meta = vaultController.fileMeta(found.doc);
    res.setHeader("Content-Type", meta.contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    // Private: this is the staff copy, served for drafts too. The editor
    // addresses it with the vault id in the query, so a replaced photograph is
    // a new URL and a day of browser cache is never a stale picture.
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.send(found.buffer);
  }),

  /* ── Custom scoring criteria ── */
  listCriteria: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listCriteria(c, req.params.id)) })),
  addCriterion: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.addCriterion(c, { vacancyId: req.params.id, data: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.status(201).json({ data: row });
  }),
  removeCriterion: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.removeCriterion(c, { vacancyId: req.params.id, criterionId: req.params.criterionId, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Criterion not found", 404);
    res.json({ data: row });
  }),

  /* ── Interview questions ── */
  listQuestions: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listQuestions(c, req.params.id)) })),
  addQuestion: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.addQuestion(c, { vacancyId: req.params.id, data: req.body, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.status(201).json({ data: row });
  }),
  removeQuestion: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.removeQuestion(c, { vacancyId: req.params.id, questionId: req.params.questionId, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Question not found", 404);
    res.json({ data: row });
  }),
  generateQuestions: asyncHandler(async (req, res) => {
    const rows = await req.tenantDb((c) => service.generateQuestions(c, { vacancyId: req.params.id, actor: actor(req) }));
    if (!rows) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.json({ data: rows });
  }),

  /* ── Interview scorecard ── */
  listAnswers: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listAnswers(c, req.params.applicantId)) })),
  rateAnswer: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.rateAnswer(c, {
      vacancyId: req.params.id, applicantId: req.params.applicantId,
      questionId: req.body.vacancy_question_id, rating: req.body.rating,
      notes: req.body.notes ?? null, actor: actor(req),
    }));
    if (!row) throw new AppError("NOT_FOUND", "Applicant not found", 404);
    res.json({ data: row });
  }),

  /* ── Talent pool + publishing ── */
  // `offset` asks for a page and its true count (X-Total-Count); without it the
  // answer is the list, capped by `limit`, as it has always been.
  searchPool: asyncHandler(async (req, res) => {
    if (req.query.offset === undefined) {
      return res.json({ data: await req.tenantDb((c) => service.searchPool(c, { q: req.query.q, limit: req.query.limit })) });
    }
    return sendPaged(res, await req.tenantDb((c) => service.searchPoolPage(c, req.query)));
  }),
  setPublished: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.setPublished(c, { id: req.params.id, published: req.body.published, actor: actor(req) }));
    if (!row) throw new AppError("NOT_FOUND", "Vacancy not found", 404);
    res.json({ data: row });
  }),

  /**
   * Where this tenant's careers page lives, so the screen can show the link a
   * published role is actually reachable at.
   *
   * The BASE and not one role's URL: the screen holds a list and the recruiter
   * switches between roles without a round trip. `careers.link` owns the path
   * shape either way, so the two halves cannot drift.
   *
   * `req.get("host")` is passed as the last-resort origin, never as the answer
   * — see the precedence in `careers.link`. It is the ERP's own hostname, which
   * is the host this endpoint exists to stop appearing in a job advert.
   */
  careersLink: asyncHandler(async (req, res) => {
    const careersBase = await req.tenantDb((c) => careersLink.careersBase(c, { origin: req.get("host") }));
    res.json({ data: { base: careersBase, url: careersLink.careersIndexUrl(careersBase) } });
  }),
};
