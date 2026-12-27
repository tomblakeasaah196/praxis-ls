"use strict";

/**
 * New Quote in the client portal against a real schema (POR-01):
 *
 *   - the form offers every active service, on the website or not, and shows who
 *     is asking from their own record;
 *   - a sent one is filed as a quote request of that client, is in their list at
 *     once with its state, and is in no other client's list;
 *   - a file somebody else put up cannot be sent with it.
 *
 * Everything runs in one transaction that is rolled back. Runs only with
 * DATABASE_URL pointing at a provisioned tenant; self-skips otherwise.
 */
const d = process.env.DATABASE_URL ? describe : describe.skip;

d("New Quote in the client portal", () => {
  let pool;
  let c;
  const quoteForm = require("../../src/modules/portal/portal_quote_form.service");
  const portalRepo = require("../../src/modules/portal/portal.repo");
  const requestRepo = require("../../src/modules/sales/quote_request/quote_request.repo");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const typeId = async (key) => (await one("SELECT service_type_id FROM service_type WHERE key = $1", [key])).service_type_id;
  const seaport = async (code) => (await one("SELECT geo_place_id FROM geo_place WHERE unlocode = $1 AND kind = 'SEAPORT' AND is_active LIMIT 1", [code])).geo_place_id;

  const user = { email: "ada@client.test", full_name: "Ada Buyer" };
  let mine;
  let other;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    if (!(await requestRepo.defaultEntityId(c).catch(() => null))) {
      await c.query("INSERT INTO corporate_entity (code, legal_name) VALUES ('PQFTEST', 'Portal Quote Test')");
    }
    const client = async (name) => (await one("INSERT INTO client_master (name, phone) VALUES ($1, '+1 555 0100') RETURNING client_id", [name])).client_id;
    mine = await client("Portal Form Test A");
    other = await client("Portal Form Test B");
    await c.query("INSERT INTO client_contact (client_id, name, email, phone) VALUES ($1, 'Ada B.', $2, '+1 555 0111')", [mine, user.email]);
  });
  afterEach(() => c.query("ROLLBACK"));
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });

  const send = (data, clientId = mine) => quoteForm.send(c, { clientId, data, user, language: "fr" });
  const row = (id) => one("SELECT * FROM quote_request WHERE quote_request_id = $1", [id]);

  test("the form offers every active service once, and says who is asking", async () => {
    const form = await quoteForm.form(c, { clientId: mine, user });
    expect(form.requester).toEqual({ company: "Portal Form Test A", name: "Ada Buyer", email: user.email, phone: "+1 555 0111" });

    const offered = form.groups.flatMap((g) => g.services);
    const reached = new Set(offered.flatMap((s) => [s.service_type_id, ...s.quote.members.map((m) => m.service_type_id)]));
    const { rows: active } = await c.query("SELECT service_type_id FROM service_type WHERE is_active");
    expect(active.filter((r) => !reached.has(r.service_type_id))).toEqual([]);
    expect(new Set(offered.map((s) => s.service_type_id)).size).toBe(offered.length);
    expect(form.groups.every((g) => g.services.length && g.name_en && g.name_fr)).toBe(true);
  });

  test("a sea request is filed for this client, with their details, their ports and their language", async () => {
    const id = await typeId("SEA_FREIGHT_IMPORT");
    const sent = await send({
      website_service_id: id,
      quote_answers: { knows: "YES", incoterm: "CIF" },
      origin_location: "Shanghai",
      origin_place: { geo_place_id: await seaport("CNSHA"), query: "Shanghai" },
      destination_location: "Douala",
      destination_place: { geo_place_id: await seaport("CMDLA"), query: "Douala" },
      cargo_description: "Tiles",
    });
    expect(sent.public_ref).toBeTruthy();
    expect(await row(sent.quote_request_id)).toMatchObject({
      client_id: mine,
      intake_channel: "PORTAL",
      stage: "NEW",
      service_type_id: id,
      incoterm: "CIF",
      requester_name: "Ada Buyer",
      requester_email: user.email,
      requester_phone: "+1 555 0111",
      origin_place_id: await seaport("CNSHA"),
      destination_place_id: await seaport("CMDLA"),
    });

    const list = await portalRepo.clientQuoteRequests(c, mine);
    expect(list.map((r) => [r.quote_request_id, r.stage])).toEqual([[sent.quote_request_id, "NEW"]]);
    expect(await portalRepo.clientQuoteRequests(c, other)).toEqual([]);
  });

  test("storage and a service with no route are asked for too; a corrected phone is kept for the next one", async () => {
    const storage = await send({ website_service_id: await typeId("WAREHOUSING"), warehouse_location: "Douala", requester_phone: "+1 555 0199" });
    expect(await row(storage.quote_request_id)).toMatchObject({ warehouse_location: "Douala", incoterm: "N/A", requester_phone: "+1 555 0199" });

    const plain = await send({ website_service_id: await typeId("BUSINESS_REPRESENTATION"), cargo_description: "An agent in town" });
    expect(await row(plain.quote_request_id)).toMatchObject({ client_id: mine, origin_location: null });

    expect((await quoteForm.form(c, { clientId: mine, user })).requester.phone).toBe("+1 555 0199");
  });

  test("a file goes with the request, and another client's never does", async () => {
    const staged = async (clientId) =>
      (await one(
        "INSERT INTO document_vault (storage_path, original_name, client_id, entity_ref) VALUES ('test/none', 'invoice.pdf', $1, $2) RETURNING doc_id",
        [clientId, requestRepo.STAGED_REF],
      )).doc_id;
    const body = { website_service_id: await typeId("WAREHOUSING"), warehouse_location: "Douala" };
    const withDoc = async (clientId) => ({ ...body, documents: [{ doc_id: await staged(clientId), document_kind: "COMMERCIAL_INVOICE" }] });

    await send(await withDoc(mine));
    expect((await portalRepo.clientQuoteRequests(c, mine)).map((r) => r.documents)).toEqual([1]);
    await expect(send(await withDoc(other))).rejects.toMatchObject({ status: 422 });
  });
});
