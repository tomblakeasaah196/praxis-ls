/**
 * KPI templates (MOD-13 / 15000, 15470): a named set of KPI lines for one role.
 *
 * Starting an appraisal round copies the template that matches each person's job
 * title onto them as ordinary `kpi_target` rows, so a manager is never handed an
 * empty grid. Editing a template later never touches a round already started:
 * the round holds its own copies.
 *
 * ONE TEMPLATE PER ROLE (owner, 17 Dec 2026). A role with no template is filled
 * from the shared role library when a round starts (appraisal.roles.js): the
 * roles Praxis ships, or a draft Praxis AI made once for every company. The
 * COMPANY DEFAULT (seeded by 15470, editable, never deleted) covers anyone with
 * no job title, or a role nothing could fill. So nobody in a round is skipped.
 *
 * A KPI is a number or words, each with a weight, and a template's weights add
 * up to 100 (appraisal.kpi.js).
 */
"use strict";
const { audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const events = require("./appraisal.events");
const kpi = require("./appraisal.kpi");
const roles = require("./appraisal.roles");

const ref = (id) => `kpi_template:${id}`;
const ORIGINS = ["manual", "seed", "library", "ai"];

async function list(client) {
  const { rows } = await client.query(
    `SELECT t.*,
            COALESCE((SELECT json_agg(json_build_object(
                        'kpi_template_line_id', l.kpi_template_line_id,
                        'metric', l.metric, 'kind', l.kind,
                        'target_value', l.target_value, 'target_unit', l.target_unit,
                        'target_text', l.target_text,
                        'weight', l.weight, 'auto_source', l.auto_source,
                        'scale_max', l.scale_max) ORDER BY l.sort_order, l.metric)
                       FROM kpi_template_line l WHERE l.kpi_template_id = t.kpi_template_id), '[]'::json) AS lines
       FROM kpi_template t
      WHERE t.is_active
      ORDER BY t.is_default DESC, t.job_title NULLS LAST, t.name`,
  );
  return rows;
}

async function get(client, id) {
  return (await list(client)).find((t) => t.kpi_template_id === id) || null;
}

/** A unique-index clash, said in words. */
function clash(err) {
  if (err && err.code === "23505") {
    const onDefault = String(err.constraint || "").includes("default");
    return new AppError(
      "DUPLICATE",
      onDefault ? "There is already a default template" : "There is already a template for that job title",
      409,
    );
  }
  return err;
}

async function writeLines(client, id, lines) {
  await client.query("DELETE FROM kpi_template_line WHERE kpi_template_id = $1", [id]);
  let order = 0;
  for (const raw of lines) {
    const l = kpi.cleanLine(raw);
    await client.query(
      `INSERT INTO kpi_template_line (kpi_template_id, metric, kind, target_value, target_unit, target_text,
                                      weight, auto_source, scale_max, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, l.metric, l.kind, l.target_value, l.target_unit, l.target_text, l.weight, l.auto_source, l.scale_max, order++],
    );
  }
}

/**
 * A template needs to be FOR someone (a job title, or the default for the rest),
 * have at least one KPI, and weights that add up to 100: a round copies these
 * lines onto every person with the role, and an unbalanced set would be
 * unbalanced for all of them.
 */
function check(data) {
  const title = String(data.job_title || "").trim();
  if (!data.is_default && !title) {
    throw new AppError("VALIDATION_ERROR", "Name a job title, or make this the default", 422, {
      job_title: ["Choose the job title this template is for, or tick Default."],
    });
  }
  const lines = (data.lines || []).filter((l) => String(l.metric || "").trim());
  if (!lines.length) {
    throw new AppError("VALIDATION_ERROR", "Add at least one KPI", 422, { lines: ["Add at least one KPI."] });
  }
  const total = kpi.weightTotal(lines);
  if (total !== 100) {
    throw new AppError("WEIGHTS_NOT_100", `The weights add up to ${total}, not 100`, 422, {
      lines: [`Make the weights add up to 100. They add up to ${total} now.`],
    });
  }
  return { title: data.is_default ? null : title, lines };
}

async function create(client, { data, actor = {} }) {
  const { title, lines } = check(data);
  const origin = ORIGINS.includes(data.origin) ? data.origin : "manual";
  const id = await atomically(client, async () => {
    let row;
    try {
      const { rows } = await client.query(
        `INSERT INTO kpi_template (name, job_title, is_default, origin) VALUES ($1,$2,$3,$4) RETURNING *`,
        [data.name.trim(), title, !!data.is_default, origin],
      );
      row = rows[0];
    } catch (err) {
      throw clash(err);
    }
    await writeLines(client, row.kpi_template_id, lines);
    await audit(client, { actorUserId: actor.user_id || null, action: "kpi_template.created", moduleKey: events.MODULE, entityRef: ref(row.kpi_template_id), after: row });
    return row.kpi_template_id;
  });
  return get(client, id);
}

async function update(client, { id, data, actor = {} }) {
  const before = await get(client, id);
  if (!before) return null;
  // The default is what stops a round skipping anyone: it can be edited, not given up.
  if (before.is_default && !data.is_default) {
    throw new AppError("DEFAULT_TEMPLATE", "The company default stays the default", 422, {
      is_default: ["Keep this the default. It covers everyone with no template of their own."],
    });
  }
  const { title, lines } = check(data);
  return atomically(client, async () => {
    try {
      await client.query(
        `UPDATE kpi_template SET name = $2, job_title = $3, is_default = $4, updated_at = now()
          WHERE kpi_template_id = $1`,
        [id, data.name.trim(), title, !!data.is_default],
      );
    } catch (err) {
      throw clash(err);
    }
    await writeLines(client, id, lines);
    const after = await get(client, id);
    await audit(client, { actorUserId: actor.user_id || null, action: "kpi_template.updated", moduleKey: events.MODULE, entityRef: ref(id), before, after });
    return after;
  });
}

async function remove(client, { id, actor = {} }) {
  const before = await get(client, id);
  if (!before) return null;
  if (before.is_default) {
    throw new AppError("DEFAULT_TEMPLATE", "The company default cannot be deleted", 422, {
      template: ["Edit the default instead. It covers everyone with no template of their own."],
    });
  }
  await atomically(client, async () => {
    await client.query("DELETE FROM kpi_template WHERE kpi_template_id = $1", [id]);
    await audit(client, { actorUserId: actor.user_id || null, action: "kpi_template.deleted", moduleKey: events.MODULE, entityRef: ref(id), before });
  });
  return { deleted: true, kpi_template_id: id };
}

/**
 * Which template a person gets: the one for their role, else the default.
 * Pure over the list `list()` returns, so the round and the test pick the same.
 */
function pickFor(templates, jobTitle) {
  const want = kpi.roleKey(jobTitle);
  const withLines = templates.filter((t) => (t.lines || []).length);
  return (
    (want && withLines.find((t) => !t.is_default && kpi.roleKey(t.job_title) === want)) ||
    withLines.find((t) => t.is_default) ||
    null
  );
}

/**
 * The roles among `people` (rows with `job_title`) that have no template of
 * their own, one per role, in the spelling the first person holding it uses.
 * Pure.
 */
function rolesWithout(templates, people) {
  const have = new Set(
    templates.filter((t) => !t.is_default && (t.lines || []).length).map((t) => kpi.roleKey(t.job_title)),
  );
  const out = new Map();
  for (const p of people) {
    const key = kpi.roleKey(p.job_title);
    if (key && !have.has(key) && !out.has(key)) out.set(key, String(p.job_title).trim());
  }
  return [...out.values()];
}

/**
 * Give each role in `titles` a template from the shared role library (or a
 * one-off Praxis AI draft kept there for every company). Returns the roles
 * added, with where each came from, and those nothing could fill (the company
 * default covers them).
 *
 * The model calls run side by side: a round with four new roles waits for the
 * slowest draft, not the sum of them.
 */
async function fillRoles(client, { titles = [], actor = {}, proposalFor = roles.proposalFor }) {
  const proposals = await Promise.all(titles.map((t) => proposalFor(client, t).then((p) => ({ t, p }))));
  const added = [];
  const unfilled = [];
  for (const { t, p } of proposals) {
    if (!p) {
      unfilled.push(t);
      continue;
    }
    try {
      await create(client, { data: { name: t, job_title: t, is_default: false, origin: p.origin, lines: p.lines }, actor });
      added.push({ job_title: t, origin: p.origin });
    } catch (err) {
      // Somebody saved a template for this role a moment ago: theirs stands.
      if (!(err instanceof AppError && err.code === "DUPLICATE")) throw err;
    }
  }
  return { added, unfilled };
}

/** The roles of everyone active that have no template yet. */
async function missingRoles(client) {
  const { rows: people } = await client.query(
    "SELECT DISTINCT job_title FROM employee WHERE is_active AND nullif(btrim(job_title), '') IS NOT NULL ORDER BY job_title",
  );
  return rolesWithout(await list(client), people);
}

/**
 * A proposal for one job title, for HR to edit before saving (Draft with AI).
 * The library first, so a known role costs no AI at all. Nothing is saved in
 * the company here: HR presses Save Template.
 */
async function draftFor(client, { jobTitle, proposalFor = roles.proposalFor }) {
  const title = String(jobTitle || "").trim();
  if (!title) {
    throw new AppError("VALIDATION_ERROR", "Choose a job title first", 422, { job_title: ["Choose a job title first."] });
  }
  const p = await proposalFor(client, title);
  if (!p) {
    throw new AppError("AI_UNAVAILABLE", "Praxis AI could not draft this role just now. Add the KPIs by hand, or try again later.", 503);
  }
  return { name: title, job_title: title, origin: p.origin, lines: p.lines };
}

module.exports = { list, get, create, update, remove, pickFor, rolesWithout, fillRoles, missingRoles, draftFor, ORIGINS };
