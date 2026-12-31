/**
 * Service type repository (table `service_type`, migration 0310).
 *
 * The list override adds one thing beyond the columns: how many milestone
 * template versions exist and whether an ACTIVE one does. A service type without
 * an active template silently produces dossiers with no milestone chain, and
 * that should be visible in the list rather than discovered later on an empty
 * 360° tab.
 *
 * The rest is the 360° aggregator's building blocks — one query per collection
 * so the aggregator can compose them and the tests can pin each in isolation.
 * They return `[]` / `0` for a brand-new service type; the aggregator does not
 * paper over an error with an empty result.
 */
"use strict";
const { standardRateJoin, STANDARD_RATE_COLUMNS } = require("../../master/expense_rate/standard-rate.sql");
const { syncServiceKey } = require("../../master/financial_dictionary/financial_dictionary.repo");
const { makeRepo } = require("../../../shared/crud/resource");
// Actual spend is NET of reconciliation reversals — see shared/finance/cost-entry-sql.
const { netAmountSql } = require("../../../shared/finance/cost-entry-sql");
const { COSTING_LINE, currencyJoin } = require("../../../shared/finance/line-money.sql");
const { POSTED_SQL, netBilledSql } = require("../../../shared/finance/invoice-owed.sql");
const { sortable } = require("../../../shared/records/changed-at");

const base = makeRepo({
  table: "service_type",
  pk: "service_type_id",
  activeColumn: "is_active",
  searchColumn: "name_fr",
  orderBy: "name_fr ASC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at", "name_fr", "is_active"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

/** The name the list SHOWS (English, else French): ordering by name_fr put
 *  "Fret aérien" before "Customs" under English names (ST-18). */
const SHOWN_NAME = "lower(COALESCE(NULLIF(st.name_en, ''), st.name_fr))";
const ORDER = sortable("service_type", "st", { name: SHOWN_NAME });

async function list(client, q = {}) {
  const params = [];
  const wh = [];
  // `includeInactive` exists because the admin screen has to be able to see and
  // reactivate what it archived — the base repo filters is_active unconditionally.
  if (!q.includeInactive) wh.push("st.is_active = true");
  if (q.q) {
    params.push(`%${q.q}%`);
    wh.push(`(st.name_fr ILIKE $${params.length} OR st.name_en ILIKE $${params.length} OR st.key ILIKE $${params.length})`);
  }
  const { rows } = await client.query(
    "SELECT st.*, " + ORDER.changed + ", " +
      "(SELECT COUNT(*)::int FROM milestone_template mt WHERE mt.service_type_id = st.service_type_id) AS template_versions, " +
      "(SELECT COUNT(*)::int FROM milestone_template mt WHERE mt.service_type_id = st.service_type_id AND mt.is_active) > 0 AS has_active_template " +
      "FROM service_type st" +
      (wh.length ? " WHERE " + wh.join(" AND ") : "") +
      ` ORDER BY ${ORDER.by(q, `st.is_active DESC, ${SHOWN_NAME} ASC`)}`,
    params,
  );
  return rows;
}

/**
 * Every milestone_template version for a service type, each with its stages
 * inlined as a JSON array — one round trip rather than one per version.
 * Stages are ordered by `stage_seq` (numeric so a stage can be inserted between
 * two without a renumber — 0310_operations.sql:59).
 */
async function templatesWithStages(client, serviceTypeId) {
  const { rows } = await client.query(
    "SELECT mt.milestone_template_id, mt.version, mt.is_active, mt.created_at, " +
      "COALESCE((SELECT jsonb_agg(jsonb_build_object(" +
      "  'stage_id', s.stage_id, 'stage_seq', s.stage_seq, 'code', s.code, " +
      "  'label_fr', s.label_fr, 'label_en', s.label_en, " +
      "  'default_offset_days', s.default_offset_days, " +
      // The scheduling half (0650). Without these the template editor could
      // only show a stage's name and offset — i.e. it could not edit the
      // weights, floors or ownership the engine actually schedules on.
      "  'weight', s.weight, " +
      "  'owner_tier', s.owner_tier, 'is_anchor', s.is_anchor, " +
      "  'is_target_lock', s.is_target_lock, 'is_client_visible', s.is_client_visible, " +
      "  'is_optional', s.is_optional, 'chain_segment', s.chain_segment, " +
      "  'cadence', s.cadence, 'required_evidence_doc_type', s.required_evidence_doc_type, " +
      "  'auto_advance_on_event', s.auto_advance_on_event, " +
      "  'is_system', s.is_system, 'system_code', s.system_code" +
      ") ORDER BY s.stage_seq) FROM milestone_template_stage s " +
      "  WHERE s.milestone_template_id = mt.milestone_template_id), '[]'::jsonb) AS stages " +
      "FROM milestone_template mt " +
      "WHERE mt.service_type_id = $1 " +
      "ORDER BY mt.version DESC",
    [serviceTypeId],
  );
  return rows;
}

/** The day each of these stages falls on, in the same order as their ids. */
async function setStageDays(client, stageIds, days) {
  await client.query(
    "UPDATE milestone_template_stage s SET default_offset_days = d.days " +
      "FROM unnest($1::uuid[], $2::int[]) AS d(stage_id, days) " +
      "WHERE s.stage_id = d.stage_id AND s.default_offset_days IS DISTINCT FROM d.days",
    [stageIds, days],
  );
}

/**
 * Financial dictionary items applicable to a service type.
 *
 * `dictionary_item.service_type_key` is a citext scalar, not an FK, so this
 * matches on the key. The generic bucket (NULL key) is loaded separately so the
 * UI can present it as "also applicable to any service" — the two lists are
 * displayed apart because a user picking a line for THIS service should not
 * mistake generic items for scoped ones (spec §11.3, "services as DATA").
 */
async function dictionaryItemsFor(client, key) {
  // `default_price` is the item's STANDARD expense rate since 14120, not the
  // retired column — see master/expense_rate/standard-rate.sql.js.
  // Scoped lines now come from the many-to-many tier join (Basic/Advanced/Full),
  // ordered by tier so the ST-360 can group them. service_type_key is kept in
  // step by the FD service, so this reads the same set either way.
  const scoped = (await client.query(
    "SELECT di.dictionary_item_id, di.code, di.label_fr, di.label_en, di.category, di.direction, " +
      "  di.is_disbursement, di.is_billable, di.currency, di.shipping_line, " +
      "  di.service_type_key, di.is_active, sti.tier, " + STANDARD_RATE_COLUMNS + " " +
      "FROM service_type_dictionary_item sti " +
      "JOIN dictionary_item di ON di.dictionary_item_id = sti.dictionary_item_id " +
      standardRateJoin("di") + " " +
      "JOIN service_type st ON st.service_type_id = sti.service_type_id " +
      "WHERE st.key = $1 " +
      "ORDER BY (CASE sti.tier WHEN 'BASIC' THEN 1 WHEN 'ADVANCED' THEN 2 ELSE 3 END), di.category, di.code",
    [key],
  )).rows;
  // Generic = surfaces on ANY operation (the new applicability mode). Overhead /
  // non-operational lines are deliberately excluded from a service's pick-list.
  const generic = (await client.query(
    "SELECT di.dictionary_item_id, di.code, di.label_fr, di.label_en, di.category, di.direction, di.is_disbursement, " +
      "  di.is_billable, di.currency, di.shipping_line, di.is_active, " + STANDARD_RATE_COLUMNS + " " +
      "FROM dictionary_item di " + standardRateJoin("di") + " " +
      "WHERE di.applicability_mode = 'ANY_OPERATIONS' AND di.is_active = true " +
      "ORDER BY di.category, di.code",
  )).rows;
  return { scoped, generic };
}

/**
 * The N most recent dossiers of this service type, each with its client name,
 * milestone progress and locked-invoice total — the same shape the client-360
 * dossiers list uses (party-360.service.js:279) so the two agree on a dossier's
 * number and current stage.
 */
async function dossiersFor(client, serviceTypeId, { limit = 25 } = {}) {
  const { rows } = await client.query(
    "SELECT d.dossier_id, d.ref, d.title, d.status, d.created_at, d.client_id, " +
      "cm.name AS client_name, " +
      // Billed per file, credit notes taken off, in ONE currency or not at all: a
      // file invoiced in XAF and EUR has no single total, and adding the two
      // figures is a number that means nothing (ST-06). `billed_currency` says
      // which currency the figure is in; `billed_mixed` says why there is none.
      "CASE WHEN b.n_cur > 1 THEN NULL ELSE b.total END AS billed_ttc, " +
      "CASE WHEN b.n_cur = 1 THEN b.cur END AS billed_currency, " +
      "(b.n_cur > 1) AS billed_mixed, " +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id) AS milestone_total, " +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id AND mi.status = 'DONE') AS milestone_done, " +
      "(SELECT mi.label FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id " +
      "   AND mi.status IN ('IN_PROGRESS','PENDING') " +
      "   ORDER BY (mi.status = 'IN_PROGRESS') DESC, mi.stage_seq ASC LIMIT 1) AS current_milestone, " +
      // English name beside the French one (OUT-3): the screen picks the reader's language.
      "(SELECT mi.label_en FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id " +
      "   AND mi.status IN ('IN_PROGRESS','PENDING') " +
      "   ORDER BY (mi.status = 'IN_PROGRESS') DESC, mi.stage_seq ASC LIMIT 1) AS current_milestone_en " +
      "FROM dossier_visible d LEFT JOIN client_master cm ON cm.client_id = d.client_id " +
      `LEFT JOIN LATERAL (SELECT ${netBilledSql("i", "total_ttc")} AS total, ` +
      "  COUNT(DISTINCT i.currency)::int AS n_cur, MIN(i.currency) AS cur " +
      "  FROM invoice i WHERE i.dossier_id = d.dossier_id AND i.type IN ('FINAL','CREDIT_NOTE') " +
      `  AND i.status IN ${POSTED_SQL}) b ON true ` +
      "WHERE d.service_type_id = $1 ORDER BY d.created_at DESC LIMIT $2",
    [serviceTypeId, limit],
  );
  return rows;
}

/*
 * The FINAL-invoice reader that used to live here has moved to
 * `service_type_commercial.repo.js`, which pages it server-side along with the
 * other money blocks the Commercial tab renders. It is not duplicated: one
 * query per shape, in the file that owns it.
 */

/**
 * Money rollup across every dossier of this service type: planned (costing
 * lines summed to their currency), actual (cost_entry summed to XAF via the
 * costing exchange rate on the parent) and billed (the posted invoices less the
 * credit notes posted since, the Commercial tab's Billed Net).
 *
 * Planned is what each costing line costs us (`COSTING_LINE.cost`), in the
 * costing's own currency; `cost_entry.amount` is booked in the ledger currency,
 * so we keep them in separate figures rather than pretending we can net two
 * different currencies.
 * The UI shows them per currency and the "planned − actual" delta belongs to
 * the costing screen, where the FX conversion decision is already made.
 */
async function moneyRollup(client, serviceTypeId) {
  const planned = (await client.query(
    "SELECT c.currency, " +
      `  COALESCE(SUM(${COSTING_LINE.cost}), 0)::numeric AS planned_total, ` +
      `  COALESCE(SUM(CASE WHEN cl.is_disbursement THEN ${COSTING_LINE.cost} ELSE 0 END), 0)::numeric AS planned_disbursement ` +
      `FROM costing c ${currencyJoin("c")} ` +
      "JOIN dossier_visible d ON d.dossier_id = c.dossier_id " +
      "LEFT JOIN costing_line cl ON cl.costing_id = c.costing_id " +
      "WHERE d.service_type_id = $1 " +
      "GROUP BY c.currency ORDER BY c.currency",
    [serviceTypeId],
  )).rows;

  const actuals = (await client.query(
    `SELECT COALESCE(${netAmountSql("ce")}, 0)::numeric AS actual_total ` +
      "FROM cost_entry ce JOIN dossier_visible d ON d.dossier_id = ce.dossier_id " +
      "WHERE d.service_type_id = $1",
    [serviceTypeId],
  )).rows[0] || { actual_total: 0 };

  const billed = (await client.query(
    "SELECT i.currency, " +
      `  ${netBilledSql("i", "total_ttc")}::numeric AS billed_ttc, ` +
      `  ${netBilledSql("i", "service_ht")}::numeric AS revenue_ht, ` +
      "  (COUNT(*) FILTER (WHERE i.type = 'FINAL'))::int AS invoice_count " +
      "FROM invoice i JOIN dossier_visible d ON d.dossier_id = i.dossier_id " +
      "WHERE d.service_type_id = $1 AND i.type IN ('FINAL','CREDIT_NOTE') " +
      `  AND i.status IN ${POSTED_SQL} ` +
      "GROUP BY i.currency ORDER BY i.currency",
    [serviceTypeId],
  )).rows;

  return { planned, billed, actual_total: Number(actuals.actual_total || 0) };
}

/**
 * Header stat row — one query rolls up the counts every tab's header uses so
 * the aggregator doesn't fan out to eight sub-queries for numbers alone.
 * Returns integers, so a fresh service type reads all zeros rather than blanks.
 */
async function stats(client, serviceTypeId, _key) {
  const { rows } = await client.query(
    "SELECT " +
      "  (SELECT COUNT(*)::int FROM dossier_visible WHERE service_type_id = $1) AS dossiers_total, " +
      "  (SELECT COUNT(*)::int FROM dossier_visible WHERE service_type_id = $1 AND status = 'OPEN') AS dossiers_open, " +
      "  (SELECT COUNT(*)::int FROM dossier_visible WHERE service_type_id = $1 AND status = 'IN_PROGRESS') AS dossiers_in_progress, " +
      "  (SELECT COUNT(*)::int FROM dossier_visible WHERE service_type_id = $1 AND status = 'COMPLETED') AS dossiers_completed, " +
      "  (SELECT COUNT(*)::int FROM dossier_visible WHERE service_type_id = $1 AND status = 'CANCELLED') AS dossiers_cancelled, " +
      // Open and in-progress files with no milestone chain: opened before the
      // service had one (D6, ST-05). Completed and cancelled files are history
      // and are never offered a chain.
      "  (SELECT COUNT(*)::int FROM dossier_visible dv WHERE dv.service_type_id = $1 " +
      "     AND dv.status IN ('OPEN','IN_PROGRESS') " +
      "     AND NOT EXISTS (SELECT 1 FROM milestone_instance mi WHERE mi.dossier_id = dv.dossier_id)) AS files_without_chain, " +
      "  (SELECT COUNT(*)::int FROM milestone_template WHERE service_type_id = $1) AS template_versions, " +
      "  (SELECT version FROM milestone_template WHERE service_type_id = $1 AND is_active LIMIT 1) AS active_template_version, " +
      // The lines the Dictionary tab lists: the tier join. service_type_key names
      // ONE service per line (its first Basic one), so a line shared by several
      // services counted for one of them: Sea Freight Import read 1 above a
      // table of 95 (services audit ST-24).
      "  (SELECT COUNT(*)::int FROM service_type_dictionary_item WHERE service_type_id = $1) AS dictionary_items",
    [serviceTypeId],
  );
  return rows[0] || {};
}

/**
 * The short form of a service nobody gave one, by its transport mode: the one
 * list is in the database (15867), which gives it to the older services too.
 * Answers the form's id, or null when the service has a form already.
 */
async function giveShortForm(client, serviceTypeId) {
  const { rows } = await client.query("SELECT give_short_service_form($1) AS service_type_field_set_id", [serviceTypeId]);
  return (rows[0] && rows[0].service_type_field_set_id) || null;
}

/**
 * Set (or move) a dictionary line's tier on this service — the write behind the
 * tier matrix on ST-360 → Dictionary.
 *
 * ON CONFLICT DO UPDATE rather than delete-then-insert: the PK is
 * (service_type_id, dictionary_item_id), so an upsert is one statement and
 * cannot leave the row briefly absent. `sort_order` is preserved on an existing
 * link — the seed ordered lines within a tier deliberately, and moving a line
 * from ADVANCED to BASIC should not throw that away.
 */
async function setDictionaryTier(client, serviceTypeId, dictionaryItemId, tier) {
  const { rows } = await client.query(
    `INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier, sort_order)
     VALUES ($1, $2, $3, 100)
     ON CONFLICT (service_type_id, dictionary_item_id)
       DO UPDATE SET tier = EXCLUDED.tier
     RETURNING service_type_id, dictionary_item_id, tier, sort_order`,
    [serviceTypeId, dictionaryItemId, tier],
  );
  return rows[0] || null;
}

/** Unlink a dictionary line from this service. Returns the removed row, or null. */
async function removeDictionaryTier(client, serviceTypeId, dictionaryItemId) {
  const { rows } = await client.query(
    `DELETE FROM service_type_dictionary_item
      WHERE service_type_id = $1 AND dictionary_item_id = $2
      RETURNING service_type_id, dictionary_item_id, tier`,
    [serviceTypeId, dictionaryItemId],
  );
  return rows[0] || null;
}

module.exports = {
  ...base,
  list,
  giveShortForm,
  setDictionaryTier,
  removeDictionaryTier,
  // The one rule for the label left on the line itself, shared with the dictionary.
  syncServiceTypeKey: syncServiceKey,
  templatesWithStages,
  setStageDays,
  dictionaryItemsFor,
  dossiersFor,
  moneyRollup,
  stats,
};
