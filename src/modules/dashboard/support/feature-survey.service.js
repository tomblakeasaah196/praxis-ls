"use strict";
/**
 * Feature Feedback, the tenant's side (platform migration 0149; owner's
 * decisions, 21/12/2026). Praxis asks a few short questions about one feature;
 * the people of an organisation it was sent to answer here, on their Support &
 * Feedback page, in the language their app is set to.
 *
 * WHAT THIS SIDE MAY READ. Questionnaires sent to the caller's own
 * organisation, and the caller's OWN answers. There is no query in this file
 * that returns a colleague's answers: they are Praxis's to read (decision 5).
 *
 * WHO MAY FORWARD. A tenant admin (an ADMIN or SUPER_ADMIN role, or the CEO)
 * may forward an open questionnaire to colleagues, who are told in the bell,
 * by push and by email, as the people Praxis named are (decision 1). Anyone
 * signed in at the organisation may answer through the link anyway; forwarding
 * is how a colleague HEARS of it.
 *
 * The console's mirror is services/platform/feature-feedback.service.js. The
 * two share tables, never code, for the same reason as the tickets do.
 */
const { featureSurvey } = require("@praxis/shared");
const platformDb = require("../../../services/platform/db");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN"];

/** Open, or closed by hand or by its last day passing. */
const STATE_SQL =
  "CASE WHEN fs.status = 'OPEN' AND fs.closes_on IS NOT NULL AND fs.closes_on < current_date " +
  "THEN 'CLOSED' ELSE fs.status END";

const COLUMNS =
  "fs.survey_id, fs.feature_route, fs.feature_title, fs.feature_title_fr, fs.title_en, fs.title_fr, " +
  "fs.intro_en, fs.intro_fr, fs.closes_on, fs.sent_at, jsonb_array_length(fs.questions) AS question_count, " +
  `${STATE_SQL} AS state, a.submitted_at AS answered_at, a.updated_at AS answer_updated_at, ` +
  "(r.email IS NOT NULL) AS invited, r.invited_by";

const FROM =
  "FROM platform.feature_survey fs " +
  "JOIN platform.feature_survey_target t ON t.survey_id = fs.survey_id AND t.tenant_id = $1 " +
  "LEFT JOIN platform.feature_survey_response a ON a.survey_id = fs.survey_id AND a.tenant_id = $1 AND a.email = $2 " +
  "LEFT JOIN platform.feature_survey_recipient r ON r.survey_id = fs.survey_id AND r.tenant_id = $1 AND r.email = $2 ";

/**
 * The questionnaires waiting for the caller, then the ones they answered.
 * A closed one they never answered is gone: there is nothing left to do with it.
 */
async function list(tenantId, email) {
  const { rows } = await platformDb.query(
    `SELECT ${COLUMNS} ${FROM}
      WHERE fs.status <> 'DRAFT' AND (${STATE_SQL} = 'OPEN' OR a.response_id IS NOT NULL)
      ORDER BY (a.response_id IS NULL) DESC, fs.sent_at DESC
      LIMIT 50`,
    [tenantId, email || ""],
  );
  return rows;
}

/** One questionnaire sent to this organisation, with the caller's own answers. */
async function get(tenantId, email, surveyId) {
  const { rows } = await platformDb.query(
    `SELECT ${COLUMNS}, fs.questions, a.answers, a.lang ${FROM}
      WHERE fs.survey_id = $3 AND fs.status <> 'DRAFT'`,
    [tenantId, email || "", surveyId],
  );
  // Not sent here, or a draft: the same answer, so an id says nothing about
  // another organisation's questionnaires.
  if (!rows[0]) throw new AppError("NOT_FOUND", "This questionnaire was not sent to your organisation.", 404);
  return { ...rows[0], answers: rows[0].answers || null };
}

/**
 * Answer, or change the answers while it is open. The sheet is checked
 * against the questions with the same rule the form uses (`answerProblems`).
 */
async function respond(tenantId, { email, fullName }, surveyId, { lang = "en", answers }) {
  if (!email) throw new AppError("AUTH_REQUIRED", "Sign in to answer.", 401);
  const survey = await get(tenantId, email, surveyId);
  if (survey.state !== "OPEN") {
    throw new AppError("SURVEY_CLOSED", "This questionnaire is closed: it no longer takes answers.", 409);
  }
  const problems = featureSurvey.answerProblems(survey.questions, answers, lang);
  if (Object.keys(problems).length) {
    throw new AppError("ANSWERS_INCOMPLETE", "Some answers are missing or not valid.", 422, problems);
  }
  const kept = featureSurvey.keptAnswers(survey.questions, answers);
  const { rows } = await platformDb.query(
    `INSERT INTO platform.feature_survey_response (survey_id, tenant_id, email, full_name, lang, answers)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (survey_id, tenant_id, email) DO UPDATE
       SET answers = EXCLUDED.answers, lang = EXCLUDED.lang,
           full_name = COALESCE(EXCLUDED.full_name, platform.feature_survey_response.full_name),
           updated_at = now()
     RETURNING submitted_at, updated_at, answers, lang`,
    [surveyId, tenantId, email, fullName || null, lang === "fr" ? "fr" : "en", JSON.stringify(kept)],
  );
  return { survey_id: surveyId, answered_at: rows[0].submitted_at, answer_updated_at: rows[0].updated_at, answers: rows[0].answers, lang: rows[0].lang };
}

/** Is this person a tenant admin: the CEO, or a holder of an admin role? */
async function isAdmin(identityClient, user) {
  if (!user) return false;
  if (user.is_ceo === true) return true;
  const { rows } = await identityClient.query(
    `SELECT EXISTS (
       SELECT 1 FROM user_role ur JOIN role r ON r.role_id = ur.role_id
        WHERE ur.user_id = $1 AND r.code::text = ANY($2::text[])
     ) AS admin`,
    [user.user_id, ADMIN_ROLES],
  );
  return rows[0] ? rows[0].admin === true : false;
}

/** The caller's colleagues, with whether each was already told and has answered. */
async function colleagues(identityClient, tenantId, user, surveyId, { q = "" } = {}) {
  await get(tenantId, user.email, surveyId);
  const term = String(q || "").trim().toLowerCase();
  const { rows: people } = await identityClient.query(
    `SELECT user_id, full_name, email FROM app_user
      WHERE status = 'ACTIVE' AND user_id <> $1
        AND ($2 = '' OR lower(full_name) LIKE '%' || $2 || '%' OR lower(email) LIKE '%' || $2 || '%')
      ORDER BY full_name
      LIMIT 200`,
    [user.user_id, term],
  );
  const emails = people.map((p) => String(p.email || "").toLowerCase()).filter(Boolean);
  if (!emails.length) return [];
  const [{ rows: invited }, { rows: answered }] = await Promise.all([
    platformDb.query(
      "SELECT lower(email::text) AS email FROM platform.feature_survey_recipient WHERE survey_id = $1 AND tenant_id = $2 AND lower(email::text) = ANY($3::text[])",
      [surveyId, tenantId, emails],
    ),
    platformDb.query(
      "SELECT lower(email::text) AS email FROM platform.feature_survey_response WHERE survey_id = $1 AND tenant_id = $2 AND lower(email::text) = ANY($3::text[])",
      [surveyId, tenantId, emails],
    ),
  ]);
  const told = new Set(invited.map((r) => r.email));
  const done = new Set(answered.map((r) => r.email));
  return people.map((p) => {
    const e = String(p.email || "").toLowerCase();
    return { ...p, invited: told.has(e), answered: done.has(e) };
  });
}

/**
 * Forward an open questionnaire to colleagues: each becomes a named recipient
 * (`invited_by` the forwarder) and is told in the bell, by push and by email.
 * Someone already told is not told twice.
 */
async function forward(identityClient, tenantId, user, surveyId, userIds, { forwarderName = null } = {}) {
  const survey = await get(tenantId, user.email, surveyId);
  if (survey.state !== "OPEN") throw new AppError("SURVEY_CLOSED", "This questionnaire is closed: it cannot be forwarded.", 409);
  const { rows: found } = await identityClient.query(
    "SELECT user_id, full_name, email FROM app_user WHERE user_id = ANY($1::uuid[]) AND status = 'ACTIVE'",
    [userIds],
  );
  const fresh = [];
  for (const p of found) {
    if (!p.email || p.user_id === user.user_id) continue;
    const { rowCount } = await platformDb.query(
      `INSERT INTO platform.feature_survey_recipient (survey_id, tenant_id, email, full_name, user_id, invited_by, emailed)
       VALUES ($1, $2, $3, $4, $5, $6, true)
       ON CONFLICT (survey_id, tenant_id, email) DO NOTHING`,
      [surveyId, tenantId, p.email, p.full_name || null, p.user_id, user.email],
    );
    if (rowCount) fresh.push(p);
  }
  const notifications = require("../../notification/notification.service");
  let told = 0;
  for (const p of fresh) {
    try {
      await notifications.notify(identityClient, {
        userId: p.user_id,
        title: "A colleague shared a questionnaire · Un collègue vous transmet un questionnaire",
        body: `${forwarderName ? `${forwarderName}: ` : ""}${survey.title_en} · ${survey.title_fr}`,
        entityRef: `feature_survey:${surveyId}`,
        category: "comms",
        url: `/support?survey=${encodeURIComponent(surveyId)}`,
        dedupeKey: `feature_survey:${surveyId}:${p.user_id}:forward`,
        // Named, for this one questionnaire, by an admin of their own
        // organisation: the same narrow exception as Praxis naming them.
        forceEmail: true,
        ctx: { env: "live" },
      });
      told += 1;
    } catch (err) {
      logger.warn({ err, survey: surveyId, user: p.user_id }, "feature feedback: a forwarded colleague was not told");
    }
  }
  return { forwarded: fresh.length, told, already: found.length - fresh.length };
}

module.exports = { list, get, respond, isAdmin, colleagues, forward, ADMIN_ROLES };
