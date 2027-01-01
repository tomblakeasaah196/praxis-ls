"use strict";

/**
 * A paper gets its number when it is approved (owner, 31/12/2026). Until then it
 * is called by its file, "Delivery note for SLS-2027-0012, 2 containers", an
 * order by its supplier, a purchase request by who asked and what for and a
 * transfer by its two accounts, in the lists, the alerts, the emails, the search and the audit log, and never by a
 * piece of its id. In both languages wherever the server writes both.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a paper that has no number yet (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, actor } = bench;
  const recordLabel = require("../../src/shared/notifications/record-label");
  const records = require("../../src/shared/notifications/mail/records");
  const { compose } = require("../../src/shared/notifications/mail/compose");
  const { refNumbers } = require("../../src/modules/dashboard/workspace/workspace.repo");
  const { labelsFor } = require("../../src/modules/security/audit_ledger/entity-label");
  let c;
  let notes;
  let orders;

  beforeAll(async () => {
    ({ c } = await bench.open());
    notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
    orders = require("../../src/modules/operations/transit_order/transit_order.service");
  }, 60000);
  afterAll(bench.close);

  /** A file, its client's name, a note on it for this many boxes, and a transit order. */
  async function papers(boxes = 2) {
    const { dossierId, ref, clientId } = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const { name: client } = await one("SELECT name FROM client_master WHERE client_id = $1", [clientId]);
    const { delivery_note_id: note } = await notes.create(c, { dossierId, address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor });
    for (let i = 0; i < boxes; i += 1) {
      await c.query("INSERT INTO delivery_note_container (delivery_note_id, seq, container_no) VALUES ($1, $2, $3)", [note, i + 1, `EXLU123456${i}`]);
    }
    const { transit_order_id: order } = await orders.create(c, { dossierId, actor });
    return { dossierId, ref, client, note, order };
  }
  const alert = async (entityRef) => {
    const said = await recordLabel.resolve(c, entityRef);
    return `${said.noun} ${recordLabel.describe(said)}`;
  };
  const email = async (entityRef, eventTypeKey, lang = "en") => compose({
    alert: { title: "Said", body: "Nothing more.", category: "approvals", linkUrl: "/x", about: {}, eventTypeKey, entityRef, record: await records.read(c, entityRef) },
    lang, tz: "Africa/Douala", origin: "https://acme.app.test", company: "Acme Freight",
  });

  test("its alert names the file and how many containers", isolated(async () => {
    const { ref, client, note, order } = await papers();
    expect(await alert(`delivery_note:${note}`)).toBe(`Delivery note for ${ref}, 2 containers`);
    expect(await alert(`transit_order:${order}`)).toBe(`Transit order for ${ref}, ${client}`);
  }));

  test("one container is one container, and goods in none go by the client", isolated(async () => {
    const [single, loose] = [await papers(1), await papers(0)];
    expect(await alert(`delivery_note:${single.note}`)).toBe(`Delivery note for ${single.ref}, 1 container`);
    expect(await alert(`delivery_note:${loose.note}`)).toBe(`Delivery note for ${loose.ref}, ${loose.client}`);
  }));

  test("containers that have no number yet are counted too, not the line they stand on", isolated(async () => {
    const { note, ref, dossierId } = await papers(0);
    const { id: line } = await one(
      `INSERT INTO dossier_container_line (dossier_id, container_type_ref_id, qty)
       VALUES ($1, (SELECT ref_id FROM dictionary_ref WHERE kind = 'CONTAINER_TYPE' ORDER BY code LIMIT 1), 4) RETURNING dossier_container_line_id AS id`,
      [dossierId],
    );
    await c.query("INSERT INTO delivery_note_container (delivery_note_id, seq, dossier_container_line_id, qty) VALUES ($1, 1, $2, 3)", [note, line]);
    expect(await alert(`delivery_note:${note}`)).toBe(`Delivery note for ${ref}, 3 containers`);
  }));

  test("numbered, it goes by its number again", isolated(async () => {
    const { note, order } = await papers();
    await c.query("UPDATE delivery_note SET doc_number = 'BL-2027-0001' WHERE delivery_note_id = $1", [note]);
    await c.query("UPDATE transit_order SET ot_number = 'OT-2027-0001' WHERE transit_order_id = $1", [order]);
    expect(await alert(`delivery_note:${note}`)).toMatch(/^Delivery note BL-2027-0001, /);
    expect(await alert(`transit_order:${order}`)).toMatch(/^Transit order OT-2027-0001, /);
    expect((await email(`delivery_note:${note}`, "approval.pending")).subject).toBe("A delivery note needs your approval · BL-2027-0001 · Acme Freight");
  }));

  test("the email names it in its subject, in the reader's language", isolated(async () => {
    const { ref, client, note, order } = await papers();
    const ask = (what, lang) => email(what, "approval.pending", lang);
    expect((await ask(`delivery_note:${note}`)).subject).toBe(`A delivery note for ${ref}, 2 containers needs your approval · Acme Freight`);
    expect((await ask(`delivery_note:${note}`, "fr")).subject).toBe(`Un bon de livraison pour ${ref}, 2 conteneurs attend votre accord · Acme Freight`);
    expect((await ask(`transit_order:${order}`)).subject).toBe(`A transit order for ${ref}, ${client} needs your approval · Acme Freight`);
    expect((await ask(`transit_order:${order}`, "fr")).subject).toBe(`Un ordre de transit pour ${ref}, ${client} attend votre accord · Acme Freight`);
    // The button still opens a record, not a sentence.
    expect((await ask(`delivery_note:${note}`)).action.label).toBe("Review and Decide");
    expect((await email(`delivery_note:${note}`, "delivery_note.created")).heading).toBe(`A delivery note for ${ref}, 2 containers was drafted`);
    expect((await email(`transit_order:${order}`, "transit_order.created", "fr")).heading).toBe(`Un ordre de transit pour ${ref}, ${client} est préparé`);
  }));

  test("so do Approvals and Today", isolated(async () => {
    const { ref, client, note, order } = await papers();
    expect(await refNumbers(c, [`delivery_note:${note}`, `transit_order:${order}`])).toEqual({
      [`delivery_note:${note}`]: `Delivery note for ${ref}, 2 containers`,
      [`transit_order:${order}`]: `Transit order for ${ref}, ${client}`,
    });
  }));

  test("and the audit log, which showed a piece of the id", isolated(async () => {
    const { ref, client, note, order } = await papers();
    const req = { tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) };
    const said = await labelsFor(req, [`delivery_note:${note}`, `transit_order:${order}`]);
    expect(said.get(`delivery_note:${note}`)).toMatchObject({ label: `Delivery note for ${ref}, 2 containers`, label_fr: `Bon de livraison pour ${ref}, 2 conteneurs` });
    expect(said.get(`transit_order:${order}`)).toMatchObject({ label: `Transit order for ${ref}, ${client}`, label_fr: `Ordre de transit pour ${ref}, ${client}` });
    await c.query("UPDATE delivery_note SET doc_number = 'BL-2027-0001' WHERE delivery_note_id = $1", [note]);
    const numbered = (await labelsFor(req, [`delivery_note:${note}`])).get(`delivery_note:${note}`);
    expect(numbered.label).toMatch(/^BL-2027-0001/);
    expect(numbered.label_fr).toBeUndefined();
  }));

  test("and the search, by its file", isolated(async () => {
    const { ref, client, note, order } = await papers();
    const found = async (name) => {
      const provider = require(`../../src/modules/operations/${name}/${name}.search`);
      return provider.search(c, { folded: ref.toLowerCase(), limit: 5, fuzzy: false });
    };
    expect(await found("delivery_note")).toEqual([expect.objectContaining({ id: note, title: `Delivery note for ${ref}, 2 containers`, title_fr: `Bon de livraison pour ${ref}, 2 conteneurs` })]);
    expect(await found("transit_order")).toEqual([expect.objectContaining({ id: order, title: `Transit order for ${ref}, ${client}`, title_fr: `Ordre de transit pour ${ref}, ${client}` })]);
  }));

  describe("a purchase order and a purchase request", () => {
    const SUPPLIER = "Example Supplies";
    const PURPOSE = "Paper and toner for the front office, until the end of the school holidays";
    /** An order to this supplier and a request by this person, neither approved yet. */
    async function buying() {
      const at = (p) => require(`../../src/modules/procurement/${p}`);
      const { supplier_id: supplierId } = await one(
        "INSERT INTO supplier_master (name, registration_status, verification_status, avl_status) VALUES ($1, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id", [SUPPLIER],
      );
      const { user_id: asker } = await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ('asks@example.test', 'Ada Ngono', 'x', 'ACTIVE') RETURNING user_id");
      const { po_id: po } = await at("purchase_order/purchase_order.service").createDraft(c, { supplierId, currency: "XAF", noRequestReason: "URGENT", adv_paid: 0, air_rate: 0, items: [{ label: "Tyres", qty: 2, unit_price: 50000 }], actor });
      const { pr_id: pr } = await at("purchase_request/purchase_request.service").createDraft(c, { requestedBy: asker, justification: PURPOSE, actor });
      return { po: `purchase_order:${po}`, pr: `purchase_request:${pr}`, poId: po };
    }
    const WHAT = "Ada Ngono, Paper and toner for the front office, until the end of the…";

    test("are named by the supplier, and by who asked and what for, wherever they are named", isolated(async () => {
      const { po, pr } = await buying();
      expect(await alert(po)).toBe(`Purchase order for ${SUPPLIER}`);
      expect(await alert(pr)).toBe(`Purchase request by ${WHAT}`);
      expect(await refNumbers(c, [po, pr])).toEqual({ [po]: `Purchase order for ${SUPPLIER}`, [pr]: `Purchase request by ${WHAT}` });
      const said = await labelsFor({ tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) }, [po, pr]);
      expect(said.get(po)).toMatchObject({ label: `Purchase order for ${SUPPLIER}`, label_fr: `Bon de commande pour ${SUPPLIER}` });
      expect(said.get(pr)).toMatchObject({ label: `Purchase request by ${WHAT}`, label_fr: `Demande d'achat par ${WHAT}` });
      const { factsFor } = require("../../src/modules/workflow/approval-facts");
      expect(await factsFor(c, [po, pr])).toMatchObject({ [po]: { who: SUPPLIER }, [pr]: { who: WHAT } });
    }));

    test("in the emails, in the reader's language", isolated(async () => {
      const { po, pr } = await buying();
      expect((await email(po, "approval.pending")).subject).toBe(`A purchase order for ${SUPPLIER} needs your approval · Acme Freight`);
      expect((await email(po, "approval.pending", "fr")).subject).toBe(`Un bon de commande pour ${SUPPLIER} attend votre accord · Acme Freight`);
      expect((await email(pr, "approval.pending")).subject).toBe(`A purchase request by ${WHAT} needs your approval · Acme Freight`);
      expect((await email(pr, "approval.pending", "fr")).subject).toBe(`Une demande d'achat par ${WHAT} attend votre accord · Acme Freight`);
    }));

    test("and on the card a chat shows, which tells the supplier only to those who may open the order", isolated(async () => {
      const erp = require("../../src/modules/smartcomm/smartcomm.erp.service");
      const { po, poId } = await buying();
      const shown = (allow, label) => erp.resolve(c, { kind: "PURCHASE_ORDER", id: poId, label, allow: new Set(allow) });
      const card = await shown(["MOD-60"]);
      expect(card).toMatchObject({ title: `Purchase order for ${SUPPLIER}`, title_fr: `Bon de commande pour ${SUPPLIER}`, subtitle: null, currency: "XAF" });
      expect(JSON.stringify(await shown([], card.ref))).not.toContain(SUPPLIER);
      const [found] = await erp.search(c, { term: SUPPLIER, allow: new Set(["MOD-60"]), kinds: ["PURCHASE_ORDER"] });
      expect(found).toEqual(card);
      await c.query("UPDATE purchase_order SET doc_number = 'PO-2027-0001' WHERE po_id = $1", [poId]);
      expect(await shown(["MOD-60"])).toMatchObject({ ref: "PO-2027-0001", title: "PO-2027-0001", title_fr: null, subtitle: SUPPLIER });
      expect(await alert(po)).toBe(`Purchase order PO-2027-0001, ${SUPPLIER}`);
      const provider = require("../../src/modules/procurement/purchase_order/purchase_order.search");
      expect(await provider.search(c, { folded: "example supplies", limit: 5, fuzzy: false })).toEqual([expect.objectContaining({ id: poId, title: "PO-2027-0001", sub: SUPPLIER })]);
    }));
  });

  test("a transfer between two of the company's accounts is named by both, wherever it is named", isolated(async () => {
    const account = async (label) => (await one("INSERT INTO treasury_account (entity_id, label, kind, currency, coa_code) VALUES ($1, $2, 'BANK', 'XAF', '5211') RETURNING treasury_account_id AS id", [bench.ENTITY, label])).id;
    const [from, to] = [await account("Example Bank"), await account("Head Office Cash")];
    const { id } = await one(
      "INSERT INTO treasury_transfer (entity_id, source_account_id, target_account_id, amount, target_amount, status) VALUES ($1, $2, $3, 250000, 250000, 'SUBMITTED') RETURNING treasury_transfer_id AS id", [bench.ENTITY, from, to],
    );
    const ref = `treasury_transfer:${id}`;
    expect(await alert(ref)).toBe("Treasury transfer from Example Bank to Head Office Cash");
    expect((await email(ref, "approval.pending")).subject).toBe("A treasury transfer from Example Bank to Head Office Cash needs your approval · Acme Freight");
    expect((await email(ref, "approval.pending", "fr")).subject).toBe("Un virement interne de Example Bank vers Head Office Cash attend votre accord · Acme Freight");
    const req = { tenantDb: (fn) => fn(c), identityDb: (fn) => fn(c) };
    expect((await labelsFor(req, [ref])).get(ref)).toMatchObject({ label: "Treasury transfer from Example Bank to Head Office Cash", label_fr: "Virement interne de Example Bank vers Head Office Cash" });
    // Approvals and Today put its kind before its two accounts themselves.
    const { factsFor } = require("../../src/modules/workflow/approval-facts");
    const facts = (await factsFor(c, [ref]))[ref];
    expect(facts).toMatchObject({ from: "Example Bank", to: "Head Office Cash" });
    expect(facts.number).toBeUndefined();

    await c.query("UPDATE treasury_transfer SET doc_number = 'TRF-2027-0001' WHERE treasury_transfer_id = $1", [id]);
    expect(await alert(ref)).toBe("Treasury transfer TRF-2027-0001, Example Bank → Head Office Cash");
    expect((await email(ref, "approval.pending")).subject).toBe("A treasury transfer needs your approval · TRF-2027-0001 · Acme Freight");
  }));

  test("the lists are given what they need to say it", isolated(async () => {
    const { ref, client, note, order, dossierId } = await papers();
    const listed = async (service, key, id) => (await service.list(c, { dossier_id: dossierId })).find((r) => r[key] === id);
    expect(await listed(notes, "delivery_note_id", note)).toMatchObject({ ref: null, dossier_ref: ref, client_name: client, container_count: 2 });
    expect(await notes.get(c, note)).toMatchObject({ ref: null, dossier_ref: ref, container_count: 2 });
    expect(await listed(orders, "transit_order_id", order)).toMatchObject({ ref: null, dossier_ref: ref, client_name: client });
  }));
});
