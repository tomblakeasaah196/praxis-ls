"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { insertOne, updateOne, getById, listComplete, page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

/**
 * What "still hiring" means, in one place.
 *
 * Three queries below ask it, and a predicate copied three times is a predicate
 * that will disagree with itself the first time somebody adds a state to it.
 */
const ACTIVE_ENTITY = "COALESCE(registration_status, 'ACTIVE') <> 'INACTIVE'";

/**
 * The entity as the drafting model is allowed to see it.
 *
 * Only the columns an advert can honestly use — NOT share capital, tax ids or
 * registration numbers: they are on the record, irrelevant to a job advert, and
 * every one sent to a third-party model is a disclosure nobody asked for.
 *
 * The name column is `legal_name` (0100), NOT `name`. Selecting `name` is a
 * 42703 that the error handler turns into a 500 "A required column is missing",
 * which is what the whole drafting interview did on every call.
 */
const ENTITY_COLUMNS = `SELECT entity_id, legal_name, trading_name, description, industry, legal_form,
                incorporation_place, incorporation_country, headcount, website,
                default_currency, payroll_country, timezone
           FROM corporate_entity`;

/**
 * What the public careers surface reads about a published role, written once
 * for the list and the token lookup so the two cannot drift apart.
 *
 * NAMED COLUMNS, NEVER `v.*`: this feeds an unauthenticated endpoint, and
 * `careers.publicVacancy` narrows it again on the way out.
 *
 * The 0684 columns were missing from both queries until 14720, which is worse
 * than it sounds: `publicVacancy` reads `salary_hidden` to decide whether to
 * OMIT the band, so a role marked confidential published its salary anyway,
 * and `apply_config` (what the public apply path enforces) was always `{}`.
 *
 * The photograph (14720) is joined on the same clauses the public media route
 * re-asserts (verified, scoped SITE, role ATMOSPHERE), so the JSON never names
 * a picture the route would then refuse with a 404.
 */
const PUBLISHED_SELECT = `SELECT v.vacancy_id, v.public_token, v.title, v.department, v.location,
                v.employment_type, v.description, v.salary_min, v.salary_max, v.salary_currency,
                v.salary_hidden, v.experience_years_min, v.skills_required, v.closes_on,
                v.published_at, v.work_mode, v.working_hours, v.days_on_site, v.days_off_site,
                v.days_off, v.probation_months, v.location_city, v.location_state,
                v.location_country, v.target_start_date, v.apply_config,
                d.doc_id AS cover_id, d.public_media_variants AS cover_variants
           FROM vacancy v
           LEFT JOIN document_vault d
             ON d.doc_id = v.cover_vault_id
            AND d.status = 'VERIFIED'
            AND d.public_media_scope = 'SITE'
            AND d.public_media_role = 'ATMOSPHERE'`;

// vacancy head + job_applicant children. All SQL lives here.
const base = makeRepo({
  table: "vacancy",
  pk: "vacancy_id",
  activeColumn: null,
  searchColumn: "title",
  orderBy: "created_at DESC",
  // First adopter of record-level scope (audit finding A2). The mechanism has
  // existed since scopes were wired into requirePermission and NO repo declared
  // a column, so `req.scope_ids` was computed on every request and filtered
  // nothing. 0490 gave this table a scope_id, so it can opt in.
  //
  // Effect: a user assigned to a branch sees that branch's vacancies and those
  // beneath it (the closure). A user with no assignment is unrestricted, as
  // before, and a vacancy with no scope stays visible to everyone.
  scopeColumn: "scope_id",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at", "title"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

/**
 * The search clause of the talent pool, and the one place it is spelt: the
 * whole-list read and the paged read must match the same people.
 * Skills is a text[]; array_to_string lets one ILIKE cover the name, the
 * stated skills and the model's own summary without three parameters.
 */
function poolFilter(q, params) {
  if (!q || !String(q).trim()) return "";
  params.push(`%${String(q).trim()}%`);
  const p = "$" + params.length;
  return `AND (a.full_name ILIKE ${p} OR array_to_string(a.skills, ' ') ILIKE ${p} OR a.ai_summary ILIKE ${p})`;
}

/**
 * People who work here now are not in the pool (HIR-30). Matched on the person
 * and not on the row: somebody rejected for one role in March and hired for
 * another in June still had the March row offering them to every recruiter.
 * Somebody who has since left is back in it.
 */
const NOT_HIRED = `AND NOT EXISTS (
          SELECT 1 FROM job_applicant h
            LEFT JOIN employee e ON e.employee_id = h.employee_id
           WHERE (h.applicant_id = a.applicant_id OR (a.email IS NOT NULL AND h.email = a.email))
             AND ( (e.employee_id IS NOT NULL AND e.status <> 'TERMINATED')
                OR (e.employee_id IS NULL AND h.status = 'HIRED') ))`;

/** The filter the board offers: a lifecycle state, or "published" (open with a public link). */
function boardWhere(q, params, scopeIds) {
  const wh = [];
  const status = String(q.status || "").toUpperCase();
  if (["DRAFT", "OPEN", "PAUSED", "CLOSED"].includes(status)) {
    params.push(status);
    wh.push("status = $" + params.length);
  }
  if (q.published === "1" || q.published === "true") wh.push("status = 'OPEN' AND public_token IS NOT NULL");
  if (q.q && String(q.q).trim()) {
    params.push("%" + String(q.q).trim() + "%");
    wh.push("title ILIKE $" + params.length);
  }
  // The same record-level scope the shared list applies: a vacancy with no
  // scope is visible to everyone.
  if (Array.isArray(scopeIds) && scopeIds.length) {
    params.push(scopeIds);
    wh.push(`(scope_id IS NULL OR scope_id = ANY($${params.length}::uuid[]))`);
  }
  return wh.length ? "WHERE " + wh.join(" AND ") : "";
}

const ORDER = sortable("vacancy", "vacancy", { created_at: "created_at", closes_on: "closes_on", name: "lower(title)" });
const POOL_ORDER = sortable("applicant", "a", { ai_score: "a.ai_score", applied_at: "a.applied_at" });

module.exports = {
  ...base,

  /** One page of the board, newest first, with the true count of matches. */
  async listPage(client, q = {}, scopeIds = null) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const where = boardWhere(q, params, scopeIds);
    const { rows } = await client.query(
      `SELECT *, ${ORDER.changed}, ${TOTAL_COL} FROM vacancy ${where}
        ORDER BY ${ORDER.by(q, "created_at DESC")}, vacancy_id DESC LIMIT $1 OFFSET $2`,
      params,
    );
    return splitTotal(rows);
  },

  /** How many vacancies each filter on the board holds, in the caller's scope. */
  async boardCounts(client, scopeIds = null) {
    const params = [];
    const where = boardWhere({}, params, scopeIds);
    const { rows } = await client.query(
      `SELECT count(*)::int AS "all",
              count(*) FILTER (WHERE status = 'DRAFT')::int AS draft,
              count(*) FILTER (WHERE status = 'OPEN')::int AS open,
              count(*) FILTER (WHERE status = 'OPEN' AND public_token IS NOT NULL)::int AS published,
              count(*) FILTER (WHERE status = 'PAUSED')::int AS paused,
              count(*) FILTER (WHERE status = 'CLOSED')::int AS closed
         FROM vacancy ${where}`,
      params,
    );
    return rows[0];
  },

  insertApplicant: (client, data) => insertOne(client, "job_applicant", data),
  getApplicant: (client, id) => getById(client, "job_applicant", "applicant_id", id),
  /** The same row, held until the transaction ends: two people pressing Hire
   *  together must not both find somebody who is not hired yet. */
  lockApplicant(client, id) {
    return client
      .query("SELECT * FROM job_applicant WHERE applicant_id = $1 FOR UPDATE", [id])
      .then((r) => r.rows[0] || null);
  },
  /**
   * This person on this role already: put forward from the same place, or here
   * with the same email address (citext, so case does not matter).
   */
  applicantOnVacancy(client, vacancyId, { email = null, applicantId = null, talentPoolId = null } = {}) {
    return client
      .query(
        `SELECT * FROM job_applicant
          WHERE vacancy_id = $1
            AND ( (NULLIF(btrim($2::text), '') IS NOT NULL AND email = btrim($2::text)::citext)
               OR ($3::uuid IS NOT NULL AND sourced_from_applicant_id = $3::uuid)
               OR ($4::uuid IS NOT NULL AND sourced_from_talent_pool_id = $4::uuid) )
          ORDER BY created_at LIMIT 1`,
        [vacancyId, email, applicantId, talentPoolId],
      )
      .then((r) => r.rows[0] || null);
  },
  updateApplicant: (client, id, patch) => updateOne(client, "job_applicant", "applicant_id", id, patch),
  async listApplicants(client, vacancyId) {
    // Best score first, then most recent. Was created_at alone, which put the
    // ordering the scorer exists to produce behind a manual sort. NULLS LAST so
    // an unscored applicant sits below scored ones rather than on top of them.
    const { rows } = await listComplete(
      client,
      // The next booked interview is the board's "Interview Booked" mark: the
      // stage only moves once the interview is held (HIR-46).
      `SELECT a.*,
              (SELECT min(i.starts_at) FROM candidate_interview i
                WHERE i.applicant_id = a.applicant_id AND i.status = 'SCHEDULED' AND i.starts_at >= now()) AS next_interview_at
         FROM job_applicant a
        WHERE a.vacancy_id = $1
        ORDER BY a.ai_score DESC NULLS LAST, a.created_at DESC`,
      [vacancyId],
      { label: "Job applicants", ceiling: 5000 },
    );
    return rows;
  },

  /** How many people applied. A count, not the rows: the permanent-delete rule
   *  only needs to know whether the answer is zero. */
  countApplicants(client, vacancyId) {
    return client
      .query("SELECT count(*)::int AS n FROM job_applicant WHERE vacancy_id = $1", [vacancyId])
      .then((r) => (r.rows[0] ? r.rows[0].n : 0));
  },
  /**
   * Remove the vacancy row itself. Its criteria, questions and (for a draft)
   * any hand-added applicants go with it through their ON DELETE CASCADE keys
   * (0360, 0525); a contract that named it keeps itself and loses the pointer
   * (0700, ON DELETE SET NULL). The rule for WHEN this is allowed lives in the
   * service, not here.
   */
  hardDelete(client, vacancyId) {
    return client
      .query("DELETE FROM vacancy WHERE vacancy_id = $1 RETURNING vacancy_id", [vacancyId])
      .then((r) => r.rowCount > 0);
  },

  /* ── Talent pool search (0525) ──────────────────────────────────────────
   * Everyone previously seen who was NOT hired and is not still live in a
   * pipeline. Deliberately spans vacancies — the whole value of the pool is
   * that the right person for this role applied for a different one. */
  async searchPool(client, { q = null, limit = 50 } = {}) {
    const params = [Math.min(Number(limit) || 50, 200)];
    const filter = poolFilter(q, params);
    const { rows } = await client.query(
      `SELECT a.*, v.title AS vacancy_title
         FROM job_applicant a
         LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id
        WHERE a.status IN ('TALENT_POOL', 'REJECTED') ${NOT_HIRED} ${filter}
        ORDER BY a.ai_score DESC NULLS LAST, a.applied_at DESC NULLS LAST
        LIMIT $1`,
      params,
    );
    return rows;
  },

  /** The same pool, one page of it, with the true count of matches. */
  async searchPoolPage(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const filter = poolFilter(q.q, params);
    const { rows } = await client.query(
      `SELECT a.*, v.title AS vacancy_title, ${POOL_ORDER.changed}, ${TOTAL_COL}
         FROM job_applicant a
         LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id
        WHERE a.status IN ('TALENT_POOL', 'REJECTED') ${NOT_HIRED} ${filter}
        ORDER BY ${POOL_ORDER.by(q, "a.ai_score DESC NULLS LAST, a.applied_at DESC NULLS LAST")}, a.applicant_id
        LIMIT $1 OFFSET $2`,
      params,
    );
    return splitTotal(rows);
  },

  /* ── The hiring entity (0526) ──────────────────────────────────────────
   * Grounding for the drafting wizard. See ENTITY_COLUMNS above for what is
   * read and what is deliberately not. */
  getEntity(client, entityId) {
    if (!entityId) return Promise.resolve(null);
    return client
      .query(`${ENTITY_COLUMNS} WHERE entity_id = $1`, [entityId])
      .then((r) => r.rows[0] || null);
  },
  /** The sole active entity, when a tenant has exactly one — so a single-entity
   *  workspace is never asked a question with one possible answer. Returns null
   *  when there are none or several, and the caller then asks which. */
  soleEntity(client) {
    return client
      .query(`${ENTITY_COLUMNS} WHERE ${ACTIVE_ENTITY} LIMIT 2`)
      .then((r) => (r.rows.length === 1 ? r.rows[0] : null));
  },
  /**
   * Every entity that could be doing the hiring, for the "which company?"
   * question and for the plain create form.
   *
   * Deliberately NOT the corporate-entity module's list endpoint: that one is
   * gated on the master-data grant, and a recruiter who can post a vacancy is
   * not necessarily allowed to browse the group structure. This returns the
   * three fields naming a choice — and the currency, so the salary question can
   * be labelled the moment one is picked rather than after a round trip.
   */
  listHiringEntities(client) {
    return client
      .query(
        `SELECT entity_id, legal_name, trading_name, default_currency
           FROM corporate_entity
          WHERE ${ACTIVE_ENTITY}
          ORDER BY COALESCE(trading_name, legal_name) ASC`,
      )
      .then((r) => r.rows);
  },

  /* ── Custom scoring criteria ── */
  listCriteria(client, vacancyId) {
    return client
      .query("SELECT * FROM vacancy_criterion WHERE vacancy_id = $1 ORDER BY position, created_at", [vacancyId])
      .then((r) => r.rows);
  },
  insertCriterion: (client, data) => insertOne(client, "vacancy_criterion", data),
  deleteCriterion(client, vacancyId, id) {
    // Scoped by vacancy as well as id: the route reaches this through
    // /vacancies/:id/criteria/:criterionId, and a criterion id belonging to a
    // different vacancy must not be deletable just because the caller can see
    // some vacancy.
    return client
      .query("DELETE FROM vacancy_criterion WHERE vacancy_criterion_id = $1 AND vacancy_id = $2 RETURNING *", [id, vacancyId])
      .then((r) => r.rows[0] || null);
  },

  /* ── Interview questions ── */
  /**
   * The set, and how much of it has been answered.
   *
   * `rated_count` is this question's; `rated_candidates` is the whole set's (the
   * same figure on every row), because "3 candidates are already rated on these
   * questions" counts people, and people cannot be added up from the rows.
   */
  listQuestions(client, vacancyId) {
    return client
      .query(
        `SELECT q.*,
                (SELECT count(*)::int FROM applicant_answer a
                  WHERE a.vacancy_question_id = q.vacancy_question_id AND a.rating IS NOT NULL) AS rated_count,
                (SELECT count(DISTINCT a.applicant_id)::int
                   FROM applicant_answer a
                   JOIN vacancy_question x ON x.vacancy_question_id = a.vacancy_question_id
                  WHERE x.vacancy_id = q.vacancy_id AND a.rating IS NOT NULL) AS rated_candidates
           FROM vacancy_question q
          WHERE q.vacancy_id = $1
          ORDER BY q.position, q.created_at`,
        [vacancyId],
      )
      .then((r) => r.rows);
  },
  insertQuestion: (client, data) => insertOne(client, "vacancy_question", data),
  updateQuestion: (client, id, patch) => updateOne(client, "vacancy_question", "vacancy_question_id", id, patch),
  deleteQuestion(client, vacancyId, id) {
    return client
      .query("DELETE FROM vacancy_question WHERE vacancy_question_id = $1 AND vacancy_id = $2 RETURNING *", [id, vacancyId])
      .then((r) => r.rows[0] || null);
  },
  /** Replace the AI-drafted questions only. Hand-written ones survive a
   *  regenerate — see vacancy.questions.js — and so does any question an
   *  interviewer has already answered for somebody: the ratings hang on it
   *  (ON DELETE CASCADE) and would go with it, for every candidate on the role. */
  clearGeneratedQuestions(client, vacancyId) {
    return client.query(
      `DELETE FROM vacancy_question q
        WHERE q.vacancy_id = $1 AND q.ai_generated = true
          AND NOT EXISTS (
            SELECT 1 FROM applicant_answer a
             WHERE a.vacancy_question_id = q.vacancy_question_id
               AND (a.rating IS NOT NULL OR btrim(COALESCE(a.notes, '')) <> ''))`,
      [vacancyId],
    );
  },
  /** Who has a rating on this question: their averages are recounted when the
   *  question goes. */
  ratedApplicantIds(client, questionId) {
    return client
      .query("SELECT applicant_id FROM applicant_answer WHERE vacancy_question_id = $1 AND rating IS NOT NULL", [questionId])
      .then((r) => r.rows.map((x) => x.applicant_id));
  },

  /* ── Re-scoring everyone, in the background (15660) ── */
  /** The run in progress, else the last one. */
  latestScoreRun(client, vacancyId) {
    return client
      .query(
        `SELECT * FROM vacancy_score_run WHERE vacancy_id = $1
          ORDER BY (status = 'RUNNING') DESC, started_at DESC LIMIT 1`,
        [vacancyId],
      )
      .then((r) => r.rows[0] || null);
  },
  getScoreRun(client, runId) {
    return client
      .query("SELECT * FROM vacancy_score_run WHERE vacancy_score_run_id = $1", [runId])
      .then((r) => r.rows[0] || null);
  },
  /** Null when a run is already going: the partial unique index is the lock. */
  insertScoreRun(client, { vacancyId, total, startedBy }) {
    return client
      .query(
        `INSERT INTO vacancy_score_run (vacancy_id, total, started_by) VALUES ($1, $2, $3)
         ON CONFLICT (vacancy_id) WHERE status = 'RUNNING' DO NOTHING
         RETURNING *`,
        [vacancyId, total, startedBy],
      )
      .then((r) => r.rows[0] || null);
  },
  updateScoreRun(client, runId, { scored, failed, status = "RUNNING", stopReason = null }) {
    return client
      .query(
        `UPDATE vacancy_score_run
            SET scored = $2, failed = $3, status = $4, stop_reason = $5, updated_at = now(),
                finished_at = CASE WHEN $4 = 'RUNNING' THEN NULL ELSE now() END
          WHERE vacancy_score_run_id = $1
          RETURNING *`,
        [runId, scored, failed, status, stopReason],
      )
      .then((r) => r.rows[0] || null);
  },
  /** Everyone still in the running for the role. A decided application (hired
   *  or rejected) is not read again: nobody is choosing between them. */
  applicantsToScore(client, vacancyId) {
    return client
      .query(
        `SELECT * FROM job_applicant
          WHERE vacancy_id = $1 AND status NOT IN ('HIRED', 'REJECTED')
          ORDER BY applied_at NULLS LAST, applicant_id`,
        [vacancyId],
      )
      .then((r) => r.rows);
  },

  /* ── Interview scorecard ── */
  listAnswers(client, applicantId) {
    return client
      .query("SELECT * FROM applicant_answer WHERE applicant_id = $1", [applicantId])
      .then((r) => r.rows);
  },
  /** One row per (applicant, question) — rating twice UPDATES, so the average
   *  below can never double-count a revised opinion. */
  upsertAnswer(client, { applicantId, questionId, rating, notes, ratedBy }) {
    return client
      .query(
        `INSERT INTO applicant_answer (applicant_id, vacancy_question_id, rating, notes, rated_by)
              VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (applicant_id, vacancy_question_id) DO UPDATE
            SET rating = EXCLUDED.rating, notes = EXCLUDED.notes,
                rated_by = EXCLUDED.rated_by, rated_at = now()
          RETURNING *`,
        [applicantId, questionId, rating, notes, ratedBy],
      )
      .then((r) => r.rows[0]);
  },
  /** The overall star rating, recomputed from the per-question rows and written
   *  back. Derived rather than separately maintained so the headline figure and
   *  the scorecard it summarises can never disagree. */
  async recomputeRating(client, applicantId) {
    const { rows } = await client.query(
      "UPDATE job_applicant SET rating = (SELECT round(avg(rating)::numeric, 1) FROM applicant_answer WHERE applicant_id = $1 AND rating IS NOT NULL) WHERE applicant_id = $1 RETURNING rating",
      [applicantId],
    );
    return rows[0] ? rows[0].rating : null;
  },

  /* ── Public careers ── */
  publishedList(client) {
    return client
      .query(
        `${PUBLISHED_SELECT}
          WHERE v.status = 'OPEN' AND v.public_token IS NOT NULL
            AND (v.closes_on IS NULL OR v.closes_on >= (SELECT company_today()))
          ORDER BY v.published_at DESC NULLS LAST`,
      )
      .then((r) => r.rows);
  },
  /**
   * One published vacancy by its token — the ONLY lookup the unauthenticated
   * surface performs, and it is by token rather than by id on purpose: a
   * vacancy_id appears in admin URLs and logs, so accepting one here would make
   * every internal id a public credential. The status and closing-date filters
   * are IN THE QUERY rather than checked afterwards, so a closed role is
   * indistinguishable from one that never existed.
   */
  publishedByToken(client, token) {
    return client
      .query(
        `${PUBLISHED_SELECT}
          WHERE v.public_token = $1 AND v.status = 'OPEN'
            AND (v.closes_on IS NULL OR v.closes_on >= (SELECT company_today()))`,
        [token],
      )
      .then((r) => r.rows[0] || null);
  },
};
