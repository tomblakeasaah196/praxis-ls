/**
 * The itinerary: what a file's cargo actually does, leg by leg.
 *
 * WHY THIS EXISTS ALONGSIDE pol/pod. A dossier's POL and POD describe the main
 * carriage and nothing else, so an end-to-end file — collect from the shipper's
 * yard, export customs, sail, import customs, truck inland, deliver to the door —
 * had exactly two of its six movements recorded anywhere. The Control Tower drew
 * a single line between two ports and the four legs an operator is actually
 * chased about were invisible.
 *
 * THE SERVICE TYPE PROPOSES, THE FILE DECIDES. `service_type.itinerary_template`
 * (0673) says what a Sea Import usually looks like; the instance is editable,
 * because the exceptions are the job. What the template DOES bind is the base
 * route: a Sea Import without a main carriage is not a Sea Import, so the legs it
 * produces from the file's places are recomputed on every read and write rather
 * than trusted to survive an edit (see below).
 *
 * ── THE BASE ROUTE IS THE FILE'S, AND IT CANNOT BE SAVED AWAY (08/12/2026) ──
 *
 * Two files lost their main carriage the day an operator added a delivery leg.
 * Neither had any stored legs (the seeding at open is best-effort, and it passed
 * place NAMES only, so a name that did not match the catalogue key exactly
 * failed it silently), so the Control Tower drew the file's POL→POD as a
 * fallback and the route LOOKED present. The editor showed one blank row,
 * "Add leg" appended to it, and Save replaced the whole itinerary with that one
 * leg: Nhava Sheva → Douala vanished, and only Douala → Garoua-Boulaï was drawn.
 *
 * So the itinerary is now two things with two owners:
 *
 *   BASE    legs built from the file's own places through its service type's
 *           template (`legsFromTemplate`). Recomputed on every read and every
 *           write, so it is always there, follows the file when a port changes,
 *           and no request body can remove it. Marked source TEMPLATE.
 *   ADDED   legs an operator put before or after it (source MANUAL). These are
 *           the only legs the Itinerary tab edits.
 *
 * `reconcile` is where the two meet, and every read and write goes through it.
 */
"use strict";

const repo = require("./itinerary.repo");
const geoPlace = require("../geo_place/geo_place.service");
const geoRepo = require("../geo_place/geo_place.repo");
const { assertOpenFile } = require("../operations_file/operations_file.rules");
const { AppError } = require("../../../utils/errors");
const { serviceScope } = require("@praxis/shared");
const { logger } = require("../../../config/logger");

/* ── read side ────────────────────────────────────────────────────────────── */

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * One endpoint of a leg, as the map and the panel read it.
 *
 * `state` is the honest per-endpoint verdict, and the four values are the same
 * four the picker's badge shows, so a leg on the map and the same leg in the
 * dossier form cannot disagree about what is known:
 *
 *   verified    a confirmed place with a coordinate — plottable, and true
 *   reference   plottable, and explicitly NOT the exact spot
 *   unverified  plottable, but nobody ever looked at the coordinate
 *   unknown     text only. NOT plottable, and the map must not invent a point.
 */
function endpointOf(leg, side) {
  const p = (k) => leg[`${side}_${k}`];
  const latitude = num(p("latitude"));
  const longitude = num(p("longitude"));
  const hasPoint = latitude !== null && longitude !== null;
  const state = !hasPoint
    ? "unknown"
    : p("is_reference_point")
      ? "reference"
      : p("verified_at")
        ? "verified"
        : "unverified";
  return {
    // The leg's own text is the label of record — it is what the operator typed
    // or picked, and what every document prints. The place's name is the
    // fallback for a leg that carries only a reference.
    name: leg[side] || p("place_name") || null,
    place_id: leg[`${side}_place_id`] || null,
    kind: p("kind") || null,
    unlocode: p("unlocode") || null,
    latitude,
    longitude,
    state,
  };
}

/**
 * A leg, projected.
 *
 * `plottable` is computed once here rather than in the browser, because it is the
 * rule that stops the map lying: BOTH ends must resolve to a coordinate. One end
 * is not a leg, and a line drawn from a real port to an assumed point is exactly
 * the fabricated route the old hardcoded map drew.
 */
function projectLeg(leg) {
  const origin = endpointOf(leg, "origin");
  const destination = endpointOf(leg, "destination");
  return {
    itinerary_leg_id: leg.itinerary_leg_id,
    dossier_id: leg.dossier_id,
    seq: num(leg.seq),
    leg_type: leg.leg_type,
    mode: leg.mode,
    status: leg.status,
    is_optional: leg.is_optional === true,
    source: leg.source || "MANUAL",
    planned_departure: leg.planned_departure || null,
    planned_arrival: leg.planned_arrival || null,
    actual_departure: leg.actual_departure || null,
    actual_arrival: leg.actual_arrival || null,
    provider_id: leg.provider_id || null,
    provider_name: leg.provider_name || null,
    notes: leg.notes || null,
    milestone_instance_id: leg.milestone_instance_id || null,
    // THE TEXT, under the same key the write shape uses. The nested projections
    // ride alongside under `*_endpoint` rather than replacing them, because the
    // editor reads a leg and writes it straight back: if `origin` were an object
    // on the way out and a string on the way in, every save would be rejected by
    // the validator, and the round trip is the whole point of an editor.
    origin: leg.origin || null,
    destination: leg.destination || null,
    origin_place_id: leg.origin_place_id || null,
    destination_place_id: leg.destination_place_id || null,
    origin_endpoint: origin,
    destination_endpoint: destination,
    plottable: origin.latitude !== null && destination.latitude !== null,
    // "Is anything about this leg's geography unresolved?" — one boolean for the
    // location-needed queue, so the queue and the map agree by construction.
    needs_location: origin.state === "unknown" || destination.state === "unknown",
  };
}

/* ── write side ───────────────────────────────────────────────────────────── */

/** Leg types that describe an ACTIVITY at a place rather than a movement between
 *  two. Their destination is optional by nature — a customs clearance happens at
 *  one location, and demanding a second would be asking for invented data. */
const SINGLE_POINT_LEGS = new Set(["CUSTOMS", "WAREHOUSE", "OTHER"]);

/** A leg type's own label, for a validation message a person can act on. */
const LEG_LABEL = {
  PICKUP: "Pickup",
  MAIN_CARRIAGE: "Main carriage",
  CUSTOMS: "Customs",
  INLAND_TRANSIT: "Inland transit",
  WAREHOUSE: "Warehouse",
  FINAL_DELIVERY: "Final delivery",
  OTHER: "Other",
};

const legLabel = (type) => LEG_LABEL[type] || type;

/**
 * Every place a leg names must be a place we know, and each leg must make sense
 * as a movement.
 *
 * SAME RULE AS THE DOSSIER'S OWN ORIGIN AND DESTINATION, and for the same
 * reason: this is where a route on the meeting-room map comes from. The
 * difference is that a leg may legitimately carry NO location at all — an
 * optional customs leg on a file whose broker has not confirmed where it will
 * clear — so blank is allowed and unverified is not.
 *
 * Errors are keyed by leg INDEX (`legs.0.origin`), which is what lets the editor
 * mark the offending row rather than showing one message above the whole form.
 */
const DOOR_END = { PICKUP: "origin", FINAL_DELIVERY: "destination" };

async function assertLegsResolvable(client, legs, { only = null } = {}) {
  // `only` narrows the check to the legs a write actually touched. Adding a leg
  // must not fail because an OLDER leg carries legacy free text from before the
  // picker existed: that leg is not what the operator just did, and refusing the
  // new one for it would make the file uneditable until somebody found it.
  const checked = (i) => !only || only.has(i);
  const wanted = [];
  (legs || []).forEach((l, i) => {
    if (!checked(i) || l.source === "TEMPLATE") return;
    if (l.origin) wanted.push(l.origin);
    if (l.destination) wanted.push(l.destination);
  });
  const resolved = wanted.length ? await geoPlace.resolveVerified(client, wanted) : new Map();
  // Where the route already goes: a leg that joins it names a place the file has.
  const onRoute = new Set((legs || []).filter((l, i) => l.source === "TEMPLATE" || !checked(i))
    .flatMap((l) => [l.origin, l.destination]).filter(Boolean).map(geoPlace.normalise));

  const fields = {};
  (legs || []).forEach((l, i) => {
    if (!checked(i)) return;
    // A base leg's places are the FILE's places, verified by shipment_details
    // when the file was saved. They are not the itinerary's to refuse, and an
    // old file with a legacy POL must still be able to take an added leg.
    const base = l.source === "TEMPLATE";
    const check = (side) => {
      if (base) return;
      const value = l[side];
      if (!value) return;
      // An explicit place reference is proof in itself — the editor sends both
      // the id and the name, and the id came from the picker.
      if (l[`${side}_place_id`]) return;
      if (resolved.get(String(value).trim())) return;
      // A door may be kept as typed: the truck goes where no map has an address.
      if (DOOR_END[l.leg_type] === side || onRoute.has(geoPlace.normalise(value))) return;
      fields[`legs.${i}.${side}`] = [
        `"${value}" is not a place in the catalogue yet. Pick it from the place search, or add it there first.`,
      ];
    };
    check("origin");
    check("destination");

    // A movement leg with an origin and no destination (or the reverse) cannot be
    // drawn and cannot be planned against. Activity legs are exempt by nature.
    if (!base && !SINGLE_POINT_LEGS.has(l.leg_type)) {
      const hasOrigin = !!(l.origin || l.origin_place_id);
      const hasDestination = !!(l.destination || l.destination_place_id);
      if (hasOrigin !== hasDestination) {
        fields[`legs.${i}.${hasOrigin ? "destination" : "origin"}`] = [
          `${legLabel(l.leg_type)} moves cargo between two places — give it both ends, or leave both blank until they are known.`,
        ];
      }
    }

    if (l.planned_departure && l.planned_arrival && l.planned_arrival < l.planned_departure) {
      fields[`legs.${i}.planned_arrival`] = ["Planned arrival cannot be before planned departure."];
    }
    if (l.actual_departure && l.actual_arrival && l.actual_arrival < l.actual_departure) {
      fields[`legs.${i}.actual_arrival`] = ["Actual arrival cannot be before actual departure."];
    }
  });

  const keys = Object.keys(fields);
  if (keys.length) {
    throw new AppError(
      "ITINERARY_INVALID",
      keys.length === 1
        ? "One leg needs attention before this itinerary can be saved."
        : `${keys.length} legs need attention before this itinerary can be saved.`,
      422,
      fields,
    );
  }
}

/* ── the base route and the legs added to it ──────────────────────────────── */

/** What a stored leg carries that the FILE does not decide: how the leg is going,
 *  not where it goes. Kept across a recompute so a main carriage marked In
 *  progress with an actual departure does not reset when the POD is corrected. */
const EXEC_FIELDS = [
  "itinerary_leg_id", "dossier_id", "status", "planned_departure", "planned_arrival",
  "actual_departure", "actual_arrival", "provider_id", "provider_name", "notes",
  "milestone_instance_id",
];

const pick = (row, keys) => {
  const out = {};
  if (row) keys.forEach((k) => { if (row[k] !== undefined) out[k] = row[k]; });
  return out;
};

const isBase = (l) => l && l.source === "TEMPLATE";
const hasPlace = (l) => !!(l && (l.origin || l.origin_place_id || l.destination || l.destination_place_id));
const fold = (v) => String(v || "").trim().toLowerCase();

/** Same place? By reference when both sides carry one, by name otherwise: a
 *  legacy leg has text and no id, and it is still the same Douala. */
function samePlace(a, b) {
  if (!a || !b) return false;
  if (a.id && b.id) return a.id === b.id;
  return !!fold(a.name) && fold(a.name) === fold(b.name);
}

/** Where a list of legs starts and ends, counting MOVEMENTS only: a customs stop
 *  happens at the port and is not where the route ends. */
function routeEnds(legs) {
  const moves = (legs || []).filter(
    (l) => !SINGLE_POINT_LEGS.has(l.leg_type) && (l.destination || l.destination_place_id),
  );
  if (!moves.length) return { start: null, end: null };
  const first = moves[0];
  const last = moves[moves.length - 1];
  return {
    start: { name: first.origin || null, id: first.origin_place_id || null },
    end: { name: last.destination || null, id: last.destination_place_id || null },
  };
}

/**
 * Merge what is stored (or what a client sent) with the base the file implies.
 *
 * Pure, so every rule below is pinned by a unit test rather than by a database.
 *
 *   1. BASE COMES FROM THE FILE. Each leg the template walk produces with a place
 *      becomes a base leg. A stored TEMPLATE leg of the same type (nth of its
 *      type, in order) lends it its status, dates, carrier and id; its PLACES
 *      are the file's. A blank template leg (the file names nothing for it) is
 *      not drawn at all.
 *   2. NOTHING AN OPERATOR WROTE IS DROPPED. A stored TEMPLATE leg with places
 *      and no base counterpart (hand-filled in the old editor, or the template
 *      changed) is kept as an added leg, which the operator can remove.
 *   3. ADDED LEGS KEEP THEIR SIDE. Before the base if they were stored before
 *      it, after otherwise. A file that never had a stored base (the two that
 *      lost their route) has nothing to measure against, so a Pickup goes before
 *      and everything else after. With no base at all, the order is untouched.
 *   4. THE ROUTE STAYS JOINED. When the base's end moves (the POD corrected from
 *      Douala to Kribi), an added leg that started at the OLD end now starts at
 *      the new one; the same for a leg that ran INTO the old start. A leg pointed
 *      anywhere else is left exactly where the operator put it.
 */
function reconcile(current, computed) {
  const legs = Array.isArray(current) ? current : [];
  const plan = Array.isArray(computed) ? computed : [];

  const storedBase = legs.map((l, i) => ({ l, i })).filter(({ l }) => isBase(l));
  const used = new Set();
  const anchors = [];
  const orphans = [];
  const base = [];
  const seen = {};

  plan.forEach((c) => {
    const n = (seen[c.leg_type] = (seen[c.leg_type] || 0) + 1);
    const match = storedBase.filter(({ l }) => l.leg_type === c.leg_type)[n - 1] || null;
    if (match) used.add(match.i);
    if (!hasPlace(c)) {
      if (match && hasPlace(match.l)) orphans.push({ l: { ...match.l, source: "MANUAL" }, i: match.i });
      return;
    }
    const s = match ? match.l : null;
    // A place the file names by text only (the delivery place has no id column)
    // keeps the id the stored leg already resolved for that same name.
    const idFor = (side) =>
      c[`${side}_place_id`] ||
      (s && c[side] && fold(c[side]) === fold(s[side]) ? s[`${side}_place_id`] || null : null);
    base.push({
      ...pick(s, EXEC_FIELDS),
      leg_type: c.leg_type,
      // The operator's mode survives: a project-cargo main carriage templated as
      // LAND that is really a chartered vessel is SEA, and the tower filters on it.
      mode: (s && s.mode) || c.mode || "OTHER",
      status: (s && s.status) || "PLANNED",
      is_optional: c.is_optional === true,
      source: "TEMPLATE",
      origin: c.origin || null,
      destination: c.destination || null,
      origin_place_id: idFor("origin"),
      destination_place_id: idFor("destination"),
    });
    if (match) anchors.push(match);
  });
  storedBase.forEach(({ l, i }) => {
    if (!used.has(i) && hasPlace(l)) orphans.push({ l: { ...l, source: "MANUAL" }, i });
  });

  const added = legs
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => !isBase(l))
    .concat(orphans)
    .sort((a, b) => a.i - b.i);

  const before = [];
  const after = [];
  if (anchors.length) {
    const at = Math.min(...anchors.map((a) => a.i));
    added.forEach(({ l, i }) => (i < at ? before : after).push({ ...l }));
  } else if (base.length) {
    added.forEach(({ l }) => (l.leg_type === "PICKUP" ? before : after).push({ ...l }));
  } else {
    added.forEach(({ l }) => after.push({ ...l }));
  }

  const was = routeEnds(anchors.map((a) => a.l));
  const now = routeEnds(base);
  if (was.end && now.end && !samePlace(was.end, now.end)) {
    after.forEach((l) => {
      if (samePlace({ name: l.origin, id: l.origin_place_id }, was.end)) {
        l.origin = now.end.name;
        l.origin_place_id = now.end.id;
      }
    });
  }
  if (was.start && now.start && !samePlace(was.start, now.start)) {
    before.forEach((l) => {
      if (samePlace({ name: l.destination, id: l.destination_place_id }, was.start)) {
        l.destination = now.start.name;
        l.destination_place_id = now.start.id;
      }
    });
  }

  return [...before, ...base, ...after];
}

/**
 * 0673's template shapes (15761's for a rail transit), in code, because 0673
 * never reached most tenants.
 *
 * Service types are created by the 9080 SEED, and provisioning (and every
 * sandbox wipe) runs every migration first and the seeds after. So 0673's UPDATE
 * ran against an empty `service_type` table and every service type but rail
 * (seeded by a migration, 11743) has `itinerary_template = '[]'`. That is why
 * files opened with no legs at all, and why a base derived only from the column
 * came out empty (report of 08/12/2026, second half). A tenant's own template,
 * when it has one, still wins.
 */
const DEFAULT_TEMPLATES = {
  SEA_FREIGHT_IMPORT: [{ leg_type: "MAIN_CARRIAGE", mode: "SEA" }, { leg_type: "CUSTOMS", mode: "OTHER", is_optional: true }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  SEA_FREIGHT_EXPORT: [{ leg_type: "MAIN_CARRIAGE", mode: "SEA" }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  AIR_FREIGHT_IMPORT: [{ leg_type: "MAIN_CARRIAGE", mode: "AIR" }, { leg_type: "CUSTOMS", mode: "OTHER", is_optional: true }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  AIR_FREIGHT_EXPORT: [{ leg_type: "MAIN_CARRIAGE", mode: "AIR" }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  HINTERLAND_TRANSIT: [{ leg_type: "INLAND_TRANSIT", mode: "LAND" }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  INLAND_TRANSPORTATION: [{ leg_type: "PICKUP", mode: "LAND" }, { leg_type: "INLAND_TRANSIT", mode: "LAND" }, { leg_type: "FINAL_DELIVERY", mode: "LAND" }],
  END_TO_END_AIR_FREIGHT: [{ leg_type: "PICKUP", mode: "LAND" }, { leg_type: "MAIN_CARRIAGE", mode: "AIR" }, { leg_type: "CUSTOMS", mode: "OTHER" }, { leg_type: "FINAL_DELIVERY", mode: "LAND" }],
  END_TO_END_SEA_FREIGHT: [{ leg_type: "PICKUP", mode: "LAND" }, { leg_type: "MAIN_CARRIAGE", mode: "SEA" }, { leg_type: "CUSTOMS", mode: "OTHER" }, { leg_type: "FINAL_DELIVERY", mode: "LAND" }],
  PROJECT_CARGO: [{ leg_type: "MAIN_CARRIAGE", mode: "LAND", is_optional: true }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  RAIL_TRANSPORTATION: [{ leg_type: "PICKUP", mode: "LAND", is_optional: true }, { leg_type: "MAIN_CARRIAGE", mode: "RAIL" }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  RAIL_HINTERLAND_TRANSIT: [{ leg_type: "MAIN_CARRIAGE", mode: "RAIL" }, { leg_type: "CUSTOMS", mode: "OTHER", is_optional: true }, { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true }],
  END_TO_END_RAIL_FREIGHT: [{ leg_type: "PICKUP", mode: "LAND" }, { leg_type: "MAIN_CARRIAGE", mode: "RAIL" }, { leg_type: "CUSTOMS", mode: "OTHER" }, { leg_type: "FINAL_DELIVERY", mode: "LAND" }],
};

/**
 * The mode of a POL→POD leg a template does not declare. POL and POD are ports
 * of loading and discharge, so it is a vessel unless the key says air or rail:
 * then they are airports or stations. A road transit's POL→POD is the inbound
 * sailing, not its own road leg.
 */
function mainCarriageMode(key) {
  const mode = serviceScope.modeFromKey(key);
  return mode === "AIR" || mode === "RAIL" ? mode : "SEA";
}

/**
 * The template a file's base route is walked from.
 *
 * The tenant's own column first, then 0673's shape for the key, then a generic
 * door-to-door shape for a service type a tenant invented. And whatever the
 * template says, a file that names BOTH a POL and a POD gets that leg drawn: the
 * Control Tower drew POL→POD for every file before it had legs, so a base that
 * shows less than that is the route disappearing again. Hinterland transit is
 * the case: its template starts at the POD (the port of entry), and its
 * Shanghai → Douala sailing vanished from the map the moment the file got a leg.
 */
function templateFor(row) {
  const key = String((row && row.service_type_key) || "").toUpperCase();
  const own = row && Array.isArray(row.itinerary_template) ? row.itinerary_template : [];
  let tpl = own.length
    ? own
    : DEFAULT_TEMPLATES[key] || [
      { leg_type: "PICKUP", mode: "LAND", is_optional: true },
      { leg_type: "MAIN_CARRIAGE", mode: mainCarriageMode(key), is_optional: true },
      { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true },
    ];
  const pol = row && row.pol;
  const pod = row && row.pod;
  if (pol && pod && fold(pol) !== fold(pod) && !tpl.some((t) => t && t.leg_type === "MAIN_CARRIAGE")) {
    let at = 0;
    while (at < tpl.length && tpl[at] && tpl[at].leg_type === "PICKUP") at += 1;
    tpl = [...tpl.slice(0, at), { leg_type: "MAIN_CARRIAGE", mode: mainCarriageMode(key) }, ...tpl.slice(at)];
  }
  return tpl;
}

/** Each file's base route, keyed by dossier id. Best-effort: a tenant missing a
 *  column still shows its stored legs, it just gets no base on top. */
async function basesFor(client, dossierIds) {
  const out = new Map();
  let rows = [];
  try {
    rows = await repo.baseContexts(client, dossierIds);
  } catch (err) {
    logger.warn({ err }, "[itinerary] file places not readable; base route not derived");
    return out;
  }
  rows.forEach((r) => {
    if (r && r.dossier_id) out.set(r.dossier_id, legsFromTemplate(templateFor(r), r));
  });
  return out;
}

const GEO_FIELDS = ["place_name", "latitude", "longitude", "kind", "unlocode", "verified_at", "is_reference_point"];

/**
 * Attach each endpoint's catalogue row, so `projectLeg` can say whether it is
 * plottable. A base leg is built in memory and never went through the repo's
 * join, and an added leg that followed a moved POD points at a new place, so the
 * join columns are rebuilt here for every leg: one lookup for the whole page.
 *
 * A base leg's text with no id (the delivery place has no id column) is matched
 * against the catalogue LOCALLY. It never geocodes, for the same reason the write
 * path does not: a lookup that reaches a provider on a miss invents coordinates.
 */
async function hydrate(client, legs) {
  const names = [];
  legs.forEach((l) => {
    if (!isBase(l)) return;
    ["origin", "destination"].forEach((side) => {
      if (l[side] && !l[`${side}_place_id`]) names.push(l[side]);
    });
  });
  if (names.length) {
    try {
      const found = await geoPlace.resolveVerified(client, names);
      legs.forEach((l) => {
        if (!isBase(l)) return;
        ["origin", "destination"].forEach((side) => {
          const hit = l[side] && !l[`${side}_place_id`] ? found.get(String(l[side]).trim()) : null;
          if (hit && hit.geo_place_id) l[`${side}_place_id`] = hit.geo_place_id;
        });
      });
    } catch (err) {
      logger.warn({ err }, "[itinerary] catalogue lookup for base legs failed");
    }
  }

  const ids = [...new Set(legs.flatMap((l) => [l.origin_place_id, l.destination_place_id]).filter(Boolean))];
  if (!ids.length) return legs;
  let byId;
  try {
    byId = new Map((await geoRepo.findByIds(client, ids)).map((r) => [r.geo_place_id, r]));
  } catch (err) {
    // The repo's own join is still on every stored leg, so a stored route draws.
    logger.warn({ err }, "[itinerary] place lookup failed; using stored join");
    return legs;
  }
  return legs.map((l) => {
    const out = { ...l };
    ["origin", "destination"].forEach((side) => {
      const p = byId.get(l[`${side}_place_id`]);
      GEO_FIELDS.forEach((f) => {
        const col = f === "place_name" ? "name" : f;
        out[`${side}_${f}`] = p ? p[col] : null;
      });
    });
    return out;
  });
}

/** The legs as stored, merged with each file's base. The wire shape, unprojected. */
async function currentFor(client, dossierIds) {
  const rows = await repo.listForDossiers(client, dossierIds);
  const bases = await basesFor(client, dossierIds);
  const stored = new Map();
  rows.forEach((r) => {
    if (!stored.has(r.dossier_id)) stored.set(r.dossier_id, []);
    stored.get(r.dossier_id).push(r);
  });
  const out = new Map();
  dossierIds.forEach((id) => {
    const legs = reconcile(stored.get(id) || [], bases.get(id) || []).map((l) => ({ ...l, dossier_id: id }));
    if (legs.length) out.set(id, legs);
  });
  return { merged: out, stored };
}

/** Legs for many dossiers, grouped by dossier id: the Control Tower's shape. */
async function forDossiers(client, dossierIds) {
  const ids = [...new Set((dossierIds || []).filter(Boolean))];
  const byDossier = new Map();
  if (!ids.length) return byDossier;
  const { merged } = await currentFor(client, ids);
  const all = [...merged.values()].flat();
  const hydrated = await hydrate(client, all);
  hydrated.forEach((l) => {
    const leg = projectLeg(l);
    if (!byDossier.has(leg.dossier_id)) byDossier.set(leg.dossier_id, []);
    byDossier.get(leg.dossier_id).push(leg);
  });
  return byDossier;
}

async function list(client, dossierId) {
  return (await forDossiers(client, [dossierId])).get(dossierId) || [];
}

/**
 * Persist a merged itinerary.
 *
 * PLACE REFERENCES ARE FILLED FROM THE CATALOGUE, not geocoded. The value must
 * already BE a catalogue place (validated above) and the id is looked up locally.
 *
 * Ids are kept only when they were this file's: `repo.replace` re-inserts with
 * the id it is given so a leg keeps its identity across a save, and an id from
 * another file would collide on the primary key.
 */
async function write(client, dossierId, legs, { only = null, storedIds = new Set() } = {}) {
  await assertLegsResolvable(client, legs, { only });

  const wanted = (legs || [])
    .flatMap((l) => [!l.origin_place_id && l.origin, !l.destination_place_id && l.destination])
    .filter(Boolean);
  const found = wanted.length ? await geoPlace.resolveVerified(client, wanted) : new Map();
  const resolved = (legs || []).map((l) => {
    const idOf = (side) => {
      if (l[`${side}_place_id`]) return l[`${side}_place_id`];
      const hit = l[side] ? found.get(String(l[side]).trim()) : null;
      return (hit && hit.geo_place_id) || null;
    };
    const keepId = l.itinerary_leg_id && storedIds.has(l.itinerary_leg_id);
    return {
      ...l,
      itinerary_leg_id: keepId ? l.itinerary_leg_id : undefined,
      origin_place_id: idOf("origin"),
      destination_place_id: idOf("destination"),
    };
  });

  await repo.replace(client, dossierId, resolved);
  return list(client, dossierId);
}

async function loadOne(client, dossierId) {
  const { merged, stored } = await currentFor(client, [dossierId]);
  const rows = stored.get(dossierId) || [];
  return {
    legs: merged.get(dossierId) || [],
    rows,
    storedIds: new Set(rows.map((r) => r.itinerary_leg_id).filter(Boolean)),
  };
}

/**
 * Save a whole itinerary (PUT). Whatever the body holds, the base is recomputed
 * from the file on top of it, so a client that sends only the leg it added (an
 * older cached editor does exactly that) adds a leg instead of erasing the route.
 */
async function replace(client, dossierId, legs) {
  await assertOpen(client, dossierId);
  const incoming = (legs || []).map((l) => ({ ...l, source: l.source === "TEMPLATE" ? "TEMPLATE" : "MANUAL" }));
  const bases = await basesFor(client, [dossierId]);
  const merged = reconcile(incoming, bases.get(dossierId) || []);
  const { storedIds } = await loadOne(client, dossierId);
  // Every leg the client sent is validated, in its merged position.
  return write(client, dossierId, merged, { storedIds });
}

/** A completed or cancelled file keeps the route it closed with, like its boxes. */
const assertOpen = async (client, dossierId) => assertOpenFile(await repo.fileStatus(client, dossierId));

/** Leg type an added leg is stored as, by which side of the base it sits on. */
const ADDED_TYPE = { before: "PICKUP", after: "FINAL_DELIVERY" };

const invalid = (fields) =>
  new AppError(
    "ITINERARY_INVALID",
    Object.keys(fields).length === 1
      ? "One field needs attention before this leg can be saved."
      : `${Object.keys(fields).length} fields need attention before this leg can be saved.`,
    422,
    fields,
  );

/**
 * Add one leg, before or after the route. Append-only: nothing already on the
 * file is rewritten except by `reconcile`'s own rules, so adding a leg can no
 * longer cost the route it is being added to.
 */
async function addLeg(client, dossierId, input = {}) {
  await assertOpen(client, dossierId);
  const position = input.position === "before" ? "before" : "after";
  const leg = {
    leg_type: ADDED_TYPE[position],
    mode: input.mode || "LAND",
    status: "PLANNED",
    source: "MANUAL",
    is_optional: false,
    origin: input.origin || null,
    origin_place_id: input.origin_place_id || null,
    destination: input.destination || null,
    destination_place_id: input.destination_place_id || null,
    planned_departure: input.planned_departure || null,
    planned_arrival: input.planned_arrival || null,
    provider_id: input.provider_id || null,
    notes: input.notes || null,
  };

  const fields = {};
  if (!leg.origin && !leg.origin_place_id) fields.origin = ["Pick where this leg starts."];
  if (!leg.destination && !leg.destination_place_id) fields.destination = ["Pick where this leg ends."];
  if (!Object.keys(fields).length && samePlace(
    { name: leg.origin, id: leg.origin_place_id },
    { name: leg.destination, id: leg.destination_place_id },
  )) {
    fields.destination = ["A leg goes somewhere: pick a different place from where it starts."];
  }
  if (Object.keys(fields).length) throw invalid(fields);

  const { legs, storedIds } = await loadOne(client, dossierId);
  const next = position === "before" ? [leg, ...legs] : [...legs, leg];
  const at = position === "before" ? 0 : next.length - 1;
  return forTheForm(at, () => write(client, dossierId, next, { only: new Set([at]), storedIds }));
}

/**
 * A one-leg form shows `origin`, not `legs.3.origin`. The write validates the
 * merged list, so its errors are keyed by position in it; this strips the prefix
 * for the one leg the request was about.
 */
async function forTheForm(at, run) {
  try {
    return await run();
  } catch (err) {
    if (err && err.code === "ITINERARY_INVALID" && err.details) {
      const prefix = `legs.${at}.`;
      const rekeyed = {};
      Object.entries(err.details).forEach(([k, v]) => {
        rekeyed[k.startsWith(prefix) ? k.slice(prefix.length) : k] = v;
      });
      throw invalid(rekeyed);
    }
    throw err;
  }
}

/** What an added leg's row may change. Its places are not here on purpose: a
 *  wrong place is Remove and add again, which is two clicks and cannot leave a
 *  half-moved leg on the map. */
const EDITABLE = [
  "status", "planned_departure", "planned_arrival", "actual_departure", "actual_arrival",
  "provider_id", "notes", "mode",
];

async function findAdded(client, dossierId, legId) {
  const loaded = await loadOne(client, dossierId);
  const index = loaded.legs.findIndex((l) => l.itinerary_leg_id === legId);
  if (index < 0) throw new AppError("ITINERARY_LEG_NOT_FOUND", "That leg is no longer on this file. Refresh to see its route.", 404);
  if (isBase(loaded.legs[index])) {
    throw new AppError(
      "ITINERARY_LEG_LOCKED",
      "This leg follows the file. Change the file's places in Details and it moves with them.",
      422,
    );
  }
  return { ...loaded, index };
}

async function updateLeg(client, dossierId, legId, patch = {}) {
  await assertOpen(client, dossierId);
  const { legs, index, storedIds } = await findAdded(client, dossierId, legId);
  const changes = pick(patch, EDITABLE);
  const next = legs.map((l, i) => (i === index ? { ...l, ...changes } : l));
  return forTheForm(index, () => write(client, dossierId, next, { only: new Set([index]), storedIds }));
}

async function removeLeg(client, dossierId, legId) {
  await assertOpen(client, dossierId);
  const { legs, index, storedIds } = await findAdded(client, dossierId, legId);
  return write(client, dossierId, legs.filter((_, i) => i !== index), { only: new Set(), storedIds });
}

/**
 * Bring the stored legs in line with the file. Called when a file opens and
 * whenever its places change, so the SQL that reads stored legs directly (the
 * tower's mode, the public corridors) agrees with what the screens show.
 * Best-effort, like the seeding it replaces: a file must save even when its
 * itinerary cannot be rewritten.
 */
async function sync(client, dossierId) {
  try {
    const { legs, rows, storedIds } = await loadOne(client, dossierId);
    const wire = (some) => JSON.stringify(some.map((l) => [
      l.leg_type, l.mode, l.source, l.origin || null, l.destination || null,
      l.origin_place_id || null, l.destination_place_id || null,
    ]));
    if (wire(legs) === wire(rows)) return;
    await write(client, dossierId, legs, { only: new Set(), storedIds });
  } catch (err) {
    logger.warn({ err, dossierId }, "[itinerary] base route not synced to the file");
  }
}

/**
 * Where each leg type starts and ends, in terms of the dossier's OWN place
 * columns. `null` means "this leg type has no opinion" and the walk below falls
 * back to where the cargo currently is.
 *
 * These four columns are the whole geographic vocabulary of a file, and 0678
 * finished giving every freight service type a field for each one it needs:
 *
 *   place_receipt   COLLECTION      the shipper's door
 *   pol             ORIGIN          the main carriage's start
 *   pod             DESTINATION     …its end (ROUTE_VIA on a door-to-door file)
 *   place_delivery  FINAL_DELIVERY  the consignee's door
 */
const LEG_ENDS = {
  PICKUP: ["place_receipt", "pol"],
  MAIN_CARRIAGE: ["pol", "pod"],
  INLAND_TRANSIT: ["pod", "place_delivery"],
  FINAL_DELIVERY: ["pod", "place_delivery"],
};

/**
 * Instantiate a service type's template onto a new file.
 *
 * Called from `operations_file` at promotion. Legs are marked `source:'TEMPLATE'`
 * so the editor can say where they came from and the required-leg rule knows
 * which ones it may insist on.
 *
 * ── THE WALK, AND WHY IT IS A WALK ──────────────────────────────────────────
 *
 * This used to fill the main carriage from POL/POD and leave every other leg
 * blank. That was defensible while POL and POD were the only verified places a
 * file had — but it meant a door-to-door file opened with four of its five legs
 * empty, and the create wizard grew its own "collect from the shipper" and
 * "deliver to the consignee" pickers to compensate. Those pickers then APPENDED
 * legs, on top of the ones the template had already produced: two PICKUPs, two
 * FINAL_DELIVERYs, and a delivery address that could differ between the dossier
 * column and the leg.
 *
 * So the template is instantiated as a JOURNEY instead. A cursor follows the
 * cargo, each leg starts where the last one ended, and a leg's own preference
 * (`LEG_ENDS`) overrides the cursor when the file names the place — an inland
 * transit begins at the port of entry, not back at the load port. Every place
 * comes from a field an operator filled in once, so the wizard has nothing left
 * to ask and the itinerary cannot disagree with the file.
 *
 * ── THE TWO RULES THAT KEEP IT HONEST ───────────────────────────────────────
 *
 *   1. BOTH ENDS OR NEITHER. `assertLegsResolvable` refuses a movement leg with
 *      one end, and rightly: half a leg cannot be drawn or planned against. So a
 *      leg whose target the file does not name stays entirely blank rather than
 *      carrying a dangling origin.
 *   2. A LEG THAT MOVES NOTHING GETS NO PLACES. When a leg's target is where the
 *      cargo already is, filling it would draw a second line between the same two
 *      points — which is what a hinterland file would get, its optional
 *      FINAL_DELIVERY duplicating the inland transit that already ends at the
 *      final destination.
 *
 * Activity legs (customs, warehousing) are pinned to where the cargo is and carry
 * no destination: a clearance happens at one place, and inventing a second end so
 * the shape matches a movement leg is how a customs leg ends up drawn as a
 * journey. `SINGLE_POINT_LEGS` exempts them from rule 1.
 *
 * Every place named here has already been verified by `shipment_details`
 * (a movement file cannot be opened otherwise), so the seeded route is plottable
 * on first render rather than after somebody edits it.
 */
function legsFromTemplate(template, dossier) {
  const place = (column) => {
    const value = dossier && dossier[column];
    const text = value === null || value === undefined ? "" : String(value).trim();
    return text || null;
  };
  // The file's own place REFERENCES ride with the names. Seeding used to pass
  // names only, so a POL whose text differed from its catalogue key by a comma
  // failed the whole itinerary, silently, and the file opened with no route.
  const ID_COLUMN = { pol: "pol_place_id", pod: "pod_place_id" };
  const idOf = (name) => {
    if (!name || !dossier) return null;
    for (const [col, idCol] of Object.entries(ID_COLUMN)) {
      if (place(col) === name && dossier[idCol]) return dossier[idCol];
    }
    return null;
  };
  // Where the cargo starts: the shipper's door when the file names one, else the
  // load port. A file that names neither has no geography yet and every leg comes
  // out blank, which is the correct answer rather than a guess.
  let cursor = place("place_receipt") || place("pol");

  return (Array.isArray(template) ? template : []).map((t) => {
    const leg = {
      leg_type: t.leg_type,
      mode: t.mode || "OTHER",
      is_optional: t.is_optional === true,
      status: "PLANNED",
      source: "TEMPLATE",
      origin: null,
      destination: null,
      origin_place_id: null,
      destination_place_id: null,
    };

    if (SINGLE_POINT_LEGS.has(t.leg_type)) {
      // Pinned to where the cargo is, and no further: the cursor does not move,
      // because clearing customs is not a movement.
      leg.origin = cursor;
      leg.origin_place_id = idOf(cursor);
      return leg;
    }

    const ends = LEG_ENDS[t.leg_type];
    if (!ends) return leg;
    const from = place(ends[0]) || cursor;
    const to = place(ends[1]);
    if (!from || !to) return leg;
    // Rule 2, and it is checked against the CURSOR rather than against `from`:
    // a hinterland file's optional final delivery prefers to start at the port of
    // entry, but its inland transit has already carried the cargo to the final
    // destination — so the test that matters is "has the cargo arrived", not
    // "are this leg's two ends different".
    if (to === cursor || to === from) return leg;

    leg.origin = from;
    leg.destination = to;
    leg.origin_place_id = idOf(from);
    leg.destination_place_id = idOf(to);
    cursor = to;
    return leg;
  });
}

module.exports = {
  list,
  forDossiers,
  replace,
  addLeg,
  updateLeg,
  removeLeg,
  sync,
  reconcile,
  templateFor,
  legsFromTemplate,
  projectLeg,
  LEG_TYPES: repo.LEG_TYPES,
  MODES: repo.MODES,
  STATUSES: repo.STATUSES,
  SOURCES: repo.SOURCES,
  LEG_LABEL,
};
