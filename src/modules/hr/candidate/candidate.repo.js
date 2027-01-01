/**
 * The candidate page's SQL. One applicant (a `job_applicant` row) and the
 * things 14760 hangs off it.
 *
 * Every query that takes a child id ALSO takes the applicant id and matches on
 * both, the same discipline vacancy.repo applies to criteria: the route reaches
 * a note through /candidates/:id/notes/:noteId, and a note id belonging to a
 * different candidate must not be editable because the caller can open SOME
 * candidate.
 */
"use strict";

const { insertOne, updateOne, page, splitTotal } = require("../../../shared/db/query-helpers");
const { asRead } = require("../../../shared/db/wall-words");
const { sortable } = require("../../../shared/records/changed-at");

/** An interview keeps the names of its panel: a company, for each person the reader may not see (ACC-09). */
const interviews = (client, rows) => asRead(client, rows, ["panel_names", "created_by_name"]);
const interview = async (client, row) => (row ? (await interviews(client, [row]))[0] : null);

/** The orders the list can be read in. The id breaks every tie, so a page is stable. */
const ORDER = sortable("applicant", "a", {
  applied_at: "x.applied_at",
  next_interview_at: "x.next_interview_at",
  ai_score: "x.ai_score",
  rating: "x.rating",
  name: "lower(x.full_name)",
});

/**
 * The columns a list row carries, joined to its role.
 *
 * `other_applications` counts the same person on OTHER rows, matched on email
 * (case-insensitive) or on phone digits. Two applications from one address are
 * one person far more often than two people sharing an inbox, and the page only
 * uses the number to offer a link; it never merges anything.
 */
const LIST_SELECT = `
  SELECT a.applicant_id, a.vacancy_id, a.full_name, a.email, a.phone, a.status,
         a.address, a.skills, a.experience_years, a.expected_salary, a.source,
         a.applied_at, a.created_at, a.ai_score, a.ai_provisional, a.rating,
         a.cv_vault_id, a.portfolio_url, ${ORDER.changed},
         (SELECT e.employee_id FROM employee e WHERE e.employee_id = a.employee_id) AS employee_id,
         v.title AS vacancy_title, v.status AS vacancy_status,
         v.salary_currency AS vacancy_currency, v.department AS vacancy_department,
         (SELECT count(*)::int FROM job_applicant o
           WHERE o.applicant_id <> a.applicant_id
             AND ( (a.email IS NOT NULL AND o.email = a.email)
                OR (NULLIF(regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g'), '') IS NOT NULL
                    AND regexp_replace(COALESCE(o.phone, ''), '\\D', '', 'g')
                      = regexp_replace(a.phone, '\\D', '', 'g')) )) AS other_applications,
         (SELECT min(i.starts_at) FROM candidate_interview i
           WHERE i.applicant_id = a.applicant_id AND i.status = 'SCHEDULED' AND i.starts_at >= now()) AS next_interview_at,
         (SELECT count(*)::int FROM candidate_document d WHERE d.applicant_id = a.applicant_id) AS document_count,
         (SELECT count(*)::int FROM candidate_note n WHERE n.applicant_id = a.applicant_id) AS note_count
    FROM job_applicant a
    LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id`;

module.exports = {
  /**
   * Everyone who applied, across every role, for the list view.
   *
   * Filtering is by role, stage and a search box; everything else (sort,
   * columns) is the screen's. Scoped like the vacancy list: a user confined to
   * a branch sees candidates for that branch's roles, plus open applications
   * that have no role at all. Capped, because a list of every applicant ever is
   * a list nobody reads past the first screens of.
   */
  async list(client, { vacancyId = null, status = null, q = null, scopeIds = null, limit = 500 } = {}) {
    const where = [];
    const p = [];
    const add = (v) => { p.push(v); return `$${p.length}`; };
    if (vacancyId === "none") where.push("a.vacancy_id IS NULL");
    else if (vacancyId) where.push(`a.vacancy_id = ${add(vacancyId)}`);
    if (status) where.push(`a.status = ${add(status)}`);
    if (q && String(q).trim()) {
      const like = add(`%${String(q).trim()}%`);
      where.push(`(a.full_name ILIKE ${like} OR a.email::text ILIKE ${like} OR a.phone ILIKE ${like}
                   OR array_to_string(a.skills, ' ') ILIKE ${like} OR v.title ILIKE ${like})`);
    }
    if (Array.isArray(scopeIds) && scopeIds.length) {
      where.push(`(a.vacancy_id IS NULL OR v.scope_id IS NULL OR v.scope_id = ANY(${add(scopeIds)}::uuid[]))`);
    }
    const lim = add(Math.min(Math.max(Number(limit) || 500, 1), 2000));
    const { rows } = await client.query(
      `${LIST_SELECT}
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY a.applied_at DESC NULLS LAST, a.created_at DESC
        LIMIT ${lim}`,
      p,
    );
    return rows;
  },

  /**
   * One page of the same list, in the order the screen chose, with the true
   * count of matches. The search, role and stage are the server's, so a name on
   * page four is found; `sort` is one of {@link ORDER}.
   */
  async listPage(client, { vacancyId = null, status = null, q = null, scopeIds = null, sort, ...paging } = {}) {
    const { limit, offset } = page(paging);
    const where = [];
    const p = [limit, offset];
    const add = (v) => { p.push(v); return `$${p.length}`; };
    if (vacancyId === "none") where.push("a.vacancy_id IS NULL");
    else if (vacancyId) where.push(`a.vacancy_id = ${add(vacancyId)}`);
    if (status) where.push(`a.status = ${add(status)}`);
    if (q && String(q).trim()) {
      const like = add(`%${String(q).trim()}%`);
      where.push(`(a.full_name ILIKE ${like} OR a.email::text ILIKE ${like} OR a.phone ILIKE ${like}
                   OR array_to_string(a.skills, ' ') ILIKE ${like} OR v.title ILIKE ${like})`);
    }
    if (Array.isArray(scopeIds) && scopeIds.length) {
      where.push(`(a.vacancy_id IS NULL OR v.scope_id IS NULL OR v.scope_id = ANY(${add(scopeIds)}::uuid[]))`);
    }
    const { rows } = await client.query(
      `SELECT x.*, COUNT(*) OVER() AS _total
         FROM (${LIST_SELECT}
               ${where.length ? `WHERE ${where.join(" AND ")}` : ""}) x
        ORDER BY ${ORDER.by({ sort }, "x.applied_at DESC NULLS LAST, x.created_at DESC")}, x.applicant_id
        LIMIT $1 OFFSET $2`,
      p,
    );
    return splitTotal(rows);
  },

  /**
   * How many candidates are at each stage, for the role in view. The stage
   * filter shows these beside its options, and a page of twenty-five cannot
   * count the rest.
   */
  async stageCounts(client, { vacancyId = null, scopeIds = null } = {}) {
    const where = [];
    const p = [];
    const add = (v) => { p.push(v); return `$${p.length}`; };
    if (vacancyId === "none") where.push("a.vacancy_id IS NULL");
    else if (vacancyId) where.push(`a.vacancy_id = ${add(vacancyId)}`);
    if (Array.isArray(scopeIds) && scopeIds.length) {
      where.push(`(a.vacancy_id IS NULL OR v.scope_id IS NULL OR v.scope_id = ANY(${add(scopeIds)}::uuid[]))`);
    }
    const { rows } = await client.query(
      `SELECT a.status, count(*)::int AS n
         FROM job_applicant a
         LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        GROUP BY a.status`,
      p,
    );
    return rows;
  },

  /** One candidate with the same joined columns the list shows, plus the
   *  fields only the page needs (the covering note, the AI's reasoning). */
  async get(client, applicantId) {
    const { rows } = await client.query(
      `SELECT x.*, a.cover_note, a.ai_breakdown, a.ai_summary, a.ai_scored_at, a.ai_model, a.applied_language,
              a.sourced_from_applicant_id, a.sourced_from_talent_pool_id, v.scope_id AS vacancy_scope_id,
              v.closes_on AS vacancy_closes_on, v.entity_id AS vacancy_entity_id, v.employment_type AS vacancy_employment_type,
              emp.staff_no AS employee_staff_no
         FROM (${LIST_SELECT} WHERE a.applicant_id = $1) x
         JOIN job_applicant a ON a.applicant_id = x.applicant_id
         LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id
         LEFT JOIN employee emp ON emp.employee_id = a.employee_id`,
      [applicantId],
    );
    return rows[0] || null;
  },

  /** The same person's other applications (see LIST_SELECT on how "same" is
   *  decided). Newest first. */
  async others(client, applicant) {
    const digits = String(applicant.phone || "").replace(/\D/g, "");
    if (!applicant.email && !digits) return [];
    const { rows } = await client.query(
      `SELECT a.applicant_id, a.vacancy_id, a.status, a.applied_at, a.ai_score, a.ai_provisional,
              v.title AS vacancy_title, v.status AS vacancy_status
         FROM job_applicant a
         LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id
        WHERE a.applicant_id <> $1
          AND ( ($2::text IS NOT NULL AND a.email = $2::citext)
             OR ($3::text <> '' AND regexp_replace(COALESCE(a.phone, ''), '\\D', '', 'g') = $3::text) )
        ORDER BY a.applied_at DESC NULLS LAST
        LIMIT 50`,
      [applicant.applicant_id, applicant.email || null, digits],
    );
    return rows;
  },

  /* ── access ── */
  liveGrant(client, applicantId, userId) {
    return client
      .query(
        `SELECT * FROM candidate_view_grant
          WHERE applicant_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()
          ORDER BY expires_at DESC LIMIT 1`,
        [applicantId, userId],
      )
      .then((r) => r.rows[0] || null);
  },
  insertGrant: (client, row) => insertOne(client, "candidate_view_grant", row),
  /** Extend rather than stack: a second mention while a grant is live moves its
   *  end date, so one person never holds two rows for one candidate at once. */
  extendGrant(client, id, expiresAt) {
    return client
      .query("UPDATE candidate_view_grant SET expires_at = GREATEST(expires_at, $2) WHERE candidate_view_grant_id = $1 RETURNING *", [id, expiresAt])
      .then((r) => r.rows[0] || null);
  },
  listGrants(client, applicantId) {
    return client
      .query(
        `SELECT * FROM candidate_view_grant WHERE applicant_id = $1 AND revoked_at IS NULL AND expires_at > now()
          ORDER BY granted_at DESC`,
        [applicantId],
      )
      .then((r) => asRead(client, r.rows, ["granted_by_name"]));
  },
  revokeGrant(client, applicantId, grantId) {
    return client
      .query(
        `UPDATE candidate_view_grant SET revoked_at = now()
          WHERE candidate_view_grant_id = $1 AND applicant_id = $2 AND revoked_at IS NULL RETURNING *`,
        [grantId, applicantId],
      )
      .then((r) => r.rows[0] || null);
  },

  /* ── notes ── */
  listNotes(client, applicantId) {
    return client
      .query("SELECT * FROM candidate_note WHERE applicant_id = $1 ORDER BY pinned DESC, created_at DESC", [applicantId])
      .then((r) => asRead(client, r.rows, ["author_name"]));
  },
  getNote(client, applicantId, noteId) {
    return client
      .query("SELECT * FROM candidate_note WHERE candidate_note_id = $1 AND applicant_id = $2", [noteId, applicantId])
      .then((r) => r.rows[0] || null);
  },
  insertNote: (client, row) => insertOne(client, "candidate_note", row),
  /** Who is on this candidate already: the panel of every interview, and whoever wrote a note or was named in one. */
  peopleOn(client, applicantId) {
    return client
      .query(
        `SELECT unnest(panel_user_ids) AS user_id FROM candidate_interview WHERE applicant_id = $1
          UNION SELECT author_user_id FROM candidate_note WHERE applicant_id = $1
          UNION SELECT unnest(mentions) FROM candidate_note WHERE applicant_id = $1`,
        [applicantId],
      )
      .then((r) => r.rows.map((x) => x.user_id).filter(Boolean));
  },
  /** Who may open this candidate today without the recruitment grant. */
  admitted(client, applicantId) {
    return client
      .query("SELECT DISTINCT user_id FROM candidate_view_grant WHERE applicant_id = $1 AND revoked_at IS NULL AND expires_at > now()", [applicantId])
      .then((r) => r.rows.map((x) => x.user_id));
  },
  updateNote: (client, id, patch) => updateOne(client, "candidate_note", "candidate_note_id", id, { ...patch, updated_at: new Date() }),
  deleteNote(client, applicantId, noteId) {
    return client
      .query("DELETE FROM candidate_note WHERE candidate_note_id = $1 AND applicant_id = $2 RETURNING *", [noteId, applicantId])
      .then((r) => r.rows[0] || null);
  },

  /* ── interviews ── */
  listInterviews(client, applicantId) {
    return client
      .query("SELECT * FROM candidate_interview WHERE applicant_id = $1 ORDER BY starts_at DESC", [applicantId])
      .then((r) => interviews(client, r.rows));
  },
  getInterview(client, applicantId, interviewId) {
    return client
      .query("SELECT * FROM candidate_interview WHERE candidate_interview_id = $1 AND applicant_id = $2", [interviewId, applicantId])
      .then((r) => interview(client, r.rows[0]));
  },
  /** The candidate's next booked interview, for an invitation opened without
   *  naming one (the Mail tab's Write Email). Served by
   *  idx_candidate_interview_applicant (applicant_id, starts_at). */
  nextInterview(client, applicantId) {
    return client
      .query(
        `SELECT * FROM candidate_interview
          WHERE applicant_id = $1 AND status = 'SCHEDULED' AND starts_at >= now()
          ORDER BY starts_at ASC LIMIT 1`,
        [applicantId],
      )
      .then((r) => interview(client, r.rows[0]));
  },
  insertInterview: (client, row) => insertOne(client, "candidate_interview", row),
  updateInterview: (client, id, patch) => updateOne(client, "candidate_interview", "candidate_interview_id", id, { ...patch, updated_at: new Date() }).then((row) => interview(client, row)),
  listFeedback(client, applicantId) {
    return client
      .query("SELECT * FROM candidate_interview_feedback WHERE applicant_id = $1 ORDER BY updated_at DESC", [applicantId])
      .then((r) => asRead(client, r.rows, ["user_name"]));
  },
  getFeedback(client, interviewId, userId) {
    return client
      .query("SELECT * FROM candidate_interview_feedback WHERE candidate_interview_id = $1 AND user_id = $2", [interviewId, userId])
      .then((r) => r.rows[0] || null);
  },
  upsertFeedback(client, row) {
    return client
      .query(
        `INSERT INTO candidate_interview_feedback
           (candidate_interview_id, applicant_id, user_id, user_name, rating, verdict, remarks_html, remarks_text)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (candidate_interview_id, user_id) DO UPDATE
           SET rating = EXCLUDED.rating, verdict = EXCLUDED.verdict, user_name = EXCLUDED.user_name,
               remarks_html = EXCLUDED.remarks_html, remarks_text = EXCLUDED.remarks_text, updated_at = now()
         RETURNING *`,
        [row.candidate_interview_id, row.applicant_id, row.user_id, row.user_name, row.rating,
          row.verdict, row.remarks_html, row.remarks_text],
      )
      .then((r) => r.rows[0]);
  },

  /* ── documents ── */
  listDocuments(client, applicantId) {
    return client
      .query("SELECT * FROM candidate_document WHERE applicant_id = $1 ORDER BY created_at DESC", [applicantId])
      .then((r) => asRead(client, r.rows, ["uploaded_by_name"]));
  },
  getDocument(client, applicantId, documentId) {
    return client
      .query("SELECT * FROM candidate_document WHERE candidate_document_id = $1 AND applicant_id = $2", [documentId, applicantId])
      .then((r) => r.rows[0] || null);
  },
  insertDocument: (client, row) => insertOne(client, "candidate_document", row),
  deleteDocument(client, applicantId, documentId) {
    return client
      .query("DELETE FROM candidate_document WHERE candidate_document_id = $1 AND applicant_id = $2 RETURNING *", [documentId, applicantId])
      .then((r) => r.rows[0] || null);
  },

  /* ── document requests ── */
  insertRequest: (client, row) => insertOne(client, "candidate_document_request", row),
  insertRequestItem: (client, row) => insertOne(client, "candidate_document_request_item", row),
  listRequests(client, applicantId) {
    return client
      .query(
        `SELECT r.candidate_document_request_id, r.applicant_id, r.message, r.language, r.due_on, r.expires_at,
                r.status, r.created_by_name, r.created_at, r.completed_at, r.cancelled_at,
                COALESCE(json_agg(json_build_object(
                  'candidate_document_request_item_id', i.candidate_document_request_item_id,
                  'label', i.label, 'position', i.position,
                  'candidate_document_id', i.candidate_document_id, 'received_at', i.received_at)
                  ORDER BY i.position) FILTER (WHERE i.candidate_document_request_item_id IS NOT NULL), '[]') AS items
           FROM candidate_document_request r
           LEFT JOIN candidate_document_request_item i USING (candidate_document_request_id)
          WHERE r.applicant_id = $1
          GROUP BY r.candidate_document_request_id
          ORDER BY r.created_at DESC`,
        [applicantId],
      )
      .then((r) => asRead(client, r.rows, ["created_by_name"]));
  },
  cancelRequest(client, applicantId, requestId) {
    return client
      .query(
        `UPDATE candidate_document_request SET status = 'CANCELLED', cancelled_at = now()
          WHERE candidate_document_request_id = $1 AND applicant_id = $2 AND status = 'OPEN' RETURNING *`,
        [requestId, applicantId],
      )
      .then((r) => r.rows[0] || null);
  },
  /** The request a public token opens: OPEN and unexpired, or nothing at all,
   *  so a cancelled link and a made-up one answer the same. */
  requestByTokenHash(client, tokenHash) {
    return client
      .query(
        `SELECT r.*, a.full_name, a.vacancy_id, v.title AS vacancy_title
           FROM candidate_document_request r
           JOIN job_applicant a ON a.applicant_id = r.applicant_id
           LEFT JOIN vacancy v ON v.vacancy_id = a.vacancy_id
          WHERE r.token_hash = $1 AND r.status = 'OPEN' AND r.expires_at > now()`,
        [tokenHash],
      )
      .then((r) => r.rows[0] || null);
  },
  requestItems(client, requestId) {
    return client
      .query(
        `SELECT i.*, d.filename FROM candidate_document_request_item i
           LEFT JOIN candidate_document d ON d.candidate_document_id = i.candidate_document_id
          WHERE i.candidate_document_request_id = $1 ORDER BY i.position`,
        [requestId],
      )
      .then((r) => r.rows);
  },
  markItemReceived(client, itemId, documentId) {
    return client
      .query(
        `UPDATE candidate_document_request_item SET candidate_document_id = $2, received_at = now()
          WHERE candidate_document_request_item_id = $1 RETURNING *`,
        [itemId, documentId],
      )
      .then((r) => r.rows[0] || null);
  },
  completeRequest(client, requestId) {
    return client
      .query(
        `UPDATE candidate_document_request SET status = 'COMPLETE', completed_at = now()
          WHERE candidate_document_request_id = $1 AND status = 'OPEN' RETURNING *`,
        [requestId],
      )
      .then((r) => r.rows[0] || null);
  },

  /* ── timeline ── */
  insertActivity: (client, row) => insertOne(client, "candidate_activity", row),
  listActivity(client, applicantId) {
    return client
      .query("SELECT * FROM candidate_activity WHERE applicant_id = $1 ORDER BY at DESC LIMIT 300", [applicantId])
      .then((r) => asRead(client, r.rows, ["actor_name", "summary"]));
  },

  /* ── templates ── */
  listTemplates(client) {
    return client.query("SELECT * FROM recruitment_mail_template").then((r) => asRead(client, r.rows, ["updated_by_name"]));
  },
  upsertTemplate(client, row) {
    return client
      .query(
        `INSERT INTO recruitment_mail_template (template_key, language, subject, body_html, updated_by, updated_by_name)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (template_key, language) DO UPDATE
           SET subject = EXCLUDED.subject, body_html = EXCLUDED.body_html,
               updated_by = EXCLUDED.updated_by, updated_by_name = EXCLUDED.updated_by_name, updated_at = now()
         RETURNING *`,
        [row.template_key, row.language, row.subject, row.body_html, row.updated_by, row.updated_by_name],
      )
      .then((r) => r.rows[0]);
  },
  deleteTemplate(client, key, language) {
    return client
      .query("DELETE FROM recruitment_mail_template WHERE template_key = $1 AND language = $2 RETURNING *", [key, language])
      .then((r) => r.rows[0] || null);
  },

  /**
   * Who is hiring, for {{company}} in a template. A role opened before the
   * company was asked for has none, and the email then read "the Driver
   * position at ." (HIR-15): the main company answers for it, the active one no
   * other active company sits above.
   */
  /** The automatic receipt has left; never sent again (15662). */
  stampAcknowledged(client, id) {
    return client.query("UPDATE job_applicant SET acknowledged_at = now() WHERE applicant_id = $1 AND acknowledged_at IS NULL", [id]);
  },
  companyName(client, vacancyId) {
    const sql = `
      SELECT COALESCE(NULLIF(btrim(e.trading_name), ''), e.legal_name) AS name
        FROM corporate_entity e
        LEFT JOIN corporate_entity p ON p.entity_id = e.parent_entity_id
         AND COALESCE(p.registration_status, 'ACTIVE') <> 'INACTIVE'
       WHERE e.entity_id = (SELECT v.entity_id FROM vacancy v WHERE v.vacancy_id = $1::uuid)
          OR ((SELECT v.entity_id FROM vacancy v WHERE v.vacancy_id = $1::uuid) IS NULL
              AND COALESCE(e.registration_status, 'ACTIVE') <> 'INACTIVE')
       ORDER BY (p.entity_id IS NOT NULL), e.created_at
       LIMIT 1`;
    return client
      .query(sql, [vacancyId || null])
      .then((r) => (r.rows[0] ? r.rows[0].name : null))
      .catch(() => null);
  },
};
