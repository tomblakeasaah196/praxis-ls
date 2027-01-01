"use strict";

/**
 * Places of collection and delivery, against a REAL Postgres (owner, 31/12/2026).
 *
 * "Bonaberi" typed in Lieu de livraison answered with the seaport of Douala and
 * nothing else, because Bonabéri is one of that port's names. What must hold now:
 * no port is offered, the client's own places come first, a place the map does
 * not know is pinned or kept as typed, and the driver's details are filled in
 * again next time.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI's `migrations` job sets them.
 */

const mockSearch = jest.fn();
const mockDescribe = jest.fn();
jest.mock("../../src/services/geoapify.service", () => ({
  ...jest.requireActual("../../src/services/geoapify.service"),
  searchPlaces: (...a) => mockSearch(...a),
  describePoint: (...a) => mockDescribe(...a),
  hasKey: async () => false,
}));

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const BONABERI = {
  provider_place_id: "geo-1", name: "Bonabéri", formatted: "Bonabéri, Douala, Cameroon", city: "Douala", country: "CM",
  region: "Littoral", latitude: 4.0822, longitude: 9.665, kind: "CITY", result_type: "suburb", confidence: 1,
};
const A_PORT = { ...BONABERI, provider_place_id: "geo-2", name: "Port de Douala", formatted: "Port de Douala, Cameroon", kind: "OTHER", result_type: "amenity" };

d("places of collection and delivery (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  let pool;
  let raw;
  let c;
  let doors;
  let clientId;
  let actor;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const fileFor = async (client, more = {}) => (await one(
    `INSERT INTO dossier (ref, entity_id, client_id, status, place_receipt, place_delivery)
     VALUES ($1, $2, $3, 'OPEN', $4, $5) RETURNING dossier_id`,
    [`DP-${tag}-${Math.random()}`, ENTITY, client, more.from || null, more.to || null],
  )).dossier_id;

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    doors = require("../../src/modules/operations/door_place/door_place.service");
    clientId = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Exemple Bois ${tag}`])).client_id;
    actor = await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Test Clerk', 'x') RETURNING user_id", [`door-${tag}@example.test`]);
  }, 60000);

  afterAll(async () => {
    if (raw) { await raw.query("ROLLBACK"); raw.release(); }
    if (pool) await pool.end();
  });

  beforeEach(() => {
    mockSearch.mockReset().mockResolvedValue({ status: "OK", results: [A_PORT, BONABERI] });
    mockDescribe.mockReset().mockResolvedValue({ formatted: "Ndobo, Douala, Cameroon", area: "Ndobo", region: "Littoral", country: "CM" });
  });

  test("the seaport answers to Bonabéri, and the door search does not offer it", async () => {
    const port = await require("../../src/modules/operations/geo_place/geo_place.service").search(c, { q: "bonaberi", provider: true });
    expect(port.places.map((p) => p.kind)).toContain("SEAPORT");
    expect(port.provider.requested).toBe(false);

    const { places, map } = await doors.search(c, { q: "bonaberi", provider: true });
    expect(places).toEqual([]);
    expect(map.results.map((r) => r.name)).toEqual(["Bonabéri, Douala"]);
  });

  test("the map is not asked while the person types", async () => {
    await doors.search(c, { q: "bonaberi" });
    expect(mockSearch).not.toHaveBeenCalled();
  });

  test("a place picked on the map is asked of the provider again, and a port is refused", async () => {
    const place = await doors.confirm(c, { query: "bonaberi", providerPlaceId: "geo-1", actor });
    expect(place).toMatchObject({ name: "Bonabéri, Douala", point: { latitude: 4.0822, source: "GEOAPIFY" } });
    await expect(doors.confirm(c, { query: "bonaberi", providerPlaceId: "geo-2", actor })).rejects.toMatchObject({ status: 409 });
  });

  test("a town named like its seaport is a place of its own", async () => {
    mockSearch.mockResolvedValue({ status: "OK", results: [{ ...BONABERI, provider_place_id: "geo-3", name: "Douala", formatted: "Douala, Littoral, Cameroon", result_type: "city", latitude: 4.0483, longitude: 9.7043 }] });
    const place = await doors.confirm(c, { query: "douala", providerPlaceId: "geo-3", actor });
    expect(place.point).not.toBeNull();
    expect(place.name).toBe("Douala (Littoral)");
  });

  test("the client's places come from their files, without the ports of the old ones", async () => {
    await fileFor(clientId, { from: "Douala", to: "Chez Maman Rose, derrière le marché" });
    const { places } = await doors.known(c, { client_id: clientId });
    expect(places).toEqual([expect.objectContaining({ name: "Chez Maman Rose, derrière le marché", point: null })]);
  });

  test("a spot pinned by hand is the client's from then on, and its pin can be moved", async () => {
    const pinned = await doors.pin(c, { name: "Parc à bois", latitude: 4.1018, longitude: 9.636, clientId, actor });
    expect(pinned).toMatchObject({ name: "Parc à bois", point: { source: "MANUAL", formatted: "Ndobo, Douala, Cameroon" } });
    expect((await doors.known(c, { client_id: clientId })).places.map((p) => p.name)).toContain("Parc à bois");

    const moved = await doors.pin(c, { name: "Parc à bois", latitude: 4.1021, longitude: 9.6363, clientId, moves: pinned.point.geo_place_id, actor });
    expect(moved.point).toMatchObject({ geo_place_id: pinned.point.geo_place_id, latitude: 4.1021 });
  });

  test("moving the pin of a place from the map never moves it for everybody", async () => {
    const shared = await one("SELECT geo_place_id, latitude FROM geo_place WHERE query_key = 'bonaberi douala'");
    const gate = await doors.pin(c, { name: "Bonabéri, Douala", latitude: 4.085, longitude: 9.66, clientId, moves: shared.geo_place_id, actor });
    expect(gate.point.geo_place_id).not.toBe(shared.geo_place_id);
    expect(gate.name).toBe("Bonabéri, Douala (Ndobo)");
    expect((await one("SELECT latitude FROM geo_place WHERE geo_place_id = $1", [shared.geo_place_id])).latitude).toBe(shared.latitude);
  });

  test("the driver's details are filled in next time, and a change stays on its own file unless asked", async () => {
    const first = await fileFor(clientId, { to: "Parc à bois" });
    const paul = { name: "Parc à bois", contact_name: "Paul", contact_phone: "+237 6", gate_note: "Portail bleu" };
    await doors.saveContacts(c, { dossierId: first, places: [paul], actor });

    const second = await fileFor(clientId, { to: "Parc à bois" });
    const at = async (dossierId) => (await doors.contactAt(c, { dossierId, name: "Parc à bois" })).contact_name;
    expect(await at(second)).toBe("Paul");

    await doors.saveContacts(c, { dossierId: second, places: [{ ...paul, contact_name: "Marie" }], actor });
    expect([await at(first), await at(second), await at(await fileFor(clientId))]).toEqual(["Paul", "Marie", "Paul"]);

    await doors.saveContacts(c, { dossierId: second, places: [{ ...paul, contact_name: "Marie", save_for_client: true }], actor });
    expect(await at(await fileFor(clientId))).toBe("Marie");
  });

  test("the delivery note opens with them, and prints the gate", async () => {
    const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
    const file = await fileFor(clientId, { to: "Parc à bois" });
    const { body, inferred } = await notes.prefill(c, { dossier_id: file });
    expect(body).toMatchObject({ contact_person: "Marie", phone: "+237 6", gate_note: "Portail bleu" });
    expect(inferred).not.toContain("contact_person");

    const note = await notes.create(c, { dossierId: file, cityZone: "Parc à bois", gateNote: "Portail bleu", contactPerson: "Marie", lines: [], actor });
    const { data } = await require("../../src/modules/operations/delivery_note/delivery_note.document").data(c, note.delivery_note_id);
    expect(data.party.lines).toEqual(["Parc à bois", "Marie", "Portail bleu"]);
  });

  test("who the driver asks for, said on a note first, is kept for the client too", async () => {
    const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
    const file = await fileFor(clientId, { to: "Entrepôt Nord" });
    await notes.create(c, { dossierId: file, cityZone: "Entrepôt Nord", contactPerson: "Ali", lines: [], actor });
    expect(await doors.contactAt(c, { clientId, name: "Entrepôt Nord" })).toMatchObject({ contact_name: "Ali" });
  });

  test("the portal is given names, and never who we call there", async () => {
    const places = await doors.namesFor(c, clientId);
    expect(places.map((p) => p.name)).toContain("Parc à bois");
    expect(JSON.stringify(places)).not.toMatch(/Marie|Paul|\+237/);
    expect(await doors.ownPoint(c, { clientId, name: "parc a bois" })).toBeTruthy();
    const other = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Autre ${tag}`])).client_id;
    expect(await doors.ownPoint(c, { clientId: other, name: "Parc à bois" })).toBeNull();
  });

  test("words kept as typed end a leg, and a port still has to be known", async () => {
    const itinerary = require("../../src/modules/operations/itinerary/itinerary.service");
    const file = await fileFor(clientId);
    const legs = await itinerary.addLeg(c, file, { position: "after", origin: "Douala", destination: "Derrière le marché de Bonassama" });
    expect(legs.at(-1)).toMatchObject({ destination: "Derrière le marché de Bonassama", destination_place_id: null });
    await expect(itinerary.addLeg(c, file, { position: "before", origin: "Chez le fournisseur", destination: "Nulle Part Port" }))
      .rejects.toMatchObject({ code: "ITINERARY_INVALID" });
  });
});
