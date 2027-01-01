"use strict";

/**
 * The Supporting Documents of a file (BIL-04; owner, 29/12/2026), against a real
 * Postgres: every proof of a cost, cost line by cost line, in one download.
 *
 *   1. EVERY SOURCE: the reconciliation sheet, a paid payment request, a cash
 *      advance, a cost of the file, a bill brought in on an invoice.
 *   2. BY COST LINE, in the order of the budget; what is on no line comes last,
 *      and a document that has a line is not listed there again.
 *   3. ONE DOWNLOAD holds them all, named after their line. A document this
 *      reader may not open is counted and nothing more (INV-45); one that cannot
 *      be read is named. Neither is dropped in silence.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

/** The names inside a ZIP, read from its own directory, as a person reads them. */
function namesIn(buffer) {
  const names = [];
  for (let at = 0; at < buffer.length - 46; at += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) continue;
    const length = buffer.readUInt16LE(at + 28);
    names.push(buffer.toString("utf8", at + 46, at + 46 + length).replace(/_/g, " "));
    at += 45 + length;
  }
  return names;
}

d("the supporting documents of a file (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, today } = bench;
  let c;
  let supporting;
  let overview;
  let storage;
  let port;
  let duties;
  let truck;
  let finance; // reads everything
  const CEO = () => ({ user_id: finance, is_ceo: true, role_ids: [] });

  async function charge(name) {
    return (await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $3, 'DISBURSEMENT', 'service', 'DOCUMENTATION', 'UNIT', true, true, true, 'XAF') RETURNING dictionary_item_id AS id`,
      [`#S${name.slice(0, 2).toUpperCase()}${tag}`, name, `${name} (fr)`],
    )).id;
  }
  let n = 0;
  const stored = [];
  /** A receipt in the vault, on the file, with its bytes. */
  async function receipt(file, name) {
    n += 1;
    const path = `test/vault/doc_supporting_${tag}_${n}.pdf`;
    await storage.put(Buffer.from(`%PDF-1.4 ${name}`), { key: path, contentType: "application/pdf" });
    stored.push(path);
    return (await one(
      `INSERT INTO document_vault (doc_type, entity_ref, dossier_id, client_id, original_name, storage_path, status, uploaded_by, content_hash)
       VALUES ('COST_PROOF', $1, $2, $3, $4, $5, 'VERIFIED', $6, $7) RETURNING doc_id`,
      [`dossier:${file.dossierId}`, file.dossierId, file.clientId, name, path, finance, `h-${tag}-${n}`],
    )).doc_id;
  }

  /** A file with a budget of three lines: port, duties, truck. */
  async function budgeted() {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const { costing_id: costing } = await one("INSERT INTO costing (dossier_id, currency, exchange_rate_to_xaf, status) VALUES ($1, 'XAF', 1, 'APPROVED_LOCKED') RETURNING costing_id", [file.dossierId]);
    const budget = {};
    for (const [i, [key, item, label]] of [["port", port, "Port Dues"], ["duties", duties, "Customs Duties"], ["truck", truck, "Trucking"]].entries()) {
      budget[key] = (await one(
        "INSERT INTO costing_line (costing_id, dictionary_item_id, label, qty, unit_cost, line_no, is_disbursement) VALUES ($1, $2, $3, 1, 1000, $4, true) RETURNING costing_line_id AS id",
        [costing, item, label, i + 1])).id;
    }
    return { ...file, costing, budget };
  }
  async function onSheet(file, key, doc, note = null) {
    const { reconciliation_id: sheet } = await one("SELECT reconciliation_id FROM dossier_reconciliation WHERE dossier_id = $1", [file.dossierId]);
    const { line_id: line } = await one("INSERT INTO dossier_reconciliation_line (reconciliation_id, costing_line_id, actual_ttc, actual_source) VALUES ($1, $2, 1000, 'OVERRIDDEN') RETURNING line_id", [sheet, file.budget[key]]);
    await c.query("INSERT INTO dossier_reconciliation_document (line_id, doc_id, note, uploaded_by) VALUES ($1, $2, $3, $4)", [line, doc, note, finance]);
  }
  async function onRequest(file, { status, doc, line = null, item = null, number }) {
    const { cash_request_id: id } = await one(
      "INSERT INTO cash_request (dossier_id, amount, status, doc_number) VALUES ($1, 1000, $2, $3) RETURNING cash_request_id",
      [file.dossierId, status, number]);
    await c.query("INSERT INTO cash_request_line (cash_request_id, dictionary_item_id, costing_line_id, label, budget_amount, spent_amount, proof_vault_id) VALUES ($1, $2, $3, 'Paid', 1000, 1000, $4)", [id, item, line, doc]);
  }
  async function onInvoice(file, item, doc) {
    const invoice = await bench.draftInvoice(file);
    await c.query("INSERT INTO invoice_bill (invoice_id, dictionary_item_id, doc_id, amount, included, source, added_by) VALUES ($1, $2, $3, 1000, true, 'UPLOADED', $4)", [invoice, item, doc, finance]);
  }
  const read = (file, user = CEO(), reach = null) => supporting.list(c, { id: file.dossierId, user, reach });
  const shape = (view) => view.groups.map((g) => [g.label, g.documents.map((x) => x.original_name)]);

  beforeAll(async () => {
    ({ c } = await bench.open());
    storage = require("../../src/services/storage.service");
    supporting = require("../../src/modules/operations/operations_file/operations_file.supporting");
    overview = require("../../src/modules/operations/operations_file/operations_file.service").overview;
    finance = (await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Example Accountant', 'x') RETURNING user_id", [`supporting-${tag}@tenant.test`])).user_id;
    port = await charge("Port Dues Item");
    duties = await charge("Duties Item");
    truck = await charge("Trucking Item");
  }, 60000);
  afterAll(async () => {
    await Promise.all(stored.map((path) => storage.delete(path)));
    await bench.close();
  });

  test("every proof of a cost is there, by cost line, and what is on no line comes last", isolated(async () => {
    const file = await budgeted();
    await onSheet(file, "duties", await receipt(file, "duties.pdf"), "Customs receipt");
    await onRequest(file, { status: "JUSTIFIED", line: file.budget.port, item: port, doc: await receipt(file, "port.pdf"), number: `DF-${tag}-1` });
    // Its charge is on one budget line only, so that line is its own.
    await onInvoice(file, truck, await receipt(file, "truck.pdf"));
    const { regie_advance_id: advance } = await one(
      "INSERT INTO regie_advance (holder_user_id, amount, issued_on, state, doc_number) VALUES ($1, 5000, $2, 'ISSUED', $3) RETURNING regie_advance_id", [finance, today, `RG-${tag}`]);
    await c.query("INSERT INTO regie_retirement (regie_advance_id, kind, dossier_id, amount, proof_vault_id, memo) VALUES ($1, 'RECEIPT', $2, 1000, $3, 'Fuel')", [advance, file.dossierId, await receipt(file, "fuel.pdf")]);
    await c.query("INSERT INTO cost_entry (dossier_id, dictionary_item_id, category, amount, proof_vault_id, costing_line_id, spent_on) VALUES ($1, $2, 'manual', 500, $3, $4, $5)", [file.dossierId, port, await receipt(file, "port-2.pdf"), file.budget.port, today]);

    const view = await read(file);
    expect(shape(view)).toEqual([
      ["Port Dues", ["port.pdf", "port-2.pdf"]],
      ["Customs Duties", ["duties.pdf"]],
      ["Trucking", ["truck.pdf"]],
      [null, ["fuel.pdf"]],
    ]);
    expect(view).toMatchObject({ count: 5, closed_to_reader: 0 });
    expect(view.groups[0].documents[0]).toMatchObject({ source: "REQUEST", paper: `DF-${tag}-1` });
    expect(view.groups[1].documents[0]).toMatchObject({ source: "SHEET", name: "Customs receipt", added_by_name: "Example Accountant" });
    expect((await overview(c, file.dossierId)).documents.supporting).toBe(5);
  }));

  test("one receipt named in several places is listed once, on its line", isolated(async () => {
    const file = await budgeted();
    const doc = await receipt(file, "port.pdf");
    await onSheet(file, "port", doc);
    await onRequest(file, { status: "JUSTIFIED", line: file.budget.port, item: port, doc, number: `DF-${tag}-2` });
    await onInvoice(file, port, doc);
    // Nothing says which line this cost is on: the sheet does.
    await c.query("INSERT INTO cost_entry (dossier_id, category, amount, proof_vault_id, spent_on) VALUES ($1, 'manual', 500, $2, $3)", [file.dossierId, doc, today]);
    const view = await read(file);
    expect(shape(view)).toEqual([["Port Dues", ["port.pdf"]]]);
    expect(view.count).toBe(1);
  }));

  test("a paper on a request nobody paid proves no cost, nor does one in the Trash", isolated(async () => {
    const file = await budgeted();
    await onRequest(file, { status: "SUBMITTED", line: file.budget.port, item: port, doc: await receipt(file, "quote.pdf"), number: `DF-${tag}-3` });
    const thrown = await receipt(file, "thrown.pdf");
    await onSheet(file, "port", thrown);
    await c.query("UPDATE document_vault SET trashed_at = now() WHERE doc_id = $1", [thrown]);
    expect(await read(file)).toMatchObject({ count: 0, groups: [] });
    await expect(supporting.archive(c, { id: file.dossierId, user: CEO() })).rejects.toMatchObject({ code: "NOTHING_TO_DOWNLOAD" });
  }));

  test("one download holds them all, each named after its cost line", isolated(async () => {
    const file = await budgeted();
    await onSheet(file, "port", await receipt(file, "port.pdf"), "Port receipt");
    await onSheet(file, "duties", await receipt(file, "duties.pdf"));
    await onInvoice(file, port, await receipt(file, "port-2.pdf"));
    const zip = await supporting.pack(await supporting.archive(c, { id: file.dossierId, user: CEO(), lang: "en" }));
    expect(zip.name).toBe(`${file.ref}-supporting-documents.zip`);
    expect(namesIn(zip.buffer)).toEqual(["01 Port Dues, Port receipt.pdf", "01 Port Dues, port-2.pdf", "02 Customs Duties, duties.pdf"]);
    expect(zip.documents).toHaveLength(3);
  }));

  test("a document that cannot be read is named in the download, and the others still leave", isolated(async () => {
    const file = await budgeted();
    await onSheet(file, "port", await receipt(file, "port.pdf"));
    const lost = await receipt(file, "lost.pdf");
    await onSheet(file, "duties", lost);
    await c.query("UPDATE document_vault SET storage_path = 'test/vault/doc_not_there.pdf' WHERE doc_id = $1", [lost]);
    const zip = await supporting.pack(await supporting.archive(c, { id: file.dossierId, user: CEO(), lang: "en" }));
    expect(namesIn(zip.buffer)).toEqual(["00 Not included.txt", "01 Port Dues, port.pdf"]);
    expect(zip.buffer.toString("utf8")).toContain("Customs Duties: lost.pdf (it cannot be opened right now)");
  }));

  test("a reader is offered, and sent, only the documents they may open; of the others, only how many there are (INV-45)", isolated(async () => {
    const file = await budgeted();
    const mine = await receipt(file, "mine.pdf");
    const theirs = await receipt(file, "theirs.pdf");
    await onSheet(file, "port", mine);
    await onSheet(file, "duties", theirs, "Secret note");
    const { user_id: clerk } = await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Example Clerk', 'x') RETURNING user_id", [`clerk-${tag}@tenant.test`]);
    await c.query("UPDATE document_vault SET uploaded_by = $1 WHERE doc_id = $2", [clerk, mine]);
    const user = { user_id: clerk, is_ceo: false, role_ids: [] };
    const reach = await require("../../src/modules/vault/document_vault/document_vault.service").readerReach(c, user);
    const view = await read(file, user, reach);
    expect(view).toMatchObject({ count: 2, closed_to_reader: 1 });
    expect(shape(view)).toEqual([["Port Dues", ["mine.pdf"]]]);
    // Not its name, its note, its cost line, who added it, nor its id.
    const secrets = ["theirs", "Secret note", "Customs Duties", "Duties Item", theirs];
    const said = JSON.stringify(view);
    expect(secrets.filter((word) => said.includes(word))).toEqual([]);

    // The assistant reads the same answer.
    jest.spyOn(require("../../src/services/ai/action-authz"), "allows").mockResolvedValue(true);
    const { service } = require("../../src/modules/operations/operations_file/operations_file.ai").reads.find((r) => r.key === "dossier_supporting_documents");
    const told = JSON.stringify(await service(c, { dossier_id: file.dossierId }, user));
    jest.restoreAllMocks();
    expect(told).toContain("mine.pdf");
    expect(secrets.filter((word) => told.includes(word))).toEqual([]);

    const zip = await supporting.pack(await supporting.archive(c, { id: file.dossierId, user, reach, lang: "fr" }));
    expect(namesIn(zip.buffer)).toEqual(["00 Non inclus.txt", "01 Port Dues, mine.pdf"]);
    expect(zip.name).toBe(`${file.ref}-pieces-justificatives.zip`);
    const inside = zip.buffer.toString("utf8");
    expect(inside).toContain("1 document auquel vous n'avez pas accès");
    expect(secrets.filter((word) => inside.includes(word))).toEqual([]);

    // Somebody who may open none of them is told how many there are.
    const { user_id: other } = await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Example Visitor', 'x') RETURNING user_id", [`visitor-${tag}@tenant.test`]);
    const visitor = { user_id: other, is_ceo: false, role_ids: [] };
    const theirReach = await require("../../src/modules/vault/document_vault/document_vault.service").readerReach(c, visitor);
    expect(await read(file, visitor, theirReach)).toEqual({ count: 2, closed_to_reader: 2, groups: [] });

    // The file lists them on its Documents tab and beside its transit order too.
    const files = require("../../src/modules/operations/operations_file/operations_file.service");
    for (const [reader, names] of [[{ user, reach }, ["mine.pdf"]], [{ user: visitor, reach: theirReach }, []], [undefined, []]]) {
      const page = await overview(c, file.dossierId, reader);
      const rows = [page.document_rows.vault, await files.listDocuments(c, file.dossierId, reader)];
      expect(page.documents.vault).toBe(2);
      for (const list of reader ? rows : rows.slice(1)) {
        expect(list).toHaveLength(2);
        expect(list.filter((r) => !r.closed_to_reader).map((r) => r.original_name)).toEqual(names);
        expect(list.filter((r) => r.closed_to_reader)).toEqual(Array(2 - names.length).fill({ closed_to_reader: true }));
      }
      if (!reader) expect(page.document_rows.vault).toEqual([]);
    }
  }));
});
