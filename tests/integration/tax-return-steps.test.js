"use strict";

/**
 * A tax return that is filed or paid stays as it was sent (owner, 01/01/2027).
 *
 * Working out the same return again put it back to Computed whatever had become
 * of it: one the tax office had received lost its approval, and could be filed a
 * second time with another amount. A filed or paid one now refuses. An approved
 * one asks first, because its approval is lost. And nobody files a return that
 * nobody approved. Against REAL Postgres, in one transaction that is rolled back.
 * Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the steps of a tax return (real Postgres)", () => {
  const taxes = require("../../src/modules/finance/tax_declaration/tax_declaration.service");
  const bench = clientPapers();
  const { isolated, one, actor, ENTITY } = bench;
  let c;

  beforeAll(async () => {
    ({ c } = await bench.open());
  }, 60000);
  afterAll(bench.close);

  const PERIOD = "2031-07";
  const workOut = (over = {}) => taxes.fileDeclaration(c, { entityId: ENTITY, kind: "TVA", periodCode: PERIOD, from: `${PERIOD}-01`, to: `${PERIOD}-31`, actor, ...over });
  const read = (id) => one("SELECT status, amount_due::float AS amount_due, filed_ref FROM tax_declaration WHERE tax_declaration_id = $1", [id]);
  const waiting = async (id) => Number((await one("SELECT count(*) AS n FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [`tax_declaration:${id}`])).n);
  const made = async (entityId = ENTITY) => Number((await one("SELECT count(*) AS n FROM tax_declaration WHERE entity_id IS NOT DISTINCT FROM $1 AND kind = 'TVA' AND period_code = $2", [entityId, PERIOD])).n);
  async function at(status, entityId = ENTITY) {
    const { tax_declaration_id: id } = await workOut({ entityId });
    if (status === "COMPUTED") return id;
    await taxes.approveDeclaration(c, { id, actor });
    if (status === "FILED" || status === "PAID") await taxes.submitDeclaration(c, { id, filedRef: "REF-1", actor });
    if (status === "PAID") await c.query("UPDATE tax_declaration SET status = 'PAID', paid_on = CURRENT_DATE WHERE tax_declaration_id = $1", [id]);
    return id;
  }

  test("one that waits for its approval is worked out again as often as needed, and waits once", isolated(async () => {
    const id = await at("COMPUTED");
    expect((await workOut()).tax_declaration_id).toBe(id);
    expect([await made(), await waiting(id)]).toEqual([1, 1]);
  }));

  test.each(["FILED", "PAID"])("one that is %s is refused, with the reason, and stays as it is", (status) => isolated(async () => {
    const id = await at(status);
    const before = await read(id);
    const no = { code: "RETURN_CLOSED", status: 409, message: expect.stringMatching(status === "PAID" ? /already paid/ : /already filed/) };
    await expect(workOut()).rejects.toMatchObject(no);
    // Not even by somebody who would let its approval go.
    await expect(workOut({ loseApproval: true })).rejects.toMatchObject(no);
    expect(await read(id)).toEqual(before);
    expect([await made(), await waiting(id)]).toEqual([1, 0]);
  })());

  test("one that is approved asks first, and then waits for its approval again", isolated(async () => {
    const id = await at("APPROVED");
    await expect(workOut()).rejects.toMatchObject({ code: "APPROVAL_LOST", status: 409, details: { kind: "TVA", period_code: PERIOD } });
    expect(await read(id)).toMatchObject({ status: "APPROVED" });
    expect((await workOut({ loseApproval: true })).tax_declaration_id).toBe(id);
    expect(await read(id)).toMatchObject({ status: "COMPUTED" });
    expect(await waiting(id)).toBe(1);
  }));

  test("one for every company together is one return too", isolated(async () => {
    const id = await at("FILED", null);
    await expect(workOut({ entityId: null })).rejects.toMatchObject({ code: "RETURN_CLOSED" });
    expect(await made(null)).toBe(1);
    // A company's own is another return.
    expect((await workOut()).tax_declaration_id).not.toBe(id);
  }));

  test("nobody files one that nobody approved", isolated(async () => {
    const id = await at("COMPUTED");
    await expect(taxes.submitDeclaration(c, { id, filedRef: "REF-2", actor })).rejects.toMatchObject({ code: "RETURN_NOT_APPROVED", status: 409 });
    expect(await read(id)).toMatchObject({ status: "COMPUTED", filed_ref: null });
    expect(await waiting(id)).toBe(1);
  }));
});
