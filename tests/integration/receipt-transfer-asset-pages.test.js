"use strict";

/**
 * What the pages of one receipt, one transfer and one asset, and the lists they
 * open from, need from the server (APP-51). Against REAL Postgres.
 *
 * Before: the three opened as windows over their list, which could not be
 * searched (assets), or by the client's name alone (receipts), and neither the
 * receipt nor the transfer said whose turn it was to approve it.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the pages of a receipt, a transfer and an asset (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, today, actor, tag, ENTITY } = bench;
  const boss = lastApprover(() => c, bench);
  const { chainOn, answer } = chains(() => c, () => boss.person);
  const at = (p) => require(`../../src/modules/${p}`);
  const maker = {};
  let c;
  let svc;
  let bank;

  /** The record as its own GET answers it to this reader. */
  const read = async (controller, params, user) => {
    const res = { json: jest.fn() };
    const failed = jest.fn();
    await controller.get({ params, query: {}, user, tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) }, res, failed);
    if (failed.mock.calls.length) throw failed.mock.calls[0][0];
    return res.json.mock.calls[0][0].data;
  };

  beforeAll(async () => {
    ({ c, svc, bank } = await bench.open());
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
    Object.assign(maker, await boss.colleague("maker"));
  }, 60000);
  afterAll(bench.close);

  /* ── receipts ──────────────────────────────────────────────────────────── */

  const received = async (clientId, amount) =>
    (await svc.receipts.createDraft(c, { clientId, method: "BANK", treasuryAccountId: bank.treasury_account_id, amount, receivedOn: today, actor })).receipt_id;
  const receiptPage = () => at("finance/smart_receivables/smart_receivables.controller");

  test("a receipt names its client, and once posted says who approves its paper", isolated(async () => {
    const clientId = await bench.client();
    const draft = await received(clientId, 40000);
    const { name } = await one("SELECT name FROM client_master WHERE client_id = $1", [clientId]);
    const reader = { ...boss.person, is_ceo: true };
    expect(await read(receiptPage(), { id: draft }, reader)).toMatchObject({ status: "DRAFT", client_name: name, account_label: bank.label, paper: null, approval: null });
    await chainOn("payment_receipt.submitted");
    await svc.receipts.post(c, { receiptId: draft, entityId: ENTITY, entryDate: today, actor: maker });
    const posted = await read(receiptPage(), { id: draft }, reader);
    expect(posted).toMatchObject({ status: "POSTED_LOCKED", left_to_use: 40000, doc_number: expect.any(String), paper: { state: "WAITING" }, approval: { on_record: false, may_decide: true } });
    // Refused: the money still counts, and the page says why its paper came back.
    await answer(`payment_receipt:${draft}`, "reject", "Wrong payer");
    expect(await read(receiptPage(), { id: draft }, reader)).toMatchObject({ status: "POSTED_LOCKED", left_to_use: 40000, paper: { state: "REFUSED", note: "Wrong payer" }, approval: null });
  }));

  test("the receipts are found by number, client or account, and counted by where they stand", isolated(async () => {
    const clientId = await bench.client();
    const { name } = await one("SELECT name FROM client_master WHERE client_id = $1", [clientId]);
    const draft = await received(clientId, 10000);
    const posted = await bench.receive(clientId, 20000);
    const { doc_number: number } = await one("SELECT doc_number FROM payment_receipt WHERE receipt_id = $1", [posted]);
    const list = (q) => svc.receipts.listPaged(c, q);
    const ids = async (q) => (await list(q)).rows.map((r) => r.receipt_id).sort();

    const all = await list({ q: name });
    expect(all).toMatchObject({ total: 2, figures: { all: 2, draft: 1, posted_locked: 1, reversed: 0 } });
    // Pressing one total leaves the others as they were.
    expect(await list({ q: name, status: "DRAFT" })).toMatchObject({ total: 1, figures: { all: 2, draft: 1, posted_locked: 1 } });
    expect(await ids({ q: name, status: "DRAFT" })).toEqual([draft]);
    expect(await ids({ q: number })).toEqual([posted]);
    expect(await ids({ q: bank.label })).toEqual([draft, posted].sort());
    expect((await list({ q: name, limit: 1, offset: 1 })).rows).toHaveLength(1);
  }));

  /* ── transfers ─────────────────────────────────────────────────────────── */

  const transferPage = () => at("treasury/treasury_transfer/treasury_transfer.controller");
  const transfers = () => at("treasury/treasury_transfer/treasury_transfer.service");
  async function second() {
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    const make = (label, opening) => at("master/treasury_account/treasury_account.service").create(c, { entityId: ENTITY, categoryId, actor, label: `${label} ${tag}`, currency: "XAF", opening_balance: opening, opening_date: today });
    return { from: (await make("From", 500000)).treasury_account_id, to: (await make("To", 0)).treasury_account_id };
  }

  test("a transfer sent for approval says whose turn it is, and never offers the answer to whoever raised it", isolated(async () => {
    const { from, to } = await second();
    const { treasury_transfer_id: id } = await transfers().create(c, { data: { source_account_id: from, target_account_id: to, amount: 50000 }, actor: maker });
    const as = (who) => read(transferPage(), { id }, { ...who, is_ceo: true });
    expect(await as(boss.person)).toMatchObject({ status: "DRAFT", approval: null });
    await transfers().submit(c, { id, actor: maker });
    expect(await as(boss.person)).toMatchObject({ status: "SUBMITTED", approval: { on_record: true, may_decide: true } });
    // The CEO too: a chain lets them answer their own request, a transfer never does.
    expect((await as(maker)).approval).toMatchObject({ may_decide: false, can_override: false });
    await transfers().approve(c, { id, actor: boss.person });
    expect(await as(boss.person)).toMatchObject({ status: "APPROVED", approval: null });
  }));

  test("the transfers are counted by stage under the search, whichever stage is shown", isolated(async () => {
    const { from, to } = await second();
    const made = async () => (await transfers().create(c, { data: { source_account_id: from, target_account_id: to, amount: 1000 }, actor: maker })).treasury_transfer_id;
    const draft = await made();
    await transfers().submit(c, { id: await made(), actor: maker });
    const list = (q) => transfers().list(c, { q: `From ${tag}`, ...q });
    const figures = { all: 2, draft: 1, submitted: 1, approved: 0, in_transit: 0 };
    expect(await list({ view: "all" })).toMatchObject({ total: 2, figures });
    const drafts = await list({ view: "drafts" });
    expect(drafts).toMatchObject({ total: 1, figures });
    expect(drafts.rows.map((r) => r.treasury_transfer_id)).toEqual([draft]);
  }));

  test("a transfer nobody made is not found", isolated(async () => {
    await expect(read(transferPage(), { id: "00000000-0000-4000-8000-000000000000" }, boss.person)).rejects.toMatchObject({ code: "NOT_FOUND" });
  }));

  /* ── assets ────────────────────────────────────────────────────────────── */

  const assets = () => at("finance/asset/asset.service");
  const machine = (over = {}) => ({ entity_id: ENTITY, label: `Forklift ${tag}`, tag: `FL-${tag}`, coa_asset_code: "2411", acquisition_cost: 120000, useful_life_months: 3, acquired_on: today, ...over });

  test("an asset names its company, and the payment requests it was asked for with", isolated(async () => {
    const { rows: [account] } = await c.query("SELECT code FROM chart_of_accounts WHERE code LIKE '24%' AND is_postable ORDER BY code LIMIT 1");
    const { asset_id: id } = await assets().create(c, { data: machine({ coa_asset_code: account.code }), actor });
    expect(await assets().get(c, id)).toMatchObject({ company_name: expect.any(String), net_book_value: 120000, payment_requests: [] });
    const asked = await at("costing/cash_request/cash_request.service").requestPayment(c, { sourceKind: "ASSET_PURCHASE", sourceId: id, actor });
    expect(await assets().get(c, id)).toMatchObject({ left_to_request: 0, payment_requests: [{ cash_request_id: asked.cash_request_id }] });
  }));

  test("an asset whose payment was closed short is asked for the rest, and never for more", isolated(async () => {
    const pay = at("costing/cash_request/cash_request.service");
    const { rows: [account] } = await c.query("SELECT code FROM chart_of_accounts WHERE code LIKE '24%' AND is_postable ORDER BY code LIMIT 1");
    const { asset_id: id } = await assets().create(c, { data: machine({ coa_asset_code: account.code }), actor });
    expect((await assets().get(c, id)).left_to_request).toBe(120000);
    const first = await pay.requestPayment(c, { sourceKind: "ASSET_PURCHASE", sourceId: id, actor });
    // 50,000 left the bank, then the rest was released.
    await c.query("UPDATE cash_request SET status = 'CLOSED_SHORT', disbursed_amount = 50000 WHERE cash_request_id = $1", [first.cash_request_id]);
    expect((await assets().get(c, id)).left_to_request).toBe(70000);
    const rest = await pay.requestPayment(c, { sourceKind: "ASSET_PURCHASE", sourceId: id, actor });
    expect(Number(rest.amount)).toBe(70000);
    expect((await assets().get(c, id)).left_to_request).toBe(0);
    await expect(pay.requestPayment(c, { sourceKind: "ASSET_PURCHASE", sourceId: id, actor })).rejects.toMatchObject({ code: "NOTHING_LEFT_TO_REQUEST" });
    // One that was refused asks for nothing.
    await c.query("UPDATE cash_request SET status = 'REJECTED' WHERE cash_request_id = $1", [rest.cash_request_id]);
    expect((await assets().get(c, id)).left_to_request).toBe(70000);
  }));

  test("the assets are found by name or tag, and counted by whether we still own them", isolated(async () => {
    const make = async (over) => (await assets().create(c, { data: machine({ coa_asset_code: undefined, ...over }), actor })).asset_id;
    const kept = await make({});
    const sold = await make({ label: `Old scale ${tag}`, tag: `SC-${tag}`, acquisition_cost: 80000 });
    await assets().dispose(c, { id: sold, disposed_on: today, proceeds: 1000, actor });
    const page = async (q) => {
      const rows = await assets().list(c, q);
      return { ids: rows.map((r) => r.asset_id), total: rows._total, figures: rows._figures };
    };
    expect(await page({ q: tag })).toMatchObject({ total: 2, figures: { all: 2, active: 1, disposed: 1, cost: 200000 } });
    // The counts stay while one of them is pressed, and the cost is that of the assets on the list.
    expect(await page({ q: tag, status: "ACTIVE" })).toMatchObject({ ids: [kept], total: 1, figures: { all: 2, active: 1, disposed: 1, cost: 120000 } });
    expect(await page({ q: tag, status: "DISPOSED" })).toMatchObject({ ids: [sold], figures: { all: 2, cost: 80000 } });
    expect((await page({ q: `sc-${tag}` })).ids).toEqual([sold]);
    expect((await page({ q: "nothing is called this" })).figures).toMatchObject({ all: 0, active: 0, cost: 0 });
  }));
});
