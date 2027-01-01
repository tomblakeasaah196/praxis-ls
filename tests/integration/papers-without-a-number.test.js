"use strict";

/**
 * A paper gets its number when it is approved (owner, 31/12/2026). Until then it
 * is called by its file, "Delivery note for SLS-2027-0012, 2 containers", in the
 * lists, the alerts, the emails, the search and the audit log, and never by a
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

  test("the lists are given what they need to say it", isolated(async () => {
    const { ref, client, note, order, dossierId } = await papers();
    const listed = async (service, key, id) => (await service.list(c, { dossier_id: dossierId })).find((r) => r[key] === id);
    expect(await listed(notes, "delivery_note_id", note)).toMatchObject({ ref: null, dossier_ref: ref, client_name: client, container_count: 2 });
    expect(await notes.get(c, note)).toMatchObject({ ref: null, dossier_ref: ref, container_count: 2 });
    expect(await listed(orders, "transit_order_id", order)).toMatchObject({ ref: null, dossier_ref: ref, client_name: client });
  }));
});
