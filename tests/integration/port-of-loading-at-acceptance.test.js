"use strict";

/**
 * The client is asked for the port their goods leave from as they accept
 * (OPS-13; owner decision D15 of 31/12/2026), against a real Postgres.
 *
 * It stays optional in the costing, so a request can be won without it, and the
 * file opened with nothing there while only Operations were told.
 *
 *   1. asked only when the service needs one and nobody has it;
 *   2. said after the file opened, or before it: the file has it either way;
 *   3. "I do not know it yet" is an answer: not asked again, and the task to
 *      complete the file says so;
 *   4. a port Operations put on the file since is never written over.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI sets them; skipped otherwise.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");
const { listedSignatory } = require("./helpers/listed-signatory");
const { noBrowser } = require("./helpers/no-browser");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const { shipmentStart } = require("@praxis/shared");
const quotations = require("../../src/modules/commercial/quotation/quotation.service");
const sending = require("../../src/modules/commercial/quotation/quotation.send");
const link = require("../../src/modules/commercial/quotation_public/quotation_public.service");
const portal = require("../../src/modules/portal/portal_quotation.service");
const requests = require("../../src/modules/sales/quote_request/quote_request.repo");
const files = require("../../src/modules/operations/operations_file/operations_file.service");
const handler = require("../../src/orchestration/handlers/quotation-accepted-win-request");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();

d("the port of loading is asked as the client accepts (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const me = { email: "buyer@client.test", full_name: "Awa Ndiaye" };
  let pool;
  let raw;
  let c;
  let sales;
  let clientId;
  let leadId;
  let shanghai;
  let n = 0;
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ messageId: "<test@praxis>" });
    noBrowser();
    sales = await one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'not-a-hash', 'ACTIVE') RETURNING user_id",
      [`sales.${tag}@example.test`, `Sales ${tag}`],
    );
    // Somebody has to be there to complete a new file.
    await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'", [sales.user_id]);
    ({ client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${tag}`, `C-${tag}`],
    ));
    ({ lead_id: leadId } = await one(
      "INSERT INTO lead (company_name, client_id, entity_id, owner_user_id) VALUES ($1, $2, $3, $4) RETURNING lead_id",
      [`Example Imports ${tag}`, clientId, ENTITY, sales.user_id],
    ));
    shanghai = await one("SELECT geo_place_id, name FROM geo_place WHERE unlocode = 'CNSHA' AND kind = 'SEAPORT' AND is_active AND verified_at IS NOT NULL LIMIT 1");
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  /** A quotation the client was sent, for a request of this service. */
  async function sent(service, { origin = null } = {}) {
    n += 1;
    const { service_type_id: serviceTypeId } = await one("SELECT service_type_id FROM service_type WHERE key = $1", [service]);
    const request = await requests.insert(c, {
      entity_id: ENTITY, lead_id: leadId, client_id: clientId, service_type_id: serviceTypeId, intake_channel: "STAFF",
      title: `Shipment ${n} ${tag}`, origin_location: origin, destination_location: "Douala", owner_user_id: sales.user_id, cargo_description: "Tiles",
    });
    const { quotation_id: id } = await quotations.createDraft(c, {
      data: {
        entity_id: ENTITY, client_id: clientId, quote_request_id: request.quote_request_id,
        valid_until: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), lines: [{ label: "Clearance", qty: 1, unit_price: 100000, vat_reason: "Exempt." }],
      },
      actor: sales,
    });
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1", [id]);
    const out = await sending.send(c, {
      id, input: { to: me.email, subject: "Your quotation", message: "Here it is.", follow_up: false, signatory: listedSignatory() }, actor: sales, origin: "https://tenant.test", env: "live",
    });
    const token = out.link.url.split("/").pop();
    return { id, token, requestId: request.quote_request_id };
  }
  const accept = (id) => quotations.accept(c, { id, actor: {}, by: { name: me.full_name, email: me.email }, via: "LINK" });
  /** What the outbox does a moment after the yes. */
  const win = (id) => handler.run(c, { entity_ref: `quotation:${id}`, actor_user_id: null });
  const asked = async (q, lang = "EN") => (await link.open(c, { token: q.token, language: lang, html: false })).asks_origin;
  const say = (q, answers) => link.shipment(c, { token: q.token, answers: shipmentStart.answers.parse(answers) });
  const fileOf = (q) => one("SELECT d.* FROM dossier d JOIN quote_request qr ON qr.dossier_id = d.dossier_id WHERE qr.quote_request_id = $1", [q.requestId]);
  const task = async (q) => {
    const row = await one("SELECT auto_facts, status FROM task WHERE entity_type = 'dossier' AND entity_id = $1", [(await fileOf(q)).dossier_id]);
    return row && { status: row.status, lines: ((row.auto_facts || {}).lines || []).map((l) => l.en.join(": ")) };
  };

  test("asked once accepted, in the service's own words, and the file takes the port picked", async () => {
    const q = await sent("SEA_FREIGHT_IMPORT");
    expect(await asked(q)).toBeNull();
    await accept(q.id);
    expect(await asked(q)).toEqual({ label: "Port of Loading (POL)", kind: "SEAPORT" });
    await win(q.id);
    expect((await fileOf(q)).pol).toBeNull();
    expect(await asked(q)).not.toBeNull();
    expect((await task(q)).lines).toContain("Fill in: Port of Loading (POL)");

    await expect(say(q, { origin_port: "shanghai", origin_place_id: shanghai.geo_place_id })).resolves.toEqual({ saved: true });
    expect(await fileOf(q)).toMatchObject({ pol: shanghai.name, pol_place_id: shanghai.geo_place_id });
    expect(await asked(q)).toBeNull();
    expect((await task(q)).lines).not.toContain("Fill in: Port of Loading (POL)");
  });

  test("said before the file opens, it opens with the port", async () => {
    const q = await sent("SEA_FREIGHT_IMPORT");
    await accept(q.id);
    await say(q, { origin_port: "Shanghai", origin_place_id: shanghai.geo_place_id, cargo_ready_date: "2027-01-20" });
    await win(q.id);
    expect(await fileOf(q)).toMatchObject({ pol: shanghai.name, pol_place_id: shanghai.geo_place_id });
  });

  test.each([["after", false], ["before", true]])("not known yet, said %s the file opened: not asked again, and Operations read it", async (_when, first) => {
    const q = await sent("AIR_FREIGHT_IMPORT");
    await accept(q.id);
    expect(await asked(q, "FR")).toMatchObject({ kind: "AIRPORT" });
    if (!first) await win(q.id);
    await say(q, { origin_unknown: true });
    if (first) await win(q.id);
    expect((await fileOf(q)).pol).toBeNull();
    expect(await asked(q)).toBeNull();
    expect((await task(q)).lines).toContain("Fill in: Origin Airport (the client does not know it yet)");
    expect(await one("SELECT count(*)::int AS n FROM immutable_ledger WHERE action = 'dossier.origin_unknown' AND entity_ref = $1", [`dossier:${(await fileOf(q)).dossier_id}`])).toEqual({ n: 1 });
  });

  test("a port Operations named since is not written over, and is not asked", async () => {
    const q = await sent("SEA_FREIGHT_IMPORT");
    await accept(q.id);
    await win(q.id);
    await files.update(c, { id: (await fileOf(q)).dossier_id, patch: { pol: shanghai.name, pol_place_id: shanghai.geo_place_id }, actor: sales });
    expect(await asked(q)).toBeNull();
    await say(q, { origin_port: "Ningbo" });
    expect((await fileOf(q)).pol).toBe(shanghai.name);
  });

  test("nothing to ask when the request has it, or when the service needs none", async () => {
    for (const q of [await sent("SEA_FREIGHT_IMPORT", { origin: "Antwerp" }), await sent("WAREHOUSING"), await sent("CUSTOMS_BROKERAGE")]) {
      await accept(q.id);
      expect(await asked(q)).toBeNull();
    }
  });

  test("the portal asks the same, and only the client's own quotation once accepted", async () => {
    const q = await sent("END_TO_END_RAIL_FREIGHT");
    const mine = { clientId, quotationId: q.id };
    const answers = { origin_port: "Ngaoundéré" };
    await expect(portal.shipment(c, { ...mine, me, answers })).rejects.toMatchObject({ code: "QUOTATION_NOT_ACCEPTED" });
    await accept(q.id);
    expect((await portal.get(c, { ...mine, lang: "fr" })).asks_origin).toMatchObject({ kind: null, label: expect.stringMatching(/gare/i) });
    await expect(portal.shipment(c, { clientId: crypto.randomUUID(), quotationId: q.id, me, answers })).rejects.toMatchObject({ status: 404 });
    await expect(portal.shipment(c, { ...mine, me, answers })).resolves.toEqual({ saved: true });
    // Their answer shows at once, before the file opens with it.
    expect(await portal.get(c, mine)).toMatchObject({ asks_origin: null, quotation: { route: { from: "Ngaoundéré", to: "Douala" } } });
    await win(q.id);
    expect((await fileOf(q)).pol).toBe("Ngaoundéré");
  });
});
