"use strict";

/**
 * A company chooses which signature boxes its papers print, and every paper has
 * a number (SIG-08, owner decisions of 29/12/2026: "we just tick the boxes, and
 * it shows the signature boxes"; "bring all documents to have a numbering"; a
 * box left out still leaves the code that proves the signature).
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const at = (p) => require(`../../src/modules/${p}`);

d("signature boxes and numbers (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { chainOn, waiting } = chains(() => c, () => boss.person);
  let c;
  let boxes;
  let supplier;
  let buyer;

  beforeAll(async () => {
    ({ c } = await bench.open());
    boxes = at("security/signature_box/signature_box.service");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
    buyer = await boss.colleague("buyer");
    ({ supplier_id: supplier } = await one("INSERT INTO supplier_master (name, registration_status, verification_status, avl_status) VALUES ($1, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id", [`Example Supplies ${tag}`]));
    await chainOn("po.issued");
  }, 60000);
  afterAll(bench.close);

  const tick = (docType, patch) => boxes.put(c, { docType, patch, actor: boss.person });
  const row = async (docType) => (await boxes.list(c)).find((r) => r.doc_type === docType);
  /** What stands on the page, tags apart. */
  const words = (page) => page.replace(/<style[^]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");

  async function order({ approved = true } = {}) {
    const orders = at("procurement/purchase_order/purchase_order.service");
    const po = await orders.createDraft(c, { supplierId: supplier, currency: "XAF", noRequestReason: "URGENT", items: [{ label: "Tyres", qty: 2, unit_price: 50000 }], actor: buyer });
    if (!approved) return po.po_id;
    await orders.transition(c, { poId: po.po_id, to: "ISSUED_LOCKED", entityId: ENTITY, date: today, actor: buyer });
    const { approval_task_id: approvalTaskId } = await waiting(`purchase_order:${po.po_id}`);
    const { proof } = await boss.confirms();
    await at("workflow/workflow.service").actApproval(c, { approvalTaskId, action: "approve", actor: { ...boss.person, is_ceo: true }, proof });
    return po.po_id;
  }

  test("every paper starts with all its boxes, and some always keep them", isolated(async () => {
    const list = await boxes.list(c);
    expect(list.filter((r) => r.ours === false || r.theirs === false)).toEqual([]);
    expect(list.filter((r) => r.locked).map((r) => r.doc_type).sort()).toEqual([
      "ACCOUNT_OPENING", "BANK_AUTHORISATION", "CASH_PAYMENT_RECEIPT", "DELIVERY_NOTE",
      "EMPLOYMENT_CONTRACT", "SALARY_ADVANCE_AGREEMENT", "SOP_DOCUMENT", "TRANSIT_ORDER",
    ]);
    await expect(tick("DELIVERY_NOTE", { ours: false })).rejects.toMatchObject({ code: "BOXES_ALWAYS_PRINT", status: 409 });
    await expect(tick("PURCHASE_REQUEST", { theirs: false })).rejects.toMatchObject({ code: "NO_SUCH_BOX" });
    await expect(tick("NOT_A_PAPER", { ours: false })).rejects.toMatchObject({ code: "UNKNOWN_DOC", status: 404 });
  }));

  test("our box off: approved and signed, the paper prints no box and still prints the code", isolated(async () => {
    expect(await tick("PURCHASE_ORDER", { ours: false })).toMatchObject({ doc_type: "PURCHASE_ORDER", ours: false, theirs: true });
    expect(await row("PURCHASE_ORDER")).toMatchObject({ ours: false, theirs: true });
    const id = await order();
    const [seal] = await boss.signed(`purchase_order:${id}`);
    expect(seal).toMatchObject({ status: "VALID", party: "INTERNAL" });
    const page = await boss.printed("PURCHASE_ORDER", id);
    expect(words(page)).not.toMatch(/Approved By|Issued By/i);
    expect(page).toContain(seal.verify_code);
    // It is recorded who took it off, and what it was.
    const { before_json: before, after_json: after } = await one("SELECT before_json, after_json FROM immutable_ledger WHERE entity_ref = 'signature_box:PURCHASE_ORDER' ORDER BY created_at DESC LIMIT 1");
    expect([before.ours, after.ours]).toEqual([true, false]);
  }));

  test("on again, the next paper has its box; a draft never has a code", isolated(async () => {
    await tick("PURCHASE_ORDER", { ours: false });
    expect(words(await boss.printed("PURCHASE_ORDER", await order({ approved: false })))).not.toMatch(/Approved By/i);
    await tick("PURCHASE_ORDER", { ours: true });
    const draft = await boss.printed("PURCHASE_ORDER", await order({ approved: false }));
    expect(words(draft)).toMatch(/Approved By/i);
    expect(boss.hasCode(draft)).toBe(false);
  }));

  test("a paper already signed does not change", isolated(async () => {
    const id = await order();
    const before = await bench.templates.documentSheet(c, { docType: "PURCHASE_ORDER", recordId: id, origin: "https://example.test", language: "en", env: "live" });
    const file = async () => (await one("SELECT content_hash FROM document_vault WHERE entity_ref = $1 ORDER BY created_at DESC LIMIT 1", [`purchase_order:${id}`])).content_hash;
    const hash = await file();
    await tick("PURCHASE_ORDER", { ours: false });
    const after = await bench.templates.documentSheet(c, { docType: "PURCHASE_ORDER", recordId: id, origin: "https://example.test", language: "en", env: "live" });
    expect(after.html).toBeNull();
    expect(Buffer.compare(after.pdf, before.pdf)).toBe(0);
    expect(await file()).toBe(hash);
  }));

  test("the Studio's old tick still counts until this one is used", isolated(async () => {
    const old = (key) => c.query("INSERT INTO setting (section, key, value) VALUES ('document_template_config', $1, '{\"show\":{\"signature\":false}}') ON CONFLICT (section, key) DO UPDATE SET value = EXCLUDED.value", [key]);
    await old("CREDIT_NOTE:default");
    expect(await row("CREDIT_NOTE")).toMatchObject({ ours: false, theirs: false, off_for: [] });
    await tick("CREDIT_NOTE", { ours: true });
    expect(await row("CREDIT_NOTE")).toMatchObject({ ours: true, theirs: false });

    // Off for one company only: said, and one tick settles it for all.
    await old(`PURCHASE_ORDER:${ENTITY}`);
    const { legal_name: company } = await one("SELECT legal_name FROM corporate_entity WHERE entity_id = $1", [ENTITY]);
    expect(await row("PURCHASE_ORDER")).toMatchObject({ ours: true, off_for: [company] });
    const { cfg } = await bench.templates.resolveCfg(c, "PURCHASE_ORDER", ENTITY);
    expect(cfg.boxes).toEqual({ ours: false, theirs: false });
    await tick("PURCHASE_ORDER", { ours: true, theirs: true });
    expect((await bench.templates.resolveCfg(c, "PURCHASE_ORDER", ENTITY)).cfg.boxes).toEqual({ ours: true, theirs: true });
    expect(await row("PURCHASE_ORDER")).toMatchObject({ off_for: [] });
    // Locked papers never listened to it for long: a delivery note is nothing without its boxes.
    await old("DELIVERY_NOTE:default");
    expect((await bench.templates.resolveCfg(c, "DELIVERY_NOTE", ENTITY)).cfg.boxes).toEqual({ ours: true, theirs: true });
  }));

  test("a work order, a trip, a count, a warehouse receipt and a procedure are numbered when they are made", isolated(async () => {
    const actor = boss.person;
    const { doc_prefix: prefix } = await one("SELECT doc_prefix FROM corporate_entity WHERE entity_id = $1", [ENTITY]);
    const { vehicle_id: vehicle } = await one("INSERT INTO vehicle (registration, entity_id) VALUES ($1, $2) RETURNING vehicle_id", [`LT-${tag}`, ENTITY]);
    const { location_id: place } = await one("INSERT INTO warehouse_location (zone, aisle, rack, bin) VALUES ('A', '1', '1', $1) RETURNING location_id", [tag]);
    const dossier = await bench.newFile("ROAD_FREIGHT", {}).catch(() => null);
    const file = dossier && (dossier.dossier_id || dossier);
    const made = {
      WORK_ORDER: (await at("fleet/work_order/work_order.service").create(c, { data: { vehicle_id: vehicle, kind: "CORRECTIVE" }, actor })),
      TRIP_SHEET: (await at("fleet/fleet_dispatch/fleet_dispatch.service").create(c, { data: { vehicle_id: vehicle }, actor })),
      CYCLE_COUNT_SHEET: (await at("wms/cycle_count/cycle_count.service").create(c, { data: { location_id: place, discrepancy: [] }, actor })),
      GRN: (await at("wms/inbound/inbound.service").create(c, { data: { dossier_id: file || undefined, lines: [] }, actor })),
      SOP_DOCUMENT: (await at("hr/sop_onboarding/sop_onboarding.service").create(c, { data: { title: "Loading a container", body_md: "## Steps\nOpen it." }, actor })),
    };
    const ids = { WORK_ORDER: "work_order_id", TRIP_SHEET: "fleet_dispatch_id", CYCLE_COUNT_SHEET: "cycle_count_id", GRN: "grn_inbound_id", SOP_DOCUMENT: "sop_document_id" };
    const code = { WORK_ORDER: "WO", TRIP_SHEET: "DSP", CYCLE_COUNT_SHEET: "CC", GRN: "WRN", SOP_DOCUMENT: "SOP" };
    for (const [type, record] of Object.entries(made)) {
      expect(record.doc_number).toMatch(new RegExp(`^[A-Z0-9]+-${code[type]}-\\d{4}-\\d+$`));
      expect(words(await boss.printed(type, record[ids[type]]))).toContain(record.doc_number);
    }
    expect(made.WORK_ORDER.doc_number.startsWith(`${prefix}-`)).toBe(true);

    // A new version of a procedure is the same procedure.
    const next = await at("hr/sop_onboarding/sop_onboarding.service").newVersion(c, { id: made.SOP_DOCUMENT.sop_document_id, data: {}, actor });
    expect(next).toMatchObject({ doc_number: made.SOP_DOCUMENT.doc_number, version_no: 2 });
  }));

  test("goods sent to the warehouse take the warehouse's own number", isolated(async () => {
    const received = at("procurement/goods_received/goods_received.service");
    const po = await order();
    const grn = await received.record(c, { poId: po, lines: [{ label: "Tyres", ordered: 2, received: 2 }], entityId: ENTITY, date: today, actor: boss.person });
    const sent = await received.sendToWarehouse(c, { id: grn.grn_id, actor: boss.person });
    expect(sent.wms_inbound.doc_number).toMatch(/-WRN-\d{4}-\d+$/);
    expect(sent.wms_inbound.doc_number).not.toBe(grn.doc_number);
  }));
});
