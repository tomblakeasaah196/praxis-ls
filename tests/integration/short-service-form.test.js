"use strict";

/**
 * 15867: a service nobody gave a form gets a short one, by how it travels
 * (BIL-14; the owner, 26/12/2026), against a REAL Postgres.
 *
 * Until then the files of a service a company added itself asked nothing, and
 * its papers could not say which shipment they belong to. What is checked: the
 * few facts of each mode, in the company's own words; that nothing is
 * compulsory; that a form somebody made is never touched; and the way back,
 * which leaves a file the form it was opened with.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL, as CI's `migrations` job sets it; skipped otherwise, like every
 * suite in this directory.
 */

const fs = require("fs");
const path = require("path");
const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const [UP, AFTER] = fs
  .readFileSync(path.join(__dirname, "../../migrations/tenant/15867_short_form_for_every_service.sql"), "utf8")
  .split(/\r?\n-- VERIFY/);
/** The same lines without the dashes that keep them from running. */
const DOWN = AFTER.split(/\r?\n-- DOWN\r?\n/)[1].split(/\r?\n/).filter((line) => !/^-- =+$/.test(line)).map((line) => line.replace(/^-- ?/, "")).join("\n");

/** What each mode asks, in the order of the screen. */
const ASKED = {
  SEA: ["Bill of Lading", "Shipping Line", "Vessel", "Voyage No", "Place of Collection", "Port of Loading (POL)", "Port of Discharge (POD)", "ETA", "ATA (Actual Arrival)", "Place of Delivery", "Commodity", "Gross Weight", "Unit", "Volume (CBM)", "Package Count", "Marks & Numbers", "Incoterm"],
  AIR: ["Master Air Waybill (MAWB)", "House Air Waybill (HAWB)", "Airline", "Flight No", "Place of Collection", "Origin Airport", "Destination Airport", "Place of Delivery", "ETA", "ATA (Actual Arrival)", "Commodity", "Gross Weight", "Unit", "Chargeable Weight", "Volume (CBM)", "Package Count", "Marks & Numbers", "Incoterm"],
  ROAD: ["Waybill No", "Truck Plate", "Trailer Plate", "Haulier", "Place of Collection", "Place of Delivery", "Collection Date", "Planned Delivery", "Actual Delivery", "Commodity", "Gross Weight", "Unit", "Package Count", "Marks & Numbers"],
  RAIL: ["Rail Consignment Note (CIM/Waybill)", "Railway Operator", "Train / Convoy No", "Wagon / Rake No(s)", "Place of Collection", "Origin Rail Terminal / Station", "Destination Rail Terminal / Station", "ETA at Rail Terminal", "ATA at Rail Terminal (Actual Arrival)", "Place of Final Delivery", "Commodity", "Gross Weight", "Unit", "Volume (CBM)", "Package Count", "Marks & Numbers", "Incoterm"],
  STORAGE: ["Warehouse", "Area / Bay", "Stock-In Date", "Expected Stock-Out", "Goods", "Packages / Pallets", "Gross Weight", "Unit", "Volume (CBM)", "Marks & Numbers"],
  CUSTOMS: ["Declaration No", "Customs Office", "Transport Document (BL/AWB)", "Declared Value", "Currency", "Incoterm", "Clearance Date", "Commodity", "HS Code", "Gross Weight", "Unit", "Package Count", "Marks & Numbers"],
  OTHER: ["Scope", "Client Contact", "From", "To"],
};

d("a short form for a service without one (15867, real Postgres)", () => {
  const actor = { user_id: null };
  let pool;
  let raw;
  let c;
  let services;
  let fields;
  let made = 0;

  const rows = async (sql, params = []) => (await c.query(sql, params)).rows;
  const one = async (sql, params) => (await rows(sql, params))[0];
  const idOf = async (key) => (await one("SELECT service_type_id AS id FROM service_type WHERE key = $1", [key])).id;

  /** A service as its screen creates one. */
  const create = (transport_mode, more = {}) =>
    services.create(c, { data: { key: `TRIAL_${(made += 1)}`, name_en: "Trial", name_fr: "Essai", transport_mode, ...more }, actor });
  /** One a company had before: no form. */
  const older = async (transport_mode, key = `OLDER_${(made += 1)}`) =>
    (await one("INSERT INTO service_type (key, name_en, name_fr, transport_mode) VALUES ($1, 'Older', 'Ancien', $2) RETURNING service_type_id AS id", [key, transport_mode])).id;
  const forms = (serviceId) => rows("SELECT * FROM service_type_field_set WHERE service_type_id = $1 ORDER BY version", [serviceId]);
  /** Every service without a form, whoever left it: other suites create services on the same database. */
  const without = async () => (await rows(
    "SELECT s.service_type_id AS id FROM service_type s WHERE NOT EXISTS (SELECT 1 FROM service_type_field_set v WHERE v.service_type_id = s.service_type_id)")).map((s) => s.id);
  const fieldsOf = async (serviceId) => rows(
    `SELECT f.* FROM service_type_field f JOIN service_type_field_set v USING (service_type_field_set_id)
      WHERE v.service_type_id = $1 AND v.is_active ORDER BY f.group_seq, f.seq, f.key`, [serviceId]);
  const written = () => rows("SELECT * FROM immutable_ledger WHERE metadata ->> 'migration' = '15867' ORDER BY ledger_id");

  /** Each case leaves nothing behind for the next. */
  const isolated = (fn) => async () => {
    await raw.query("SAVEPOINT one_case");
    try { await fn(); } finally { await raw.query("ROLLBACK TO SAVEPOINT one_case"); }
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    await raw.query("SET LOCAL search_path = live, public");
    c = nested(raw);
    services = require("../../src/modules/operations/service_type/service_type.service");
    fields = require("../../src/modules/operations/service_type_field/service_type_field.service");
  });
  afterAll(async () => {
    if (raw) { await raw.query("ROLLBACK").catch(() => {}); raw.release(); }
    if (pool) await pool.end();
  });

  test.each(Object.keys(ASKED))("a new service by %s asks the few facts of its mode, none of them compulsory", (mode) => isolated(async () => {
    const service = await create(mode);
    expect(await forms(service.service_type_id)).toEqual([expect.objectContaining({ version: 1, is_active: true, is_system: true, name: "Détails standard : Essai" })]);
    const form = await fieldsOf(service.service_type_id);
    expect(form.map((f) => f.label_en)).toEqual(ASKED[mode]);
    expect(form.filter((f) => f.is_required || !f.is_system || !f.label_fr)).toEqual([]);
    // As on the form it is taken from: a client reads every one of them, but not who carries for us (15866).
    expect(form.filter((f) => !f.is_client_visible).map((f) => f.label_en)).toEqual(mode === "ROAD" ? ["Haulier"] : []);
    // Marks & Numbers is filled by the system, here as everywhere.
    expect(form.filter((f) => f.is_readonly).map((f) => f.key)).toEqual(mode === "OTHER" ? [] : ["marks_numbers"]);
    expect(await one("SELECT action, module_key, after_json ->> 'version' AS version FROM immutable_ledger WHERE entity_ref = $1 AND action LIKE 'service_type_field_set.%'", [`service_type:${service.service_type_id}`]))
      .toEqual({ action: "service_type_field_set.created", module_key: "MOD-79", version: "1" });
  })());

  test("a mode nobody chose is read from the service's code", isolated(async () => {
    const service = await create(undefined, { key: "TRIAL_AIR_COURIER" });
    expect((await fieldsOf(service.service_type_id)).map((f) => f.label_en)).toEqual(ASKED.AIR);
  }));

  test("it is taken from the company's own form for that mode, as it stands", isolated(async () => {
    const sea = await idOf("SEA_FREIGHT_IMPORT");
    const draft = await fields.createVersion(c, { serviceTypeId: sea, actor });
    const at = (key) => draft.fields.find((f) => f.key === key).service_type_field_id;
    const change = (key, patch) => fields.updateField(c, { serviceTypeId: sea, fieldSetId: draft.service_type_field_set_id, fieldId: at(key), patch, actor });
    await change("vessel_name", { label_en: "Ship", label_fr: "Bateau" });
    await change("shipping_line", { is_client_visible: false });
    await fields.removeField(c, { serviceTypeId: sea, fieldSetId: draft.service_type_field_set_id, fieldId: at("voyage_no"), actor });
    await fields.addField(c, { serviceTypeId: sea, fieldSetId: draft.service_type_field_set_id, data: { key: "seal_no", label_en: "Seal", label_fr: "Plomb", data_type: "TEXT", group_code: "CARGO" }, actor });
    await fields.publish(c, { serviceTypeId: sea, fieldSetId: draft.service_type_field_set_id, actor });

    const form = await fieldsOf((await create("SEA")).service_type_id);
    expect(form.map((f) => f.label_en)).toEqual(ASKED.SEA.map((name) => (name === "Vessel" ? "Ship" : name)).filter((name) => name !== "Voyage No"));
    expect(form.filter((f) => !f.is_client_visible).map((f) => f.key)).toEqual(["shipping_line"]);
  }));

  test("with that form taken apart there is nothing to give, and the service is created all the same", isolated(async () => {
    await c.query("UPDATE service_type_field_set SET is_active = false WHERE service_type_id = $1", [await idOf("BUSINESS_REPRESENTATION")]);
    const service = await create("OTHER");
    expect(service).toMatchObject({ name_en: "Trial" });
    expect(await forms(service.service_type_id)).toEqual([]);
  }));

  test("the services that exist get one too, each written down; a second run finds none", isolated(async () => {
    const [road, desk] = [await older("ROAD"), await older("OTHER")];
    await c.query("UPDATE service_type SET is_active = false WHERE service_type_id = $1", [desk]); // archived: it may come back
    const already = (await written()).length;
    const waiting = await without();
    expect(waiting).toEqual(expect.arrayContaining([road, desk]));
    await c.query(UP);
    expect((await fieldsOf(road)).map((f) => f.label_en)).toEqual(ASKED.ROAD);
    expect((await fieldsOf(desk)).map((f) => f.label_en)).toEqual(ASKED.OTHER);
    const trail = (await written()).slice(already);
    expect(trail.map((l) => [l.action, l.module_key, l.actor_user_id, l.entity_ref]).sort()).toEqual(
      waiting.map((id) => ["service_type_field_set.created", "MOD-79", null, `service_type:${id}`]).sort());
    expect(await without()).toEqual([]);
    await c.query(UP);
    expect(await written()).toHaveLength(already + waiting.length);
  }));

  test("a form somebody made is never touched, not even one still being written", isolated(async () => {
    const [mine, writing] = [await older("SEA"), await older("SEA")];
    const own = { key: "berth", label_en: "Berth", label_fr: "Poste à quai", data_type: "TEXT", group_code: "DETAILS" };
    for (const serviceTypeId of [mine, writing]) {
      const draft = await fields.createVersion(c, { serviceTypeId, actor });
      await fields.addField(c, { serviceTypeId, fieldSetId: draft.service_type_field_set_id, data: { ...own }, actor });
      if (serviceTypeId === mine) await fields.publish(c, { serviceTypeId, fieldSetId: draft.service_type_field_set_id, actor });
    }
    await c.query(UP);
    expect((await fieldsOf(mine)).map((f) => f.key)).toEqual(["berth"]);
    expect((await forms(writing)).map((v) => [v.version, v.is_active])).toEqual([[1, false]]);
  }));

  test("TEST takes them from LIVE, and gives none itself", isolated(async () => {
    await older("ROAD", "OLDER_ROAD");
    await c.query(UP);
    await raw.query("SET LOCAL search_path = sandbox, public");
    await c.query(UP);
    expect(await rows("SELECT item, difference FROM live.service_types_out_of_step()")).toEqual([]);
    expect((await fieldsOf(await idOf("OLDER_ROAD"))).map((f) => f.label_en)).toEqual(ASKED.ROAD);
    expect(await written()).toEqual([]);
  }));

  test("the way back takes them away, except where a file or the company has built on one", isolated(async () => {
    const [unused, used, rebuilt] = [await older("ROAD"), await older("SEA"), await older("AIR")];
    await c.query(UP);
    const [form] = await forms(used);
    await c.query("INSERT INTO dossier (ref, status, service_type_id, service_type_field_set_id) VALUES ('TRIAL-15867', 'OPEN', $1, $2)", [used, form.service_type_field_set_id]);
    const next = await fields.createVersion(c, { serviceTypeId: rebuilt, actor });
    await fields.publish(c, { serviceTypeId: rebuilt, fieldSetId: next.service_type_field_set_id, actor });
    await c.query(DOWN);
    expect([await forms(unused), (await forms(used)).length, (await forms(rebuilt)).length]).toEqual([[], 1, 2]);
    expect(await one("SELECT to_regprocedure('live.give_short_service_form(uuid)') AS fn")).toEqual({ fn: null });
    await c.query(UP);
    expect(await forms(unused)).toHaveLength(1);
  }));
});
