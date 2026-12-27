"use strict";
/**
 * A request is WON through ONE function (src/modules/sales/quote_request/
 * quote_request.win.js; doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §5.2), whether a
 * quotation was accepted or a person pressed Mark Won. These are the rules that
 * make it safe to run from an at-least-once outbox:
 *
 *   · the row is locked FOR UPDATE before anything is read, and a request
 *     already won with its file is left alone (a retry opens no second file);
 *   · the file and the request's link to it commit together, and the file's
 *     milestones are set up only AFTER that commit;
 *   · a tenant rule the row cannot meet (making the client, opening the file)
 *     rolls back that step under a savepoint and is reported, never failing
 *     the win the client already made;
 *   · the notices are written in the same transaction and none of them, a bug
 *     included, can undo the win; what the owner reads about Finance is what
 *     really happened (E2E-44);
 *   · Mark Won is refused on a lost request; an acceptance is not;
 *   · Open File on a won request with no file tries that step again (E2E-42).
 *
 * The repos, the lead service and the operations-file service are mocked; the
 * database's own behaviour under concurrency is tests/integration/
 * sales-lean-revamp.test.js's.
 */
jest.mock("../../src/modules/sales/quote_request/quote_request.repo");
jest.mock("../../src/modules/operations/operations_file/operations_file.service", () => ({
  openForWin: jest.fn(),
  initializeCreated: jest.fn(async () => undefined),
}));
jest.mock("../../src/modules/sales/lead/lead.service", () => ({ makeClient: jest.fn() }));
jest.mock("../../src/modules/notification/notification.service", () => ({ notify: jest.fn(async () => null) }));
jest.mock("../../src/modules/sales/lead/lead.repo", () => ({ firstCeo: jest.fn(async () => "CEO-1") }));
jest.mock("../../src/modules/master/party-lifecycle.service", () => ({ remindToCompleteDraft: jest.fn() }));
jest.mock("../../src/modules/sales/quote_request/quote_request.shipment-start", () => ({ applyToFile: jest.fn(async () => ({})) }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async () => undefined),
  resolveActorId: async (_c, id) => id || null,
}));

const repo = require("../../src/modules/sales/quote_request/quote_request.repo");
const dossierSvc = require("../../src/modules/operations/operations_file/operations_file.service");
const leads = require("../../src/modules/sales/lead/lead.service");
const { notify } = require("../../src/modules/notification/notification.service");
const { AppError } = require("../../src/utils/errors");
const costingAsks = require("../../src/modules/costing/costing_request/costing_request.service");
const costingSheets = require("../../src/modules/costing/costing/costing.service");
const inCharge = require("../../src/modules/operations/operations_file/operations_file.in_charge");
const lifecycle = require("../../src/modules/master/party-lifecycle.service");
const { emitEvent } = require("../../src/shared/events/emit");
const { win, openFile, routeOf, draftSentence } = require("../../src/modules/sales/quote_request/quote_request.win");
const handler = require("../../src/orchestration/handlers/quotation-accepted-win-request");

const QR = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const ENTITY = "33333333-3333-4333-8333-333333333333";
const FILE = "44444444-4444-4444-8444-444444444444";
const CLIENT = "55555555-5555-4555-8555-555555555555";

/** A client that records every statement and answers the few the win reads. */
function makeClient({ request, lead = { lead_id: LEAD, company_name: "Sahel Traders", client_id: null, entity_id: ENTITY, owner_user_id: "U1" } }) {
  const calls = [];
  let inTransaction = false;
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      const text = String(sql).trim();
      const verb = text.split(/\s+/)[0].toUpperCase();
      calls.push(text);
      if (verb === "SAVEPOINT" && !inTransaction && /praxis_tx_probe/.test(text)) throw Object.assign(new Error("no transaction"), { code: "25P01" });
      if (verb === "BEGIN") inTransaction = true;
      if (verb === "COMMIT" || verb === "ROLLBACK") inTransaction = false;
      if (/FROM quote_request WHERE quote_request_id = \$1 FOR UPDATE/.test(text)) return { rows: request ? [request] : [] };
      if (/FROM lead WHERE lead_id/.test(text)) return { rows: [lead] };
      if (/FROM quotation WHERE quotation_id/.test(text)) return { rows: [{ quotation_id: params[0], quote_request_id: QR, status: "ACCEPTED" }] };
      return { rows: [] };
    }),
  };
}

const openRequest = (extra = {}) => ({
  quote_request_id: QR, lead_id: LEAD, stage: "QUOTED", dossier_id: null,
  client_id: null, entity_id: null, service_type_id: null, title: "Reefers to Douala",
  incoterm: "CIF", origin_location: "Antwerp", destination_location: "Douala",
  estimated_weight: "12000", cargo_description: "Frozen fish", owner_user_id: "U1", ...extra,
});

const verbs = (c) => c.calls.map((x) => x.split(/\s+/)[0].toUpperCase());
/** The notice the owner reads. */
const ownerNotice = () => notify.mock.calls[0][1];
/** What `openForWin` answers: the file, and what is left for Operations. */
const openedFile = (left = {}) => ({
  dossier: { dossier_id: FILE, ref: "IMP-2026-0007" },
  left: { to_pin: [], to_fill: [], dropped: [], ...left },
  containers: [],
});

/** The row as the repo holds it: updates land, and a re-read sees them. */
let stored;
beforeEach(() => {
  jest.clearAllMocks();
  stored = openRequest();
  repo.update.mockImplementation(async (_c, id, f) => { stored = { ...stored, quote_request_id: id, ...f }; return stored; });
  // Make Client ties the row's requests to the new client.
  repo.get.mockImplementation(async () => ({ ...stored, client_id: stored.client_id || CLIENT }));
  repo.defaultEntityId.mockResolvedValue(null);
  leads.makeClient.mockResolvedValue({ client_id: CLIENT, created: true });
  dossierSvc.openForWin.mockResolvedValue(openedFile());
  lifecycle.remindToCompleteDraft.mockResolvedValue({ told: ["F1"], names: ["Clarisse Ndongo"], finance: true });
});

describe("the win", () => {
  test("E2E-15: a website client missing NIU, RCCM and phone is made as a draft, the file opens, and Finance is asked, by name", async () => {
    leads.makeClient.mockResolvedValue({ client_id: CLIENT, created: true, still_required: ["NIU", "RCCM", "Phone"] });
    const c = makeClient({ request: openRequest() });
    const out = await win(c, { id: QR, via: "QUOTATION", quotationId: "Q1", actor: {} });
    expect(out).toMatchObject({ dossier_id: FILE, client_id: CLIENT, client_still_required: ["NIU", "RCCM", "Phone"], client_pending: null });
    expect(lifecycle.remindToCompleteDraft).toHaveBeenCalledWith(c, expect.objectContaining({
      clientId: CLIENT, clientName: "Sahel Traders", stillRequired: ["NIU", "RCCM", "Phone"], fileRef: "IMP-2026-0007",
      fallbackUserIds: ["U1"],
    }));
    expect(ownerNotice().body).toBe(
      "Operations file IMP-2026-0007 is open. The client was created as a draft. Clarisse Ndongo was asked to complete NIU, RCCM and Phone before the first invoice.",
    );
  });

  test("E2E-44: the owner never reads that Finance was asked when nobody was", async () => {
    leads.makeClient.mockResolvedValue({ client_id: CLIENT, created: true, still_required: ["NIU"] });
    // The reminder went to the deal's owner, for want of anyone in Finance.
    lifecycle.remindToCompleteDraft.mockResolvedValueOnce({ told: ["U1"], names: ["Paul Ekambi"], finance: false });
    await win(makeClient({ request: openRequest() }), { id: QR, actor: {} });
    expect(ownerNotice().body).toMatch(/Nobody in Finance could be asked, so please have NIU completed before the first invoice\.$/);
    // Or it could not be sent at all.
    notify.mockClear();
    lifecycle.remindToCompleteDraft.mockRejectedValueOnce(new Error("notice table is gone"));
    const c = makeClient({ request: openRequest() });
    const out = await win(c, { id: QR, actor: {} });
    expect(out.dossier_id).toBe(FILE);
    expect(c.calls).toContain("ROLLBACK TO SAVEPOINT win_ask_finance");
    expect(ownerNotice().body).toMatch(/Nobody in Finance could be asked/);
  });

  test("the sentence names three people at most, and says nothing when nothing is missing", () => {
    const asked = (names) => ({ names, finance: true });
    expect(draftSentence([], asked(["A"]))).toBeNull();
    expect(draftSentence(["NIU", "Phone"], asked(["A", "B"]))).toBe("The client was created as a draft. A and B were asked to complete NIU and Phone before the first invoice.");
    expect(draftSentence(["NIU"], asked(["A", "B", "C", "D", "E"]))).toMatch(/A, B and 3 others were asked/);
  });

  test("a deal with no owner anywhere tells the company's owner, then the CEO, and a notice that fails never undoes the win", async () => {
    await win(makeClient({ request: openRequest({ owner_user_id: null }) }), { id: QR, actor: {} });
    expect(ownerNotice().userId).toBe("U1"); // the company's own owner
    notify.mockClear();
    stored = openRequest({ owner_user_id: null });
    await win(makeClient({ request: openRequest({ owner_user_id: null }), lead: { lead_id: LEAD, company_name: "Sahel Traders", client_id: null, entity_id: ENTITY, owner_user_id: null } }), { id: QR, actor: {} });
    expect(ownerNotice().userId).toBe("CEO-1");
    notify.mockRejectedValueOnce(new Error("bug in a notice"));
    const c = makeClient({ request: openRequest() });
    await expect(win(c, { id: QR, actor: {} })).resolves.toMatchObject({ dossier_id: FILE });
    expect(c.calls).toContain("ROLLBACK TO SAVEPOINT win_tell_owner");
    expect(verbs(c)).toContain("COMMIT");
  });

  test("E2E-37: shipment answers the client gave before the file opened are put on it", async () => {
    const starter = require("../../src/modules/sales/quote_request/quote_request.shipment-start");
    const answers = { cargo_ready_date: "2026-12-20", pickup_contact_name: "Paul Ewane" };
    stored = openRequest({ shipment_start: answers });
    const c = makeClient({ request: openRequest({ shipment_start: answers }) });
    await win(c, { id: QR, via: "QUOTATION", actor: {} });
    expect(starter.applyToFile).toHaveBeenCalledWith(c, expect.objectContaining({ dossierId: FILE, answers }));
  });

  test("wins the request, makes the client, opens the file from the request, and tells the owner", async () => {
    const c = makeClient({ request: openRequest() });
    const out = await win(c, { id: QR, via: "QUOTATION", quotationId: "Q1", actor: {} });

    expect(repo.update.mock.calls[0][2]).toMatchObject({ stage: "WON", lost_reason_code: null });
    // No intake status kept in step any more (PR 7 dropped the column).
    expect(repo.update.mock.calls[0][2]).not.toHaveProperty("status");
    expect(leads.makeClient).toHaveBeenCalledWith(c, expect.objectContaining({ id: LEAD, strict: false }));
    const data = dossierSvc.openForWin.mock.calls[0][1].data;
    expect(data).toMatchObject({
      entity_id: ENTITY, client_id: CLIENT, title: "Reefers to Douala", owner_sales_id: "U1",
      incoterm: "CIF", pol: "Antwerp", pod: "Douala", gross_weight: 12000, weight_unit: "KG", commodity_desc: "Frozen fish",
    });
    expect(repo.update).toHaveBeenCalledWith(c, QR, { dossier_id: FILE });
    expect(out).toMatchObject({ dossier_id: FILE, client_id: CLIENT, file_pending: null, client_pending: null, already: false });
    expect(ownerNotice()).toMatchObject({
      userId: "U1", priority: "NORMAL", title: "Sahel Traders: request won",
      url: `/sales/leads/${LEAD}?request=${QR}`,
      // Written with the win, sent only once the win has committed.
      confirmCommitted: true,
    });
    expect(verbs(c).lastIndexOf("COMMIT")).toBeGreaterThan(verbs(c).lastIndexOf("RELEASE"));
  });

  test("OPS-4: the place of collection, the commodity and the warehouse go on the file", async () => {
    stored = openRequest({ incoterm: "EXW", collection_location: "Factory gate, Antalya", delivery_location: "Bonanjo, Douala", warehouse_location: "Shed 4", cargo_description: "Ceramic tiles\nOn pallets" });
    await win(makeClient({ request: stored }), { id: QR, actor: {} });
    const [, asked] = dossierSvc.openForWin.mock.calls[0];
    expect(asked.data).toMatchObject({ incoterm: "EXW", place_receipt: "Factory gate, Antalya", place_delivery: "Bonanjo, Douala", commodity: "Ceramic tiles", commodity_desc: "Ceramic tiles\nOn pallets" });
    expect(asked.ifAsked).toEqual({ warehouse_location: "Shed 4" });
  });

  describe("OPS-5: the file starts with the operations person who did the costing", () => {
    const opened = async ({ officer = null, preparer = null, able = true } = {}) => {
      jest.spyOn(costingAsks, "officerFor").mockResolvedValue(officer);
      jest.spyOn(costingSheets, "preparerForRequest").mockResolvedValue(preparer);
      jest.spyOn(inCharge, "canBe").mockResolvedValue(able);
      jest.spyOn(inCharge, "assertCanBe").mockResolvedValue(undefined);
      await win(makeClient({ request: openRequest() }), { id: QR, actor: {} });
      return dossierSvc.openForWin.mock.calls[0][1].data.owner_ops_id;
    };
    afterEach(() => jest.restoreAllMocks());

    test("the officer who had it to price, else whoever prepared the costing", async () => {
      await expect(opened({ officer: "ops1", preparer: "ops2" })).resolves.toBe("ops1");
      dossierSvc.openForWin.mockClear();
      await expect(opened({ preparer: "ops2" })).resolves.toBe("ops2");
    });

    test("nobody, rather than the salesperson, somebody who cannot hold a file, or a guess", async () => {
      for (const x of [{ preparer: "U1" }, { officer: "gone", able: false }, {}]) {
        dossierSvc.openForWin.mockClear();
        await expect(opened(x)).resolves.toBeUndefined();
      }
    });

    test("a failure to find them opens the file all the same", async () => {
      jest.spyOn(costingAsks, "officerFor").mockRejectedValue(new Error("no such table"));
      const out = await win(makeClient({ request: openRequest() }), { id: QR, actor: {} });
      expect(out.dossier_id).toBe(FILE);
    });
  });

  test("E2E-46: the boxes, packages and volume the client gave go on the file with everything else", async () => {
    const containers = [{ size: "40HC", count: 3 }];
    stored = openRequest({ containers, package_count: 1240, volume_cbm: "68.5", delivery_location: "Rue Pau, Akwa, Douala" });
    const c = makeClient({ request: stored });
    await win(c, { id: QR, actor: {} });
    const [, asked] = dossierSvc.openForWin.mock.calls[0];
    expect(asked.containers).toEqual(containers);
    expect(asked.data).toMatchObject({ package_count: 1240, volume_cbm: 68.5, place_delivery: "Rue Pau, Akwa, Douala" });
  });

  test("E2E-42: what Operations still have to do travels with the win", async () => {
    const toPin = [{ key: "place_delivery", label_en: "Place of delivery", label_fr: "Lieu de livraison", value: "Rue Pau, Akwa, Douala" }];
    dossierSvc.openForWin.mockResolvedValueOnce(openedFile({ to_pin: toPin }));
    const out = await win(makeClient({ request: openRequest() }), { id: QR, actor: {} });
    expect(out).toMatchObject({ dossier_id: FILE, dossier_ref: "IMP-2026-0007", file_pending: null, file_left: { to_pin: toPin } });
  });

  test("the file's milestones are set up only AFTER the win commits", async () => {
    const c = makeClient({ request: openRequest() });
    dossierSvc.initializeCreated.mockImplementationOnce(async () => {
      expect(c.calls.map((s) => s.split(/\s+/)[0].toUpperCase())).toContain("COMMIT");
    });
    await win(c, { id: QR, actor: {} });
    expect(dossierSvc.initializeCreated).toHaveBeenCalledTimes(1);
  });

  test("a request already won with its file is left alone: a retry opens no second file", async () => {
    const c = makeClient({ request: openRequest({ stage: "WON", dossier_id: FILE, settled_at: "2026-11-17" }) });
    const out = await win(c, { id: QR, via: "QUOTATION", actor: {} });
    expect(out.already).toBe(true);
    expect(dossierSvc.openForWin).not.toHaveBeenCalled();
    expect(repo.update).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(c.calls[0]).toMatch(/SAVEPOINT praxis_tx_probe|BEGIN/);
    expect(c.calls.some((s) => /FOR UPDATE/.test(s))).toBe(true);
  });

  test("a won request whose file could not open gets its file on the next delivery, and is not won twice", async () => {
    const c = makeClient({ request: openRequest({ stage: "WON", dossier_id: null, settled_at: "2026-11-17", client_id: CLIENT }), lead: { lead_id: LEAD, client_id: CLIENT, entity_id: ENTITY } });
    await win(c, { id: QR, via: "QUOTATION", actor: {} });
    expect(dossierSvc.openForWin).toHaveBeenCalledTimes(1);
    expect(repo.update.mock.calls.map((x) => x[2])).toEqual([{ dossier_id: FILE }]);
  });

  test("a win tried again that still opens no file repeats no notice and no 'won' in the trail", async () => {
    dossierSvc.openForWin.mockRejectedValueOnce(new AppError("COMPLIANCE_BLOCKED", "This client is on hard block", 409));
    const c = makeClient({ request: openRequest({ stage: "WON", dossier_id: null, settled_at: "2026-11-17", client_id: CLIENT }), lead: { lead_id: LEAD, client_id: CLIENT, entity_id: ENTITY } });
    const out = await win(c, { id: QR, via: "QUOTATION", actor: {} });
    expect(out.file_pending).toMatchObject({ code: "COMPLIANCE_BLOCKED" });
    expect(notify).not.toHaveBeenCalled();
    expect(emitEvent).not.toHaveBeenCalled();
  });

  test("a file the tenant's rules refuse rolls back that step alone, and the owner is told what stops it and what to press", async () => {
    dossierSvc.openForWin.mockRejectedValueOnce(new AppError("COMPLIANCE_BLOCKED", "This client is on hard block", 409));
    const c = makeClient({ request: openRequest() });
    const out = await win(c, { id: QR, actor: {} });
    expect(c.calls).toEqual(expect.arrayContaining(["SAVEPOINT win_open_file", "ROLLBACK TO SAVEPOINT win_open_file"]));
    expect(out.file_pending).toMatchObject({ code: "COMPLIANCE_BLOCKED" });
    expect(out.request.stage).toBe("WON");
    expect(dossierSvc.initializeCreated).not.toHaveBeenCalled();
    expect(ownerNotice()).toMatchObject({
      priority: "HIGH",
      body: "The operations file is not open yet: This client is on hard block. Press Open File on the request when this is settled.",
    });
  });

  test("the file belongs to the company named, else the request's, the lead's, then the main one; with none, it waits", async () => {
    const noEntity = { lead_id: LEAD, company_name: "Sahel Traders", client_id: CLIENT, entity_id: null, owner_user_id: "U1" };
    repo.defaultEntityId.mockResolvedValue("MAIN");
    await win(makeClient({ request: openRequest(), lead: noEntity }), { id: QR, actor: {} });
    expect(dossierSvc.openForWin.mock.calls[0][1].data.entity_id).toBe("MAIN");
    repo.defaultEntityId.mockResolvedValue(null);
    const out = await win(makeClient({ request: openRequest(), lead: noEntity }), { id: QR, actor: {} });
    expect(out.file_pending).toMatchObject({ code: "ENTITY_REQUIRED" });
    expect(dossierSvc.openForWin).toHaveBeenCalledTimes(1);
  });

  test("a client the tenant's rules refuse is reported, and the file still opens", async () => {
    leads.makeClient.mockRejectedValueOnce(new AppError("REQUIRED_FIELDS_MISSING", "Missing required field(s): phone", 422));
    const c = makeClient({ request: openRequest() });
    const out = await win(c, { id: QR, actor: {} });
    expect(c.calls).toEqual(expect.arrayContaining(["ROLLBACK TO SAVEPOINT win_make_client"]));
    expect(out.client_pending).toMatchObject({ code: "REQUIRED_FIELDS_MISSING" });
    expect(out.dossier_id).toBe(FILE);
  });

  test("a fault that is not a refusal rolls the whole win back, for the outbox to retry", async () => {
    dossierSvc.openForWin.mockRejectedValueOnce(new Error("connection reset"));
    const c = makeClient({ request: openRequest() });
    await expect(win(c, { id: QR, actor: {} })).rejects.toThrow("connection reset");
    expect(c.calls).toContain("ROLLBACK");
    expect(c.calls).not.toContain("COMMIT");
  });

  test("Mark Won is refused on a lost request; an acceptance wins it", async () => {
    const lost = openRequest({ stage: "LOST", settled_at: "2026-11-01", lost_reason_code: "PRICE" });
    await expect(win(makeClient({ request: lost }), { id: QR, via: "MANUAL", actor: {} })).rejects.toMatchObject({ code: "REQUEST_SETTLED" });
    const out = await win(makeClient({ request: lost }), { id: QR, via: "QUOTATION", actor: {} });
    expect(out.request.stage).toBe("WON");
  });

  test("the file carries only what the request holds: 'Not sure' is not a term", () => {
    expect(routeOf({ incoterm: "TBD" })).toEqual({});
    expect(routeOf({ incoterm: "N/A", origin_location: "Kribi" })).toEqual({ pol: "Kribi" });
  });
});

describe("Open File, on a won request that has none (E2E-42)", () => {
  const won = (extra = {}) => openRequest({ stage: "WON", dossier_id: null, settled_at: "2026-11-17", client_id: CLIENT, ...extra });
  const asClient = { lead_id: LEAD, company_name: "Sahel Traders", client_id: CLIENT, entity_id: null, owner_user_id: "U1" };

  test("opens it under the company chosen, and links it to the request", async () => {
    stored = won();
    const out = await openFile(makeClient({ request: won(), lead: asClient }), { id: QR, entityId: ENTITY, actor: { user_id: "U1" } });
    expect(dossierSvc.openForWin.mock.calls[0][1].data.entity_id).toBe(ENTITY);
    expect(out).toMatchObject({ dossier_id: FILE, dossier_ref: "IMP-2026-0007" });
    expect(repo.update).toHaveBeenCalledWith(expect.anything(), QR, { dossier_id: FILE });
  });

  test("is refused on a request that is not won, and throws what still stops it", async () => {
    stored = openRequest();
    await expect(openFile(makeClient({ request: openRequest() }), { id: QR, actor: {} })).rejects.toMatchObject({ code: "REQUEST_NOT_WON", status: 409 });
    stored = won();
    await expect(openFile(makeClient({ request: won(), lead: asClient }), { id: QR, actor: {} })).rejects.toMatchObject({ code: "ENTITY_REQUIRED", status: 422 });
    dossierSvc.openForWin.mockRejectedValueOnce(new AppError("COMPLIANCE_BLOCKED", "This client is on hard block", 409));
    await expect(openFile(makeClient({ request: won(), lead: asClient }), { id: QR, entityId: ENTITY, actor: {} })).rejects.toMatchObject({ code: "COMPLIANCE_BLOCKED", status: 409 });
  });
});

describe("quotation.accepted:win-request", () => {
  test("is the handler on quotation.accepted, and wins the request the quotation answers", async () => {
    expect(handler.eventKey).toBe("quotation.accepted");
    expect(handler.handlerKey).toBe("quotation.accepted:win-request");
    const c = makeClient({ request: openRequest() });
    const out = await handler.run(c, { entity_ref: "quotation:Q1" });
    expect(out).toMatchObject({ won: true, dossier_id: FILE });
  });

  test("delivered twice, it opens one file", async () => {
    const first = makeClient({ request: openRequest() });
    await handler.run(first, { entity_ref: "quotation:Q1" });
    const second = makeClient({ request: openRequest({ stage: "WON", dossier_id: FILE, settled_at: "2026-11-17" }) });
    const out = await handler.run(second, { entity_ref: "quotation:Q1" });
    expect(out.won).toBe(false);
    expect(dossierSvc.openForWin).toHaveBeenCalledTimes(1);
  });

  test("a quotation that answers no request has nothing to win", async () => {
    const c = { query: jest.fn(async () => ({ rows: [{ quotation_id: "Q2", quote_request_id: null, status: "ACCEPTED" }] })) };
    await expect(handler.run(c, { entity_ref: "quotation:Q2" })).resolves.toEqual({ skipped: "answers no request" });
  });

  test("the retired opportunity hand-off is not registered any more", () => {
    const registry = require("../../src/orchestration/registry");
    require("../../src/orchestration/handlers");
    expect(registry.getHandlers("opportunity.won")).toEqual([]);
    expect(registry.getHandlers("quotation.accepted").map((h) => h.handlerKey)).toContain("quotation.accepted:win-request");
  });
});
