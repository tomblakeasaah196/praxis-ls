"use strict";

/**
 * What the page of one supplier invoice, and the list it opens from, need from
 * the server (APP-51). Against REAL Postgres.
 *
 * Before: one invoice read by its address said nothing of its approval, what it
 * comes to before it is posted, or what it still owes: only the list did. And
 * with no approval chain, whoever was asked for it could post it but not refuse
 * it: the request stayed on their list until somebody posted the invoice.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the page of one supplier invoice (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { refused } = boss;
  const { chainOn, waiting, answer } = chains(() => c, () => boss.person);
  let c;
  let bills;
  let page;
  let clerk;
  let supplier;

  const ref = (id) => `supplier_invoice:${id}`;
  let entered = 0;
  async function draft(more = {}) {
    entered += 1;
    const bill = await bills.createDraft(c, {
      entityId: ENTITY, supplierId: supplier, supplierRef: `F-${tag}-${entered}`, invoiceDate: today, dueOn: today, noPoReason: "OTHER", noPoNote: "Bought at the counter", actor: clerk,
      lines: [{ label: "Paper", unit_price: 100000, vat_amount: 19250, expense_account: "6051" }], ...more,
    });
    return bill.supplier_invoice_id;
  }
  const mine = async (q = {}) => (await bills.list(c, { supplier_id: supplier, ...q })).map((b) => b.supplier_invoice_id);

  beforeAll(async () => {
    ({ c } = await bench.open());
    const at = (p) => require(`../../src/modules/${p}`);
    bills = at("procurement/supplier_invoice/supplier_invoice.service");
    page = at("procurement/supplier_invoice/supplier_invoice.page");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await c.query("UPDATE workflow SET is_active = false");
    await boss.hired();
    clerk = await boss.colleague("clerk");
    supplier = (await one(
      `INSERT INTO supplier_master (name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`, [`Stationer ${tag}`, ENTITY],
    )).supplier_id;
  }, 60000);
  afterAll(bench.close);

  test("says what the list says of it: its supplier, what it comes to, and where it stands", isolated(async () => {
    const id = await draft();
    const [row] = await bills.list(c, { supplier_id: supplier });
    const read = await page.get(c, id);
    expect(read).toMatchObject({ supplier_invoice_id: id, ref: null, supplier_name: `Stationer ${tag}`, status: "DRAFT", standing: { waiting: false, by_chain: false }, refusal: null });
    expect(Number(read.draft_ttc)).toBe(119250);
    expect(Number(read.draft_ttc)).toBe(Number(row.draft_ttc));
    expect(read.lines).toHaveLength(1);

    await bills.post(c, { supplierInvoiceId: id, entryDate: today, actor: boss.person });
    const posted = await page.get(c, id);
    expect(posted).toMatchObject({ status: "POSTED_LOCKED", standing: null, refusal: null });
    expect(posted.ref).toBeTruthy();
    expect(Number(posted.owed)).toBe(119250);
    expect(await page.get(c, "00000000-0000-4000-8000-000000000000")).toBeNull();
  }));

  test("with no chain, whoever is asked for it refuses it with a reason, and it is corrected and sent again", isolated(async () => {
    const id = await draft();
    const no = (more = {}) => page.refuse(c, { supplierInvoiceId: id, reason: "The price is last year's", actor: boss.person, ...more });
    // Nobody asked yet: there is nothing to refuse.
    await refused(() => no(), { code: "NOT_WAITING", status: 422 });
    await bills.submit(c, { supplierInvoiceId: id, actor: clerk });
    expect((await page.get(c, id)).standing).toMatchObject({ waiting: true, by_chain: false });
    await refused(() => no({ reason: "  " }), { code: "REASON_REQUIRED", status: 422 });

    await no();
    expect(await waiting(ref(id))).toBeUndefined();
    const back = await page.get(c, id);
    expect(back).toMatchObject({ status: "DRAFT", standing: { waiting: false, refused_because: "The price is last year's" }, refusal: { note: "The price is last year's" } });
    expect(back.refusal.by).toBeTruthy();
    expect(back.refusal.at).toBeTruthy();

    // Sent again, it waits, and says no more why it came back.
    await bills.submit(c, { supplierInvoiceId: id, actor: clerk });
    expect(await page.get(c, id)).toMatchObject({ standing: { waiting: true }, refusal: null });
  }));

  test("a chain that decides it is not gone round, and says who refused it", isolated(async () => {
    await chainOn("supplier_invoice.matched");
    const id = await draft();
    await bills.submit(c, { supplierInvoiceId: id, actor: clerk });
    await refused(() => page.refuse(c, { supplierInvoiceId: id, reason: "No", actor: boss.person }), { code: "APPROVAL_PENDING" });
    await answer(ref(id), "reject", "The paper costs 80,000");
    expect(await page.get(c, id)).toMatchObject({ status: "DRAFT", standing: { waiting: false, by_chain: true }, refusal: { note: "The paper costs 80,000" } });
  }));

  test("one in the books is reversed, never refused", isolated(async () => {
    const id = await draft();
    await bills.post(c, { supplierInvoiceId: id, entryDate: today, actor: boss.person });
    await refused(() => page.refuse(c, { supplierInvoiceId: id, reason: "No", actor: boss.person }), { code: "ALREADY_POSTED", status: 409 });
  }));

  test("the list is found by any of its names, and its totals filter it", isolated(async () => {
    const drafted = await draft({ supplierRef: `ÉTÉ/${tag}` });
    const sent = await draft();
    await bills.submit(c, { supplierInvoiceId: sent, actor: clerk });
    const posted = await draft();
    await bills.post(c, { supplierInvoiceId: posted, entryDate: today, actor: boss.person });
    const { doc_number: number } = await one("SELECT doc_number FROM supplier_invoice WHERE supplier_invoice_id = $1", [posted]);

    expect(await mine({ q: `ete/${tag}` })).toEqual([drafted]);
    expect(await mine({ q: number })).toEqual([posted]);
    expect((await mine({ q: `stationer ${tag}` })).sort()).toEqual([drafted, sent, posted].sort());
    expect(await mine({ q: "nothing is called this" })).toEqual([]);

    expect(await mine({ state: "DRAFT" })).toEqual([drafted]);
    expect(await mine({ state: "WAITING" })).toEqual([sent]);
    expect(await mine({ state: "UNPAID" })).toEqual([posted]);
    expect(await mine({ state: "PAID" })).toEqual([]);
    // A state the list does not know filters nothing in silence.
    await refused(() => mine({ state: "SOMETHING" }), { status: 422 });
    // Pressed or not, the totals say the same: they are of what is searched, not of the tile that is on.
    for (const state of [undefined, "PAID"]) {
      expect((await bills.list(c, { supplier_id: supplier, state }))._figures).toMatchObject({ all: 3, draft: 1, waiting: 1, unpaid: 1, paid: 0 });
    }
  }));
});
