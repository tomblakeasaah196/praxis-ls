/** Milestone repository (MOD-31). template/stage/instance/calendar SQL lives here. */
"use strict";
const { insertOne, getById, page, updateOne } = require("../../../shared/db/query-helpers");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const { asRead } = require("../../../shared/db/wall-words");
const returns = require("./milestone.returns");

function insertTemplate(client, data) { return insertOne(client, "milestone_template", data); }
function insertStage(client, data) { return insertOne(client, "milestone_template_stage", data); }
const updateTemplate = (client, id, patch) =>
  updateOne(client, "milestone_template", "milestone_template_id", id, patch, "*", null);

async function nextVersion(client, serviceTypeId) {
  const { rows } = await client.query("SELECT COALESCE(MAX(version), 0) + 1 AS v FROM milestone_template WHERE service_type_id = $1", [serviceTypeId]);
  return rows[0].v;
}
async function activeTemplate(client, serviceTypeId) {
  const { rows } = await client.query(
    "SELECT * FROM milestone_template WHERE service_type_id = $1 AND is_active = true ORDER BY version DESC LIMIT 1",
    [serviceTypeId],
  );
  return rows[0] || null;
}
/** How long a service usually takes: { count, basis }, or null when nobody said. */
async function usualDuration(client, serviceTypeId) {
  const { rows } = await client.query(
    "SELECT default_duration_days AS count, duration_basis AS basis FROM service_type WHERE service_type_id = $1 AND default_duration_days > 0",
    [serviceTypeId],
  );
  return rows[0] || null;
}
async function stages(client, templateId) {
  const { rows } = await client.query("SELECT * FROM milestone_template_stage WHERE milestone_template_id = $1 ORDER BY stage_seq", [templateId]);
  return rows;
}
async function deactivateOthers(client, serviceTypeId, keepId) {
  await client.query("UPDATE milestone_template SET is_active = false WHERE service_type_id = $1 AND milestone_template_id <> $2", [serviceTypeId, keepId]);
}
/** One change at a time to a service's stages; a file can still be opened meanwhile. */
async function lockService(client, serviceTypeId) {
  const { rows } = await client.query("SELECT 1 FROM service_type WHERE service_type_id = $1 FOR NO KEY UPDATE", [serviceTypeId]);
  return rows.length > 0;
}
/** The whole list, written again. Nothing points at a stage of a service: a file has its own. */
async function replaceStages(client, templateId, stageRows) {
  await client.query("DELETE FROM milestone_template_stage WHERE milestone_template_id = $1", [templateId]);
  for (const s of stageRows) await insertStage(client, { milestone_template_id: templateId, ...s });
}

function insertInstance(client, data) { return insertOne(client, "milestone_instance", data); }
const getInstance = (client, id) => getById(client, "milestone_instance", "milestone_instance_id", id);
async function updateInstance(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and writable allow-list in query-helpers.
  return updateOne(client, "milestone_instance", "milestone_instance_id", id, fields, "*", null);
}
async function listByDossier(client, dossierId) {
  // `label_fr` is an ALIAS, not a column: 0310 named it `label`, and the client
  // has always read `label_fr` — so every chain rendered stage CODES instead of
  // labels. Aliasing here fixes the read without a destructive rename of a
  // column that live dossiers depend on.
  const { rows } = await client.query(
    "SELECT *, label AS label_fr FROM milestone_instance WHERE dossier_id = $1 ORDER BY stage_seq",
    [dossierId],
  );
  return rows;
}
/**
 * Open and in-progress files of a service type with no milestone chain (D6,
 * ST-05): the files opened before the service had one. `dossier_visible`, so a
 * wizard draft is not offered a chain. Completed and cancelled files are history
 * and are left alone.
 */
async function filesWithoutChain(client, serviceTypeId) {
  const { rows } = await client.query(
    "SELECT d.dossier_id, d.ref FROM dossier_visible d " +
      "WHERE d.service_type_id = $1 AND d.status IN ('OPEN','IN_PROGRESS') " +
      "AND NOT EXISTS (SELECT 1 FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id) " +
      "ORDER BY d.created_at ASC",
    [serviceTypeId],
  );
  return rows;
}
async function existingInstances(client, dossierId) {
  const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM milestone_instance WHERE dossier_id = $1", [dossierId]);
  return rows[0].n;
}
/** Has anybody done anything on this file's chain yet? Its first milestone under
 *  way is not that: opening the file starts it (15758). */
async function chainHasMoved(client, dossierId) {
  const { rows } = await client.query(
    "SELECT EXISTS (SELECT 1 FROM milestone_instance mi WHERE mi.dossier_id = $1 AND (" +
      "  mi.status IN ('DONE', 'BLOCKED') OR mi.reopened_at IS NOT NULL OR (mi.status = 'IN_PROGRESS' AND mi.stage_seq > " +
      "  (SELECT MIN(f.stage_seq) FROM milestone_instance f WHERE f.dossier_id = mi.dossier_id)))) AS moved",
    [dossierId],
  );
  return rows[0].moved === true;
}
/**
 * The file a chain belongs to, held for this change. Whoever moves a milestone
 * takes the file before the milestone, as closing the file does, so the two
 * cannot wait for each other and a milestone cannot move on a file being closed.
 */
async function lockFile(client, dossierId) {
  const { rows } = await client.query("SELECT dossier_id, status FROM dossier_visible WHERE dossier_id = $1 FOR UPDATE", [dossierId]);
  return rows[0] || null;
}
/** One chain at a time on a file. Lighter than `lockFile`: a record that only names the file has nothing to wait for. */
const holdFile = (client, dossierId) => client.query("SELECT 1 FROM dossier_visible WHERE dossier_id = $1 FOR NO KEY UPDATE", [dossierId]);
/** Work has begun on an open file. Null when the file was not open. */
async function startFile(client, dossierId) {
  const { rows } = await client.query(
    "UPDATE dossier SET status = 'IN_PROGRESS', updated_at = now() WHERE dossier_id = $1 AND status = 'OPEN' RETURNING dossier_id, ref, status",
    [dossierId],
  );
  return rows[0] || null;
}
/**
 * The documents of a file that can prove a milestone, oldest first: checked by
 * us, or sent by the client and not refused. One in the Trash, archived or
 * refused proves nothing. `type_code` is the company's own document type.
 */
async function fileDocuments(client, dossierId) {
  const { rows } = await client.query(
    "SELECT v.doc_id, COALESCE(t.code, v.doc_type) AS type_code, t.name_en AS type_name_en, t.name_fr AS type_name_fr, " +
      "       COALESCE(NULLIF(v.title, ''), NULLIF(v.original_name, '')) AS name, v.status, v.created_at " +
      "  FROM document_vault v LEFT JOIN dictionary_ref t ON t.ref_id = v.doc_type_ref_id " +
      " WHERE v.dossier_id = $1 AND v.trashed_at IS NULL AND v.status IN ('VERIFIED', 'PENDING') " +
      " ORDER BY v.created_at, v.doc_id",
    [dossierId],
  );
  return rows;
}
/** What the company calls each document type a chain asks for, by code. */
async function documentTypes(client, codes) {
  if (!codes.length) return [];
  const { rows } = await client.query(
    "SELECT ref_id, code, name_en, name_fr FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND code = ANY($1::text[])",
    [codes],
  );
  return rows;
}
/** Remove a file's chain. Its history and its task links go with it by foreign
 *  key; a client's question is kept on the file and lets go of its step. */
async function dropChain(client, dossierId) {
  await client.query("UPDATE q_ticket SET milestone_instance_id = NULL WHERE dossier_id = $1 AND milestone_instance_id IS NOT NULL", [dossierId]);
  await client.query("DELETE FROM milestone_taken_off WHERE dossier_id = $1", [dossierId]);
  const { rowCount } = await client.query("DELETE FROM milestone_instance WHERE dossier_id = $1", [dossierId]);
  return rowCount;
}
/**
 * The stages each service opens its files with: the one list in use, in order,
 * with the names of its service. A list that was changed away from is not one of
 * them; the audit log has what it said.
 */
async function listTemplates(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset]; const wh = ["t.is_active"];
  if (q.service_type_id) { params.push(q.service_type_id); wh.push(`t.service_type_id = $${params.length}`); }
  const where = "WHERE " + wh.join(" AND ");
  // `service_type` carries no `code`/`name`: 0310 named them `key` and
  // `name_fr`/`name_en`, and nothing since has added the shorter pair. The
  // aliases stay — the client reads service_type_code/_name — only the source
  // columns are corrected.
  //
  // name_en FIRST, and the order is not cosmetic: 0310 declares name_fr NOT
  // NULL and name_en nullable, so COALESCE(name_fr, name_en) can never reach
  // its second argument — it is a French-only read wearing a fallback. English
  // first is the fallback actually doing something. Both names go with it, for
  // a screen that shows the reader's.
  const { rows } = await client.query(
    `SELECT t.*, st.key AS service_type_code,
            COALESCE(st.name_en, st.name_fr) AS service_type_name,
            st.name_en AS service_type_name_en, st.name_fr AS service_type_name_fr,
            (SELECT count(*)::int FROM milestone_template_stage s
              WHERE s.milestone_template_id = t.milestone_template_id) AS stage_count
       FROM milestone_template t
       LEFT JOIN service_type st ON st.service_type_id = t.service_type_id
       ${where}
      ORDER BY t.created_at DESC
      LIMIT $1 OFFSET $2`,
    params,
  );
  for (const tpl of rows) {
    tpl.stages = await stages(client, tpl.milestone_template_id);
  }
  return rows;
}

/* ── Scheduling inputs ──────────────────────────────────────────────────── */

/**
 * Everything the scheduler needs to resolve a dossier's horizon in one trip:
 * the file's own promise, the carrier's estimate, and the service type's
 * default duration — the three rungs of the target-date cascade.
 */
async function scheduleContext(client, dossierId) {
  const { rows } = await client.query(
    "SELECT d.dossier_id, d.entity_id, d.created_at, d.promised_delivery_date, d.eta, d.status, " +
      "       st.service_type_id, st.default_duration_days, st.duration_basis, st.is_open_ended " +
      "  FROM dossier_visible d LEFT JOIN service_type st ON st.service_type_id = d.service_type_id " +
      " WHERE d.dossier_id = $1",
    [dossierId],
  );
  return rows[0] || null;
}

/** What a file says of its empty containers: when the first one still out left the
 *  port, and the countries it is delivered in and worked from. */
const FREE_DAYS = "d.details_json->>'free_time_empty_days'";
async function returnFacts(client, dossierId) {
  const { rows } = await client.query(
    "SELECT (SELECT min(u.out_of_port_on)::text FROM dossier_container_unit u " +
      "         WHERE u.dossier_id = d.dossier_id AND u.returned_on IS NULL) AS left_on, " +
      "       COALESCE((SELECT g.country FROM dossier_itinerary_leg l JOIN geo_place g ON g.geo_place_id = l.destination_place_id " +
      "                  WHERE l.dossier_id = d.dossier_id ORDER BY l.seq DESC LIMIT 1), pod.country) AS delivery_country, " +
      "       e.country_code AS home_country, " +
      `       CASE WHEN ${FREE_DAYS} ~ '^[0-9]{1,3}$' THEN (${FREE_DAYS})::int END AS free_days ` +
      "  FROM dossier_visible d " +
      "  LEFT JOIN geo_place pod ON pod.geo_place_id = d.pod_place_id " +
      "  LEFT JOIN corporate_entity e ON e.entity_id = d.entity_id " +
      " WHERE d.dossier_id = $1",
    [dossierId],
  );
  return rows[0] || null;
}

/** The days agreed on this file. None is the key taken off, never a zero. */
async function setFreeDays(client, dossierId, days) {
  await client.query(
    "UPDATE dossier SET updated_at = now(), " +
      "       details_json = CASE WHEN $2::int IS NULL THEN COALESCE(details_json, '{}'::jsonb) - 'free_time_empty_days' " +
      "                           ELSE COALESCE(details_json, '{}'::jsonb) || jsonb_build_object('free_time_empty_days', $2::int) END " +
      " WHERE dossier_id = $1",
    [dossierId, days],
  );
}

/**
 * The calendar that governs a dossier: the entity's own if it has one, else the
 * tenant default. Returned as raw rows for milestone.calendar to compile —
 * building the spec is pure and belongs there, not in SQL.
 */
async function workingCalendar(client, entityId = null) {
  const { rows } = await client.query(
    "SELECT * FROM working_calendar " +
      " WHERE is_active AND (entity_id = $1 OR entity_id IS NULL) " +
      " ORDER BY (entity_id IS NOT NULL) DESC, is_default DESC LIMIT 1",
    [entityId],
  );
  const calendar = rows[0];
  if (!calendar) return null;
  const [days, holidays] = await Promise.all([
    client.query("SELECT weekday, opens_at, closes_at FROM working_calendar_day WHERE working_calendar_id = $1", [calendar.working_calendar_id]),
    client.query("SELECT holiday_date, is_recurring FROM working_calendar_holiday WHERE working_calendar_id = $1", [calendar.working_calendar_id]),
  ]);
  return { timezone: calendar.timezone, days: days.rows, holidays: holidays.rows };
}

async function assumptions(client, serviceTypeId, { clientVisibleOnly = false } = {}) {
  const { rows } = await client.query(
    "SELECT * FROM service_type_assumption WHERE service_type_id = $1" +
      (clientVisibleOnly ? " AND is_client_visible" : "") + " ORDER BY seq, code",
    [serviceTypeId],
  );
  return rows;
}

/**
 * The stages of the SHIPPED system default for a service type (9091's v1).
 *
 * Two jobs, both in the editor: show a tenant what they have changed away from,
 * and give "restore the default" something to restore FROM. The seeded v1
 * template is never deleted when a tenant publishes their own version — it is
 * just deactivated — so the shipped chain remains available indefinitely
 * without storing a second copy of it anywhere.
 */
async function systemDefaultStages(client, serviceTypeId) {
  const { rows } = await client.query(
    "SELECT s.* FROM milestone_template_stage s " +
      "  JOIN milestone_template t ON t.milestone_template_id = s.milestone_template_id " +
      " WHERE t.service_type_id = $1 AND t.is_system AND s.is_system " +
      " ORDER BY t.version ASC, s.stage_seq ASC",
    [serviceTypeId],
  );
  return rows;
}

/**
 * Replace a service type's assumptions register.
 *
 * Wholesale, like the working calendar and for the same reason: it is a short
 * ordered list edited as one thing, and diffing rows would buy nothing. The
 * caller wraps this in its own transaction so a half-written register can never
 * be what a client reads.
 */
async function replaceAssumptions(client, serviceTypeId, rows) {
  await client.query("DELETE FROM service_type_assumption WHERE service_type_id = $1", [serviceTypeId]);
  for (let i = 0; i < rows.length; i += 1) {
    const a = rows[i];
    await client.query(
      "INSERT INTO service_type_assumption (service_type_id, seq, code, text_fr, text_en, is_client_visible, is_system) " +
        " VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (service_type_id, code) DO NOTHING",
      [serviceTypeId, i + 1, a.code, a.text_fr, a.text_en || null, a.is_client_visible !== false, !!a.is_system],
    );
  }
  return assumptions(client, serviceTypeId);
}

/**
 * Delay attribution, aggregated — "who is costing us time".
 *
 * Reads COMPLETED milestones rather than the rebaseline log: the log records
 * every date movement, but a stage that slipped and was then re-forecast three
 * times would count three times. The completed instance carries the single
 * settled number (`variance_hours`) and the tier it was charged to, which is the
 * honest denominator.
 *
 * Force-majeure is separated, never netted away. "The carrier cost us four days"
 * and "four days were lost to a port strike we published as a risk" are
 * different sentences, and collapsing them into one average is how a scorecard
 * stops being trusted by the people it scores.
 */
async function attributionSummary(client, { from = null, to = null, serviceTypeId = null } = {}) {
  const params = [];
  const where = ["mi.status = 'DONE'", "mi.attributed_to IS NOT NULL", "mi.variance_hours > 0"];
  if (from) { params.push(from); where.push("mi.completed_at >= $" + params.length); }
  if (to) { params.push(to); where.push("mi.completed_at < ($" + params.length + "::date + 1)"); }
  if (serviceTypeId) { params.push(serviceTypeId); where.push("d.service_type_id = $" + params.length); }

  const { rows } = await client.query(
    // LEFT JOIN, not JOIN: a slip charged to an owner a tenant has since
    // DELETED still happened, and dropping the row would quietly shrink the
    // totals. The name falls back to the stored code, and `is_internal` to
    // false — "we cannot say this was ours" is the safe reading.
    "SELECT mi.attributed_to AS owner_tier, " +
      "       COALESCE(mo.name, mi.attributed_to) AS owner_name, " +
      "       mo.name_fr AS owner_name_fr, " +
      "       COALESCE(mo.is_internal, false) AS is_internal, " +
      "       COUNT(*)::int AS slips, " +
      "       ROUND(SUM(mi.variance_hours)::numeric, 0)::int AS total_hours, " +
      "       ROUND(AVG(mi.variance_hours)::numeric, 1)::float AS avg_hours, " +
      "       COUNT(*) FILTER (WHERE mi.cause_reason_code IS NOT NULL)::int AS excused, " +
      "       COALESCE(ROUND(SUM(mi.variance_hours) FILTER (WHERE mi.cause_reason_code IS NOT NULL)::numeric, 0), 0)::int AS excused_hours " +
      "  FROM milestone_instance mi JOIN dossier_visible d USING (dossier_id) " +
      "  LEFT JOIN milestone_owner mo ON mo.code = mi.attributed_to " +
      " WHERE " + where.join(" AND ") +
      " GROUP BY mi.attributed_to, mo.name, mo.name_fr, mo.is_internal ORDER BY total_hours DESC",
    params,
  );
  return rows;
}

/** The same slips broken down by stage, so a tier's number is explainable. */
async function attributionByStage(client, { from = null, to = null, serviceTypeId = null, limit = 20 } = {}) {
  const params = [];
  const where = ["mi.status = 'DONE'", "mi.attributed_to IS NOT NULL", "mi.variance_hours > 0"];
  if (from) { params.push(from); where.push("mi.completed_at >= $" + params.length); }
  if (to) { params.push(to); where.push("mi.completed_at < ($" + params.length + "::date + 1)"); }
  if (serviceTypeId) { params.push(serviceTypeId); where.push("d.service_type_id = $" + params.length); }
  params.push(limit);

  // `label_en` is an AGGREGATE, not a GROUP BY column: a stage whose English
  // name is blank on some files and filled on others (15020 backfilled the
  // blanks, but an ad-hoc stage added without one stays blank) would otherwise
  // split into two lines for the same stage. The screen reads the reader's
  // language (lib/stage-name.ts); the French `label` is still the grouping key.
  const { rows } = await client.query(
    "SELECT mi.code, mi.label, MAX(mi.label_en) AS label_en, mi.attributed_to AS owner_tier, " +
      "       COALESCE(mo.name, mi.attributed_to) AS owner_name, mo.name_fr AS owner_name_fr, " +
      "       st.name_fr AS service_fr, st.name_en AS service_en, " +
      "       COUNT(*)::int AS slips, ROUND(AVG(mi.variance_hours)::numeric, 1)::float AS avg_hours, " +
      "       ROUND(SUM(mi.variance_hours)::numeric, 0)::int AS total_hours " +
      "  FROM milestone_instance mi JOIN dossier_visible d USING (dossier_id) " +
      "  LEFT JOIN service_type st ON st.service_type_id = d.service_type_id " +
      "  LEFT JOIN milestone_owner mo ON mo.code = mi.attributed_to " +
      " WHERE " + where.join(" AND ") +
      " GROUP BY mi.code, mi.label, mi.attributed_to, mo.name, mo.name_fr, st.name_fr, st.name_en " +
      " ORDER BY total_hours DESC LIMIT $" + params.length,
    params,
  );
  return rows;
}

/**
 * The files whose promise or stages have something to say since `from`: one stage
 * completed, or a promised day gone by. Newest first.
 */
async function resultFiles(client, { from = null, limit }) {
  const { rows } = await client.query(
    "SELECT d.dossier_id, d.ref, d.status, d.entity_id, d.service_type_id, d.created_at, d.promised_delivery_date, " +
      "       COALESCE(c.name, c.legal_name) AS client_name, st.name_fr AS service_fr, st.name_en AS service_en, " +
      "       (SELECT COALESCE(m.old_date, m.new_date) FROM milestone_commitment_change m " +
      "         WHERE m.dossier_id = d.dossier_id ORDER BY m.occurred_at LIMIT 1) AS first_promised, " +
      "       (SELECT count(*)::int FROM milestone_commitment_change m " +
      "         WHERE m.dossier_id = d.dossier_id AND m.old_date IS NOT NULL AND m.old_date <> m.new_date) AS moves " +
      "  FROM dossier_visible d " +
      "  LEFT JOIN client_master c ON c.client_id = d.client_id " +
      "  LEFT JOIN service_type st ON st.service_type_id = d.service_type_id " +
      " WHERE d.status <> 'CANCELLED' " +
      "   AND (EXISTS (SELECT 1 FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id " +
      "                 AND mi.status = 'DONE' AND ($1::date IS NULL OR mi.completed_at >= $1::date)) " +
      "        OR (d.status <> 'COMPLETED' AND d.promised_delivery_date < (SELECT company_today()))) " +
      " ORDER BY d.created_at DESC LIMIT $2",
    [from, limit],
  );
  return rows;
}

/** The stages of those files, in order. */
async function resultStages(client, dossierIds) {
  const { rows } = await client.query(
    "SELECT dossier_id, stage_seq, code, label, label_en, weight, chain_segment, cadence, is_target_lock, status, completed_at, baseline_due " +
      "  FROM milestone_instance WHERE dossier_id = ANY($1::uuid[]) ORDER BY dossier_id, stage_seq",
    [dossierIds],
  );
  return rows;
}

function logRebaseline(client, data) { return insertOne(client, "milestone_rebaseline_log", data); }

/**
 * Open milestones across every dossier, for the SLA scan. Ordered by dossier so
 * the scanner can process one chain at a time without re-querying, and bounded
 * so one enormous tenant cannot make the job unbounded.
 */
async function openInstances(client, { limit = 5000 } = {}) {
  const { rows } = await client.query(
    "SELECT mi.*, d.entity_id, d.promised_delivery_date, d.eta, d.created_at AS dossier_created_at " +
      "  FROM milestone_instance mi JOIN dossier_visible d USING (dossier_id) " +
      " WHERE mi.status NOT IN ('DONE') AND d.status NOT IN ('COMPLETED','CANCELLED') " +
      " ORDER BY mi.dossier_id, mi.stage_seq LIMIT $1",
    [limit],
  );
  return rows;
}

/* ── Taking a stage off one file, and putting it back (15920) ───────────── */

/** What points at a stage and lets go of it, to be given back with it. */
const STAGE_LINKS = [
  ["q_ticket", "q_ticket_id"],
  ["dossier_itinerary_leg", "itinerary_leg_id"],
  ["milestone_rebaseline_log", "milestone_rebaseline_log_id"],
];

/** Moves a stage's row out of the chain, whole, with what pointed at it. */
async function takeStageOff(client, instanceId, { reason, by, byName }) {
  const links = {};
  for (const [table, key] of STAGE_LINKS) {
    const { rows } = await client.query(
      `UPDATE ${table} SET milestone_instance_id = NULL WHERE milestone_instance_id = $1 RETURNING ${key} AS id`, [instanceId],
    );
    if (rows.length) links[table] = rows.map((r) => r.id);
  }
  const tasks = await client.query("DELETE FROM task_milestone WHERE milestone_instance_id = $1 RETURNING task_id", [instanceId]);
  if (tasks.rows.length) links.task = tasks.rows.map((r) => r.task_id);
  const { rows } = await client.query(
    "INSERT INTO milestone_taken_off (milestone_instance_id, dossier_id, code, label, label_en, stage, links, reason, taken_off_by, taken_off_by_name) " +
      "SELECT mi.milestone_instance_id, mi.dossier_id, mi.code, mi.label, mi.label_en, to_jsonb(mi), $2::jsonb, $3, $4, $5 " +
      "  FROM milestone_instance mi WHERE mi.milestone_instance_id = $1 RETURNING *",
    [instanceId, JSON.stringify(links), reason, by, byName],
  );
  await client.query("DELETE FROM milestone_instance WHERE milestone_instance_id = $1", [instanceId]);
  return rows[0];
}

/** The stages off a file, the last one first. */
async function takenOff(client, dossierId) {
  const { rows } = await client.query(
    "SELECT milestone_instance_id, dossier_id, code, label AS label_fr, label_en, reason, taken_off_at, taken_off_by_name " +
      "  FROM milestone_taken_off WHERE dossier_id = $1 ORDER BY taken_off_at DESC, milestone_instance_id",
    [dossierId],
  );
  return asRead(client, rows, ["taken_off_by_name", "reason"]);
}
const getTakenOff = (client, id) => getById(client, "milestone_taken_off", "milestone_instance_id", id);

/** Moves it back as it was, `changes` apart. A task or a leg gone meanwhile stays gone,
 *  and one given to another stage stays with it. */
async function putStageBack(client, off, changes) {
  const row = await insertOne(client, "milestone_instance", { ...off.stage, ...changes });
  const links = off.links || {};
  for (const [table, key] of STAGE_LINKS) {
    if (links[table]) {
      await client.query(
        `UPDATE ${table} SET milestone_instance_id = $1 WHERE ${key} = ANY($2::uuid[]) AND milestone_instance_id IS NULL`,
        [off.milestone_instance_id, links[table]],
      );
    }
  }
  if (links.task) {
    await client.query(
      "INSERT INTO task_milestone (task_id, milestone_instance_id) SELECT task_id, $1 FROM task WHERE task_id = ANY($2::uuid[]) AND dossier_id = $3 ON CONFLICT DO NOTHING",
      [off.milestone_instance_id, links.task, off.dossier_id],
    );
  }
  await client.query("DELETE FROM milestone_taken_off WHERE milestone_instance_id = $1", [off.milestone_instance_id]);
  return row;
}

/**
 * Carry a corrected stage NAME onto the files already open.
 *
 * Matched on (service type, stage code), because a file has its own copy of the
 * stage and keeps no pointer back. Only where the stage still has the name it was
 * given: one somebody renamed on the file itself keeps theirs, and so does a DONE
 * one, whose name when it was signed off is part of the record.
 *
 * `label` is milestone_instance's column for the French name. Reads
 * `dossier_visible`, not `dossier` (0671): a draft is on nobody's screen.
 */
async function renameOpenInstances(client, { serviceTypeId, code, was, now }) {
  const { rowCount } = await client.query(
    `UPDATE milestone_instance mi SET label = $3, label_en = $4
       FROM dossier_visible d
      WHERE d.dossier_id = mi.dossier_id
        AND d.service_type_id = $1
        AND mi.code = $2
        AND mi.status <> 'DONE'
        AND mi.label = $5
        AND (mi.label_en IS NULL OR mi.label_en = $6)`,
    [serviceTypeId, code, now.label_fr, now.label_en || null, was.label_fr, was.label_en],
  );
  return rowCount;
}

/**
 * The same for "must be done before the goods leave" (16701): a service that asks
 * for one step more, or one less, asks it of the files already open. A delivery
 * note is held by its file's stages, and nobody could change those one by one.
 */
async function markOpenInstances(client, { serviceTypeId, code, before }) {
  await client.query(
    `UPDATE milestone_instance mi SET is_before_goods_leave = $3
       FROM dossier_visible d
      WHERE d.dossier_id = mi.dossier_id
        AND d.service_type_id = $1
        AND d.status NOT IN ('COMPLETED', 'CANCELLED')
        AND mi.code = $2
        AND mi.is_before_goods_leave <> $3`,
    [serviceTypeId, code, before],
  );
}

/** What a file has still to do before its goods leave, in order. A stage taken off it is not on it. */
async function leftBeforeGoodsLeave(client, dossierId) {
  const { rows } = await client.query(
    "SELECT code, label AS label_fr, label_en FROM milestone_instance " +
      " WHERE dossier_id = $1 AND is_before_goods_leave AND status <> 'DONE' ORDER BY stage_seq",
    [dossierId],
  );
  return rows;
}

/* ── The committed delivery date ────────────────────────────────────────── */

/**
 * What the Change Date box needs to know about a file besides its chain: the
 * reference, the client, the client's language, and the file's own promise.
 *
 * `dossier_visible`, not `dossier`: a DRAFT is wizard state with no chain on any
 * screen. `COALESCE(name, legal_name)` because 0511 made both nullable-ish and a
 * client with only a legal name must still be named in the email.
 */
async function commitmentContext(client, dossierId) {
  const { rows } = await client.query(
    "SELECT d.dossier_id, d.ref, d.client_id, d.status, d.created_at, d.promised_delivery_date, " +
      "       COALESCE(c.name, c.legal_name) AS client_name, c.preferred_language AS client_language " +
      "  FROM dossier_visible d LEFT JOIN client_master c ON c.client_id = d.client_id " +
      " WHERE d.dossier_id = $1",
    [dossierId],
  );
  return rows[0] || null;
}

/**
 * The client's people who can be written to. Only ACTIVE contacts with an
 * address: a contact without an email is somebody the screen could offer and the
 * mail could not reach.
 */
async function clientContacts(client, clientId) {
  if (!clientId) return [];
  const { rows } = await client.query(
    "SELECT contact_id, name, email::text AS email, is_primary, language " +
      "  FROM client_contact " +
      " WHERE client_id = $1 AND is_active AND email IS NOT NULL AND email::text <> '' " +
      " ORDER BY is_primary DESC, name",
    [clientId],
  );
  return rows;
}

const insertCommitmentChange = (client, data) => insertOne(client, "milestone_commitment_change", data);

/** Newest first. Bounded: the screen shows a handful and a file rarely has more. */
async function commitmentHistory(client, dossierId, limit = 50) {
  const { rows } = await client.query(
    "SELECT milestone_commitment_change_id, occurred_at, old_date, new_date, reason, source, changed_by_name " +
      "  FROM milestone_commitment_change WHERE dossier_id = $1 " +
      " ORDER BY occurred_at DESC LIMIT $2",
    [dossierId, limit],
  );
  return asRead(client, rows, ["changed_by_name", "reason"]);
}

/**
 * Write the file's own promise.
 *
 * Direct SQL on `dossier` rather than through operations_file.repo, on purpose:
 * operations_file.service already imports milestone.service, so the milestone
 * module importing operations_file back would be a require cycle. One column and
 * a timestamp is a small price for keeping the dependency one-way.
 */
async function setPromisedDate(client, dossierId, date) {
  await client.query(
    "UPDATE dossier SET promised_delivery_date = $2, updated_at = now() WHERE dossier_id = $1",
    [dossierId, date],
  );
}

/* ── Who was told a milestone is late (15764) ───────────────────────────── */

/**
 * The company's own roles, with how many people hold each, for the Also Tell
 * list. Not the rights given to one person by name (`personal_user_id`): that is
 * nobody's department. Identity data, read in the live schema in TEST too.
 */
async function rolesWithPeople(client) {
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT r.code::text AS code, r.name, COUNT(u.user_id)::int AS people
       FROM ${id}role r
       LEFT JOIN ${id}user_role ur ON ur.role_id = r.role_id
       LEFT JOIN ${id}person_seen u ON u.user_id = ur.user_id AND u.status = 'ACTIVE'
      WHERE r.personal_user_id IS NULL
      GROUP BY r.role_id, r.code, r.name
      ORDER BY r.name, r.code`,
  );
  return rows;
}

/**
 * The open milestones that are late, or whose file will miss its promise, each
 * with what was last said of it and who follows the file. Soonest due first.
 */
async function lateStages(client) {
  const { rows } = await client.query(
    "SELECT mi.milestone_instance_id, mi.dossier_id, mi.stage_seq, mi.code, mi.label, mi.label_en, mi.health, mi.told_health, " +
      "       mi.planned_due::text AS planned_due, mi.forecast_due::text AS forecast_due, mi.owner_tier, mi.is_target_lock, " +
      "       d.ref, COALESCE(c.name, c.legal_name) AS client_name, d.owner_ops_id, u.status = 'ACTIVE' AS in_charge_active, " +
      "       COALESCE(NULLIF(e.full_name, ''), NULLIF(u.full_name, ''), u.email::text) AS in_charge_name " +
      "  FROM milestone_instance mi " +
      "  JOIN dossier_visible d ON d.dossier_id = mi.dossier_id AND d.status NOT IN ('COMPLETED', 'CANCELLED') " +
      "  LEFT JOIN client_master c ON c.client_id = d.client_id " +
      "  LEFT JOIN person_seen u ON u.user_id = d.owner_ops_id " +
      "  LEFT JOIN staff_seen e ON e.employee_id = u.employee_id " +
      " WHERE mi.status <> 'DONE' AND mi.health IN ('DELAYED', 'BREACH_FORECAST') " +
      " ORDER BY mi.planned_due NULLS LAST, d.ref, mi.stage_seq",
  );
  return rows;
}
/** The promised dates the policy moved by itself since anybody was told, oldest first. */
async function untoldReleases(client) {
  const { rows } = await client.query(
    "SELECT l.milestone_rebaseline_log_id, l.dossier_id, l.old_planned_due::text AS old_due, l.new_planned_due::text AS new_due, " +
      "       d.ref, COALESCE(c.name, c.legal_name) AS client_name, d.owner_ops_id, u.status = 'ACTIVE' AS in_charge_active, " +
      "       COALESCE(NULLIF(e.full_name, ''), NULLIF(u.full_name, ''), u.email::text) AS in_charge_name " +
      "  FROM milestone_rebaseline_log l " +
      "  JOIN dossier_visible d ON d.dossier_id = l.dossier_id AND d.status NOT IN ('COMPLETED', 'CANCELLED') " +
      "  LEFT JOIN client_master c ON c.client_id = d.client_id " +
      "  LEFT JOIN person_seen u ON u.user_id = d.owner_ops_id " +
      "  LEFT JOIN staff_seen e ON e.employee_id = u.employee_id " +
      " WHERE l.outcome = 'LOCK_RELEASED' AND l.told_at IS NULL " +
      " ORDER BY l.occurred_at, l.milestone_rebaseline_log_id",
  );
  return rows;
}
/**
 * The empty containers whose last free day is one of these many days away, and that
 * nobody was reminded of today. The day is `planned_due`, which the scan has just
 * worked out: with days typed and the container out of the port, it is that day.
 */
async function returnsDue(client, { today, before }) {
  const { rows } = await client.query(
    "SELECT mi.milestone_instance_id, mi.dossier_id, mi.planned_due::text AS last_day, " +
      "       d.ref, COALESCE(c.name, c.legal_name) AS client_name, CASE WHEN u.status = 'ACTIVE' THEN d.owner_ops_id END AS in_charge " +
      "  FROM milestone_instance mi " +
      "  JOIN dossier_visible d ON d.dossier_id = mi.dossier_id AND d.status NOT IN ('COMPLETED', 'CANCELLED') " +
      "  LEFT JOIN client_master c ON c.client_id = d.client_id " +
      "  LEFT JOIN person_seen u ON u.user_id = d.owner_ops_id " +
      "  LEFT JOIN LATERAL (SELECT count(*) AS boxes, count(*) FILTER (WHERE x.returned_on IS NULL) AS still_out, " +
      "                            bool_or(x.returned_on IS NULL AND x.out_of_port_on IS NOT NULL) AS dated " +
      "                       FROM dossier_container_unit x WHERE x.dossier_id = mi.dossier_id) box ON true " +
      ` WHERE mi.status <> 'DONE' AND ${FREE_DAYS} ~ '^[0-9]{1,3}$' AND mi.code ~ $3 AND NOT mi.is_target_lock ` +
      "   AND mi.planned_due - $1::date = ANY($2::int[]) AND mi.reminded_on IS DISTINCT FROM $1::date " +
      "   AND (box.boxes = 0 OR box.still_out > 0) " +
      "   AND (mi.free_from IS NOT NULL OR box.dated " +
      "        OR EXISTS (SELECT 1 FROM milestone_instance e WHERE e.dossier_id = mi.dossier_id AND e.code ~ $4 AND e.status = 'DONE' AND e.completed_at IS NOT NULL)) " +
      " ORDER BY mi.planned_due, d.ref",
    [today, before, returns.RETURN.source, returns.EXIT.source],
  );
  return rows;
}
async function markReminded(client, { stages: ids, today }) {
  if (ids.length) await client.query("UPDATE milestone_instance SET reminded_on = $2 WHERE milestone_instance_id = ANY($1::uuid[])", [ids, today]);
}
/** Finished, or not late any more: late again one day, it is news again. */
async function forgetTold(client) {
  await client.query(
    "UPDATE milestone_instance SET told_health = NULL " +
      " WHERE told_health IS NOT NULL AND (status = 'DONE' OR health NOT IN ('DELAYED', 'BREACH_FORECAST'))",
  );
}
async function markTold(client, { stages = [], releases = [] }) {
  if (stages.length) await client.query("UPDATE milestone_instance SET told_health = health WHERE milestone_instance_id = ANY($1::uuid[])", [stages]);
  if (releases.length) await client.query("UPDATE milestone_rebaseline_log SET told_at = now() WHERE milestone_rebaseline_log_id = ANY($1::uuid[])", [releases]);
}

module.exports = {
  rolesWithPeople, returnsDue, markReminded, lateStages, untoldReleases, forgetTold, markTold,
  commitmentContext, clientContacts, insertCommitmentChange, commitmentHistory, setPromisedDate,
  insertTemplate, updateTemplate, nextVersion, activeTemplate, stages, usualDuration, deactivateOthers, lockService, replaceStages,
  renameOpenInstances, markOpenInstances, leftBeforeGoodsLeave,
  insertInstance, getInstance, updateInstance, listByDossier, existingInstances, chainHasMoved, dropChain, filesWithoutChain, listTemplates,
  lockFile, holdFile, startFile, fileDocuments, documentTypes,
  scheduleContext, returnFacts, setFreeDays, workingCalendar, assumptions, replaceAssumptions, logRebaseline, openInstances, takeStageOff, takenOff, getTakenOff, putStageBack,
  attributionSummary, attributionByStage, resultFiles, resultStages,
  systemDefaultStages,
};
