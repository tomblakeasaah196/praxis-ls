"use strict";
const { routeFrom, routeTo } = require("../../operations/_shared/file-route");
const { originMissingSql } = require("../../operations/_shared/origin-missing.sql");
const { netBilledSql } = require("../../../shared/finance/invoice-owed.sql");
/** Role-filtered KPI counts. Each count is guarded so a missing table/feature
 *  never breaks the dashboard. */
async function count(client, sql) {
  try { const { rows } = await client.query(sql); return Number(rows[0].n); } catch { return null; }
}
/** Like count() but preserves SQL NULL (→ null) instead of coercing to 0, so a
 *  "no data measured yet" metric can be distinguished from a genuine zero and
 *  hidden by the dashboard rather than shown as 0. */
async function num(client, sql) {
  try { const { rows } = await client.query(sql); const v = rows[0] && rows[0].n; return v === null || v === undefined ? null : Number(v); } catch { return null; }
}
async function kpis(client) {
  return {
    open_dossiers: await count(client, "SELECT count(*) n FROM dossier_visible WHERE status IN ('OPEN','IN_PROGRESS')"),
    proformas: await count(client, "SELECT count(*) n FROM invoice WHERE type='PROFORMA'"),
    final_invoices: await count(client, "SELECT count(*) n FROM invoice WHERE type='FINAL'"),
    receipts: await count(client, "SELECT count(*) n FROM payment_receipt"),
    clients: await count(client, "SELECT count(*) n FROM client_master WHERE is_active"),
    suppliers: await count(client, "SELECT count(*) n FROM supplier_master WHERE is_active"),
    open_compliance_flags: await count(client, "SELECT count(*) n FROM compliance_flag WHERE resolved_at IS NULL"),
    unposted_journal_entries: await count(client, "SELECT count(*) n FROM journal_entry WHERE status='draft'"),
    // Headline tiles (Control Tower). Each is guarded → null on a missing
    // table/feature so the card hides instead of breaking the payload.
    //  - revenue: the posted invoices less the credit notes posted since (TTC),
    //    in francs as every invoice is. The band's own figure (kpi_catalog/money).
    //  - fleet: active vs total vehicles (fleet feature may be off → null/0).
    //  - SLA: on-time delivery rate = dossiers whose ATA ≤ ETA, over those with
    //    both dates set. null when nothing measurable yet (NULLIF guard).
    revenue_final_ttc: await num(client, `SELECT ${netBilledSql("i", "total_ttc")} n FROM invoice i`),
    revenue_currency: "XAF",
    fleet_total: await count(client, "SELECT count(*) n FROM vehicle"),
    fleet_active: await count(client, "SELECT count(*) n FROM vehicle WHERE status='ACTIVE'"),
    sla_on_time_pct: await num(client, "SELECT round(100.0 * count(*) FILTER (WHERE ata <= eta) / NULLIF(count(*) FILTER (WHERE ata IS NOT NULL AND eta IS NOT NULL), 0)) n FROM dossier_visible"),
  };
}
/** Control Tower aggregate — the data the home screen shows: operation-file
 *  counts, the live-shipment list (open/in-progress dossiers), and how many
 *  approvals are waiting. Each query is guarded so a missing table/feature
 *  degrades to a zero/empty value instead of breaking the whole payload. */
/**
 * The MODE a file actually travels by.
 *
 * Derived from the itinerary's main carriage FIRST, and only then from the
 * service-type key. That order matters and it fixes a real misclassification:
 * the key heuristic put PROJECT_CARGO in with the road corridors, because the
 * pattern list needed somewhere to put it — but project cargo is multimodal by
 * definition, and a file whose main carriage is a chartered vessel was being
 * filtered, coloured and counted as a truck. The itinerary knows; the key is the
 * fallback for a file that has no structured legs yet.
 *
 * A TRANSIT service is read from its key before its legs: its itinerary carries
 * the inbound sailing (POL→POD) as a main carriage, and that vessel is not the
 * service sold. A hinterland transit is a road (or rail) corridor.
 *
 * OTHER is a real answer, not a failure: warehousing, brokerage and business
 * representation have no transport mode, and forcing one on them is how a
 * storage file ends up drawn as a shipping lane.
 */
const MODE_EXPR = `COALESCE(
  CASE WHEN st.key ILIKE '%HINTERLAND%' OR st.key ILIKE '%TRANSIT%' OR st.key ILIKE '%INLAND%'
       THEN CASE WHEN st.key ILIKE '%RAIL%' THEN 'RAIL' ELSE 'LAND' END END,
  (SELECT l.mode FROM dossier_itinerary_leg l
    WHERE l.dossier_id = d.dossier_id AND l.leg_type = 'MAIN_CARRIAGE'
      AND l.mode IN ('AIR','SEA','LAND','RAIL')
    ORDER BY l.seq LIMIT 1),
  CASE
    WHEN st.key ILIKE '%AIR%' THEN 'AIR'
    WHEN st.key ILIKE '%SEA%' THEN 'SEA'
    WHEN st.key ILIKE '%RAIL%' OR st.key ILIKE '%TRAIN%' OR st.key ILIKE '%FERROVIAIRE%' THEN 'RAIL'
    WHEN st.key ILIKE '%TRANSIT%' OR st.key ILIKE '%INLAND%' THEN 'LAND'
    ELSE 'OTHER'
  END)`;

/**
 * Does this file MOVE something, or does it record work at a place?
 *
 * The Control Tower has to answer this to stay honest. Warehousing, customs
 * brokerage and business representation are real operations files with real
 * deadlines and no route — and the previous tower had nowhere to put them, so
 * they either vanished from the screen or were drawn as a lane between two
 * places one of them happened to mention. Both are wrong. A file is a movement
 * file when it names endpoints, carries a transport leg, or is of a service that
 * asks where its goods leave from; everything else belongs in the activity layer.
 */
const IS_MOVEMENT_EXPR = `(
  d.pol IS NOT NULL OR d.pod IS NOT NULL OR ${originMissingSql("d")}
  OR EXISTS (SELECT 1 FROM dossier_itinerary_leg l
              WHERE l.dossier_id = d.dossier_id AND l.mode IN ('AIR','SEA','LAND','RAIL'))
)`;

/**
 * Is any endpoint on this file unresolved?
 *
 * TRUE when the file names a place but that place is either not linked at all
 * (legacy free text, written before the picker existed) or linked to a row
 * nobody ever confirmed (the background-geocode population — see 0674). Those are
 * two states that make a plotted route a guess. The third is a file whose service
 * needs a port of loading and that has none (OPS-13): it was left out of the
 * count because nothing had been typed, and it is the one that needs one most.
 * Together they are exactly the location-needed queue.
 */
const NEEDS_LOCATION_EXPR = `(
  (d.pol IS NOT NULL AND (d.pol_place_id IS NULL OR gp_o.verified_at IS NULL))
  OR (d.pod IS NOT NULL AND (d.pod_place_id IS NULL OR gp_d.verified_at IS NULL))
  OR ${originMissingSql("d")}
)`;

/** One FROM clause, shared by the count and the page, so a filter added to one
 *  cannot be missing from the other — the class of bug that makes a header count
 *  disagree with the list under it. */
const TOWER_FROM = `
  FROM dossier_visible d
  LEFT JOIN service_type st ON st.service_type_id = d.service_type_id
  LEFT JOIN geo_place gp_o ON gp_o.geo_place_id = d.pol_place_id
  LEFT JOIN geo_place gp_d ON gp_d.geo_place_id = d.pod_place_id`;

/**
 * The next page starts after this row. `created_at` arrives from pg as a JS
 * Date, and the cursor used to be `${created_at}.${id}`: a Date prints as
 * "Wed Dec 09 2026 10:00:00 GMT+0000 (Coordinated Universal Time)", which
 * Postgres refuses as a timestamptz, and the error was swallowed, so Next page
 * drew an empty tower with every count at 0. ISO text, and a separator that
 * neither an ISO time (which has dots) nor a uuid contains.
 */
const CURSOR_SEP = "~";
function cursorOf(row) {
  const at = row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || "");
  return `${at}${CURSOR_SEP}${row.dossier_id || ""}`;
}
function parseCursor(cursor) {
  if (!cursor) return null;
  const [at, id] = String(cursor).split(CURSOR_SEP);
  if (!at || !id || Number.isNaN(Date.parse(at))) return null;
  return { at, id };
}

async function controlTower(client, options = {}) {
  const {
    limit = 50, cursor = null, serviceTypeId = null, territory = null, mode = null,
    dateField = "created", from = null, to = null, includeCompleted = false,
    layer = null, verified = null, viewer = null,
  } = options;
  const params = [];
  const where = [];
  const add = (v) => { params.push(v); return "$" + params.length; };
  if (!includeCompleted) where.push("d.status IN ('OPEN','IN_PROGRESS')");
  if (serviceTypeId) where.push("d.service_type_id = " + add(serviceTypeId));
  // Case and spaces folded: a person types "cm" for the territory CM.
  if (territory) where.push("upper(trim(st.territory)) = upper(trim(" + add(territory) + "))");
  if (mode) where.push(MODE_EXPR + " = " + add(String(mode).toUpperCase()));
  // The two layers partition the result set, which is what makes the tower's
  // "12 moving / 3 at a facility" counts add up to the page.
  if (layer === "MOVEMENT") where.push(IS_MOVEMENT_EXPR);
  if (layer === "ACTIVITY") where.push("NOT " + IS_MOVEMENT_EXPR);
  if (verified === "UNVERIFIED") where.push(NEEDS_LOCATION_EXPR);
  if (verified === "VERIFIED") where.push("NOT " + NEEDS_LOCATION_EXPR);
  const dateExpr = { created: "d.created_at", updated: "d.updated_at", arrival: "d.eta", delivery: "d.promised_delivery_date" }[dateField] || "d.created_at";
  if (from) where.push(dateExpr + " >= " + add(from));
  if (to) where.push(dateExpr + " < (" + add(to) + "::date + INTERVAL '1 day')");
  // The counts describe the whole filtered set, whatever page is on screen
  // (doc/CONTROL_TOWER.md, "Three layers"), so they are built before the cursor.
  const countFilter = where.length ? "WHERE " + where.join(" AND ") : "";
  const countParams = params.slice(0);
  const after = parseCursor(cursor);
  if (after) where.push("(d.created_at, d.dossier_id) < (" + add(after.at) + "::timestamptz, " + add(after.id) + "::uuid)");
  const filter = where.length ? "WHERE " + where.join(" AND ") : "";
  const pageLimit = Math.max(1, Math.min(Number(limit) || 50, 100));

  const rows = async (sql, queryParams = []) => {
    try { const r = await client.query(sql, queryParams); return r.rows; } catch { return []; }
  };
  const one = async (sql, queryParams = []) => (await rows(sql, queryParams))[0] || {};

  /*
   * The header counts, over the SAME filter as the page.
   *
   * `needs_location` and the two layer counts are computed here rather than from
   * the page, and that is the point: the page is 50 rows and the queue is a
   * property of the whole filtered set. A count derived from the visible page
   * would say "2 files need a location" on page one of eleven, which is worse
   * than saying nothing.
   *
   * The cursor predicate is EXCLUDED (09/12/2026). It used to narrow the counts
   * as the reader paged forward, so Next page changed "12 need a location" to
   * "4" with nothing fixed, and the hero's count of files in motion dropped with
   * every page. The counts are the filtered set's; the pager moves the list.
   */
  const ops = await one(
    "SELECT COUNT(*) FILTER (WHERE d.status IN ('OPEN','IN_PROGRESS'))::int AS active, " +
      "COUNT(*) FILTER (WHERE d.status='OPEN')::int AS open, " +
      "COUNT(*) FILTER (WHERE d.status='IN_PROGRESS')::int AS in_progress, " +
      `COUNT(*) FILTER (WHERE ${IS_MOVEMENT_EXPR})::int AS movement, ` +
      `COUNT(*) FILTER (WHERE NOT ${IS_MOVEMENT_EXPR})::int AS activity, ` +
      `COUNT(*) FILTER (WHERE ${NEEDS_LOCATION_EXPR})::int AS needs_location ` +
      TOWER_FROM + " " + countFilter,
    countParams,
  );
  // Every open file, whatever the filter: the hero and the briefing greet the
  // reader with the company's picture, and filtering the map to Air must not
  // change "12 operations files in motion" to 3.
  const all = await one("SELECT COUNT(*)::int AS active FROM dossier_visible d WHERE d.status IN ('OPEN','IN_PROGRESS')");
  // Progress comes from the milestone engine (milestone_instance, 0310) — done
  // stages over total stages for the dossier. Dossiers with no milestone template
  // instantiated yield total=0, which maps to a NULL progress below rather than
  // to 0%: "not tracked" and "not started" are different things, and the UI hides
  // the bar for the former instead of drawing a misleading empty one.
  // Same three correlated subqueries `operations_file.repo.js:32-34` already uses
  // for the dossier list — deliberately identical so the Control Tower bar and the
  // Operations screen can never disagree about how far along a dossier is.
  const shipments = await rows(
    // `dossier_id` now travels with the row. It is what the map selects on, what
    // the itinerary panel loads from, and what builds the deep link to the file —
    // the iframe build keyed everything on `ref`, which is a display string that
    // two tenants can spell the same way.
    //
    // Coordinates come from the FK when the dossier used the place picker, which
    // is exact. The names still ride along: `origin` and `destination` are the
    // two ends a lane is resolved from when nothing better is on file, and the
    // four place columns are what the list draws every stop from, so a road file
    // and a transit read as they do in the files list.
    `SELECT d.dossier_id, d.created_at, d.ref, d.status, ${routeFrom("d")} AS origin, ${routeTo("d")} AS destination, ` +
      "d.pol, d.pod, d.place_receipt, d.place_delivery, " +
      "d.vessel_flight, d.eta, d.promised_delivery_date, st.key AS service_key, st.name_en AS service_name, st.name_fr AS service_name_fr, " +
      MODE_EXPR + " AS mode, " +
      IS_MOVEMENT_EXPR + " AS is_movement, " +
      NEEDS_LOCATION_EXPR + " AS needs_location, " +
      originMissingSql("d") + " AS origin_missing, " +
      "gp_o.latitude AS origin_lat, gp_o.longitude AS origin_lng, gp_o.name AS origin_name, " +
      "gp_o.kind AS origin_kind, gp_o.verified_at AS origin_verified_at, gp_o.is_reference_point AS origin_is_reference_point, " +
      "gp_d.latitude AS dest_lat, gp_d.longitude AS dest_lng, gp_d.name AS dest_name, " +
      "gp_d.kind AS dest_kind, gp_d.verified_at AS dest_verified_at, gp_d.is_reference_point AS dest_is_reference_point, " +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id) AS milestone_total, " +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id AND mi.status = 'DONE') AS milestone_done, " +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id AND mi.status = 'BLOCKED') AS milestone_blocked, " +
      "(SELECT COUNT(*)::int FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id " +
      "AND mi.status <> 'DONE' AND mi.due_date IS NOT NULL AND mi.due_date < CURRENT_DATE) AS milestone_overdue, " +
      "(SELECT mi.label FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id " +
      "AND mi.status IN ('IN_PROGRESS','PENDING') ORDER BY (mi.status = 'IN_PROGRESS') DESC, mi.stage_seq ASC LIMIT 1) AS current_milestone, " +
      // English name beside the French one (OUT-3): the screen picks the reader's language.
      "(SELECT mi.label_en FROM milestone_instance mi WHERE mi.dossier_id = d.dossier_id " +
      "AND mi.status IN ('IN_PROGRESS','PENDING') ORDER BY (mi.status = 'IN_PROGRESS') DESC, mi.stage_seq ASC LIMIT 1) AS current_milestone_en, " +
      // The customer, so a row says whose cargo it is (support ticket 08/12).
      // A correlated lookup rather than a join on TOWER_FROM: the counts share
      // that FROM, and they have no use for it.
      "(SELECT cm.name FROM client_master cm WHERE cm.client_id = d.client_id) AS client_name " +
      TOWER_FROM + " " +
      filter + " ORDER BY d.created_at DESC, d.dossier_id DESC LIMIT $" + (params.length + 1),
    [...params, pageLimit + 1],
  );
  // Approvals waiting on THIS reader (owner, 09/12/2026): the hero says "N
  // awaiting your approval", and it counted every pending task in the company.
  // The same eligibility as My Workspace's approvals and the decision route: a
  // task for a role, a person or a module the reader does not hold is not
  // theirs; the CEO sees all. No viewer (the AI's read) keeps the company count.
  const appr = viewer && viewer.isCeo !== true
    ? await one(
      "SELECT COUNT(*)::int AS awaiting FROM approval_task at WHERE at.status = 'PENDING' " +
        "AND (at.assigned_role_id IS NULL OR at.assigned_role_id = ANY($1::uuid[])) " +
        "AND (at.assigned_user_id IS NULL OR at.assigned_user_id = $2) " +
        "AND (at.module_key IS NULL OR at.module_key = ANY($3::citext[]))",
      [viewer.roleIds || [], viewer.userId || null, viewer.moduleKeys || []],
    )
    : await one("SELECT COUNT(*)::int AS awaiting FROM approval_task WHERE status = 'PENDING'");

  const hasMore = shipments.length > pageLimit;
  const pageRows = hasMore ? shipments.slice(0, pageLimit) : shipments;
  const last = pageRows[pageRows.length - 1];

  /** The four states the place picker's badge shows, for a dossier endpoint. */
  const endpointState = (lat, verifiedAt, isReference) => {
    if (lat === null || lat === undefined) return "unknown";
    if (isReference === true) return "reference";
    return verifiedAt ? "verified" : "unverified";
  };

  return {
    operation_files: {
      total_active: all.active || 0,
      active: ops.active || 0,
      open: ops.open || 0,
      in_progress: ops.in_progress || 0,
      movement: ops.movement || 0,
      activity: ops.activity || 0,
      needs_location: ops.needs_location || 0,
    },
    approvals_awaiting: appr.awaiting || 0,
    page: { limit: pageLimit, has_more: hasMore, next_cursor: hasMore && last ? cursorOf(last) : null },
    live_shipments: pageRows.map((s) => {
      const total = Number(s.milestone_total) || 0;
      const done = Number(s.milestone_done) || 0;
      return {
        dossier_id: s.dossier_id,
        ref: s.ref, status: s.status, origin: s.origin || null, destination: s.destination || null,
        pol: s.pol || null, pod: s.pod || null,
        place_receipt: s.place_receipt || null, place_delivery: s.place_delivery || null,
        client_name: s.client_name || null,
        vessel_flight: s.vessel_flight || null, eta: s.eta || null,
        promised_delivery_date: s.promised_delivery_date || null,
        service_key: s.service_key || null,
        // Both names: the screen picks the reader's language.
        service_name: s.service_name || null, service_name_fr: s.service_name_fr || null,
        // Derived server-side from the itinerary, so the map, the list and the
        // mode filter cannot disagree about what a file travels by.
        mode: s.mode || "OTHER",
        is_movement: s.is_movement === true,
        needs_location: s.needs_location === true,
        origin_missing: s.origin_missing === true,
        milestone_total: total, milestone_done: done,
        milestone_blocked: Number(s.milestone_blocked) || 0,
        milestone_overdue: Number(s.milestone_overdue) || 0,
        current_milestone: s.current_milestone || null,
        current_milestone_en: s.current_milestone_en || null,
        progress: total > 0 ? Math.round((done / total) * 100) : null,
        // Pre-resolved coordinates when the dossier referenced a real place.
        // The service layer fills the gaps by name for everything else.
        // `!== null` not `!= null`: eqeqeq is an ERROR in eslint.config.js, and a
        // LEFT JOIN miss yields SQL NULL, never undefined, so the loose form buys
        // nothing here anyway.
        coords: s.origin_lat !== null && s.dest_lat !== null
          ? {
              from: {
                name: s.origin_name || s.origin, latitude: Number(s.origin_lat), longitude: Number(s.origin_lng),
                kind: s.origin_kind || null,
                state: endpointState(s.origin_lat, s.origin_verified_at, s.origin_is_reference_point),
              },
              to: {
                name: s.dest_name || s.destination, latitude: Number(s.dest_lat), longitude: Number(s.dest_lng),
                kind: s.dest_kind || null,
                state: endpointState(s.dest_lat, s.dest_verified_at, s.dest_is_reference_point),
              },
            }
          : null,
      };
    }),
  };
}

// TOWER_FROM / NEEDS_LOCATION_EXPR ship with the export: `kpi_catalog`'s
// `needs_location` tile counts over the SAME expressions the map's banner and
// queue use — one definition of "unplottable", because two copies is how the
// tile and the banner start disagreeing about the same dossier.
/**
 * The go-live checklist's live state (meeting 6, register 3.9), in one round
 * trip. `env` is the schema this connection is pinned to — 'live' or
 * 'sandbox' — read from the connection itself, so the HTTP path and an AI read
 * cannot disagree about which environment they are looking at.
 *
 * Operations files are counted through `dossier_visible`: a DRAFT the wizard
 * is still filling in is not a first file yet (dossier-draft-isolation).
 */
async function gettingStartedCounts(c) {
  const { rows } = await c.query(
    `SELECT current_schema() AS env,
            (SELECT count(*) FROM client_master WHERE merged_into_id IS NULL)::int AS clients,
            (SELECT count(*) FROM portal_access WHERE portal = 'CLIENT')::int AS portal_invites,
            (SELECT count(*) FROM dossier_visible)::int AS operations_files,
            (SELECT count(*) FROM treasury_account WHERE is_active)::int AS treasury_accounts,
            (SELECT count(*) FROM email_connection
              WHERE status = 'CONNECTED' AND archived_at IS NULL)::int AS mailboxes,
            (SELECT count(*) FROM app_user WHERE status = 'ACTIVE')::int AS active_users`,
  );
  return rows[0];
}

module.exports = { kpis, controlTower, cursorOf, parseCursor, gettingStartedCounts, TOWER_FROM, NEEDS_LOCATION_EXPR, IS_MOVEMENT_EXPR };
