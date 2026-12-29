"use strict";
/**
 * Feature Feedback, the console's side (platform migration 0149; owner's
 * decisions, 21/12/2026).
 *
 * Praxis asks the people who use ONE feature a few short questions, instead of
 * writing the same three questions in a chat to each of them:
 *
 *   1. pick the feature (a screen of client/src/app/screen-registry.json) and
 *      say what you want to learn;
 *   2. the AI drafts at most five questions in English and French, from the
 *      screen's purpose and its Help Center chapter (`draft`);
 *   3. Praxis edits them, then sends: to organisations (anyone signed in there
 *      can answer through the link) and, by name, to people there, who hear of
 *      it in the bell, by push and by email (`send`);
 *   4. the answers come back here, named, with counts per question and an AI
 *      reading of them (`get`, `summarise`); Remind reaches the named people who
 *      have not answered (`remind`).
 *
 * The tenant's side (modules/dashboard/support/feature-survey.service.js)
 * reads the same tables, always scoped to the caller's own organisation, and
 * never a colleague's answers. This side has no tenant_id in its WHERE clause
 * by design: it is the console. The two files share tables, never code.
 */
const fs = require("node:fs");
const path = require("node:path");
const { featureSurvey } = require("@praxis/shared");
const platformDb = require("./db");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const { config } = require("../../config/env");
const notice = require("./feature-feedback.notice");
const { SYSTEM } = require("../../shared/db/viewer");

const ROOT = path.resolve(__dirname, "../../..");
const REGISTRY = path.join(ROOT, "client", "src", "app", "screen-registry.json");

/** The roles whose holders a console user sees first when picking people. */
const ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN"];

/* ── The features: the screens a person can open ──────────────────────────── */

let screens = null;

/**
 * Every screen a signed-in person opens, once each: no sign-in page, no
 * record page (a route with `:id` is one record, not a feature).
 */
function features() {
  if (!screens) {
    const registry = JSON.parse(fs.readFileSync(REGISTRY, "utf8"));
    const seen = new Set();
    screens = [];
    for (const s of registry.screens || []) {
      if (s.public || !s.route || s.route.includes(":") || seen.has(s.route)) continue;
      seen.add(s.route);
      screens.push({
        route: s.route,
        title: s.title,
        title_fr: s.title_fr || s.title,
        purpose: s.purpose || "",
        area: s.area || null,
        module_key: s.module_key || null,
      });
    }
    screens.sort((a, b) => a.title.localeCompare(b.title));
  }
  return screens;
}

function featureOf(route) {
  const f = features().find((s) => s.route === route);
  if (!f) throw new AppError("UNKNOWN_FEATURE", "That screen is not one of the product's features.", 422);
  return f;
}

/* ── Grounding: what the Help Center says the screen does ─────────────────── */

/** Every word of a guide node, in order: the guide's tree is inlines all the way down. */
function plainText(node, out = []) {
  if (node === null || node === undefined) return out;
  if (typeof node === "string") return out;
  if (Array.isArray(node)) {
    for (const n of node) plainText(n, out);
    return out;
  }
  if (typeof node === "object") {
    if (typeof node.v === "string") out.push(node.v);
    for (const [k, v] of Object.entries(node)) {
      if (k === "v" || k === "id" || k === "chapter" || k === "to" || k === "t") continue;
      if (k === "title" && typeof v === "string") {
        out.push(`\n${v}: `);
        continue;
      }
      plainText(v, out);
    }
  }
  return out;
}

/** The Help Center's words about this screen, in English, cut to a prompt's worth. */
function guideText(route, limit = 3500) {
  try {
    const help = require("../../modules/help/help.service");
    const everything = { canOpen: () => true, canDo: () => true, canSeeVideo: () => false };
    const out = help.forScreen(route, everything, "en");
    const text = plainText(out.sections || [])
      .join(" ")
      .replace(/[ \t]+/g, " ")
      .replace(/ ([.,;:!?)])/g, "$1")
      .replace(/\s*\n\s*/g, "\n")
      .trim();
    return text.slice(0, limit);
  } catch (err) {
    // A guide that cannot be read costs the AI its best context, never the draft.
    logger.warn({ err, route }, "feature feedback: guide text not read");
    return "";
  }
}

/* ── Words a tenant reads: no dashes (FRONTEND_GUIDE §3.18) ───────────────── */

function clean(s) {
  return String(s || "")
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/\s*--+\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

/* ── The draft ────────────────────────────────────────────────────────────── */

const SYSTEM_PROMPT = [
  "You write short feedback questionnaires that Praxis, the company behind a logistics and accounting ERP, sends to the people who use ONE feature of it.",
  "Reply with JSON only, in this shape:",
  '{"title_en":"","title_fr":"","intro_en":"","intro_fr":"","questions":[{"type":"rating|yes_no|choice|text","en":"","fr":"","options":[{"en":"","fr":""}]}]}',
  "Rules:",
  "- At most 5 questions, usually 4 or 5. Each is ONE short, direct sentence about the reader's own use of this feature, under 120 characters. Never two questions in one.",
  "- Mix the kinds: open with an overall 1 to 5 rating (type rating), use yes_no for a fact, choice (3 to 5 options) for which part or how often, and end with one open question (type text) about what would make it better.",
  "- options only on a choice question.",
  "- Write the French as a French-speaking business user in Cameroon or France would write it, not as a word-for-word translation. English titles in Title Case; French in sentence case.",
  "- Call the feature by the name its screen shows. Ask about what the guide says it does, and about what Praxis says it wants to learn.",
  "- No dashes: use commas or colons. No emoji. No leading or loaded questions.",
  "- title under 60 characters; intro one sentence under 160 characters saying it takes a minute and goes to the Praxis team.",
].join("\n");

function briefFor(feature, focus) {
  const guide = guideText(feature.route);
  return [
    `Feature: ${feature.title} (French: ${feature.title_fr}), at ${feature.route}.`,
    feature.purpose ? `What the screen is for: ${feature.purpose}` : "",
    focus ? `What Praxis wants to learn: ${focus}` : "What Praxis wants to learn: how the feature is working for its users, and what would make it better.",
    guide ? `What the Help Center says about it:\n${guide}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The questions with ids, cleaned, and only the kinds and fields the form knows. */
function shapeQuestions(raw) {
  const given = Array.isArray(raw) ? raw.slice(0, featureSurvey.LIMITS.questions) : [];
  return given.map((q, i) => {
    const type = featureSurvey.QUESTION_TYPES.includes(q && q.type) ? q.type : "text";
    const options =
      type === "choice"
        ? (Array.isArray(q.options) ? q.options : [])
            .slice(0, featureSurvey.LIMITS.options)
            .map((o) => ({ en: clean(o && o.en), fr: clean((o && o.fr) || (o && o.en)) }))
            .filter((o) => o.en)
        : [];
    return {
      id: `q${i + 1}`,
      type: type === "choice" && options.length < 2 ? "text" : type,
      en: clean(q && q.en),
      fr: clean((q && q.fr) || (q && q.en)),
      options: type === "choice" && options.length >= 2 ? options : [],
      required: true,
    };
  });
}

/**
 * The questions Praxis would ask anyway: the three it used to type in a chat,
 * with a rating and a fact before them. What the console shows when no AI
 * vendor answers, so Draft never leaves the form empty.
 */
function starter(feature) {
  const en = feature.title;
  const fr = feature.title_fr;
  return {
    title_en: `${en}: Your Feedback`,
    title_fr: `${fr} : votre avis`,
    intro_en: `A few short questions about ${en}. Your answers go straight to the Praxis team.`,
    intro_fr: `Quelques questions courtes sur ${fr}. Vos réponses vont directement à l'équipe Praxis.`,
    questions: [
      { id: "q1", type: "rating", en: `How useful is ${en} in your daily work?`, fr: `Quelle est l'utilité de ${fr} dans votre travail au quotidien ?`, options: [], required: true },
      { id: "q2", type: "yes_no", en: `Have you used ${en} in the last two weeks?`, fr: `Avez-vous utilisé ${fr} ces deux dernières semaines ?`, options: [], required: true },
      { id: "q3", type: "text", en: `What has your experience been using ${en} so far?`, fr: `Comment se passe votre utilisation de ${fr} jusqu'ici ?`, options: [], required: true },
      { id: "q4", type: "text", en: "What difficulty have you met with it?", fr: "Quelle difficulté avez-vous rencontrée ?", options: [], required: false },
      { id: "q5", type: "text", en: "What would make it better for you?", fr: "Qu'est-ce qui l'améliorerait pour vous ?", options: [], required: true },
    ],
  };
}

function parseJson(text) {
  const s = String(text || "").replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    // The object itself, or the one inside a reply that wrapped it in prose.
    return JSON.parse(m[0]);
  } catch {
    /* @silent:parse a reply that is not JSON is a draft the AI did not write;
       the caller falls back to the starter questions and says so. */
    return null;
  }
}

/**
 * Draft a questionnaire about a feature. Never fails for want of an AI: with
 * no vendor, or an answer that is not a questionnaire, it returns the starter
 * questions with `ai: false`, and the console says so.
 */
async function draft({ feature_route: route, focus = "" }) {
  const feature = featureOf(route);
  const base = { feature_route: feature.route, feature_title: feature.title, feature_title_fr: feature.title_fr, focus };
  let out = null;
  try {
    const llm = require("../ai/llm.service");
    out = await llm.chat({
      client: null,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: briefFor(feature, focus) },
      ],
      temperature: 0.4,
      responseFormat: { type: "json_object" },
    });
  } catch (err) {
    logger.warn({ err, route }, "feature feedback: AI draft failed, starter questions offered");
  }
  const parsed = out && out.provider ? parseJson(out.text) : null;
  if (parsed) {
    const candidate = {
      title_en: clean(parsed.title_en).slice(0, featureSurvey.LIMITS.title),
      title_fr: clean(parsed.title_fr).slice(0, featureSurvey.LIMITS.title),
      intro_en: clean(parsed.intro_en).slice(0, featureSurvey.LIMITS.intro),
      intro_fr: clean(parsed.intro_fr).slice(0, featureSurvey.LIMITS.intro),
      questions: shapeQuestions(parsed.questions),
    };
    const ok = featureSurvey.questions.safeParse(candidate.questions);
    if (ok.success && candidate.title_en.length >= 3 && candidate.title_fr.length >= 3) {
      return { ...base, ...candidate, questions: ok.data, drafted_by_ai: true, ai: true, provider: out.provider };
    }
    logger.warn({ route }, "feature feedback: the AI's draft was not a questionnaire, starter questions offered");
  }
  return { ...base, ...starter(feature), drafted_by_ai: false, ai: false, provider: null };
}

/* ── Reading ──────────────────────────────────────────────────────────────── */

/**
 * Where it stands. CLOSED by hand, or OPEN past its last day: either way the
 * answers are in and no more are taken.
 */
const STATE_SQL =
  "CASE WHEN fs.status = 'OPEN' AND fs.closes_on IS NOT NULL AND fs.closes_on < current_date " +
  "THEN 'CLOSED' ELSE fs.status END";

async function list() {
  const { rows } = await platformDb.query(
    `SELECT fs.survey_id, fs.feature_route, fs.feature_title, fs.feature_title_fr, fs.title_en, fs.title_fr,
            fs.status, ${STATE_SQL} AS state, fs.closes_on, fs.created_at, fs.sent_at, fs.closed_at,
            fs.created_by_label, jsonb_array_length(fs.questions) AS question_count,
            (SELECT count(*)::int FROM platform.feature_survey_target t WHERE t.survey_id = fs.survey_id) AS organisations,
            (SELECT count(*)::int FROM platform.feature_survey_recipient r WHERE r.survey_id = fs.survey_id) AS people,
            (SELECT count(*)::int FROM platform.feature_survey_response a WHERE a.survey_id = fs.survey_id) AS responses
       FROM platform.feature_survey fs
      ORDER BY coalesce(fs.sent_at, fs.created_at) DESC
      LIMIT 300`,
  );
  return rows;
}

async function surveyRow(id) {
  const { rows } = await platformDb.query(
    `SELECT fs.*, ${STATE_SQL} AS state FROM platform.feature_survey fs WHERE fs.survey_id = $1`,
    [id],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "That questionnaire no longer exists.", 404);
  return rows[0];
}

/** The workspace address of an organisation, for the link a person follows. */
async function originOf(tenantId, slug) {
  try {
    const registry = require("../tenant/registry.service");
    const ws = await registry.workspaceOrigin(tenantId);
    if (ws && ws.origin) return ws.origin;
  } catch (err) {
    logger.warn({ err, tenantId }, "feature feedback: workspace address not read");
  }
  return slug ? `https://${slug}.${config.APP_BASE_DOMAIN}` : null;
}

const linkFor = (origin, surveyId) => (origin ? `${origin}/support?survey=${encodeURIComponent(surveyId)}` : null);

/**
 * Per question, what the answers add up to: a rating's average and spread,
 * yes and no, each option's count, and every written answer with who wrote it.
 */
function tally(questions, responses) {
  return (questions || []).map((q) => {
    const given = responses
      .map((r) => ({ v: (r.answers || {})[q.id], r }))
      .filter((x) => x.v !== undefined && x.v !== null && x.v !== "");
    const base = { id: q.id, type: q.type, answered: given.length };
    if (q.type === "rating") {
      const spread = [0, 0, 0, 0, 0];
      let sum = 0;
      for (const { v } of given) {
        if (Number.isInteger(v) && v >= 1 && v <= 5) {
          spread[v - 1] += 1;
          sum += v;
        }
      }
      const n = spread.reduce((a, b) => a + b, 0);
      return { ...base, average: n ? Math.round((sum / n) * 10) / 10 : null, spread };
    }
    if (q.type === "yes_no") {
      return { ...base, yes: given.filter((x) => x.v === true).length, no: given.filter((x) => x.v === false).length };
    }
    if (q.type === "choice") {
      const counts = (q.options || []).map(() => 0);
      for (const { v } of given) if (Number.isInteger(v) && v >= 0 && v < counts.length) counts[v] += 1;
      return { ...base, counts };
    }
    return {
      ...base,
      texts: given.map(({ v, r }) => ({
        text: String(v),
        name: r.full_name || r.email,
        email: r.email,
        organisation: r.tenant_name || r.tenant_slug,
        lang: r.lang,
      })),
    };
  });
}

async function get(id) {
  const survey = await surveyRow(id);
  const [{ rows: targets }, { rows: recipients }, { rows: responses }] = await Promise.all([
    platformDb.query(
      `SELECT t.tenant_id, tn.slug, tn.display_name AS name, t.added_at
         FROM platform.feature_survey_target t
         JOIN platform.tenant tn ON tn.tenant_id = t.tenant_id
        WHERE t.survey_id = $1
        ORDER BY tn.display_name`,
      [id],
    ),
    platformDb.query(
      `SELECT r.tenant_id, tn.slug AS tenant_slug, r.email, r.full_name, r.invited_by, r.emailed,
              r.invited_at, r.reminded_at, r.reminders, r.language,
              EXISTS (SELECT 1 FROM platform.feature_survey_response a
                       WHERE a.survey_id = r.survey_id AND a.tenant_id = r.tenant_id AND a.email = r.email) AS answered
         FROM platform.feature_survey_recipient r
         JOIN platform.tenant tn ON tn.tenant_id = r.tenant_id
        WHERE r.survey_id = $1
        ORDER BY tn.slug, r.full_name NULLS LAST, r.email`,
      [id],
    ),
    platformDb.query(
      `SELECT a.response_id, a.tenant_id, tn.slug AS tenant_slug, tn.display_name AS tenant_name,
              a.email, a.full_name, a.lang, a.answers, a.submitted_at, a.updated_at
         FROM platform.feature_survey_response a
         JOIN platform.tenant tn ON tn.tenant_id = a.tenant_id
        WHERE a.survey_id = $1
        ORDER BY a.submitted_at DESC`,
      [id],
    ),
  ]);
  const withLinks = await Promise.all(
    targets.map(async (t) => ({
      ...t,
      link: linkFor(await originOf(t.tenant_id, t.slug), id),
      people: recipients.filter((r) => r.tenant_id === t.tenant_id).length,
      answered: responses.filter((r) => r.tenant_id === t.tenant_id).length,
    })),
  );
  return {
    ...survey,
    organisations: withLinks,
    recipients,
    responses,
    tally: tally(survey.questions, responses),
  };
}

/* ── Writing ──────────────────────────────────────────────────────────────── */

async function audit(actorId, action, surveyId, payload = {}) {
  try {
    await platformDb.query(
      "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1, NULL, $2, $3, $4)",
      [actorId || null, action, `feature_survey:${surveyId}`, payload],
    );
  } catch (err) {
    // The questionnaire is written; a missing audit line is logged, not thrown.
    logger.warn({ err, surveyId, action }, "feature feedback: audit not written");
  }
}

const actorLabel = (actor) => (actor ? actor.full_name || actor.email || null : null);

async function create(body, actor = null) {
  const feature = featureOf(body.feature_route);
  const { rows } = await platformDb.query(
    `INSERT INTO platform.feature_survey
       (feature_route, feature_title, feature_title_fr, focus, title_en, title_fr, intro_en, intro_fr,
        questions, closes_on, drafted_by_ai, created_by, created_by_label)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13)
     RETURNING survey_id`,
    [
      feature.route,
      feature.title,
      feature.title_fr,
      body.focus || "",
      clean(body.title_en),
      clean(body.title_fr),
      clean(body.intro_en),
      clean(body.intro_fr),
      JSON.stringify(body.questions),
      body.closes_on || null,
      !!body.drafted_by_ai,
      actor ? actor.platform_user_id : null,
      actorLabel(actor),
    ],
  );
  const id = rows[0].survey_id;
  await audit(actor && actor.platform_user_id, "feedback.created", id, { feature: feature.route });
  return get(id);
}

async function update(id, patch, actor = null) {
  const survey = await surveyRow(id);
  if (patch.questions && survey.status !== "DRAFT") {
    throw new AppError("SURVEY_SENT", "The questions cannot change once the questionnaire has been sent: people are answering them.", 409);
  }
  if (patch.status === "OPEN" && !survey.sent_at) {
    throw new AppError("SURVEY_NOT_SENT", "Send the questionnaire to open it.", 409);
  }
  const sets = [];
  const params = [id];
  const set = (col, v, cast = "") => {
    params.push(v);
    sets.push(`${col} = $${params.length}${cast}`);
  };
  for (const col of ["title_en", "title_fr", "intro_en", "intro_fr", "focus"]) {
    if (patch[col] !== undefined) set(col, clean(patch[col]));
  }
  if (patch.questions) set("questions", JSON.stringify(patch.questions), "::jsonb");
  if (patch.closes_on !== undefined) set("closes_on", patch.closes_on);
  if (patch.status === "CLOSED") {
    set("status", "CLOSED");
    sets.push("closed_at = now()");
  } else if (patch.status === "OPEN") {
    set("status", "OPEN");
    sets.push("closed_at = NULL");
    // Reopening one that closed on its date: the date would close it again at once.
    if (patch.closes_on === undefined && survey.closes_on && survey.state === "CLOSED") sets.push("closes_on = NULL");
  }
  sets.push("updated_at = now()");
  await platformDb.query(`UPDATE platform.feature_survey SET ${sets.join(", ")} WHERE survey_id = $1`, params);
  await audit(actor && actor.platform_user_id, patch.status ? `feedback.${patch.status.toLowerCase()}` : "feedback.edited", id, {
    fields: Object.keys(patch),
  });
  return get(id);
}

/** A draft nobody received can go; a sent one is a record of what was asked. */
async function remove(id, actor = null) {
  const survey = await surveyRow(id);
  if (survey.status !== "DRAFT") {
    throw new AppError("SURVEY_SENT", "A questionnaire that was sent stays, with its answers. Close it instead.", 409);
  }
  await platformDb.query("DELETE FROM platform.feature_survey WHERE survey_id = $1", [id]);
  await audit(actor && actor.platform_user_id, "feedback.deleted", id, {});
  return { deleted: true };
}

/** Ask Again: the same questions as a new draft, to compare answers over time. */
async function copy(id, actor = null) {
  const s = await surveyRow(id);
  return create(
    {
      feature_route: s.feature_route,
      focus: s.focus,
      title_en: s.title_en,
      title_fr: s.title_fr,
      intro_en: s.intro_en,
      intro_fr: s.intro_fr,
      questions: s.questions,
      closes_on: null,
      drafted_by_ai: s.drafted_by_ai,
    },
    actor,
  );
}

/* ── Organisations and their people ───────────────────────────────────────── */

async function tenantBySlug(slug) {
  const { rows } = await platformDb.query(
    "SELECT tenant_id, slug, display_name FROM platform.tenant WHERE slug = $1",
    [slug],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", `No organisation is called ${slug}.`, 404);
  return rows[0];
}

/** Run `fn(client, meta)` on an organisation's live database. */
async function withLive(slug, fn) {
  const registry = require("../tenant/registry.service");
  const meta = await registry.resolveBySlug(slug);
  if (!meta) throw new AppError("NOT_FOUND", "That organisation no longer exists.", 404);
  return registry.withTenantConnection(meta, "live", (client) => fn(client, meta), { viewer: SYSTEM });
}

/** The active people of an organisation, its admins first: who Praxis can name. */
async function people(slug) {
  await tenantBySlug(slug);
  return withLive(slug, async (client) => {
    const { rows } = await client.query(
      `SELECT u.user_id, u.full_name, u.email,
              COALESCE(bool_or(r.code::text = ANY($1::text[])), false) AS is_admin
         FROM app_user u
         LEFT JOIN user_role ur ON ur.user_id = u.user_id
         LEFT JOIN role r       ON r.role_id = ur.role_id
        WHERE u.status = 'ACTIVE'
        GROUP BY u.user_id, u.full_name, u.email
        ORDER BY is_admin DESC, u.full_name`,
      [ADMIN_ROLES],
    );
    return rows;
  });
}

/**
 * Tell people of one organisation, on its own notification pipeline (the same
 * one a ticket reply rides), each in the language they are asked in: the bell
 * and push line, and with `email` the questionnaire's own email, which carries
 * the link, what is asked and until when (feature-feedback.notice.js). Never
 * throws: the invitation row is the record, the notification is the courtesy,
 * and one person's failed delivery must not stop the next.
 */
async function notifyPeople(client, meta, survey, persons, { kind = "invite", email = true, by = null, link = null } = {}) {
  const notifications = require("../../modules/notification/notification.service");
  let fallback = null;
  let told = 0;
  for (const p of persons) {
    if (!p.user_id) continue;
    try {
      const lang = p.language || (fallback ||= await notice.organisationLanguage(client));
      const words = notice.noticeFor(kind, { survey, lang, by });
      await notifications.notify(client, {
        userId: p.user_id,
        title: words.title,
        body: words.body,
        entityRef: `feature_survey:${survey.survey_id}`,
        category: "comms",
        url: `/support?survey=${encodeURIComponent(survey.survey_id)}`,
        dedupeKey: `feature_survey:${survey.survey_id}:${p.user_id}:${kind}`,
        // Named by Praxis for this one questionnaire, with the box ticked: the
        // narrow exception a reminder's author has (notification.service), not
        // a broadcast.
        forceEmail: !!email,
        mail: email ? notice.mailFor(kind, { survey, lang, person: p, link, by }) : null,
        ctx: { tenantMeta: meta, env: "live" },
      });
      told += 1;
    } catch (err) {
      logger.warn({ err, survey: survey.survey_id, user: p.user_id }, "feature feedback: a person was not told");
    }
  }
  return told;
}

/**
 * Send: the organisations get the link, the people named there are told. A
 * questionnaire already out can be sent again to more organisations or more
 * people; someone already invited is not told twice (Remind is for that).
 */
async function send(id, { organisations, email = true }, actor = null) {
  const survey = await surveyRow(id);
  if (survey.state === "CLOSED") {
    throw new AppError("SURVEY_CLOSED", "This questionnaire is closed. Reopen it to send it again.", 409);
  }
  const check = featureSurvey.questions.safeParse(survey.questions);
  if (!check.success) throw new AppError("SURVEY_INVALID", "Fix the questions before sending.", 422);

  if (survey.status === "DRAFT") {
    await platformDb.query(
      "UPDATE platform.feature_survey SET status = 'OPEN', sent_at = now(), updated_at = now() WHERE survey_id = $1",
      [id],
    );
  }
  const sent = { ...survey, status: "OPEN" };
  const result = [];
  for (const org of organisations) {
    const tenant = await tenantBySlug(org.slug);
    await platformDb.query(
      "INSERT INTO platform.feature_survey_target (survey_id, tenant_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [id, tenant.tenant_id],
    );
    const link = linkFor(await originOf(tenant.tenant_id, tenant.slug), id);
    const named = org.people || [];
    let invited = 0;
    let told = 0;
    let notFound = 0;
    if (named.length) {
      const languageOf = new Map(named.map((p) => [p.user_id, p.language]));
      try {
        await withLive(org.slug, async (client, meta) => {
          const { rows: found } = await client.query(
            "SELECT user_id, full_name, email FROM app_user WHERE user_id = ANY($1::uuid[]) AND status = 'ACTIVE'",
            [[...languageOf.keys()]],
          );
          notFound = named.length - found.length;
          const fresh = [];
          for (const p of found) {
            if (!p.email) continue;
            const language = languageOf.get(p.user_id) === "en" ? "en" : "fr";
            const { rowCount } = await platformDb.query(
              `INSERT INTO platform.feature_survey_recipient (survey_id, tenant_id, email, full_name, user_id, invited_by, emailed, language)
               VALUES ($1, $2, $3, $4, $5, 'PRAXIS', $6, $7)
               ON CONFLICT (survey_id, tenant_id, email) DO NOTHING`,
              [id, tenant.tenant_id, p.email, p.full_name || null, p.user_id, !!email, language],
            );
            if (rowCount) fresh.push({ ...p, language });
          }
          invited = fresh.length;
          told = await notifyPeople(client, meta, sent, fresh, { kind: "invite", email, link });
        });
      } catch (err) {
        // The organisation still has its link; the people are reported as not reached.
        logger.warn({ err, survey: id, slug: org.slug }, "feature feedback: people of an organisation not reached");
        notFound = named.length;
      }
    }
    result.push({
      slug: tenant.slug,
      name: tenant.display_name,
      link,
      invited,
      told,
      not_found: notFound,
    });
  }
  await audit(actor && actor.platform_user_id, "feedback.sent", id, {
    organisations: result.map((r) => ({ slug: r.slug, invited: r.invited })),
    email: !!email,
  });
  return { survey: await get(id), sent: result };
}

/**
 * The language one person named is asked in, from now on: the reminders to
 * come and the questionnaire when they open it. Mostly for the people named
 * before a language was picked for each (migration 0150), who read their
 * organisation's default until it is set here.
 */
async function setLanguage(id, { organisation, email, language }, actor = null) {
  await surveyRow(id);
  const tenant = await tenantBySlug(organisation);
  const { rowCount } = await platformDb.query(
    `UPDATE platform.feature_survey_recipient SET language = $4
      WHERE survey_id = $1 AND tenant_id = $2 AND email = $3`,
    [id, tenant.tenant_id, email, language],
  );
  if (!rowCount) throw new AppError("NOT_FOUND", "That person was not asked to answer this questionnaire.", 404);
  await audit(actor && actor.platform_user_id, "feedback.language", id, { organisation, email, language });
  return get(id);
}

/**
 * Remind the named people who have not answered, again on every channel they
 * were told on, each in their own language, with the questionnaire's own email
 * (the link, what is asked, until when). Someone named before that email
 * existed gets it now: the reminder is how they first see the link.
 */
async function remind(id, actor = null) {
  const survey = await surveyRow(id);
  if (survey.state !== "OPEN") throw new AppError("SURVEY_CLOSED", "Only an open questionnaire can be reminded.", 409);
  const { rows: waiting } = await platformDb.query(
    `SELECT r.tenant_id, tn.slug, r.email, r.full_name, r.user_id, r.emailed, r.language
       FROM platform.feature_survey_recipient r
       JOIN platform.tenant tn ON tn.tenant_id = r.tenant_id
      WHERE r.survey_id = $1
        AND NOT EXISTS (SELECT 1 FROM platform.feature_survey_response a
                         WHERE a.survey_id = r.survey_id AND a.tenant_id = r.tenant_id AND a.email = r.email)`,
    [id],
  );
  const bySlug = new Map();
  for (const w of waiting) {
    if (!bySlug.has(w.slug)) bySlug.set(w.slug, []);
    bySlug.get(w.slug).push(w);
  }
  let reminded = 0;
  for (const [slug, group] of bySlug) {
    try {
      const link = linkFor(await originOf(group[0].tenant_id, slug), id);
      await withLive(slug, async (client, meta) => {
        for (const w of group) {
          const told = await notifyPeople(client, meta, survey, [w], { kind: "remind", email: w.emailed, link });
          if (!told) continue;
          reminded += 1;
          await platformDb.query(
            `UPDATE platform.feature_survey_recipient
                SET reminded_at = now(), reminders = reminders + 1
              WHERE survey_id = $1 AND tenant_id = $2 AND email = $3`,
            [id, w.tenant_id, w.email],
          );
        }
      });
    } catch (err) {
      logger.warn({ err, survey: id, slug }, "feature feedback: an organisation's reminders not sent");
    }
  }
  await audit(actor && actor.platform_user_id, "feedback.reminded", id, { reminded, waiting: waiting.length });
  return { reminded, waiting: waiting.length };
}

/* ── The AI's reading of the answers ──────────────────────────────────────── */

const SUMMARY_PROMPT = [
  "You read the answers to a short questionnaire about one feature of Praxis, a logistics and accounting ERP, for the Praxis product team.",
  "Write plain English, no Markdown headings, no dashes, at most 8 short lines, each starting with '• ':",
  "what is working, what hurts, the improvements asked for most (with how many asked), and which organisation to follow up with and why.",
  "Quote a written answer only when it says something the counts do not. Answers may be in French; write your reading in English.",
  "Never invent a number: use only the counts given.",
].join("\n");

function answersBrief(survey, t, responses) {
  const lines = [`Questionnaire: ${survey.title_en} (feature: ${survey.feature_title}). ${responses.length} answers.`];
  (survey.questions || []).forEach((q, i) => {
    const r = t[i];
    let line = `${q.id} (${q.type}) ${q.en}: `;
    if (q.type === "rating") line += `average ${r.average ?? "none"} from ${r.answered}; spread 1 to 5: ${r.spread.join(", ")}`;
    else if (q.type === "yes_no") line += `yes ${r.yes}, no ${r.no}`;
    else if (q.type === "choice") line += q.options.map((o, k) => `${o.en}: ${r.counts[k]}`).join("; ");
    else line += "\n" + r.texts.map((x) => `  [${x.organisation}] ${x.text.replace(/\s+/g, " ").slice(0, 400)}`).join("\n");
    lines.push(line);
  });
  return lines.join("\n");
}

async function summarise(id, actor = null) {
  const s = await get(id);
  if (!s.responses.length) throw new AppError("NO_ANSWERS", "Nobody has answered yet: there is nothing to read.", 409);
  const llm = require("../ai/llm.service");
  const out = await llm.chat({
    client: null,
    messages: [
      { role: "system", content: SUMMARY_PROMPT },
      { role: "user", content: answersBrief(s, s.tally, s.responses) },
    ],
    temperature: 0.2,
  });
  if (!out || !out.provider) {
    throw new AppError(
      "AI_UNAVAILABLE",
      "No AI provider answered. Check Integrations, AI providers, then try again.",
      503,
    );
  }
  const summary = clean(out.text.replace(/\r/g, "")).replace(/ • /g, "\n• ");
  await platformDb.query(
    "UPDATE platform.feature_survey SET summary = $2, summary_at = now(), summary_count = $3 WHERE survey_id = $1",
    [id, summary, s.responses.length],
  );
  await audit(actor && actor.platform_user_id, "feedback.summarised", id, { answers: s.responses.length });
  return { summary, summary_at: new Date().toISOString(), summary_count: s.responses.length };
}

module.exports = {
  features,
  draft,
  list,
  get,
  create,
  update,
  remove,
  copy,
  people,
  send,
  setLanguage,
  remind,
  summarise,
  // For the tests.
  _internal: { plainText, clean, shapeQuestions, starter, tally, parseJson, reset: () => (screens = null) },
};
