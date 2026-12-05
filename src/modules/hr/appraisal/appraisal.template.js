/**
 * KPI templates (MOD-13 / 15000): a named set of KPI lines for one job title.
 *
 * Starting an appraisal round copies the template that matches each person's job
 * title onto them as ordinary `kpi_target` rows, so a manager is never handed an
 * empty grid. A template with no job title and `is_default` covers anyone no
 * other template names. Editing a template later never touches a round already
 * started: the round holds its own copies.
 */
"use strict";
const { audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const events = require("./appraisal.events");

const ref = (id) => `kpi_template:${id}`;

async function list(client) {
  const { rows } = await client.query(
    `SELECT t.*,
            COALESCE((SELECT json_agg(json_build_object(
                        'kpi_template_line_id', l.kpi_template_line_id,
                        'metric', l.metric, 'target_value', l.target_value,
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
  for (const l of lines) {
    await client.query(
      `INSERT INTO kpi_template_line (kpi_template_id, metric, target_value, weight, auto_source, scale_max, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, l.metric.trim(), l.target_value ?? null, l.weight ?? null, l.auto_source || null, l.scale_max ?? 5, order++],
    );
  }
}

/** A template needs to be FOR someone: a job title, or the default for the rest. */
function check(data) {
  const title = String(data.job_title || "").trim();
  if (!data.is_default && !title) {
    throw new AppError("VALIDATION_ERROR", "Name a job title, or make this the default", 422, {
      job_title: ["Choose the job title this template is for, or tick Default."],
    });
  }
  return { title: data.is_default ? null : title };
}

async function create(client, { data, actor = {} }) {
  const { title } = check(data);
  let row;
  try {
    const { rows } = await client.query(
      `INSERT INTO kpi_template (name, job_title, is_default) VALUES ($1,$2,$3) RETURNING *`,
      [data.name.trim(), title, !!data.is_default],
    );
    row = rows[0];
  } catch (err) {
    throw clash(err);
  }
  await writeLines(client, row.kpi_template_id, data.lines || []);
  await audit(client, { actorUserId: actor.user_id || null, action: "kpi_template.created", moduleKey: events.MODULE, entityRef: ref(row.kpi_template_id), after: row });
  return get(client, row.kpi_template_id);
}

async function update(client, { id, data, actor = {} }) {
  const before = await get(client, id);
  if (!before) return null;
  const { title } = check(data);
  try {
    await client.query(
      `UPDATE kpi_template SET name = $2, job_title = $3, is_default = $4, updated_at = now()
        WHERE kpi_template_id = $1`,
      [id, data.name.trim(), title, !!data.is_default],
    );
  } catch (err) {
    throw clash(err);
  }
  await writeLines(client, id, data.lines || []);
  const after = await get(client, id);
  await audit(client, { actorUserId: actor.user_id || null, action: "kpi_template.updated", moduleKey: events.MODULE, entityRef: ref(id), before, after });
  return after;
}

async function remove(client, { id, actor = {} }) {
  const before = await get(client, id);
  if (!before) return null;
  await client.query("DELETE FROM kpi_template WHERE kpi_template_id = $1", [id]);
  await audit(client, { actorUserId: actor.user_id || null, action: "kpi_template.deleted", moduleKey: events.MODULE, entityRef: ref(id), before });
  return { deleted: true, kpi_template_id: id };
}

/**
 * Which template a person gets: the one for their job title, else the default.
 * Pure over the list `list()` returns, so the round and the test pick the same.
 */
function pickFor(templates, jobTitle) {
  const want = String(jobTitle || "").trim().toLowerCase();
  const withLines = templates.filter((t) => (t.lines || []).length);
  return (
    (want && withLines.find((t) => !t.is_default && String(t.job_title || "").toLowerCase() === want)) ||
    withLines.find((t) => t.is_default) ||
    null
  );
}

module.exports = { list, get, create, update, remove, pickFor };
