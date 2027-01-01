"use strict";

/**
 * The extra charges of a sea import on its costing and on a quotation (15872),
 * against a real Postgres.
 *
 * What only a database can say: that an approved costing stays as it is while
 * its next version waits, that approving the version puts it in force and
 * refusing it changes nothing, and that writing the same charges twice leaves
 * one line each.
 *
 * Everything runs in one transaction that is rolled back.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 */

const crypto = require("crypto");
const { Pool } = require("pg");
require("../../src/shared/db/pg-date-types");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const service = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.service");
const papers = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.papers");
const costings = require("../../src/modules/costing/costing/costing.service");
const version = require("../../src/modules/costing/costing/costing.version");
const { changesOf } = require("../../src/modules/workflow/approval-changes");
const quotations = require("../../src/modules/commercial/quotation/quotation.service");
const signingProof = require("../../src/modules/vault/document_signature/signing-proof.service");
const { nested } = require("./helpers/nested-transaction");
const companyDay = require("./helpers/company-day");
const documents = require("../../src/modules/documents/template/template.service");
const registry = require("../../src/services/documents/templates/registry");
const { requesterFor } = require("../../src/modules/notification/notification.repo");
const workflows = require("../../src/modules/workflow/workflow.repo");
const workspace = require("../../src/modules/dashboard/workspace/workspace.repo");

const entity = process.env.TEST_ENTITY_ID;
const { day } = companyDay;

let pool;
let raw;
let c;
const one = async (sql, params) => (await c.query(sql, params)).rows[0];
const all = async (sql, params) => (await c.query(sql, params)).rows;

d("extra charges on a costing and a quotation (15872)", () => {
  const item = {};
  let maersk; let douala; let box40; let serviceId; let clientId; let other;
  const people = {};

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    raw = await pool.connect();
    await raw.query("BEGIN");
    // A costing opens its own transaction: inside this one it is a savepoint.
    c = nested(raw);
    // Approving is signing, which its own suite pins.
    jest.spyOn(signingProof, "settle").mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    maersk = (await one("SELECT rate_provider_id AS id FROM rate_provider WHERE kind = 'SHIPPING_LINE' AND name ILIKE '%maersk%'")).id;
    douala = (await one("SELECT gp.geo_place_id AS id FROM extra_charge_tariff t JOIN geo_place gp ON gp.geo_place_id = t.port_place_id WHERE gp.name ILIKE '%douala%' LIMIT 1")).id;
    box40 = (await one("SELECT ref_id AS id FROM dictionary_ref WHERE kind = 'CONTAINER_TYPE' AND code LIKE '%40%' AND code NOT LIKE '%RE%' ORDER BY code LIMIT 1")).id;
    serviceId = (await one("SELECT service_type_id AS id FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT'")).id;
    clientId = (await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", ["XC " + crypto.randomUUID().slice(0, 8)])).client_id;
    for (const r of await all("SELECT charge_code, dictionary_item_id FROM extra_charge_item")) item[r.charge_code] = r.dictionary_item_id;
    other = (await one(
      "SELECT dictionary_item_id AS id FROM dictionary_item WHERE is_active AND direction = 'DISBURSEMENT' AND NOT (dictionary_item_id = ANY($1)) ORDER BY code LIMIT 1", [Object.values(item)])).id;
    for (const who of ["maker", "checker"]) {
      people[who] = (await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id",
        [who + crypto.randomUUID().slice(0, 6) + "@example.test", who])).user_id;
    }
  });
  afterAll(async () => {
    if (raw) { await raw.query("ROLLBACK"); raw.release(); }
    if (pool) await pool.end();
  });
  beforeEach(async () => {
    await companyDay.read(c);
    await raw.query("SAVEPOINT each");
  });
  afterEach(() => raw.query("ROLLBACK TO SAVEPOINT each"));

  /** A file with containers long unloaded, so that something is due. */
  const openFile = async (over = {}) => {
    const set = {
      entity_id: entity, service_type_id: serviceId, client_id: clientId, ref: "XP-" + crypto.randomUUID(), title: "Extra charges", status: "OPEN",
      rate_provider_id: maersk, pod_place_id: douala, ata: day(-30), ...over,
    };
    const keys = Object.keys(set);
    const { dossier_id: id } = await one(
      `INSERT INTO dossier (${keys.join(", ")}) VALUES (${keys.map((_, i) => "$" + (i + 1)).join(", ")}) RETURNING dossier_id`, Object.values(set));
    await c.query("INSERT INTO dossier_container_line (dossier_id, container_type_ref_id, qty, seq) VALUES ($1, $2, 1, 1)", [id, box40]);
    return id;
  };
  const charge = async (id, code) => (await service.estimateFile(c, id)).result.charges.find((x) => x.code === code).amount;
  const linesOf = async (costingId) => (await costings.get(c, costingId)).lines;
  const amounts = (lines) => Object.fromEntries(Object.entries(item)
    .map(([code, id]) => [code, lines.filter((l) => l.dictionary_item_id === id).map((l) => Number(l.unit_cost) * Number(l.qty))]).filter(([, v]) => v.length));
  const actor = (who) => ({ user_id: people[who] });

  /** A file whose costing is approved: one ordinary charge, and yesterday's demurrage. */
  const approvedFile = async (approver = {}) => {
    const id = await openFile();
    const made = await costings.createDraft(c, {
      data: { dossier_id: id, lines: [{ dictionary_item_id: other, label: "Terminal handling", qty: 1, unit_cost: 50000, is_disbursement: true }, { dictionary_item_id: item.DEMURRAGE, label: "Demurrage", qty: 2, unit_cost: 10000, is_disbursement: true }] },
      actor: {},
    });
    await costings.setStatus(c, { id: made.costing_id, to: "SUBMIT_APPROVAL", actor: {} });
    await costings.setStatus(c, { id: made.costing_id, to: "APPROVE", actor: approver });
    return { id, costingId: made.costing_id };
  };

  it("has a line of the catalogue for each charge", () => {
    expect(Object.keys(item).sort()).toEqual(["DEMURRAGE", "DETENTION", "PLUGGING", "STORAGE", "YARD"]);
  });

  it("creates a costing where the file has none, one line per charge due, at cost", async () => {
    const id = await openFile();
    expect(await papers.costingPreview(c, id)).toMatchObject({ how: "CREATE", costing: null, was: 0, currency: "XAF" });
    const { how, costing_id: costingId } = await papers.updateCosting(c, id, {}, {});
    expect(how).toBe("CREATE");
    const lines = await linesOf(costingId);
    const due = (await service.estimateFile(c, id)).result.charges.filter((x) => x.amount > 0);
    expect(lines).toHaveLength(due.length);
    expect(amounts(lines)).toEqual(Object.fromEntries(due.map((x) => [x.code, [x.amount]])));
    for (const l of lines) expect(l).toMatchObject({ is_disbursement: true, tax_code_id: null });
    expect(Number(lines[0].upstream_vat_rate_percent)).toBeCloseTo(19.25);
  });

  it("does not create one for somebody who may not", async () => {
    const id = await openFile();
    await expect(papers.updateCosting(c, id, { mayCreate: false }, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("puts new amounts on the lines a draft already has, and says when there is nothing to change", async () => {
    const id = await openFile();
    const { costing_id: costingId } = await papers.updateCosting(c, id, {}, {});
    await expect(papers.updateCosting(c, id, {}, {})).rejects.toMatchObject({ code: "NOTHING_CHANGED" });
    await service.saveOnFile(c, id, { leave_on: day(10) });
    const before = await linesOf(costingId);
    const preview = await papers.costingPreview(c, id);
    expect(preview).toMatchObject({ how: "EDIT", leave_on: day(10) });
    expect(preview.now).toBeGreaterThan(preview.was);
    expect(preview).not.toHaveProperty("lines");
    await papers.updateCosting(c, id, {}, {});
    const after = await linesOf(costingId);
    expect(after.reduce((sum, l) => sum + Number(l.qty) * Number(l.unit_cost), 0)).toBe(preview.now);
    expect(amounts(after).DEMURRAGE).toEqual([await charge(id, "DEMURRAGE")]);
    expect(after.filter((l) => l.dictionary_item_id === item.DEMURRAGE)).toHaveLength(before.filter((l) => l.dictionary_item_id === item.DEMURRAGE).length);
  });

  it("writes them in the costing's own currency, at its own rate", async () => {
    const id = await openFile();
    const made = await costings.createDraft(c, { data: { dossier_id: id, currency: "EUR", lines: [{ dictionary_item_id: other, label: "Handling", qty: 1, unit_cost: 10, is_disbursement: true }] }, actor: {} });
    await papers.updateCosting(c, id, {}, {});
    const [euros] = amounts(await linesOf(made.costing_id)).DEMURRAGE;
    expect(euros).toBeCloseTo((await charge(id, "DEMURRAGE")) / 655.957, 1);
  });

  it("writes nothing on a costing somebody is deciding", async () => {
    const id = await openFile();
    const { costing_id: costingId } = await papers.updateCosting(c, id, {}, {});
    await costings.setStatus(c, { id: costingId, to: "SUBMIT_APPROVAL", actor: {} });
    await service.saveOnFile(c, id, { leave_on: day(10) });
    expect(await papers.costingPreview(c, id)).toMatchObject({ how: "WAIT" });
    await expect(papers.updateCosting(c, id, {}, {})).rejects.toMatchObject({ code: "COSTING_WAITING" });
  });

  it("never writes the estimated discount, tried or saved: the shipping line has not agreed to it", async () => {
    const id = await openFile();
    await service.saveOnFile(c, id, { discount_percent: 50 });
    const { costing_id: costingId } = await papers.updateCosting(c, id, {}, {});
    expect(amounts(await linesOf(costingId)).DEMURRAGE).toEqual([await charge(id, "DEMURRAGE")]);
  });

  describe("on an approved costing", () => {
    it("says the supplier's VAT that moves alone: on the line, and in the planned cost", async () => {
      const { costingId } = await approvedFile();
      const { lines: now, total_ttc: before } = await costings.get(c, costingId);
      const [paid, ...rest] = [...now].sort((a, b) => Number(b.is_disbursement) - Number(a.is_disbursement));
      expect(paid.is_disbursement).toBe(true);
      await version.propose(c, { costingId, reason: "The supplier charges VAT", actor: actor("maker"), lines: [{ ...paid, upstream_vat_rate_percent: null, upstream_vat_amount: 1900 }, ...rest] });
      const { next_version: next } = await costings.get(c, costingId);
      expect(next.total).toEqual({ from: Number(before), to: Number(before) + 1900 });
      expect(next.changed).toMatchObject([{ label: paid.label, delta: 0, was: { supplier_vat: 0 }, is: { supplier_vat: 1900 } }]);
    });

    it("asks why, then leaves it as it is and sends a new version for approval", async () => {
      const { id, costingId } = await approvedFile();
      const before = await costings.get(c, costingId);
      await expect(papers.updateCosting(c, id, {}, actor("maker"))).rejects.toMatchObject({ code: "REASON_REQUIRED" });

      const r = await papers.updateCosting(c, id, { reason: "The gate-out moved" }, actor("maker"));
      expect(r).toEqual({ how: "VERSION", costing_id: costingId });
      const now = await costings.get(c, costingId);
      expect(now.status).toBe("APPROVED_LOCKED");
      expect(Number(now.total_ttc)).toBe(Number(before.total_ttc));
      expect(amounts(now.lines)).toEqual({ DEMURRAGE: [20000] });
      expect(now.next_version).toMatchObject({ reason: "The gate-out moved", requested_by: "maker" });
      expect(now.next_version.total_ttc).toBeGreaterThan(Number(before.total_ttc));
      expect(now.next_version.changed).toHaveLength(1);
      expect(now.next_version.unchanged_count).toBe(1);
      // CST-18: the approver reads the version itself, its lines as the grid draws them and its own total.
      const [handling, demurrage] = now.next_version.lines;
      expect(handling).toMatchObject({ item_label_en: expect.any(String), change: null });
      expect(demurrage).toMatchObject({
        dictionary_item_id: item.DEMURRAGE,
        change: { kind: "CHANGED", was: { qty: 2, unit_cost: 10000, amount: 20000 } },
      });
      expect(Number(demurrage.unit_cost)).toBe(await charge(id, "DEMURRAGE"));
      expect(now.next_version.totals.total_ttc).toBe(now.next_version.total_ttc);
      // CST-39: what it costs before and now is the planned cost, as on the costing itself, here and in Review.
      const total = { from: Number(before.total_ttc), to: now.next_version.total_ttc };
      expect(now.next_version).toMatchObject({ currency: "XAF", total });
      expect(now.next_version).not.toHaveProperty("before_ht");
      expect(await changesOf(c, "costing:" + costingId, "COSTING")).toEqual({
        reason: "The gate-out moved", by: "maker", at: now.next_version.requested_at, shown: "IN_FORCE",
        costing: { currency: "XAF", total, added: now.next_version.added, changed: now.next_version.changed, removed: [], unchanged_count: 1 },
      });
      expect(now.next_version.dropped).toEqual([]);
      expect(now.totals.total_ttc).toBe(Number(before.total_ttc));
      // Whoever proposed it is who asked, and who hears the answer.
      expect(await requesterFor(c, "costing:" + costingId)).toBe(people.maker);
      expect(await one("SELECT requested_by FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", ["costing:" + costingId])).toEqual({ requested_by: people.maker });
      // Both lists of approvals say it is a new version: the costing itself was approved.
      const { doc_number: number } = now;
      const inList = (rows) => rows.find((t) => t.entity_ref === "costing:" + costingId);
      const says = { subject: number + " · New version", subject_fr: number + " · Nouvelle version" };
      expect(inList(await workflows.listApprovals(c, { status: "PENDING" }))).toMatchObject(says);
      expect(inList(await workspace.approvals(c, { userId: people.checker, isCeo: true }))).toMatchObject(says);
      // Its budget is still there, and it cannot be reopened under the decision.
      await expect(costings.unlockTransition(c, { id: costingId, action: "REQUEST_UNLOCK", reason: "x", actor: actor("maker") })).rejects.toMatchObject({ code: "VERSION_WAITING" });
    });

    it("puts the version in force once somebody else approves it", async () => {
      const { id, costingId } = await approvedFile();
      const first = await costings.get(c, costingId);
      await papers.updateCosting(c, id, { reason: "The gate-out moved" }, actor("maker"));
      await expect(costings.setStatus(c, { id: costingId, to: "APPROVE", actor: actor("maker"), viaChain: false })).rejects.toMatchObject({ code: "SELF_APPROVAL" });

      await costings.setStatus(c, { id: costingId, to: "APPROVE", actor: {} });
      const now = await costings.get(c, costingId);
      expect(now.status).toBe("APPROVED_LOCKED");
      expect(now.next_version).toBeNull();
      expect(amounts(now.lines).DEMURRAGE).toEqual([await charge(id, "DEMURRAGE")]);
      expect(now.lines.find((l) => l.dictionary_item_id === other)).toMatchObject({ label: "Terminal handling" });
      // The line that was there keeps its identity: cash is asked against it.
      const kept = (lines, itemId) => lines.find((l) => l.dictionary_item_id === itemId).costing_line_id;
      expect(kept(now.lines, item.DEMURRAGE)).toBe(kept(first.lines, item.DEMURRAGE));
      expect(Number(now.total_ttc)).toBeGreaterThan(Number(first.total_ttc));
      expect(await all("SELECT 1 FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", ["costing:" + costingId])).toHaveLength(0);
      expect(await all("SELECT status FROM costing_version WHERE costing_id = $1", [costingId])).toEqual([{ status: "APPROVED" }]);
      await expect(papers.updateCosting(c, id, { reason: "again" }, actor("maker"))).rejects.toMatchObject({ code: "NOTHING_CHANGED" });
    });

    it("is Version 2 of the signed costing, whose own signature then shows as replaced", async () => {
      const signed = require("../../src/modules/vault/document_signature/signed_paper.service");
      const seals = (costingId) => all(
        "SELECT s.revoked_at IS NOT NULL AS over, s.replaced_at IS NOT NULL AS replaced, s.replaced_by_version AS by FROM document_signature s WHERE s.entity_ref = $1 ORDER BY s.signed_at, over DESC", ["costing:" + costingId]);
      const { id, costingId } = await approvedFile(actor("checker"));
      expect(await signed.facts(c, "COSTING", costingId)).toMatchObject({ signed: true, version: 1, earlier: [] });
      await papers.updateCosting(c, id, { reason: "The gate-out moved" }, actor("maker"));
      // It stays the one in force, signed, while the next one waits.
      expect(await signed.facts(c, "COSTING", costingId)).toMatchObject({ signed: true, version: 1, earlier: [] });

      await costings.setStatus(c, { id: costingId, to: "APPROVE", actor: actor("checker") });
      expect(await signed.facts(c, "COSTING", costingId)).toMatchObject({
        signed: true, version: 2, earlier: [expect.objectContaining({ version_no: 1, reason: "The gate-out moved" })],
      });
      expect(await seals(costingId)).toEqual([expect.objectContaining({ replaced: true, by: 2 }), expect.objectContaining({ replaced: false, by: null })]);
    });

    it("goes to Sales once approved, as the costing itself did, and never when it is refused", async () => {
      const { id, costingId } = await approvedFile();
      const sent = jest.spyOn(costings, "giveToSales").mockResolvedValue(null);
      try {
        await papers.updateCosting(c, id, { reason: "First try" }, actor("maker"));
        await costings.setStatus(c, { id: costingId, to: "REJECT", actor: actor("checker"), reason: "Wait for the shipping line." });
        await papers.updateCosting(c, id, { reason: "Second try" }, actor("maker"));
        expect(sent).not.toHaveBeenCalled();
        await costings.setStatus(c, { id: costingId, to: "APPROVE", actor: actor("checker") });
        expect(sent.mock.calls).toEqual([[c, { id: costingId, actor: actor("checker") }]]);
      } finally {
        sent.mockRestore();
      }
    });

    it("changes nothing when it is refused, and can be proposed again", async () => {
      const { id, costingId } = await approvedFile();
      const before = await costings.get(c, costingId);
      await papers.updateCosting(c, id, { reason: "First try" }, actor("maker"));
      // Refusing one says why, as refusing the costing itself does.
      await expect(costings.setStatus(c, { id: costingId, to: "REJECT", actor: actor("checker") })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
      await costings.setStatus(c, { id: costingId, to: "REJECT", actor: actor("checker"), reason: "Wait for the shipping line." });
      const after = await costings.get(c, costingId);
      expect(after).toMatchObject({ status: "APPROVED_LOCKED", next_version: null });
      // The Trail keeps it, and nothing says the approved costing was sent back.
      expect(after.versions_rejected).toEqual([expect.objectContaining({ by_name: "checker", reason: "Wait for the shipping line." })]);
      expect(after).toMatchObject({ returns: [], sent_back: null });
      expect(await one("SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED'", ["costing:" + costingId])).toEqual({ note: "Wait for the shipping line." });
      expect(after.lines.map((l) => [l.costing_line_id, Number(l.unit_cost)])).toEqual(before.lines.map((l) => [l.costing_line_id, Number(l.unit_cost)]));
      await papers.updateCosting(c, id, { reason: "Second try" }, actor("maker"));
      expect((await costings.get(c, costingId)).next_version).toMatchObject({ reason: "Second try" });
    });

    it("a costing reopened after a version was refused is not one an approver sent back", async () => {
      const { id, costingId } = await approvedFile();
      await papers.updateCosting(c, id, { reason: "First try" }, actor("maker"));
      await costings.setStatus(c, { id: costingId, to: "REJECT", actor: actor("checker"), reason: "Wait for the shipping line." });
      await costings.unlockTransition(c, { id: costingId, action: "REQUEST_UNLOCK", reason: "The haulage changed", actor: actor("maker") });
      await costings.unlockTransition(c, { id: costingId, action: "UNLOCK", actor: actor("checker") });
      expect(await costings.get(c, costingId)).toMatchObject({ status: "DRAFT", sent_back: null, returns: [] });
      const { rows } = await costings.listPaged(c, { status: "SENT_BACK", dossier_id: id, limit: 5, offset: 0 });
      expect(rows).toEqual([]);
    });

    it("never takes away a line money was asked against: it stays, at zero", async () => {
      const { id, costingId } = await approvedFile();
      const [line] = (await linesOf(costingId)).filter((l) => l.dictionary_item_id === item.DEMURRAGE);
      const cash = await one("INSERT INTO cash_request (dossier_id, costing_id, amount, status) VALUES ($1, $2, 5000, 'APPROVED') RETURNING cash_request_id AS id", [id, costingId]);
      await c.query("INSERT INTO cash_request_line (cash_request_id, costing_line_id, label, qty, unit_cost) VALUES ($1, $2, 'Demurrage', 1, 5000)", [cash.id, line.costing_line_id]);
      // The ship arrived today after all: nothing is due.
      await c.query("UPDATE dossier SET ata = $2 WHERE dossier_id = $1", [id, day(0)]);
      expect((await papers.costingPreview(c, id)).changes).toEqual([expect.objectContaining({ charge: "DEMURRAGE", was: 20000, now: 0 })]);
      await papers.updateCosting(c, id, { reason: "The ship arrived later" }, actor("maker"));
      // The approver reads what approving will write.
      const { lines: read, dropped } = (await costings.get(c, costingId)).next_version;
      expect(read.find((l) => l.dictionary_item_id === item.DEMURRAGE)).toMatchObject({ change: { kind: "CHANGED", was: { amount: 20000 } } });
      expect(dropped).toEqual([]);
      await costings.setStatus(c, { id: costingId, to: "APPROVE", actor: {} });
      const after = (await linesOf(costingId)).find((l) => l.dictionary_item_id === item.DEMURRAGE);
      expect(after.costing_line_id).toBe(line.costing_line_id);
      expect(Number(after.unit_cost)).toBe(0);
    });

    it("keeps one version waiting: a newer one takes the place of the one before", async () => {
      const { id, costingId } = await approvedFile();
      await papers.updateCosting(c, id, { reason: "One" }, actor("maker"));
      await service.saveOnFile(c, id, { leave_on: day(12) });
      expect(await papers.costingPreview(c, id)).toMatchObject({ how: "VERSION", replaces: true });
      await papers.updateCosting(c, id, { reason: "Two" }, actor("maker"));
      expect((await all("SELECT status FROM costing_version WHERE costing_id = $1 ORDER BY requested_at, status", [costingId])).map((r) => r.status).sort()).toEqual(["PENDING", "REPLACED"]);
      expect(await all("SELECT 1 FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", ["costing:" + costingId])).toHaveLength(1);
      expect((await costings.get(c, costingId)).next_version.reason).toBe("Two");
    });
  });

  describe("as a paper for the client", () => {
    it("prints what the file says, at the full price, addressed to its client", async () => {
      const id = await openFile();
      await service.saveOnFile(c, id, { leave_on: day(5) });
      const { result } = await service.estimateFile(c, id);
      const { entity_id: company, data } = await documents.loadRecord(c, "EXTRA_CHARGES", id);
      expect(company).toBe(entity);
      expect(data).toMatchObject({ leave_on: day(5), total: result.total, totals: { total_ttc: result.total_with_vat }, currency: "XAF" });
      expect(data.client).toMatch(/^XC /);
      expect(data.boxes).toEqual([expect.objectContaining({ qty: 1, leaves_on: day(5), left: false })]);
      expect(data).toMatchObject({ free_until: result.free_until, last_leave_on: null, first_free_until: null });
      expect(JSON.stringify(data)).not.toContain("discount");
      const copy = registry.emailCopy("EXTRA_CHARGES", data, { language: "fr", entity: { legal_name: "Notre Société" } });
      expect(copy.body).toContain("Madame, Monsieur");
      expect(copy.body).toContain(data.number);
      expect(copy.body).not.toMatch(/[{}[\]]/);
    });

    it("prints the discount saved on the file, and forgets it once it is taken off", async () => {
      const id = await openFile();
      await service.saveOnFile(c, id, { leave_on: day(5), return_days: 9 });
      // Tried on the screen and not saved: the paper does not know it.
      const tried = (await service.estimateFile(c, id, { discount_percent: 10 })).result;
      expect(tried.discount.percent).toBe(10);
      expect((await documents.loadRecord(c, "EXTRA_CHARGES", id)).data).not.toHaveProperty("discount");

      const kept = await service.saveOnFile(c, id, { discount_percent: 10 });
      expect(kept.plan).toMatchObject({ leave_on: day(5), return_days: 9, discount_percent: 10 });
      const { result } = kept;
      const off = result.discount;
      expect(off).toMatchObject({ percent: 10, total: result.total - off.amount, vat: Math.round(off.total * result.vat_rate) });
      const { data } = await documents.loadRecord(c, "EXTRA_CHARGES", id);
      expect(data).toMatchObject({
        total: result.total, discount: { percent: 10, amount: off.amount, vat: result.vat - off.vat },
        totals: { vat_total: off.vat, total_ttc: off.total + off.vat },
      });
      expect(registry.emailCopy("EXTRA_CHARGES", data, { language: "en" }).body).toMatch(/with VAT, after an estimated discount of 10%, subject to the agreement of the shipping line\./);
      // What the file costs today is what is due today: no discount in it.
      expect(result.today.total).toBe((await service.estimateFile(c, id, { discount_percent: null })).result.today.total);

      // Another change leaves it; null takes it off, and the paper is as before.
      await service.saveOnFile(c, id, { leave_on: day(6) });
      expect((await service.estimateFile(c, id)).plan.discount_percent).toBe(10);
      await service.saveOnFile(c, id, { discount_percent: null });
      expect((await documents.loadRecord(c, "EXTRA_CHARGES", id)).data).not.toHaveProperty("discount");
    });

    it("gives each container its own dates, and the email the one that matters", async () => {
      const id = await openFile();
      const { id: line } = await one("UPDATE dossier_container_line SET qty = 2 WHERE dossier_id = $1 RETURNING dossier_container_line_id AS id", [id]);
      const no = ["TST" + crypto.randomUUID().slice(0, 7), "TST" + crypto.randomUUID().slice(0, 7)];
      for (const [n, unloaded, out] of [[no[0], day(-30), day(-10)], [no[1], day(-25), null]]) {
        await c.query("INSERT INTO dossier_container_unit (dossier_id, dossier_container_line_id, container_no, discharged_on, out_of_port_on) VALUES ($1, $2, $3, $4, $5)", [id, line, n, unloaded, out]);
      }
      await service.saveOnFile(c, id, { leave_on: day(5) });
      const { data } = await documents.loadRecord(c, "EXTRA_CHARGES", id);
      const [gone, here] = no.map((n) => data.boxes.find((b) => b.no === n));
      expect(gone).toMatchObject({ leaves_on: day(-10), left: true });
      expect(here).toMatchObject({ leaves_on: day(5), left: false });
      expect(here.free_until > gone.free_until).toBe(true);
      expect(data).toMatchObject({ leave_on: null, last_leave_on: day(5), free_until: null, first_free_until: gone.free_until });
      expect(data.boxes.flatMap((b) => Object.values(b.charges)).reduce((n, x) => n + x.amount, 0)).toBe(data.total);
    });

    it("prints a saved simulation, and refuses one of the calculation before", async () => {
      const sim = await service.create(c, { rate_provider_id: maersk, port_place_id: douala, zone: "CITY", arrived_on: day(-30), containers: [{ container_type_ref_id: box40, qty: 2 }], leave_on: day(0), discount_percent: 30 });
      const { data } = await documents.loadRecord(c, "EXTRA_CHARGE_SIMULATION", sim.extra_charge_simulation_id);
      expect(data).toMatchObject({ number: null, client: null, total: sim.result.total, discount: { percent: 30 }, totals: { total_ttc: sim.result.discount.total_with_vat } });
      // One saved before the paper said it kept the discount without its VAT.
      await c.query("UPDATE extra_charge_simulation SET computed_charges = computed_charges #- '{result,discount,vat}' #- '{result,discount,total_with_vat}' WHERE extra_charge_simulation_id = $1", [sim.extra_charge_simulation_id]);
      expect((await documents.loadRecord(c, "EXTRA_CHARGE_SIMULATION", sim.extra_charge_simulation_id)).data).toEqual(data);
      const old = await one("INSERT INTO extra_charge_simulation (shipping_line, containers, computed_charges, total_ht, total_amount, currency) VALUES ('Old', '[]', '{\"rows\": []}', 1, 1, 'XAF') RETURNING extra_charge_simulation_id AS id");
      await expect(documents.loadRecord(c, "EXTRA_CHARGE_SIMULATION", old.id)).rejects.toMatchObject({ code: "OLD_SIMULATION" });
    });
  });

  describe("on a quotation", () => {
    it("opens a draft of the file's client with the charges at exact cost and the supplier's VAT", async () => {
      const id = await openFile();
      const { quotation_id: q } = await papers.putOnQuotation(c, { dossierId: id }, {});
      const got = await quotations.get(c, q);
      const { result } = await service.estimateFile(c, id);
      expect(got).toMatchObject({ status: "DRAFT", dossier_id: id, client_id: clientId, currency: "XAF" });
      expect(got.lines).toHaveLength(result.charges.filter((x) => x.amount > 0).length);
      const demurrage = got.lines.find((l) => l.dictionary_item_id === item.DEMURRAGE);
      const amount = await charge(id, "DEMURRAGE");
      expect(Number(demurrage.unit_price)).toBe(amount);
      expect(Number(demurrage.unit_cost)).toBe(amount);
      expect(demurrage).toMatchObject({ is_disbursement: true, tax_code_id: null });
      expect(Number(demurrage.supplier_vat_amount)).toBe(Math.round(amount * 0.1925));
      expect(Math.abs(Number(got.total_ttc) - result.total_with_vat)).toBeLessThan(4);
    });

    it("adds them to a draft beside what it says, and writes them again on the same lines", async () => {
      const id = await openFile();
      const draft = await quotations.createDraft(c, { data: { client_id: clientId, lines: [{ dictionary_item_id: other, label: "Handling", qty: 1, unit_price: 90000, unit_cost: 90000, is_disbursement: true }] }, actor: {} });
      await papers.putOnQuotation(c, { dossierId: id, quotationId: draft.quotation_id }, {});
      const once = (await quotations.get(c, draft.quotation_id)).lines;
      expect(once[0]).toMatchObject({ label: "Handling" });
      await service.saveOnFile(c, id, { leave_on: day(9) });
      await papers.putOnQuotation(c, { dossierId: id, quotationId: draft.quotation_id }, {});
      const twice = (await quotations.get(c, draft.quotation_id)).lines;
      expect(twice).toHaveLength(once.length);
      expect(Number(twice.find((l) => l.dictionary_item_id === item.DEMURRAGE).unit_price)).toBe(await charge(id, "DEMURRAGE"));
    });

    it("quotes the simulator's figures before there is a file, at the full price", async () => {
      const question = { rate_provider_id: maersk, port_place_id: douala, zone: "CITY", arrived_on: day(-30), containers: [{ container_type_ref_id: box40, qty: 1 }], leave_on: day(0), discount_percent: 40 };
      const { quotation_id: q } = await papers.putOnQuotation(c, { question, clientId }, {});
      const full = await service.estimate(c, { ...question, discount_percent: null });
      const got = await quotations.get(c, q);
      expect(got.dossier_id).toBeNull();
      expect(got.lines.reduce((s, l) => s + Number(l.unit_price), 0)).toBe(full.total);
    });

    it("has nothing to quote while the containers are free", async () => {
      const id = await openFile({ ata: day(0) });
      await expect(papers.putOnQuotation(c, { dossierId: id }, {})).rejects.toMatchObject({ code: "NOTHING_CHARGED" });
    });
  });
});
