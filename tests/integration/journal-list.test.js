"use strict";

/**
 * What Accounting › Journals says of an entry (INV-60), against a real Postgres:
 * the paper behind it by its number and not by its id, and the entry that
 * reversed it, so nobody is offered to reverse it again.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the list of journal entries (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, today } = bench;
  const ENTITY = process.env.TEST_ENTITY_ID;
  let c;
  let journal;

  beforeAll(async () => {
    ({ c } = await bench.open());
    journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
  }, 60000);
  afterAll(() => bench.close());

  const post = async (sourceDocRef) => (await journal.post(c, {
    journalCode: "OD", entityId: ENTITY, entryDate: today, sourceDocRef,
    lines: [{ account_code: "5211", debit: 1000, credit: 0 }, { account_code: "4191", debit: 0, credit: 1000 }],
    actor: { user_id: null },
  })).entry;
  const listed = async () => {
    const { rows } = await journal.listPaged(c, { entity_id: ENTITY, limit: 200, sort: "-entry_date" });
    return (entry) => rows.find((r) => r.entry_id === entry.entry_id);
  };

  test("a reversed entry names the entry that reversed it, and the other way round", isolated(async () => {
    const entry = await post(`MANUAL-${tag}`);
    const { entry: reversal } = await journal.reverse(c, { entryId: entry.entry_id, entryDate: today, reason: "Twice" });
    const standing = await post(`MANUAL-${tag}-2`);
    const row = await listed();
    expect(row(entry)).toMatchObject({ reversed_by_entry_no: reversal.entry_no, reverses_entry_no: null });
    expect(row(reversal)).toMatchObject({ reversed_by_entry_no: null, reverses_entry_no: entry.entry_no });
    expect(row(standing)).toMatchObject({ reversed_by_entry_no: null, reverses_entry_no: null });
  }));

  test("the paper behind an entry goes by its number, whichever way the entry names it", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const invoice = await bench.draftInvoice(file);
    await c.query("UPDATE invoice SET doc_number = $2 WHERE invoice_id = $1", [invoice, `INV-${tag}`]);
    const unnumbered = await bench.draftInvoice(file);
    const { supplier_invoice_id: bill } = await one(
      "INSERT INTO supplier_invoice (entity_id, doc_number, status) VALUES ($1, $2, 'DRAFT') RETURNING supplier_invoice_id", [ENTITY, `SI-${tag}`]);
    const { asset_id: asset } = await one("INSERT INTO asset (entity_id, label, acquisition_cost, useful_life_months, acquired_on) VALUES ($1, 'Example Truck', 1000, 60, $2) RETURNING asset_id", [ENTITY, today]);

    const said = {
      [`invoice:${invoice}`]: `invoice:INV-${tag}`,
      [`approval:${invoice}`]: `invoice:INV-${tag}`,
      [`invoice:${invoice}:vat:r1:${bill}`]: `invoice:INV-${tag}`,
      [`approval:${bill}`]: `supplier_invoice:SI-${tag}`,
      [`asset:${asset}`]: "asset:Example Truck",
      // No number yet, and one typed by hand: there is nothing to add.
      [`invoice:${unnumbered}`]: null,
      [`RECEIPT 4471 ${tag}`]: null,
    };
    const entries = [];
    for (const ref of Object.keys(said)) entries.push([ref, await post(ref)]);
    const row = await listed();
    expect(Object.fromEntries(entries.map(([ref, entry]) => [ref, row(entry).source_paper]))).toEqual(said);
  }));
});
