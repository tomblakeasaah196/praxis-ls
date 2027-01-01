"use strict";

/**
 * What the page of one goods receipt, and the list it opens from, need from the
 * server (APP-51). Against REAL Postgres.
 *
 * Before: one read by its address named neither its order, its supplier, who
 * received it nor where its approval stood, and the list could not be searched.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the page of one goods receipt (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { refused } = boss;
  const { chainOn, answer } = chains(() => c, () => boss.person);
  let c;
  let receipts;
  let page;
  let clerk;
  let supplier;

  const paper = (id) => `goods_received:${id}`;
  let ordered = 0;
  async function order() {
    ordered += 1;
    const { po_id: id } = await one(
      "INSERT INTO purchase_order (status, entity_id, supplier_id, doc_number) VALUES ('APPROVED_LOCKED', $1, $2, $3) RETURNING po_id",
      [ENTITY, supplier, `PO-${tag}-${ordered}`],
    );
    await c.query("INSERT INTO purchase_order_item (po_id, label, qty, unit_price) VALUES ($1, 'Crates', 10, 100)", [id]);
    return id;
  }
  const receive = async (poId, more = {}) => (await receipts.record(c, { poId, date: today, lines: [{ label: "Crates", received: 4, condition: "Two wet" }], note: "Left at the gate", actor: clerk, ...more })).grn_id;

  beforeAll(async () => {
    ({ c } = await bench.open());
    const at = (p) => require(`../../src/modules/${p}`);
    receipts = at("procurement/goods_received/goods_received.service");
    page = at("procurement/goods_received/goods_received.page");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await c.query("UPDATE workflow SET is_active = false");
    await boss.hired();
    clerk = await boss.colleague("clerk");
    supplier = (await one("INSERT INTO supplier_master (name, entity_id) VALUES ($1, $2) RETURNING supplier_id", [`Crate Maker ${tag}`, ENTITY])).supplier_id;
  }, 60000);
  afterAll(bench.close);

  test("names its order, its supplier, who received it and what came", isolated(async () => {
    const po = await order();
    const id = await receive(po, { supplierInvoiceRef: `F-${tag}` });
    const read = await page.get(c, id);
    expect(read).toMatchObject({
      grn_id: id, ref: expect.any(String), po_id: po, order_ref: `PO-${tag}-${ordered}`, supplier_id: supplier, supplier_name: `Crate Maker ${tag}`,
      received_by_name: `clerk ${tag}`, received_on: today, note: "Left at the gate", supplier_invoice_ref: `F-${tag}`, delivery_note: null, wms_inbound: null,
      lines: [{ label: "Crates", condition: "Two wet" }], paper: null,
    });
    expect(read.company_name).toBeTruthy();
    expect(read.lines.map((l) => [Number(l.ordered), Number(l.received)])).toEqual([[10, 4]]);
    expect(await page.get(c, "00000000-0000-4000-8000-000000000000")).toBeNull();
  }));

  test("says where the approval of its paper stands, and why it was refused", isolated(async () => {
    await chainOn("goods_received.submitted");
    const id = await receive(await order());
    expect((await page.get(c, id)).paper).toMatchObject({ state: "WAITING" });
    await answer(paper(id), "reject", "The count is wrong");
    expect((await page.get(c, id)).paper).toMatchObject({ state: "REFUSED", by: `Boss ${tag}`, note: "The count is wrong" });
  }));

  test("sent to the warehouse, it opens what the warehouse checks", isolated(async () => {
    const id = await receive(await order());
    await receipts.sendToWarehouse(c, { id, actor: clerk });
    expect((await page.get(c, id)).wms_inbound).toMatchObject({ grn_inbound_id: expect.any(String), doc_number: expect.any(String), qa_status: "HOLD" });
  }));

  test("the list is found by any of its names, and its totals filter it", isolated(async () => {
    const [first, second] = [await receive(await order(), { supplierInvoiceRef: `ÉTÉ/${tag}` }), await receive(await order())];
    await receipts.sendToWarehouse(c, { id: second, actor: clerk });
    const { doc_number: number } = await one("SELECT doc_number FROM goods_received_note WHERE grn_id = $1", [first]);
    const found = async (q) => (await receipts.list(c, q)).map((r) => r.grn_id).sort();

    expect(await found({ q: `ete/${tag}` })).toEqual([first]);
    expect(await found({ q: number })).toEqual([first]);
    expect(await found({ q: `PO-${tag}-${ordered}` })).toEqual([second]);
    expect(await found({ q: `crate maker ${tag}` })).toEqual([first, second].sort());
    expect(await found({ q: `crate maker ${tag}`, state: "NOT_SENT" })).toEqual([first]);
    expect(await found({ q: `crate maker ${tag}`, state: "SENT" })).toEqual([second]);
    expect(await found({ q: `crate maker ${tag}`, state: "DELIVERED" })).toEqual([]);
    // A state the list does not know filters nothing in silence.
    await refused(() => receipts.list(c, { state: "SOMETHING" }), { status: 422 });
    const all = await receipts.list(c, { q: `crate maker ${tag}` });
    // Pressed or not, the totals say the same: they are of what is searched, not of the tile that is on.
    for (const list of [all, await receipts.list(c, { q: `crate maker ${tag}`, state: "DELIVERED" })]) {
      expect(list._figures).toMatchObject({ all: 2, not_sent: 1, sent: 1, delivered: 0 });
    }
    expect(all[0]).toMatchObject({ supplier_name: `Crate Maker ${tag}` });
  }));
});
