"use strict";

const { insertOne, updateOne, getById, page, listed, sameList, TOTAL_COL } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");
const { countByStatus } = require("../../../shared/records/status-counts");

const ELIGIBLE_STATUSES = ["COMPLETED", "FINANCIALLY_PENDING", "CLOSED"];
const insert = (client, data) => insertOne(client, "success_story", data);
const get = (client, id) => getById(client, "success_story", "success_story_id", id);
const update = (client, id, fields) => updateOne(client, "success_story", "success_story_id", id, fields, "*", null);

async function replaceDossiers(client, id, ids) {
  await client.query("DELETE FROM success_story_dossier WHERE success_story_id = $1", [id]);
  for (const dossierId of ids) {
    // eslint-disable-next-line no-await-in-loop
    await client.query(
      "INSERT INTO success_story_dossier(success_story_id, dossier_id) VALUES($1, $2) ON CONFLICT DO NOTHING",
      [id, dossierId],
    );
  }
}

async function dossiers(client, id) {
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.client_id, d.status, d.pol, d.pod,
            d.created_at, d.updated_at, st.key AS service_category,
            COALESCE(cm.name, cm.legal_name) AS client_name
       FROM success_story_dossier x
       JOIN dossier_visible d USING(dossier_id)
       LEFT JOIN service_type st USING(service_type_id)
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
      WHERE x.success_story_id = $1
      ORDER BY d.updated_at DESC`,
    [id],
  );
  return rows;
}

/** Direct, unpaginated eligibility lookup used as the authoritative save gate. */
async function eligibleByIds(client, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.client_id, d.status, d.pol, d.pod,
            d.created_at, d.updated_at, st.key AS service_category,
            COALESCE(cm.name, cm.legal_name) AS client_name
       FROM dossier_visible d
       LEFT JOIN service_type st USING(service_type_id)
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
      WHERE d.dossier_id = ANY($1::uuid[])
        AND d.status = ANY($2::text[])`,
    [ids, ELIGIBLE_STATUSES],
  );
  return rows;
}

/** Searchable, page-aware picker. Financial columns are deliberately absent. */
async function eligible(client, query = {}) {
  const { limit, offset } = page(query);
  const q = String(query.q || "").trim();
  const params = [ELIGIBLE_STATUSES];
  let search = "";
  if (q) {
    params.push(`%${q}%`);
    search = ` AND (d.ref ILIKE $2 OR COALESCE(cm.name, cm.legal_name, '') ILIKE $2
                    OR COALESCE(d.pol, '') ILIKE $2 OR COALESCE(d.pod, '') ILIKE $2
                    OR COALESCE(st.key, '') ILIKE $2)`;
  }
  const count = await client.query(
    `SELECT count(*)::int AS total
       FROM dossier_visible d
       LEFT JOIN service_type st USING(service_type_id)
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
      WHERE d.status = ANY($1::text[])${search}`,
    params,
  );
  const pageParams = [...params, limit, offset];
  const li = pageParams.length - 1;
  const oi = pageParams.length;
  const { rows } = await client.query(
    `SELECT d.dossier_id, d.ref, d.client_id, d.status, d.pol, d.pod,
            d.created_at, d.updated_at, st.key AS service_category,
            COALESCE(cm.name, cm.legal_name) AS client_name
       FROM dossier_visible d
       LEFT JOIN service_type st USING(service_type_id)
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
      WHERE d.status = ANY($1::text[])${search}
      ORDER BY d.updated_at DESC, d.dossier_id
      LIMIT $${li} OFFSET $${oi}`,
    pageParams,
  );
  return { rows, total: count.rows[0]?.total || 0, limit, offset };
}

/** `date` is what a card says: the day it was published, or the day it was started. */
const ORDER = sortable("success_story", "s", { date: "CASE WHEN s.is_published THEN s.published_at ELSE s.created_at END" });

/** What a card says a story is, which is what the totals above the cards filter by. */
const STATUS_IS = {
  DRAFT: "s.is_published = false AND s.signed_off_by IS NULL",
  SIGNED_OFF: "s.is_published = false AND s.signed_off_by IS NOT NULL",
  PUBLISHED: "s.is_published = true",
};
const STATUS = `CASE ${Object.entries(STATUS_IS).map(([status, is]) => `WHEN ${is} THEN '${status}'`).join(" ")} END`;
const FROM = "success_story s LEFT JOIN client_master c ON c.client_id = s.client_id";

async function list(client, query = {}) {
  const at = page(query);
  const where = [];
  const params = [];
  if (query.published_only === "true" || query.published_only === true) where.push(STATUS_IS.PUBLISHED);
  if (query.q) {
    params.push(`%${String(query.q).trim()}%`);
    where.push(`(${["s.title", "s.headline", "s.service_category", "c.name", "c.legal_name"].map((col) => `${col} ILIKE $${params.length}`).join(" OR ")})`);
  }
  // Each status under the same search, whichever one is shown.
  const figures = await countByStatus(client, { column: STATUS, from: FROM, where: [...where], params: [...params], statuses: Object.keys(STATUS_IS) });
  if (Object.hasOwn(STATUS_IS, query.status)) where.push(STATUS_IS[query.status]);
  params.push(at.limit, at.offset);
  const { rows } = await client.query(
    `SELECT s.*, ${ORDER.changed}, ${TOTAL_COL} FROM ${FROM} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY ${ORDER.by(query, "COALESCE(s.published_at, s.created_at) DESC")}, s.success_story_id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const found = listed(rows, at);
  return sameList(found, found, figures);
}

/**
 * Published stories, newest first, for a quotation's Case Stories. The client
 * is named only with its consent (public_reference_consent = NAMED). Moved
 * here from the Company Profile when that module was retired (ENG-02).
 */
async function publishedStories(client, ids = null) {
  const params = [];
  let filter = "";
  if (ids) {
    params.push(ids);
    filter = " AND s.success_story_id = ANY($1::uuid[])";
  }
  const { rows } = await client.query(
    `SELECT s.success_story_id, s.slug, s.title, s.headline, s.executive_summary, s.kpis,
            s.service_category, s.published_at,
            CASE WHEN cm.public_reference_consent = 'NAMED'
                 THEN COALESCE(cm.legal_name, cm.name) END AS client_name
       FROM success_story s
       LEFT JOIN client_master cm ON cm.client_id = s.client_id
      WHERE s.is_published = true${filter}
      ORDER BY s.published_at DESC NULLS LAST, s.title`,
    params,
  );
  return rows;
}

module.exports = {
  ELIGIBLE_STATUSES,
  publishedStories,
  insert,
  get,
  update,
  list,
  replaceDossiers,
  dossiers,
  eligible,
  eligibleByIds,
};
