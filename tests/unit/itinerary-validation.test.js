/**
 * The itinerary's write path: verified places, structural legs, date order, and
 * the transaction that stops a failed save destroying the route.
 *
 * ── THE ONE THAT MATTERS MOST ───────────────────────────────────────────────
 *
 * `replace` is a DELETE followed by INSERTs, and it was neither wrapped in a
 * transaction nor validated. So a leg that violated a CHECK constraint on insert
 * left the dossier with NO ITINERARY AT ALL — the whole route silently gone,
 * while the operator looked at a save error that said nothing about it. The
 * "rolls back" tests below are that fix.
 *
 * ── THE SECOND ──────────────────────────────────────────────────────────────
 *
 * Saving used to call `geoPlace.resolveMany`, which reaches Geoapify on a miss.
 * So an itinerary could silently invent a coordinate for a mistyped place — the
 * exact failure the dossier's own save path was fixed to stop. A leg's place must
 * now already BE in the catalogue, and the lookup is local.
 */
"use strict";

jest.mock("../../src/services/geoapify.service", () => ({
  searchPlaces: jest.fn(),
  forwardGeocode: jest.fn(),
  MAX_RESULTS: 10,
  MIN_QUERY_CHARS: 3,
}));

const fs = require("fs");
const path = require("path");
const geoapify = require("../../src/services/geoapify.service");
const itinerary = require("../../src/modules/operations/itinerary/itinerary.service");
const repo = require("../../src/modules/operations/geo_place/geo_place.repo");

/** The catalogue, as `query_key -> display name`. */
const CATALOGUE = new Map([
  ["douala", "Douala"],
  ["shanghai", "Shanghai"],
  ["yaounde", "Yaoundé"],
  ["antwerp", "Antwerp"],
]);

/**
 * A tenant client modelling the four queries this path issues: the catalogue
 * lookup, the service type's template, the DELETE and the INSERT. Throws on
 * anything else, so a new query cannot silently return nothing.
 */
function fakeClient({
  template = [],
  failOnInsertSeq = null,
  known = CATALOGUE,
  dossier = null,
  rows = [],
  status = "OPEN",
} = {}) {
  const state = { sql: [], inserted: [], deleted: 0, tx: [], rows: [...rows] };
  return {
    state,
    async query(sql, params = []) {
      const s = String(sql).replace(/\s+/g, " ").trim();
      state.sql.push(s);

      if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(s)) {
        state.tx.push(s.toUpperCase());
        return { rows: [] };
      }
      if (/FROM geo_place WHERE query_key = ANY/i.test(s)) {
        return {
          rows: params[0]
            .filter((k) => known.has(k))
            .map((k) => ({
              geo_place_id: `gp-${k}`,
              query_key: k,
              name: known.get(k),
              latitude: "4.0",
              longitude: "9.7",
              verified_at: "2026-01-01T00:00:00.000Z",
            })),
        };
      }
      if (/FROM geo_place WHERE geo_place_id = ANY/i.test(s)) {
        return {
          rows: params[0]
            .filter((id) => known.has(String(id).replace(/^gp-/, "")))
            .map((id) => ({
              geo_place_id: id,
              name: known.get(String(id).replace(/^gp-/, "")),
              latitude: "4.0",
              longitude: "9.7",
              verified_at: "2026-01-01T00:00:00.000Z",
            })),
        };
      }
      if (/^SELECT status FROM dossier/i.test(s)) return { rows: [{ status }] };
      if (/itinerary_template FROM dossier/i.test(s)) {
        // Without a `dossier` the row carries no id, so no base is derived and
        // the write path is exercised on exactly the legs the test sends.
        return {
          rows: [
            dossier
              ? { dossier_id: "d-1", ...dossier, itinerary_template: template }
              : { itinerary_template: template },
          ],
        };
      }
      if (/^DELETE FROM dossier_itinerary_leg/i.test(s)) {
        state.deleted += 1;
        state.rows = [];
        return { rows: [] };
      }
      if (/^INSERT INTO dossier_itinerary_leg/i.test(s)) {
        const seq = params[1];
        if (failOnInsertSeq !== null && seq === failOnInsertSeq) {
          const err = new Error(
            'new row for relation "dossier_itinerary_leg" violates check constraint',
          );
          err.code = "23514";
          throw err;
        }
        state.inserted.push({
          seq,
          leg_type: params[2],
          mode: params[3],
          origin: params[4],
          destination: params[5],
          origin_place_id: params[6],
          destination_place_id: params[7],
          status: params[12],
          source: params[16],
          itinerary_leg_id: params[18],
        });
        state.rows.push({
          itinerary_leg_id: params[18] || `l-${seq}`,
          dossier_id: params[0],
          seq,
          leg_type: params[2],
          mode: params[3],
          origin: params[4],
          destination: params[5],
          origin_place_id: params[6],
          destination_place_id: params[7],
          planned_departure: params[8],
          planned_arrival: params[9],
          actual_departure: params[10],
          actual_arrival: params[11],
          status: params[12],
          notes: params[14],
          source: params[16],
          is_optional: params[15],
        });
        return { rows: [] };
      }
      if (/FROM dossier_itinerary_leg l/i.test(s)) return { rows: state.rows };
      throw new Error("fakeClient: unmodelled SQL: " + s.slice(0, 140));
    },
  };
}

const leg = (over = {}) => ({
  leg_type: "MAIN_CARRIAGE",
  mode: "SEA",
  origin: "Shanghai",
  destination: "Douala",
  ...over,
});

beforeEach(() => jest.clearAllMocks());

describe("places on a leg", () => {
  test("a catalogue place is accepted and its reference filled in", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [leg()]);
    expect(c.state.inserted[0]).toMatchObject({
      origin: "Shanghai",
      destination: "Douala",
      origin_place_id: "gp-shanghai",
      destination_place_id: "gp-douala",
    });
  });

  test("a typo is REFUSED, keyed to the leg it is on", async () => {
    const c = fakeClient();
    const err = await itinerary
      .replace(c, "d-1", [leg(), leg({ origin: "Doula" })])
      .catch((e) => e);
    expect(err.code).toBe("ITINERARY_INVALID");
    expect(err.status).toBe(422);
    // The index is what lets the editor mark the offending row rather than
    // printing one message above the whole form.
    expect(Object.keys(err.details)).toEqual(["legs.1.origin"]);
  });

  test("nothing is written when a place is unverified", async () => {
    const c = fakeClient();
    await itinerary
      .replace(c, "d-1", [leg({ origin: "Doula" })])
      .catch(() => {});
    expect(c.state.deleted).toBe(0);
    expect(c.state.inserted).toEqual([]);
  });

  test("a blank location is fine — an unplanned leg is not an invalid one", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [
      leg({
        leg_type: "CUSTOMS",
        mode: "OTHER",
        origin: null,
        destination: null,
      }),
    ]);
    expect(c.state.inserted).toHaveLength(1);
  });

  test("an explicit place reference is proof in itself", async () => {
    // The editor sends both the id and the name; the id came from the picker.
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [
      leg({ origin: "Somewhere New", origin_place_id: "gp-new" }),
    ]);
    expect(c.state.inserted[0].origin_place_id).toBe("gp-new");
  });

  test("it NEVER geocodes — a save must not invent a coordinate", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [leg()]);
    expect(geoapify.forwardGeocode).not.toHaveBeenCalled();
    expect(geoapify.searchPlaces).not.toHaveBeenCalled();
  });

  test("a movement leg with one end is refused, naming the missing end", async () => {
    const c = fakeClient();
    const err = await itinerary
      .replace(c, "d-1", [leg({ destination: null })])
      .catch((e) => e);
    expect(err.details["legs.0.destination"][0]).toMatch(/both ends/);
  });

  test("…but an activity leg happens at ONE place by nature", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [
      leg({ leg_type: "WAREHOUSE", mode: "OTHER", destination: null }),
    ]);
    expect(c.state.inserted).toHaveLength(1);
  });
});

describe("dates", () => {
  test("planned arrival cannot precede planned departure", async () => {
    const c = fakeClient();
    const err = await itinerary
      .replace(c, "d-1", [
        leg({ planned_departure: "2026-07-20", planned_arrival: "2026-07-01" }),
      ])
      .catch((e) => e);
    expect(err.details["legs.0.planned_arrival"]).toBeTruthy();
  });

  test("actual arrival cannot precede actual departure", async () => {
    const c = fakeClient();
    const err = await itinerary
      .replace(c, "d-1", [
        leg({ actual_departure: "2026-07-20", actual_arrival: "2026-07-01" }),
      ])
      .catch((e) => e);
    expect(err.details["legs.0.actual_arrival"]).toBeTruthy();
  });

  test("an actual date earlier than the plan is not an error — that is just early", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [
      leg({
        planned_departure: "2026-07-20",
        actual_departure: "2026-07-18",
        actual_arrival: "2026-07-25",
      }),
    ]);
    expect(c.state.inserted).toHaveLength(1);
  });
});

describe("the base route cannot be saved away (08/12/2026)", () => {
  const SEA_IMPORT = [
    { leg_type: "MAIN_CARRIAGE", mode: "SEA" },
    { leg_type: "CUSTOMS", mode: "OTHER", is_optional: true },
    { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true },
  ];
  const FILE = { pol: "Shanghai", pod: "Douala", pol_place_id: "gp-shanghai", pod_place_id: "gp-douala" };

  test("a PUT carrying only the added leg keeps the main carriage", async () => {
    // The defect, exactly: a file with no stored legs, an editor holding one new
    // delivery leg, and a save that replaced the whole itinerary with it.
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE });
    await itinerary.replace(c, "d-1", [
      leg({ leg_type: "FINAL_DELIVERY", mode: "LAND", origin: "Douala", destination: "Yaoundé" }),
    ]);
    expect(c.state.inserted.map((l) => `${l.leg_type}: ${l.origin} → ${l.destination || "-"}`)).toEqual([
      "MAIN_CARRIAGE: Shanghai → Douala",
      "CUSTOMS: Douala → -",
      "FINAL_DELIVERY: Douala → Yaoundé",
    ]);
    expect(c.state.inserted[0]).toMatchObject({ source: "TEMPLATE", origin_place_id: "gp-shanghai" });
    expect(c.state.inserted[2].source).toBe("MANUAL");
  });

  test("a file with no stored legs still READS its route", async () => {
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE });
    const legs = await itinerary.list(c, "d-1");
    expect(legs.map((l) => l.leg_type)).toEqual(["MAIN_CARRIAGE", "CUSTOMS"]);
    expect(legs[0].plottable).toBe(true);
    // Nothing written on a read.
    expect(c.state.inserted).toEqual([]);
  });

  test("a service type with no template has no base, and the legs are kept as sent", async () => {
    const c = fakeClient({ template: [], dossier: {} });
    await itinerary.replace(c, "d-1", [
      leg({ leg_type: "OTHER", mode: "OTHER", origin: null, destination: null }),
    ]);
    expect(c.state.inserted).toHaveLength(1);
  });

  test("an unreadable template does not block the edit", async () => {
    const c = fakeClient({ template: SEA_IMPORT });
    const original = c.query.bind(c);
    c.query = async (sql, params) => {
      if (/itinerary_template/i.test(String(sql)))
        throw new Error("column does not exist");
      return original(sql, params);
    };
    await expect(itinerary.replace(c, "d-1", [leg()])).resolves.toBeTruthy();
  });
});

describe("reconcile: the file's base and the legs added to it", () => {
  const base = (over) => ({ source: "TEMPLATE", mode: "SEA", status: "PLANNED", ...over });
  const added = (over) => ({ source: "MANUAL", leg_type: "FINAL_DELIVERY", mode: "LAND", ...over });
  const plan = (pod = "Douala", podId = "gp-douala") => [
    { leg_type: "MAIN_CARRIAGE", mode: "SEA", source: "TEMPLATE", origin: "Shanghai", destination: pod, origin_place_id: "gp-shanghai", destination_place_id: podId },
    { leg_type: "FINAL_DELIVERY", mode: "LAND", source: "TEMPLATE", is_optional: true, origin: null, destination: null },
  ];
  const route = (legs) => legs.map((l) => `${l.origin} → ${l.destination}`);

  test("a blank template leg is not drawn", () => {
    expect(route(itinerary.reconcile([], plan()))).toEqual(["Shanghai → Douala"]);
  });

  test("status and dates survive a recompute; places come from the file", () => {
    const stored = [base({ itinerary_leg_id: "l-1", leg_type: "MAIN_CARRIAGE", origin: "Shanghai", destination: "Douala", status: "IN_PROGRESS", actual_departure: "2026-11-02" })];
    const [main] = itinerary.reconcile(stored, plan("Kribi", "gp-kribi"));
    expect(main).toMatchObject({ itinerary_leg_id: "l-1", status: "IN_PROGRESS", actual_departure: "2026-11-02", destination: "Kribi" });
  });

  test("when the POD moves, a leg that started at the old POD moves with it", () => {
    const stored = [
      base({ leg_type: "MAIN_CARRIAGE", origin: "Shanghai", destination: "Douala", origin_place_id: "gp-shanghai", destination_place_id: "gp-douala" }),
      added({ origin: "Douala", origin_place_id: "gp-douala", destination: "Bertoua" }),
      added({ origin: "Bertoua", destination: "Garoua-Boulaï" }),
      added({ origin: "Yaoundé", destination: "Ebolowa" }),
    ];
    expect(route(itinerary.reconcile(stored, plan("Kribi", "gp-kribi")))).toEqual([
      "Shanghai → Kribi",
      "Kribi → Bertoua",
      // Chained onward from a place the operator chose: left alone.
      "Bertoua → Garoua-Boulaï",
      // Pointed somewhere else on purpose: left alone.
      "Yaoundé → Ebolowa",
    ]);
  });

  test("a file that never had a stored base gets it back, with its added leg after it", () => {
    // The two files from the 08/12 report: one manual leg, no main carriage.
    const stored = [added({ origin: "Douala", destination: "Garoua-Boulaï", is_optional: true })];
    expect(route(itinerary.reconcile(stored, plan()))).toEqual([
      "Shanghai → Douala",
      "Douala → Garoua-Boulaï",
    ]);
  });

  test("an added pickup goes before the base", () => {
    const stored = [added({ leg_type: "PICKUP", origin: "Ningbo", destination: "Shanghai" })];
    expect(route(itinerary.reconcile(stored, plan()))).toEqual(["Ningbo → Shanghai", "Shanghai → Douala"]);
  });

  test("a template leg an operator filled by hand is kept as an added leg, not dropped", () => {
    const stored = [
      base({ leg_type: "MAIN_CARRIAGE", origin: "Shanghai", destination: "Douala" }),
      base({ leg_type: "FINAL_DELIVERY", mode: "LAND", origin: "Douala", destination: "Yaoundé" }),
    ];
    const out = itinerary.reconcile(stored, plan());
    expect(route(out)).toEqual(["Shanghai → Douala", "Douala → Yaoundé"]);
    expect(out[1].source).toBe("MANUAL");
  });

  test("the operator's mode on a base leg is kept", () => {
    const stored = [base({ leg_type: "MAIN_CARRIAGE", mode: "AIR", origin: "Shanghai", destination: "Douala" })];
    expect(itinerary.reconcile(stored, plan())[0].mode).toBe("AIR");
  });
});

describe("adding, editing and removing one leg", () => {
  const SEA_IMPORT = [{ leg_type: "MAIN_CARRIAGE", mode: "SEA" }];
  const FILE = { pol: "Shanghai", pod: "Douala", pol_place_id: "gp-shanghai", pod_place_id: "gp-douala" };
  const stored = (over = {}) => ({
    itinerary_leg_id: "11111111-1111-4111-8111-111111111111",
    dossier_id: "d-1",
    seq: 1,
    leg_type: "MAIN_CARRIAGE",
    mode: "SEA",
    status: "PLANNED",
    source: "TEMPLATE",
    origin: "Shanghai",
    destination: "Douala",
    origin_place_id: "gp-shanghai",
    destination_place_id: "gp-douala",
    ...over,
  });

  test("a leg added after the route is appended, and the route is kept", async () => {
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored()] });
    await itinerary.addLeg(c, "d-1", { origin: "Douala", destination: "Yaoundé", planned_departure: "2026-12-11" });
    expect(c.state.inserted.map((l) => `${l.leg_type}: ${l.origin} → ${l.destination}`)).toEqual([
      "MAIN_CARRIAGE: Shanghai → Douala",
      "FINAL_DELIVERY: Douala → Yaoundé",
    ]);
    // The base leg keeps its identity across the save.
    expect(c.state.inserted[0].itinerary_leg_id).toBe("11111111-1111-4111-8111-111111111111");
  });

  test("a leg added before the route is a pickup at the front", async () => {
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored()] });
    await itinerary.addLeg(c, "d-1", { position: "before", origin: "Yaoundé", destination: "Shanghai" });
    expect(c.state.inserted.map((l) => l.leg_type)).toEqual(["PICKUP", "MAIN_CARRIAGE"]);
  });

  test("both ends are required, and the error is keyed to the form's own fields", async () => {
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored()] });
    const err = await itinerary.addLeg(c, "d-1", { origin: "Douala" }).catch((e) => e);
    expect(err.code).toBe("ITINERARY_INVALID");
    expect(Object.keys(err.details)).toEqual(["destination"]);
  });

  test("a place not in the catalogue is refused on the field, not on legs.N", async () => {
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored()] });
    const err = await itinerary.addLeg(c, "d-1", { origin: "Douala", destination: "Nowhere" }).catch((e) => e);
    expect(Object.keys(err.details)).toEqual(["destination"]);
    expect(c.state.inserted).toEqual([]);
  });

  test("an older leg with legacy text does not block adding a new one", async () => {
    const legacy = stored({ itinerary_leg_id: "22222222-2222-4222-8222-222222222222", seq: 2, source: "MANUAL", leg_type: "FINAL_DELIVERY", mode: "LAND", origin: "Douala", destination: "Old Depot", destination_place_id: null });
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored(), legacy] });
    await itinerary.addLeg(c, "d-1", { origin: "Douala", destination: "Yaoundé" });
    expect(c.state.inserted).toHaveLength(3);
  });

  test("an added leg's dates and status can change", async () => {
    const mine = stored({ itinerary_leg_id: "33333333-3333-4333-8333-333333333333", seq: 2, source: "MANUAL", leg_type: "FINAL_DELIVERY", mode: "LAND", origin: "Douala", destination: "Yaoundé", destination_place_id: "gp-yaounde" });
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored(), mine] });
    await itinerary.updateLeg(c, "d-1", mine.itinerary_leg_id, { status: "IN_PROGRESS", actual_departure: "2026-12-09", origin: "Kribi" });
    expect(c.state.inserted[1]).toMatchObject({ status: "IN_PROGRESS", origin: "Douala" });
  });

  test("a base leg is locked, and says where it is changed", async () => {
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored()] });
    const err = await itinerary.updateLeg(c, "d-1", stored().itinerary_leg_id, { status: "COMPLETED" }).catch((e) => e);
    expect(err.code).toBe("ITINERARY_LEG_LOCKED");
    expect(err.message).toMatch(/Details/);
    const gone = await itinerary.removeLeg(c, "d-1", stored().itinerary_leg_id).catch((e) => e);
    expect(gone.code).toBe("ITINERARY_LEG_LOCKED");
  });

  test("removing an added leg keeps the route", async () => {
    const mine = stored({ itinerary_leg_id: "33333333-3333-4333-8333-333333333333", seq: 2, source: "MANUAL", leg_type: "FINAL_DELIVERY", mode: "LAND", origin: "Douala", destination: "Yaoundé" });
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored(), mine] });
    await itinerary.removeLeg(c, "d-1", mine.itinerary_leg_id);
    expect(c.state.inserted.map((l) => l.leg_type)).toEqual(["MAIN_CARRIAGE"]);
  });

  test("the route of a closed file no longer changes", async () => {
    for (const status of ["COMPLETED", "CANCELLED"]) {
      const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored()], status });
      const said = await Promise.all([
        itinerary.replace(c, "d-1", []), itinerary.addLeg(c, "d-1", { origin: "Douala", destination: "Yaoundé" }),
        itinerary.updateLeg(c, "d-1", "l-1", {}), itinerary.removeLeg(c, "d-1", "l-1"),
      ].map((p) => p.catch((e) => e.code)));
      expect(said).toEqual(["LOCKED", "LOCKED", "LOCKED", "LOCKED"]);
      expect(c.state.deleted).toBe(0);
    }
  });

  test("an unknown leg id is a 404", async () => {
    const c = fakeClient({ template: SEA_IMPORT, dossier: FILE, rows: [stored()] });
    const err = await itinerary.removeLeg(c, "d-1", "nope").catch((e) => e);
    expect(err.status).toBe(404);
  });
});

describe("ordering", () => {
  test("seq comes from array position, not from the caller", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [
      leg({
        seq: 99,
        leg_type: "PICKUP",
        mode: "LAND",
        origin: "Douala",
        destination: "Yaoundé",
      }),
      leg({ seq: 4 }),
    ]);
    // Array order IS the itinerary's order. Honouring a client's own numbering is
    // how you get two legs numbered 3 and a UNIQUE violation reported as a
    // database error.
    expect(c.state.inserted.map((l) => l.seq)).toEqual([1, 2]);
    expect(c.state.inserted.map((l) => l.leg_type)).toEqual([
      "PICKUP",
      "MAIN_CARRIAGE",
    ]);
  });

  test("reordering is a rewrite, so a swap cannot collide on seq", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [
      leg(),
      leg({
        leg_type: "PICKUP",
        mode: "LAND",
        origin: "Douala",
        destination: "Yaoundé",
      }),
    ]);
    expect(c.state.deleted).toBe(1);
    expect(c.state.inserted).toHaveLength(2);
  });
});

describe("the transaction", () => {
  test("a successful replace commits once", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [leg()]);
    expect(c.state.tx).toEqual(["BEGIN", "COMMIT"]);
  });

  test("a failing insert ROLLS BACK — it must not leave the file with no route", async () => {
    // The defect this replaces: DELETE and INSERT were separate statements on a
    // pooled client, so a constraint violation on the second leg destroyed the
    // whole itinerary and reported a save error that said nothing about it.
    const c = fakeClient({ failOnInsertSeq: 2 });
    await expect(
      itinerary.replace(c, "d-1", [
        leg(),
        leg({
          leg_type: "PICKUP",
          mode: "LAND",
          origin: "Douala",
          destination: "Yaoundé",
        }),
      ]),
    ).rejects.toThrow(/check constraint/);
    expect(c.state.tx).toEqual(["BEGIN", "ROLLBACK"]);
  });

  test("an invalid leg type is refused before any transaction opens", async () => {
    const c = fakeClient();
    await expect(
      itinerary.replace(c, "d-1", [leg({ leg_type: "TELEPORT" })]),
    ).rejects.toThrow(/leg type/);
    expect(c.state.tx).toEqual([]);
  });
});

describe("the read projection", () => {
  const row = (over = {}) => ({
    itinerary_leg_id: "l1",
    dossier_id: "d-1",
    seq: "1.0000",
    leg_type: "MAIN_CARRIAGE",
    mode: "SEA",
    status: "PLANNED",
    origin: "Shanghai",
    destination: "Douala",
    origin_place_id: "gp-shanghai",
    destination_place_id: "gp-douala",
    origin_latitude: "31.229200",
    origin_longitude: "121.474400",
    origin_verified_at: "2026-01-01T00:00:00.000Z",
    destination_latitude: "4.048200",
    destination_longitude: "9.700400",
    destination_verified_at: "2026-01-01T00:00:00.000Z",
    ...over,
  });

  test("coordinates are numbers, not the strings pg returns for numeric", async () => {
    const leg = itinerary.projectLeg(row());
    // numeric(9,6) comes back as a string; the frontend doing arithmetic on
    // "4.048200" silently produces NaN in the projection.
    expect(leg.origin_endpoint.latitude).toBe(31.2292);
    expect(typeof leg.origin_endpoint.longitude).toBe("number");
  });

  test("the text stays under the key the write shape uses, so a leg round-trips", () => {
    const leg = itinerary.projectLeg(row());
    expect(leg.origin).toBe("Shanghai");
    expect(leg.origin_endpoint.name).toBe("Shanghai");
  });

  test("both ends resolved means plottable", () => {
    expect(itinerary.projectLeg(row()).plottable).toBe(true);
  });

  test("one end unresolved is NOT plottable — half a route is a fabrication", () => {
    const leg = itinerary.projectLeg(
      row({ destination_latitude: null, destination_longitude: null }),
    );
    expect(leg.plottable).toBe(false);
    expect(leg.needs_location).toBe(true);
    expect(leg.destination_endpoint.state).toBe("unknown");
  });

  test("a reference point reports itself as one", () => {
    const leg = itinerary.projectLeg(
      row({ destination_is_reference_point: true }),
    );
    expect(leg.destination_endpoint.state).toBe("reference");
  });

  test("a background geocode nobody confirmed is unverified, not verified", () => {
    const leg = itinerary.projectLeg(row({ destination_verified_at: null }));
    expect(leg.destination_endpoint.state).toBe("unverified");
    // Still plottable — it has a coordinate. It is the CONFIDENCE that differs,
    // which is why these are two separate facts.
    expect(leg.plottable).toBe(true);
  });
});

/**
 * The template is instantiated as a JOURNEY, from the four place columns a file
 * owns: `place_receipt` → `pol` → `pod` → `place_delivery` (0678 gave every
 * freight service type a field for each one it needs).
 *
 * This is what removed the create wizard's second delivery question. The wizard
 * used to carry its own pickup and last-mile pickers and APPEND legs after
 * promotion — on top of the PICKUP and FINAL_DELIVERY legs 0673's templates
 * already produced. Two delivery legs, two identical lines drawn between the same
 * two places, and a delivery address stored twice with nothing keeping the copies
 * in step.
 */
describe("legsFromTemplate builds the journey from the file's own places", () => {
  /** The real 0673 templates, so these tests break if a seed changes shape. */
  const SEA_IMPORT = [
    { leg_type: "MAIN_CARRIAGE", mode: "SEA" },
    { leg_type: "CUSTOMS", mode: "OTHER", is_optional: true },
    { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true },
  ];
  const END_TO_END_SEA = [
    { leg_type: "PICKUP", mode: "LAND" },
    { leg_type: "MAIN_CARRIAGE", mode: "SEA" },
    { leg_type: "CUSTOMS", mode: "OTHER" },
    { leg_type: "FINAL_DELIVERY", mode: "LAND" },
  ];
  const HINTERLAND = [
    { leg_type: "INLAND_TRANSIT", mode: "LAND" },
    { leg_type: "FINAL_DELIVERY", mode: "LAND", is_optional: true },
  ];
  const INLAND = [
    { leg_type: "PICKUP", mode: "LAND" },
    { leg_type: "INLAND_TRANSIT", mode: "LAND" },
    { leg_type: "FINAL_DELIVERY", mode: "LAND" },
  ];

  /** Just the geography, so a failure reads as a route rather than a diff. */
  const route = (legs) =>
    legs.map(
      (l) => `${l.leg_type}: ${l.origin || "—"} → ${l.destination || "—"}`,
    );

  test("the main carriage inherits the file's verified POL and POD", () => {
    const legs = itinerary.legsFromTemplate(SEA_IMPORT, {
      pol: "Shanghai",
      pod: "Douala",
    });
    expect(legs[0]).toMatchObject({
      origin: "Shanghai",
      destination: "Douala",
      source: "TEMPLATE",
    });
  });

  test("the file's place references ride with the names, so seeding cannot fail on a spelling", () => {
    const legs = itinerary.legsFromTemplate(SEA_IMPORT, {
      pol: "Nhava Sheva",
      pod: "Douala",
      pol_place_id: "gp-nhava",
      pod_place_id: "gp-douala",
    });
    expect(legs[0]).toMatchObject({ origin_place_id: "gp-nhava", destination_place_id: "gp-douala" });
    expect(legs[1]).toMatchObject({ leg_type: "CUSTOMS", origin_place_id: "gp-douala" });
  });

  test("a sea import's delivery leg runs from the port to the place of delivery", () => {
    // The `place_delivery` field is the ONE place this is asked. Before 0678 it was
    // a free-text box with no picker on the commonest file in the system, and the
    // wizard asked a second time to make up for it.
    const legs = itinerary.legsFromTemplate(SEA_IMPORT, {
      pol: "Shanghai",
      pod: "Douala",
      place_delivery: "Yaoundé",
    });
    expect(route(legs)).toEqual([
      "MAIN_CARRIAGE: Shanghai → Douala",
      "CUSTOMS: Douala → —",
      "FINAL_DELIVERY: Douala → Yaoundé",
    ]);
  });

  test("a door-to-door file opens with all four legs, in the order the cargo moves", () => {
    const legs = itinerary.legsFromTemplate(END_TO_END_SEA, {
      place_receipt: "Antwerp",
      pol: "Shanghai",
      pod: "Douala",
      place_delivery: "Yaoundé",
    });
    expect(route(legs)).toEqual([
      "PICKUP: Antwerp → Shanghai",
      "MAIN_CARRIAGE: Shanghai → Douala",
      "CUSTOMS: Douala → —",
      "FINAL_DELIVERY: Douala → Yaoundé",
    ]);
  });

  test("a leg the file gives no destination for stays entirely blank, not half-filled", () => {
    // `assertLegsResolvable` refuses a movement leg with one end, and rightly:
    // half a leg cannot be drawn or planned against. A sea import whose consignee
    // collects at the quay is a normal file, and its optional delivery leg is
    // simply empty.
    const legs = itinerary.legsFromTemplate(SEA_IMPORT, {
      pol: "Shanghai",
      pod: "Douala",
    });
    expect(legs[2]).toMatchObject({
      leg_type: "FINAL_DELIVERY",
      origin: null,
      destination: null,
    });
  });

  test("a leg that moves nothing gets no places — no line drawn twice", () => {
    // The hinterland case: its inland transit already ends at the final
    // destination, so filling the optional delivery leg from the same pair would
    // put a second identical line on the map.
    const legs = itinerary.legsFromTemplate(HINTERLAND, {
      pol: "Shanghai",
      pod: "Douala",
      place_delivery: "Yaoundé",
    });
    expect(route(legs)).toEqual([
      "INLAND_TRANSIT: Douala → Yaoundé",
      "FINAL_DELIVERY: — → —",
    ]);
  });

  test("…including when the delivery place IS the discharge port", () => {
    const legs = itinerary.legsFromTemplate(SEA_IMPORT, {
      pol: "Shanghai",
      pod: "Douala",
      place_delivery: "Douala",
    });
    expect(legs[2]).toMatchObject({ origin: null, destination: null });
  });

  test("an inland haul walks from the collection place with no ports at all", () => {
    const legs = itinerary.legsFromTemplate(INLAND, {
      place_receipt: "Douala",
      place_delivery: "Yaoundé",
    });
    expect(route(legs)).toEqual([
      // Nothing said where the truck takes it after collecting; the transit leg
      // carries the geometry and the pickup stays honest about knowing one place.
      "PICKUP: — → —",
      "INLAND_TRANSIT: Douala → Yaoundé",
      "FINAL_DELIVERY: — → —",
    ]);
  });

  test("an activity leg is pinned to where the cargo is, and does not move it", () => {
    // Customs clears at ONE place. Inventing a second end so the shape matches a
    // movement leg is how a clearance ends up drawn as a journey.
    const legs = itinerary.legsFromTemplate(SEA_IMPORT, {
      pol: "Shanghai",
      pod: "Douala",
      place_delivery: "Yaoundé",
    });
    expect(legs[1]).toMatchObject({
      leg_type: "CUSTOMS",
      origin: "Douala",
      destination: null,
    });
    // The cursor did not advance: the delivery leg still starts at the port.
    expect(legs[2].origin).toBe("Douala");
  });

  test("a file with no geography yet produces legs with no places, not guesses", () => {
    const legs = itinerary.legsFromTemplate(END_TO_END_SEA, {});
    expect(legs).toHaveLength(4);
    expect(legs.every((l) => l.origin === null && l.destination === null)).toBe(
      true,
    );
  });

  test("whitespace is trimmed, so a padded value cannot look like a different place", () => {
    const legs = itinerary.legsFromTemplate(SEA_IMPORT, {
      pol: " Shanghai ",
      pod: "Douala",
      place_delivery: "  Douala  ",
    });
    expect(legs[0]).toMatchObject({
      origin: "Shanghai",
      destination: "Douala",
    });
    // …and the delivery leg is still recognised as going nowhere.
    expect(legs[2]).toMatchObject({ origin: null, destination: null });
  });

  test("a missing or malformed template yields no legs rather than throwing", () => {
    expect(itinerary.legsFromTemplate(null, {})).toEqual([]);
    expect(itinerary.legsFromTemplate("nonsense", {})).toEqual([]);
    expect(itinerary.legsFromTemplate(SEA_IMPORT, null)).toHaveLength(3);
  });

  test("template legs are marked as such, so the required-leg rule can act", () => {
    const legs = itinerary.legsFromTemplate(
      [{ leg_type: "CUSTOMS", mode: "OTHER", is_optional: true }],
      {},
    );
    expect(legs[0]).toMatchObject({ source: "TEMPLATE", is_optional: true });
  });

  test("an unknown leg type in a template is carried but left placeless", () => {
    const legs = itinerary.legsFromTemplate(
      [{ leg_type: "WAREHOUSE", mode: "OTHER" }],
      { pol: "Douala" },
    );
    // WAREHOUSE is an activity leg, so it pins to the cargo's position.
    expect(legs[0]).toMatchObject({
      leg_type: "WAREHOUSE",
      origin: "Douala",
      destination: null,
    });
  });

  test("what the template produces passes its own validation", async () => {
    // The seeded route goes straight through `replace`, so a shape this function
    // can emit but `assertLegsResolvable` refuses would mean a file that opens
    // with no itinerary and a warning in a log nobody reads.
    const c = fakeClient({ template: END_TO_END_SEA });
    const legs = itinerary.legsFromTemplate(END_TO_END_SEA, {
      place_receipt: "Antwerp",
      pol: "Shanghai",
      pod: "Douala",
      place_delivery: "Yaoundé",
    });
    await expect(itinerary.replace(c, "d-1", legs)).resolves.toHaveLength(4);
  });
});

describe("normalisation agrees with the catalogue", () => {
  test("the keys looked up are the ones 0675 seeded", async () => {
    const c = fakeClient();
    await itinerary.replace(c, "d-1", [
      leg({ origin: "  SHANGHAI ", destination: "Yaoundé" }),
    ]);
    expect(repo.normalise("  SHANGHAI ")).toBe("shanghai");
    expect(repo.normalise("Yaoundé")).toBe("yaounde");
    expect(c.state.inserted[0].origin_place_id).toBe("gp-shanghai");
  });
});

/**
 * The second half of the 08/12/2026 report. Service types are created by the
 * 9080 SEED, which provisioning runs after every migration, so 0673's templates
 * never reached a tenant's service types: the column is `[]`. A base derived
 * only from it came out empty, and the files still showed no route.
 */
describe("templateFor: the base never shows less than the file names", () => {
  const route = (row) =>
    itinerary
      .legsFromTemplate(itinerary.templateFor(row), row)
      .filter((l) => l.origin)
      .map((l) => `${l.leg_type} ${l.mode}: ${l.origin} → ${l.destination || "-"}`);

  test("a sea import whose service type has an EMPTY template still gets its main carriage", () => {
    expect(route({ service_type_key: "SEA_FREIGHT_IMPORT", itinerary_template: [], pol: "Nhava Sheva", pod: "Douala" })).toEqual([
      "MAIN_CARRIAGE SEA: Nhava Sheva → Douala",
      "CUSTOMS OTHER: Douala → -",
    ]);
  });

  test("a hinterland transit draws the inbound sailing AND the road leg", () => {
    // SLSTMNF7TCVX34HT: POL Shanghai, port of entry Douala, final destination Bria.
    expect(route({ service_type_key: "HINTERLAND_TRANSIT", itinerary_template: [], pol: "Shanghai", pod: "Douala", place_delivery: "Bria, CAR" })).toEqual([
      "MAIN_CARRIAGE SEA: Shanghai → Douala",
      "INLAND_TRANSIT LAND: Douala → Bria, CAR",
    ]);
  });

  test("…even when the tenant's own hinterland template has no main carriage", () => {
    const own = [{ leg_type: "INLAND_TRANSIT", mode: "LAND" }];
    expect(route({ service_type_key: "HINTERLAND_TRANSIT", itinerary_template: own, pol: "Shanghai", pod: "Douala", place_delivery: "Ngaoundéré" })).toEqual([
      "MAIN_CARRIAGE SEA: Shanghai → Douala",
      "INLAND_TRANSIT LAND: Douala → Ngaoundéré",
    ]);
  });

  test("a rail transit goes by rail between its two stations, then by road", () => {
    // Its form asks for an origin station, a railhead at the border and a final
    // destination. The way between the stations was drawn as a voyage by sea, and
    // the train from the railhead on, where there is no line (15761).
    const file = { service_type_key: "RAIL_HINTERLAND_TRANSIT", pol: "Douala", pod: "Ngaoundéré", place_delivery: "N'Djamena" };
    expect(route({ ...file, itinerary_template: [] })).toEqual([
      "MAIN_CARRIAGE RAIL: Douala → Ngaoundéré",
      "CUSTOMS OTHER: Ngaoundéré → -",
      "FINAL_DELIVERY LAND: Ngaoundéré → N'Djamena",
    ]);
    // Never by sea, whatever legs the tenant's own template declares.
    expect(route({ ...file, itinerary_template: [{ leg_type: "FINAL_DELIVERY", mode: "LAND" }] })[0]).toBe("MAIN_CARRIAGE RAIL: Douala → Ngaoundéré");
  });

  test("a new workspace is seeded with the shapes the code falls back on", () => {
    const seed = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "seeds", "9080_seed_dictionary.sql"), "utf8");
    const shapes = [...seed.matchAll(/\('([A-Z_]+)','(\[\{"leg_type"[^']*\])'\)/g)];
    expect(shapes).toHaveLength(12);
    shapes.forEach(([, key, json]) => {
      expect({ key, legs: itinerary.templateFor({ service_type_key: key }) }).toEqual({ key, legs: JSON.parse(json) });
    });
  });

  test("an air file's undeclared main carriage flies", () => {
    expect(route({ service_type_key: "CUSTOM_AIR_COURIER", itinerary_template: [], pol: "Paris", pod: "Douala" })).toEqual([
      "MAIN_CARRIAGE AIR: Paris → Douala",
    ]);
  });

  test("a service type a tenant invented gets a door-to-door walk of whatever it names", () => {
    expect(route({ service_type_key: "TRUCKING_LOCAL", itinerary_template: [], place_receipt: "Douala", place_delivery: "Yaoundé" })).toEqual([
      "FINAL_DELIVERY LAND: Douala → Yaoundé",
    ]);
  });

  test("a tenant's own template still wins over the built-in one", () => {
    const own = [{ leg_type: "MAIN_CARRIAGE", mode: "AIR" }];
    expect(route({ service_type_key: "SEA_FREIGHT_IMPORT", itinerary_template: own, pol: "Shanghai", pod: "Douala" })).toEqual([
      "MAIN_CARRIAGE AIR: Shanghai → Douala",
    ]);
  });

  test("a file with no places has no base", () => {
    expect(route({ service_type_key: "BUSINESS_REPRESENTATION", itinerary_template: [] })).toEqual([]);
  });

  test("end to end: the read returns the route for a file whose service type has no template", async () => {
    const c = fakeClient({ template: [], dossier: { service_type_key: "SEA_FREIGHT_IMPORT", pol: "Shanghai", pod: "Douala" } });
    const legs = await itinerary.list(c, "d-1");
    expect(legs[0]).toMatchObject({ leg_type: "MAIN_CARRIAGE", origin: "Shanghai", destination: "Douala", source: "TEMPLATE", plottable: true });
  });
});
