"use strict";

/**
 * The papers of what has already happened (SIG-08, owner decisions, 29/12/2026):
 * money received, goods in, a count, a trip, a repair. The record counts at
 * once. Its paper waits for its approver, who signs it, and prints as not
 * approved until then.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const dayFirst = (iso) => iso.split("-").reverse().join("/");
const NOT_APPROVED = /NOT APPROVED/;

d("the papers of what has already happened (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { PASSWORD, hasCode, printed, refused, signed, assertCode, confirms } = boss;
  const { chainOn, waiting } = chains(() => c, () => boss.person);
  const at = (p) => require(`../../src/modules/${p}`);
  let c;
  let ops;
  let facts;
  let vehicle;
  let item;
  let slot;

  /** Press Approve or Reject on what waits for this paper. */
  async function decide(ref, action, { password = PASSWORD, note = null, confirmed = null } = {}) {
    const { approval_task_id: approvalTaskId } = await waiting(ref);
    const out = await at("workflow/workflow.service").actApproval(c, { approvalTaskId, action, note, actor: { ...boss.person, is_ceo: true }, ...(confirmed || (await confirms(password))) });
    await boss.passed(ref);
    return out;
  }
  const refOf = (type, id) => `${type.toLowerCase()}:${id}`;

  beforeAll(async () => {
    ({ c } = await bench.open());
    facts = at("vault/document_signature/fact-papers");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
    ops = await boss.colleague("ops");
    ({ vehicle_id: vehicle } = await one("INSERT INTO vehicle (registration, entity_id) VALUES ($1, $2) RETURNING vehicle_id", [`T-${tag}`, ENTITY]));
    ({ inventory_item_id: item } = await one("INSERT INTO inventory_item (sku, description) VALUES ($1, 'Cement bags') RETURNING inventory_item_id", [`S-${tag}`]));
    ({ location_id: slot } = await one("INSERT INTO warehouse_location (zone, aisle, rack, bin) VALUES ('A', '1', '2', $1) RETURNING location_id", [tag]));
    for (const { chain } of facts.PAPERS.values()) await chainOn(chain);
  }, 60000);
  afterAll(bench.close);

  /* Each one as its own screen records it, up to the moment it has happened. */
  const receipt = async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    return bench.receive(file.clientId, 75000);
  };
  const advance = async () => bench.advanced(await bench.newFile("SEA_FREIGHT_IMPORT", {}), 50000);
  const ordered = async () => (await one("INSERT INTO purchase_order (entity_id, status, currency, doc_number) VALUES ($1, 'APPROVED_LOCKED', 'XAF', $2) RETURNING po_id", [ENTITY, `PO-${tag}`])).po_id;
  const goods = async () => (await at("procurement/goods_received/goods_received.service").record(c, {
    poId: await ordered(), entityId: ENTITY, date: today, lines: [{ label: "Tyres", ordered: 4, received: 4, condition: "Good" }], actor: ops })).grn_id;
  const inbound = () => at("wms/inbound/inbound.service");
  const arrived = async () => (await inbound().create(c, { data: { lines: [{ inventory_item_id: item, item: "Cement bags", ordered: 10, received: 9 }] }, actor: ops })).grn_inbound_id;
  const checked = async () => {
    const id = await arrived();
    await inbound().setQa(c, { id, qa_status: "PASSED", putaway_location: slot, actor: ops });
    return id;
  };
  const counts = () => at("wms/cycle_count/cycle_count.service");
  const count = async () => (await counts().create(c, { data: { location_id: slot, discrepancy: [{ inventory_item_id: item, expected: 10, counted: 9 }] }, actor: ops })).cycle_count_id;
  const trips = () => at("fleet/fleet_dispatch/fleet_dispatch.service");
  const out = async () => {
    const { fleet_dispatch_id: id } = await trips().create(c, { data: { vehicle_id: vehicle }, actor: ops });
    await trips().setStatus(c, { id, status: "OUT", odometer: 1000, actor: ops });
    return id;
  };
  const trip = async () => {
    const id = await out();
    await trips().setStatus(c, { id, status: "RETURNED", odometer: 1250, actor: ops });
    return id;
  };
  const orders = () => at("fleet/work_order/work_order.service");
  const opened = async () => {
    const { work_order_id: id } = await orders().create(c, { data: { vehicle_id: vehicle, kind: "CORRECTIVE", description: "Brakes" }, actor: ops });
    await orders().addPart(c, { id, data: { label: "Pads", qty: 2, unit_cost: 15000 }, actor: ops });
    await orders().setStatus(c, { id, status: "IN_PROGRESS", actor: ops });
    return id;
  };
  const repair = async () => {
    const id = await opened();
    await orders().setStatus(c, { id, status: "DONE", actor: ops });
    return id;
  };

  const EACH = [
    ["PAYMENT_RECEIPT", receipt, { amount: "75 000 XAF" }, "75000.00"],
    ["PROFORMA_ADVANCE", advance, {}, "50000.00"],
    ["GOODS_RECEIVED", goods, { line_count: "1" }, null],
    ["GRN", checked, { line_count: "1" }, null],
    ["CYCLE_COUNT_SHEET", count, { line_count: "1" }, null],
    ["TRIP_SHEET", trip, { distance: "250" }, null],
    ["WORK_ORDER", repair, { cost: "30 000 XAF" }, "30000.00"],
  ];

  test("are these, and no other", () => {
    expect([...facts.PAPERS.keys()].sort()).toEqual(EACH.map(([type]) => type).sort());
  });

  describe.each(EACH)("%s", (type, make, said, amount) => {
    test("waits for its approver, prints as not approved, then is signed by them", isolated(async () => {
      const id = await make();
      const ref = refOf(type, id);
      const task = await waiting(ref);
      expect(task).toMatchObject({ amount_xaf: amount });
      const page = await printed(type, id);
      expect(page).toMatch(NOT_APPROVED);
      expect(hasCode(page)).toBe(false);
      // Nobody signs it past its approver, and it does not leave the company.
      const signatures = at("vault/document_signature/document_signature.service");
      await refused(async () => signatures.signInternal(c, { entityRef: ref, docType: type, presetCode: "STAMP", actor: boss.person, ...(await confirms()) }), { code: "PAPER_NOT_APPROVED" });
      const { data } = await bench.templates.loadRecord(c, type, id);
      expect(await at("documents/template/template.sendable").refusal(c, { docType: type, recordId: id, rec: { data } })).toMatchObject({ code: "PAPER_NOT_APPROVED" });

      await refused(() => decide(ref, "approve", { password: null }), { code: "SIGNING_PROOF_REQUIRED", details: { doc_type: type } });
      expect((await decide(ref, "approve")).dispatch.result.signed).toBe(true);
      const { page: after, said: public_ } = await assertCode(type, id);
      expect(after).not.toMatch(NOT_APPROVED);
      expect(public_).toMatchObject(said);
    }));

    // The fingerprint is given on the paper that waits, and checked once its
    // approval is written. That is no change to the paper (01/01/2027).
    test("its approver confirms with their fingerprint", isolated(async () => {
      const id = await make();
      const confirmed = await boss.fingerprint(type, id);
      expect((await decide(refOf(type, id), "approve", { confirmed })).dispatch.result.signed).toBe(true);
      await assertCode(type, id, { assurance: "AES_PASSKEY" });
    }));
  });

  test("a paper corrected while its approver was confirming is refused, and still waits", isolated(async () => {
    const id = await goods();
    const confirmed = await boss.fingerprint("GOODS_RECEIVED", id);
    await c.query("UPDATE goods_received_line SET received = 3 WHERE grn_id = $1", [id]);
    await refused(() => decide(refOf("GOODS_RECEIVED", id), "approve", { confirmed }), { code: "SIGNING_PROOF_STALE" });
    expect(await waiting(refOf("GOODS_RECEIVED", id))).toBeTruthy();
  }));

  test("a receipt refused stays in the books, says so, and is asked again", isolated(async () => {
    const id = await receipt();
    const ref = refOf("PAYMENT_RECEIPT", id);
    await decide(ref, "reject", { note: "Wrong method" });
    expect(await one("SELECT status, entry_id IS NOT NULL AS booked FROM payment_receipt WHERE receipt_id = $1", [id])).toEqual({ status: "POSTED_LOCKED", booked: true });
    expect(await printed("PAYMENT_RECEIPT", id)).toMatch(NOT_APPROVED);
    expect(await facts.standing(c, "PAYMENT_RECEIPT", id)).toMatchObject({ state: "REFUSED", note: "Wrong method" });

    await facts.askAgain(c, { docType: "PAYMENT_RECEIPT", id, actor: ops });
    expect(await waiting(ref)).toMatchObject({ amount_xaf: "75000.00", requested_by: ops.user_id });
    await refused(() => facts.askAgain(c, { docType: "PAYMENT_RECEIPT", id, actor: ops }), { code: "PAPER_AWAITING_APPROVAL" });
    await decide(ref, "approve");
    await assertCode("PAYMENT_RECEIPT", id);
    await refused(() => facts.askAgain(c, { docType: "PAYMENT_RECEIPT", id, actor: ops }), { code: "PAPER_ALREADY_APPROVED" });
  }));

  test("what is not finished asks nobody yet, and does not read as approved", isolated(async () => {
    for (const [type, make] of [["TRIP_SHEET", out], ["WORK_ORDER", opened], ["GRN", arrived]]) {
      const id = await make();
      expect(await waiting(refOf(type, id))).toBeUndefined();
      expect(await printed(type, id)).toMatch(NOT_APPROVED);
      await refused(() => facts.askAgain(c, { docType: type, id, actor: ops }), { code: "PAPER_NOT_FINISHED" });
    }
  }));

  test("a repair that is cancelled asks nobody, and a count already signed does not change", isolated(async () => {
    const id = await opened();
    await orders().setStatus(c, { id, status: "CANCELLED", actor: ops });
    expect(await waiting(refOf("WORK_ORDER", id))).toBeUndefined();

    const counted = await count();
    await decide(refOf("CYCLE_COUNT_SHEET", counted), "approve");
    await refused(() => counts().update(c, { id: counted, patch: { discrepancy: JSON.stringify([]) }, actor: ops }), { code: "PAPER_SIGNED" });
  }));

  test("goods from an order, sent to the warehouse, ask once each", isolated(async () => {
    const id = await goods();
    const { wms_inbound: g } = await at("procurement/goods_received/goods_received.service").sendToWarehouse(c, { id, actor: ops });
    expect(await waiting(refOf("GRN", g.grn_inbound_id))).toBeUndefined();
    await inbound().setQa(c, { id: g.grn_inbound_id, qa_status: "REJECTED", actor: ops });
    const { rows } = await c.query("SELECT entity_ref FROM approval_task WHERE status = 'PENDING' AND entity_ref = ANY($1) ORDER BY 1", [[refOf("GOODS_RECEIVED", id), refOf("GRN", g.grn_inbound_id)]]);
    expect(rows.map((r) => r.entity_ref)).toEqual([refOf("GOODS_RECEIVED", id), refOf("GRN", g.grn_inbound_id)]);
  }));

  test("with its chain switched off a paper prints as it did before", isolated(async () => {
    await c.query("UPDATE workflow SET is_active = false");
    for (const [type, make] of EACH) {
      const id = await make();
      expect(await waiting(refOf(type, id))).toBeUndefined();
      expect(await printed(type, id)).not.toMatch(NOT_APPROVED);
      expect(await facts.standing(c, type, id)).toBeNull();
    }
  }));

  test("one made before this prints as it did, and its page offers to send it", isolated(async () => {
    const id = await count();
    await c.query("DELETE FROM approval_task WHERE entity_ref = $1", [refOf("CYCLE_COUNT_SHEET", id)]);
    expect(await printed("CYCLE_COUNT_SHEET", id)).not.toMatch(NOT_APPROVED);
    const page = () => require("../../src/modules/documents/template/template.view").summary(c, { docType: "CYCLE_COUNT_SHEET", recordId: id });
    expect(await page()).toMatchObject({ approval: { state: "UNSENT" }, to_sign: false, unsendable: null });
    await facts.askAgain(c, { docType: "CYCLE_COUNT_SHEET", id, actor: ops });
    expect(await page()).toMatchObject({ approval: { state: "WAITING" }, to_sign: false });
    await decide(refOf("CYCLE_COUNT_SHEET", id), "approve");
    expect(await page()).toMatchObject({ approval: { state: "APPROVED" }, to_sign: false });
  }));

  test("money is received even when the approval cannot be asked", isolated(async () => {
    jest.spyOn(require("../../src/services/workflow/executor"), "start").mockRejectedValueOnce(new Error("no chain today"));
    const id = await receipt();
    expect((await one("SELECT status FROM payment_receipt WHERE receipt_id = $1", [id])).status).toBe("POSTED_LOCKED");
    expect(await signed(refOf("PAYMENT_RECEIPT", id))).toEqual([]);
  }));

  test("a receipt says the day and the client inside, never on the public page", isolated(async () => {
    const id = await receipt();
    await decide(refOf("PAYMENT_RECEIPT", id), "approve");
    const { said } = await assertCode("PAYMENT_RECEIPT", id);
    expect(said).toEqual({ number: expect.any(String), date: dayFirst(today), amount: "75 000 XAF" });
  }));
});
