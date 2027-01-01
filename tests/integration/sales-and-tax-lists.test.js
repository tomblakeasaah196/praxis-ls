"use strict";

/**
 * Three lists that count, above their rows, how many stand at each state, and
 * are narrowed by those totals and by a search (APP-51): the tax returns, the
 * success stories and the extra-charge simulations. Against REAL Postgres.
 *
 * A total says the same whether it is pressed or not: it is counted under the
 * search, and never under the state that is shown.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("lists that count their states (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY } = bench;
  let c;

  beforeAll(async () => {
    ({ c } = await bench.open());
  }, 60000);
  afterAll(bench.close);

  /** The ids found, and the totals above them. */
  const read = async (list, pk, q) => {
    const rows = await list(c, q);
    return { ids: rows.map((r) => r[pk]), figures: rows._figures, rows };
  };

  test("the tax returns: by tax, period, company and the reference they were filed under", isolated(async () => {
    const { listDeclarations } = require("../../src/modules/finance/tax_declaration/tax_declaration.repo");
    await c.query("DELETE FROM tax_declaration");
    const add = async (kind, period, status, more = {}) => (await one(
      "INSERT INTO tax_declaration (entity_id, kind, period_code, status, amount_due, filed_ref) VALUES ($1, $2, $3, $4, 1000, $5) RETURNING tax_declaration_id",
      [ENTITY, kind, period, status, more.ref || null],
    )).tax_declaration_id;
    const computed = await add("TVA", "2026-12", "COMPUTED");
    const approved = await add("TVA", "2026-11", "APPROVED");
    const filed = await add("WHT", "2026-10", "FILED", { ref: `DGI-${tag}` });
    const paid = await add("IS", "2025", "PAID");
    const find = (q) => read(listDeclarations, "tax_declaration_id", q);

    const all = await find({});
    expect(all.ids).toEqual([computed, approved, filed, paid]);
    expect(all.figures).toEqual({ all: 4, computed: 1, approved: 1, filed: 1, paid: 1 });
    const { name } = await one("SELECT COALESCE(trading_name, legal_name) AS name FROM corporate_entity WHERE entity_id = $1", [ENTITY]);
    expect(all.rows[0]).toMatchObject({ company_name: name, payment_request_id: null });

    expect(await find({ status: "APPROVED" })).toMatchObject({ ids: [approved], figures: { all: 4, approved: 1 } });
    expect(await find({ q: "tva", status: "COMPUTED" })).toMatchObject({ ids: [computed], figures: { all: 2, computed: 1, approved: 1, filed: 0 } });
    expect((await find({ q: "2026-1" })).ids).toEqual([computed, approved, filed]);
    expect((await find({ q: `dgi-${tag.toLowerCase()}` })).ids).toEqual([filed]);
    expect((await find({ q: name })).ids).toHaveLength(4);

    // The payment asked for it, so that it is asked for once. A refused request does not count.
    const ask = (status) => c.query(
      "INSERT INTO cash_request (category, status, amount, source_kind, source_id) VALUES ('OVH', $1, 1000, 'TAX', $2) RETURNING cash_request_id", [status, approved],
    ).then((r) => r.rows[0].cash_request_id);
    await ask("REJECTED");
    expect((await find({ status: "APPROVED" })).rows[0].payment_request_id).toBeNull();
    const request = await ask("SUBMITTED");
    expect((await find({ status: "APPROVED" })).rows[0]).toMatchObject({ payment_request_id: request, left_to_request: expect.anything() });
    expect(Number((await find({ status: "APPROVED" })).rows[0].left_to_request)).toBe(0);
    // Closed short at 400 of its 1,000: the rest can still be asked for, as the payment requests count it.
    await c.query("UPDATE cash_request SET status = 'CLOSED_SHORT', disbursed_amount = 400 WHERE cash_request_id = $1", [request]);
    expect(Number((await find({ status: "APPROVED" })).rows[0].left_to_request)).toBe(600);
    // Nothing is asked for one that is not approved yet, or is paid.
    expect((await find({})).rows.map((r) => Number(r.left_to_request))).toEqual([0, 600, 1000, 0]);
  }));

  test("the success stories: by title, client and service", isolated(async () => {
    const { list } = require("../../src/modules/sales/success_story/success_story.repo");
    await c.query("DELETE FROM success_story_dossier");
    await c.query("DELETE FROM success_story");
    const { client_id: clientId } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Example Mills ${tag}`]);
    const { user_id: signer } = await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Signer', 'x', 'ACTIVE') RETURNING user_id", [`signer-${tag.toLowerCase()}@example.test`]);
    const add = async (title, more = {}) => (await one(
      "INSERT INTO success_story (title, slug, client_id, service_category, signed_off_by, is_published, published_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING success_story_id",
      [title, `${title}-${tag}`.toLowerCase().replace(/\W+/g, "-"), more.client || null, more.service || null, more.signed ? signer : null, Boolean(more.live), more.live ? new Date() : null],
    )).success_story_id;
    const draft = await add("Reefer cargo");
    const signed = await add("Transformers", { signed: true, service: "Project cargo" });
    const live = await add("Flour mill", { signed: true, live: true, client: clientId });
    const find = (q) => read(list, "success_story_id", q);

    expect((await find({})).figures).toEqual({ all: 3, draft: 1, signed_off: 1, published: 1 });
    expect(await find({ status: "SIGNED_OFF" })).toMatchObject({ ids: [signed], figures: { all: 3, draft: 1 } });
    expect((await find({ status: "PUBLISHED" })).ids).toEqual([live]);
    expect((await find({ q: "example mills" })).ids).toEqual([live]);
    expect((await find({ q: "cargo" })).ids.sort()).toEqual([draft, signed].sort());
    expect(await find({ q: "cargo", status: "DRAFT" })).toMatchObject({ ids: [draft], figures: { all: 2, draft: 1, signed_off: 1, published: 0 } });
  }));

  test("the extra-charge simulations: by shipping line and file, with or without one", isolated(async () => {
    const { listSims } = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.repo");
    await c.query("DELETE FROM extra_charge_simulation");
    const { dossier_id: file, ref } = await one(
      `INSERT INTO dossier (ref, entity_id, service_type_id, status, title)
       SELECT $1, $2, service_type_id, 'OPEN', $1 FROM service_type WHERE key = 'WAREHOUSING' RETURNING dossier_id, ref`, [`SIM-${tag}`, ENTITY],
    );
    const add = async (line, dossierId = null) => (await one(
      "INSERT INTO extra_charge_simulation (shipping_line, dossier_id) VALUES ($1, $2) RETURNING extra_charge_simulation_id AS id", [line, dossierId],
    )).id;
    const [forFile, alone] = [await add(`Blue Line ${tag}`, file), await add(`Red Line ${tag}`)];
    const find = (q) => read(listSims, "extra_charge_simulation_id", q);

    expect((await find({})).figures).toEqual({ all: 2, file: 1, no_file: 1 });
    expect(await find({ made_for: "FILE" })).toMatchObject({ ids: [forFile], figures: { all: 2, no_file: 1 } });
    expect(await find({ made_for: "NO_FILE" })).toMatchObject({ ids: [alone], figures: { all: 2, file: 1 } });
    expect((await find({ q: ref.toLowerCase() })).ids).toEqual([forFile]);
    expect(await find({ q: "red line", made_for: "FILE" })).toMatchObject({ ids: [], figures: { all: 1, file: 0, no_file: 1 } });
  }));
});
