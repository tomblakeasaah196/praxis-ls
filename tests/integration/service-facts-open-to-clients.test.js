"use strict";

/**
 * 15866: a client reads every fact of the service forms we ship, but for who
 * carries for us (BIL-14; the owner, 26/12/2026), against a REAL Postgres.
 *
 * It changes what clients can read in a company that already works, so what it
 * leaves alone matters as much as what it opens: a switch that a person turned,
 * a field that a company added, the Free Time a shipping line agreed with us, and
 * the public tracking page, which asks for nothing but a file number. The way
 * back, kept as comments in the migration, is run here too: a way back nobody has
 * tried is not one.
 *
 * With it, one name on those forms: the free days of a storage are "Jours de
 * franchise" in French, the word the rest of the app has (15868).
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

/** What a migration runs, and its way back: the same lines without the dashes that keep them from running. */
function waysOf(name) {
  const [up, after] = fs.readFileSync(path.join(__dirname, "../../migrations/tenant", name), "utf8").split(/\r?\n-- VERIFY/);
  const down = after.split(/\r?\n-- DOWN\r?\n/)[1].split(/\r?\n/).filter((line) => !/^-- =+$/.test(line)).map((line) => line.replace(/^-- ?/, "")).join("\n");
  return [up, down];
}
const [UP, DOWN] = waysOf("15866_service_facts_open_to_clients.sql");
const [RENAME, NAME_BACK] = waysOf("15868_free_days_in_the_words_of_shipping.sql");

/** The fields a client could read on the forms as they were shipped until that day. */
const OPEN_BEFORE = [
  "bl_number", "mawb", "hawb", "waybill_no", "transport_doc_ref", "vessel_name", "flight_no", "shipping_line", "airline", "carrier",
  "rail_operator", "train_no", "wagon_nos", "siding_branch", "pickup_transporter", "delivery_transporter", "transporter",
  "pol", "pod", "origin_airport", "dest_airport", "entry_port", "border_station", "entry_terminal", "place_receipt", "place_delivery", "final_destination",
  "eta", "ata", "collection_date", "corridor_delivery_eta", "estimated_delivery_date",
  "commodity", "package_count", "piece_count", "gross_weight", "weight_unit", "volume_cbm",
  "warehouse_location", "bonded_status", "stock_in_date", "expected_stock_out",
  "declaration_no", "transit_declaration", "customs_regime", "incoterm", "mandate_start", "mandate_end", "scope_summary",
];
/** Two of them the forms of the first day (12/08/2026) had closed. A company that old still has those. */
const CLOSED_AT_FIRST = ["transporter", "transit_declaration"];
/** Who carries for us: a client who reads the name can go to them directly. */
const HAULIERS = ["transporter", "pickup_transporter", "delivery_transporter"];
/** What a shipping line agreed with us (15871), closed from its first day and named by nobody here. */
const FREE_TIME = ["free_time_port_days", "free_time_empty_days"];

d("the facts of our service forms, open to the client (15866, real Postgres)", () => {
  const actor = { user_id: null };
  let pool;
  let raw;
  let c;
  let fields;

  const rows = async (sql, params = []) => (await c.query(sql, params)).rows;
  const one = async (sql, params) => (await rows(sql, params))[0];

  const migrate = () => c.query(UP);
  const goBack = () => c.query(DOWN);
  /** The fields of our own that a client cannot read, as "service v1 key". */
  const closed = async (schema = "live") => (await rows(
    `SELECT s.key || ' v' || v.version || ' ' || f.key AS name
       FROM ${schema}.service_type_field f JOIN ${schema}.service_type_field_set v USING (service_type_field_set_id)
       JOIN ${schema}.service_type s USING (service_type_id)
      WHERE f.is_system AND NOT f.is_client_visible ORDER BY 1`,
  )).map((r) => r.name);
  const keyOf = (name) => name.split(" ").pop();
  /** Those of them that are not closed for good, which is the right answer in a company nobody has touched: none. */
  const forgotten = async (schema) => (await closed(schema)).filter((name) => ![...HAULIERS, ...FREE_TIME].includes(keyOf(name)));
  /** What this migration wrote in the audit trail, oldest first. */
  const written = (schema = "live") =>
    rows(`SELECT * FROM ${schema}.immutable_ledger WHERE metadata ->> 'migration' = '15866' ORDER BY ledger_id`);

  /** A person changes a service's form as its screen does: a new version, one change at a time, published. */
  async function person(serviceKey, changes, added = []) {
    const { id: serviceTypeId } = await one("SELECT service_type_id AS id FROM service_type WHERE key = $1", [serviceKey]);
    const draft = await fields.createVersion(c, { serviceTypeId, actor });
    const fieldSetId = draft.service_type_field_set_id;
    for (const [key, patch] of changes) {
      const { service_type_field_id: fieldId } = draft.fields.find((f) => f.key === key);
      await fields.updateField(c, { serviceTypeId, fieldSetId, fieldId, patch, actor });
    }
    for (const data of added) await fields.addField(c, { serviceTypeId, fieldSetId, data, actor });
    await fields.publish(c, { serviceTypeId, fieldSetId, actor });
    return fieldSetId;
  }

  /** Each case starts from a company as it is today, with the forms we shipped, and leaves nothing behind. */
  const inACompany = (fn) => async () => {
    await raw.query("SAVEPOINT one_case");
    try {
      await c.query("UPDATE service_type_field SET is_client_visible = (key = ANY($1)) WHERE is_system", [OPEN_BEFORE]);
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    await raw.query("SET LOCAL search_path = live, public");
    c = nested(raw);
    fields = require("../../src/modules/operations/service_type_field/service_type_field.service");
  });
  afterAll(async () => {
    if (raw) { await raw.query("ROLLBACK").catch(() => {}); raw.release(); }
    if (pool) await pool.end();
  });

  test("a new workspace starts with every fact open but for the hauliers and the Free Time, in TEST as in LIVE", async () => {
    for (const schema of ["live", "sandbox"]) {
      expect([schema, await forgotten(schema)]).toEqual([schema, []]);
      expect([...new Set((await closed(schema)).map(keyOf))].sort()).toEqual([...HAULIERS, ...FREE_TIME].sort());
    }
  });

  test("in a company at work it opens every one, on every version of a form, and writes each down", inACompany(async () => {
    await person("SEA_FREIGHT_IMPORT", [["voyage_no", { label_en: "Voyage" }]]); // another name is no choice about who reads it
    const before = await closed();
    expect(before).toEqual(expect.arrayContaining([
      "SEA_FREIGHT_IMPORT v1 voyage_no", "SEA_FREIGHT_IMPORT v2 voyage_no", "INLAND_TRANSPORTATION v1 driver_phone",
      "WAREHOUSING v1 free_storage_days", "CUSTOMS_BROKERAGE v1 declared_value", "BUSINESS_REPRESENTATION v1 contact_email",
    ]));

    const already = (await written()).length; // the rail forms come from a migration (11744), before the seeds
    await migrate();
    expect(await forgotten()).toEqual([]);
    const trail = (await written()).slice(already);
    const opened = trail.filter((line) => line.after_json.is_client_visible);
    expect(opened).toHaveLength(before.filter((name) => !FREE_TIME.includes(keyOf(name))).length);
    expect(trail.filter((line) => !opened.includes(line)).map((line) => line.after_json.key).sort())
      .toEqual(["delivery_transporter", "pickup_transporter", "transporter", "transporter", "transporter"]);
    for (const line of trail) {
      expect(line).toMatchObject({ action: "service_type_field.updated", module_key: "MOD-79", actor_user_id: null });
      expect(line.entity_ref).toBe(`service_type_field_set:${line.after_json.service_type_field_set_id}`);
      expect(line.after_json).toEqual({ ...line.before_json, is_client_visible: !line.before_json.is_client_visible });
    }
  }));

  test("who carries for us is closed everywhere, except where a person opened it to clients", inACompany(async () => {
    await person("HINTERLAND_TRANSIT", [["transporter", { is_client_visible: false }], ["transporter", { is_client_visible: true }]]);
    await migrate();
    expect((await closed()).filter((name) => HAULIERS.includes(keyOf(name)))).toEqual([
      "END_TO_END_RAIL_FREIGHT v1 delivery_transporter", "END_TO_END_RAIL_FREIGHT v1 pickup_transporter",
      "INLAND_TRANSPORTATION v1 transporter", "RAIL_HINTERLAND_TRANSIT v1 transporter",
    ]);
    // Asked on the form all the same: it is closed to clients, not to us.
    expect(await one("SELECT count(*)::int AS n FROM service_type_field WHERE key = ANY($1) AND is_active", [HAULIERS])).toEqual({ n: 6 });
  }));

  test("the Free Time a shipping line agreed with us stays ours", inACompany(async () => {
    const theirs = async () => (await closed()).filter((name) => FREE_TIME.includes(keyOf(name)));
    const before = await theirs();
    expect(before).toEqual(expect.arrayContaining(["SEA_FREIGHT_IMPORT v1 free_time_empty_days", "SEA_FREIGHT_IMPORT v1 free_time_port_days"]));
    await migrate();
    expect(await theirs()).toEqual(before);
  }));

  test("on the oldest forms too: what a newer company has open was closed there by nobody", inACompany(async () => {
    await c.query("UPDATE service_type_field SET is_client_visible = false WHERE is_system AND key = ANY($1)", [CLOSED_AT_FIRST]);
    expect(await closed()).toEqual(expect.arrayContaining(["HINTERLAND_TRANSIT v1 transit_declaration", "HINTERLAND_TRANSIT v1 transporter", "INLAND_TRANSPORTATION v1 transporter"]));
    const already = (await written()).length;
    await migrate();
    expect(await forgotten()).toEqual([]);
    // A haulier those forms had closed stays closed, and nothing is written about it.
    expect((await written()).slice(already).filter((line) => line.after_json.key === "transporter")).toEqual([]);
  }));

  test("a second run changes nothing", inACompany(async () => {
    await migrate();
    const [trail, now] = [await written(), await closed()];
    await migrate();
    expect([await written(), await closed()]).toEqual([trail, now]);
  }));

  test("a switch that a person has moved stays where they put it, on every version of that service", inACompany(async () => {
    // Opened and closed again; and one that was open, closed.
    await person("SEA_FREIGHT_IMPORT", [["voyage_no", { is_client_visible: true }], ["voyage_no", { is_client_visible: false }], ["vessel_name", { is_client_visible: false }]]);
    await migrate();
    expect(await forgotten()).toEqual(["SEA_FREIGHT_IMPORT v1 voyage_no", "SEA_FREIGHT_IMPORT v2 vessel_name", "SEA_FREIGHT_IMPORT v2 voyage_no"]);
  }));

  test("one switched after it stays as it was switched when it runs again", inACompany(async () => {
    await migrate();
    await person("INLAND_TRANSPORTATION", [["driver_phone", { is_client_visible: false }], ["transporter", { is_client_visible: true }]]);
    const now = await closed();
    expect(now).toEqual(expect.arrayContaining(["INLAND_TRANSPORTATION v2 driver_phone"]));
    expect(now).not.toEqual(expect.arrayContaining(["INLAND_TRANSPORTATION v2 transporter"]));
    await migrate();
    expect(await closed()).toEqual(now);
  }));

  test("a field that a company added, and one it put away, stay as they are", inACompany(async () => {
    const own = (key) => ({ key, label_fr: "À nous", label_en: "Ours", data_type: "TEXT", group_code: "CARGO" });
    const set = await person("SEA_FREIGHT_IMPORT", [], [own("desk_remark"), own("driver_name")]);
    await c.query("UPDATE service_type_field SET is_active = false WHERE service_type_field_set_id = $1 AND key = 'voyage_no'", [set]);
    await migrate();
    const theirs = await rows("SELECT key FROM service_type_field WHERE service_type_field_set_id = $1 AND NOT is_client_visible AND key <> ALL($2) ORDER BY key", [set, FREE_TIME]);
    expect(theirs.map((f) => f.key)).toEqual(["desk_remark", "driver_name", "voyage_no"]);
  }));

  test("the way back undoes what it switched and nothing else, and the way forward can be taken again", inACompany(async () => {
    const before = await closed();
    await migrate();
    const after = await closed();
    await goBack();
    expect(await closed()).toEqual(before);
    await migrate();
    expect(await closed()).toEqual(after);

    // Opened by hand since, whatever it was before: that is a person's choice now.
    await c.query("UPDATE service_type_field SET is_client_visible = false WHERE key = 'hs_code'");
    const { id: serviceTypeId } = await one("SELECT service_type_id AS id FROM service_type WHERE key = 'CUSTOMS_BROKERAGE'");
    const set = await one("SELECT * FROM service_type_field_set WHERE service_type_id = $1 AND is_active", [serviceTypeId]);
    const field = await one("SELECT * FROM service_type_field WHERE service_type_field_set_id = $1 AND key = 'hs_code'", [set.service_type_field_set_id]);
    await c.query("UPDATE service_type_field_set SET is_active = false WHERE service_type_field_set_id = $1", [set.service_type_field_set_id]);
    await fields.updateField(c, { serviceTypeId, fieldSetId: set.service_type_field_set_id, fieldId: field.service_type_field_id, patch: { is_client_visible: true }, actor });
    await goBack();
    expect(await closed()).toEqual(before.filter((name) => name !== "CUSTOMS_BROKERAGE v1 hs_code"));
    await goBack();
    expect(await closed()).toEqual(before.filter((name) => name !== "CUSTOMS_BROKERAGE v1 hs_code"));
  }));

  test("TEST takes LIVE's forms and decides nothing itself", inACompany(async () => {
    await person("SEA_FREIGHT_IMPORT", [["voyage_no", { is_client_visible: true }], ["voyage_no", { is_client_visible: false }]]);
    await migrate();
    await raw.query("SET LOCAL search_path = sandbox, public");
    await c.query("UPDATE service_type_field SET is_client_visible = false");
    await migrate();
    expect(await rows("SELECT item, difference FROM live.service_types_out_of_step()")).toEqual([]);
    expect(await forgotten("sandbox")).toEqual(["SEA_FREIGHT_IMPORT v1 voyage_no", "SEA_FREIGHT_IMPORT v2 voyage_no"]);
    expect(await closed("sandbox")).toEqual(await closed("live"));
    expect(await written("sandbox")).toEqual([]);
  }));

  test("the public tracking page, which asks for a file number only, shows none of them", inACompany(async () => {
    const tracking = require("../../src/modules/operations/tracking_public/tracking_public.service");
    await migrate();
    // What was switched, either way, and what was closed before.
    const switched = await rows(
      `SELECT v.service_type_id, v.service_type_field_set_id AS set_id, f.key, f.data_type, f.column_name, f.label_en
         FROM service_type_field f JOIN service_type_field_set v USING (service_type_field_set_id)
        WHERE v.is_active AND (f.key = ANY($1) OR EXISTS (
          SELECT 1 FROM immutable_ledger l WHERE l.metadata ->> 'migration' = '15866' AND l.after_json ->> 'service_type_field_id' = f.service_type_field_id::text))`,
      [FREE_TIME],
    );
    const services = [...new Set(switched.map((f) => f.service_type_id))];
    expect(services).toHaveLength(15);
    expect([...new Set(switched.map((f) => f.key))]).toEqual(expect.arrayContaining(["driver_phone", "declared_value", ...HAULIERS, ...FREE_TIME]));
    const said = (f) => ({ NUMBER: 918273, INTEGER: 918273, DATE: "2044-03-21", BOOLEAN: true, CURRENCY: "ZZZ" })[f.data_type] ?? `Private ${f.key}`;
    const haulier = (await one("INSERT INTO rate_provider (kind, code, name) VALUES ('TRUCKING', 'PRIVATE', 'Private transporter') RETURNING rate_provider_id AS id")).id;

    for (const [n, id] of services.entries()) {
      const theirs = switched.filter((f) => f.service_type_id === id);
      const file = { ref: `TRACK${String(n).padStart(2, "0")}QWERTZ27`, status: "OPEN", service_type_id: id, service_type_field_set_id: theirs[0].set_id, pol: "Example Port", pod: "Example Quay" };
      const details = {};
      for (const f of theirs) {
        const value = f.data_type === "RATE_PROVIDER" ? haulier : said(f);
        if (f.column_name) file[f.column_name] = value;
        else details[f.key] = value;
      }
      const cols = [...Object.keys(file), "details_json"];
      await c.query(`INSERT INTO dossier (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, [...Object.values(file), JSON.stringify(details)]);

      const page = await tracking.get(c, file.ref);
      expect(Object.keys(page).sort()).toEqual(["computed_status", "current_stage", "destination", "last_update", "milestones", "origin", "progress", "reference", "service_type"]);
      const text = JSON.stringify(page);
      const shown = theirs.filter((f) => text.includes(f.key) || (f.data_type !== "BOOLEAN" && text.includes(String(said(f)))));
      expect(shown.map((f) => f.key)).toEqual([]);
    }
  }));

  test("the free days of a storage take the word of shipping, but not where a company named them itself (15868)", inACompany(async () => {
    const names = async () => (await rows("SELECT v.version, f.label_fr FROM service_type_field f JOIN service_type_field_set v USING (service_type_field_set_id) WHERE f.key = 'free_storage_days' ORDER BY v.version")).map((r) => r.label_fr);
    expect(await names()).toEqual(["Jours de franchise"]);
    // A company of before, that called them something else on its own version.
    await c.query("UPDATE service_type_field SET label_fr = 'Jours francs' WHERE key = 'free_storage_days'");
    await person("WAREHOUSING", [["free_storage_days", { label_fr: "Jours offerts" }]]);
    await c.query(RENAME);
    await c.query(RENAME);
    expect(await names()).toEqual(["Jours de franchise", "Jours offerts"]);
    const lines = await rows("SELECT before_json ->> 'label_fr' AS was, after_json ->> 'label_fr' AS now FROM immutable_ledger WHERE metadata ->> 'migration' = '15868'");
    expect(lines).toEqual([{ was: "Jours francs", now: "Jours de franchise" }]);
    await c.query(NAME_BACK);
    expect(await names()).toEqual(["Jours francs", "Jours offerts"]);
  }));
});
