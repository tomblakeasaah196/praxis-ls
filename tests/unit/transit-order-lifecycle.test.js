/**
 * Transit order (MOD-30) — the defects this module was rebuilt to fix.
 *
 * Every block below pins a specific finding rather than exercising a method for
 * coverage's sake:
 *
 *   G23     free-text cargo lines were silently dropped
 *   10692    a number was burned before anyone committed to anything
 *   10692    nothing recorded the client's signature, and lodging did not need one
 *   10693    a DRAFT order ticked a client-visible "declaration lodged" milestone
 *   legacy  the Certificate of Origin box could be printed but never ticked
 *   legacy  a declared value carried no currency
 *
 * The repo and the shared services are mocked: these are decisions, and a
 * decision should be testable without a Postgres.
 */
"use strict";

const mockEmit = jest.fn();
const mockAudit = jest.fn();
const mockAllocate = jest.fn();
const mockCapture = jest.fn();
const mockSnapshotOnto = jest.fn();
const mockForDossier = jest.fn();
const mockAnswerFor = jest.fn();

jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: (...a) => mockEmit(...a),
  audit: (...a) => mockAudit(...a),
  resolveActorId: jest.fn(),
}));
jest.mock("../../src/services/documents/numbering.service", () => ({
  allocate: (...a) => mockAllocate(...a),
  companyToday: async () => "2026-07-22",
}));
jest.mock("../../src/services/documents/document.service", () => ({
  capture: (...a) => mockCapture(...a),
}));
jest.mock(
  "../../src/modules/operations/shipment_details/shipment_details.service",
  () => ({
    snapshotOnto: (...a) => mockSnapshotOnto(...a),
    forDossier: (...a) => mockForDossier(...a),
    answerFor: (...a) => mockAnswerFor(...a),
  }),
);

const repo = require("../../src/modules/operations/transit_order/transit_order.repo");
const service = require("../../src/modules/operations/transit_order/transit_order.service");
const rules = require("../../src/modules/operations/transit_order/transit_order.rules");

/**
 * A connection with no transaction open: Postgres refuses the savepoint
 * `atomically` tries first, so the service opens one, and commits or rolls it
 * back itself.
 */
const fakeClient = () => (({
  query: jest.fn(async (sql) => {
    if (/^SAVEPOINT/.test(String(sql))) throw Object.assign(new Error("no transaction is open"), { code: "25P01" });
    return { rows: [] };
  }),
}));

const ORDER = {
  transit_order_id: "to-1",
  dossier_id: "d-1",
  entity_id: "e-1",
  status: "DRAFT",
  ot_number: null,
  customs_regime: "IM4",
  service_direction: "IMPORT",
  declared_value: 47250,
  declared_currency: "EUR",
  declared_fx_to_xaf: 655.957,
  insurance_type: "CLIENT",
  surveyor_party: "CLIENT",
  signature_vault_id: null,
  submitted_docs: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAllocate.mockResolvedValue({ number: "SLAS-TRO-2026-0019" });
  mockForDossier.mockResolvedValue({ facets: {} });
  jest.spyOn(repo, "getFull").mockImplementation(async (_c, id) => ({ ...ORDER, transit_order_id: id }));
  jest.spyOn(repo, "listLines").mockResolvedValue([{ label: "Pump parts", packages: 1 }]);
});
afterEach(() => jest.restoreAllMocks());

/* ── G23 ─────────────────────────────────────────────────────────────────── */

describe("G23 — a free-text cargo line survives the round trip", () => {
  /**
   * The regression, precisely: the service did
   *
   *     if (!l || !l.inventory_item_id) continue;
   *
   * while the validator marked `inventory_item_id` OPTIONAL. So the commonest
   * payload a forwarding order carries returned 201 with an allocated number, a
   * captured document, and zero lines — no error, no warning. The table's
   * `label` is NOT NULL and (until 0477) had no `inventory_item_id` at all, so
   * the filter guarded a column the table did not carry.
   */
  it("stores a line that has a description and no catalogue item", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "dossierBrief").mockResolvedValue({ dossier_id: "d-1", ref: "SL67", entity_id: "e-1" });
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(null);
    jest.spyOn(repo, "insertTO").mockResolvedValue({ ...ORDER });
    jest.spyOn(repo, "deleteLines").mockResolvedValue({});
    const insertLine = jest.spyOn(repo, "insertLine").mockImplementation(async (_c, d) => d);

    await service.create(c, {
      dossierId: "d-1",
      lines: [{ label: "30 sacs ciment", packages: 30, value_amount: 450000 }],
    });

    expect(insertLine).toHaveBeenCalledTimes(1);
    expect(insertLine.mock.calls[0][1]).toMatchObject({
      label: "30 sacs ciment",
      packages: 30,
      value_amount: 450000,
      inventory_item_id: null,
      line_no: 1,
    });
  });

  it("rejects a line with no description instead of silently dropping it", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "dossierBrief").mockResolvedValue({ dossier_id: "d-1", ref: "SL67", entity_id: "e-1" });
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(null);
    jest.spyOn(repo, "insertTO").mockResolvedValue({ ...ORDER });
    jest.spyOn(repo, "deleteLines").mockResolvedValue({});
    jest.spyOn(repo, "insertLine").mockResolvedValue({});

    await expect(service.create(c, {
      dossierId: "d-1",
      lines: [{ label: "   ", packages: 1 }],
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    // Silence was the bug; a rollback with a named field is the fix.
    expect(c.query).toHaveBeenCalledWith("ROLLBACK");
  });
});

/* ── numbering ───────────────────────────────────────────────────────────── */

describe("10692 — a number is burned at issue, never at draft", () => {
  /**
   * Legacy rendered `$nextOtNumber` into the form on page load and re-derived it
   * with `MAX(ot_number_sequence) + 1` on save. Abandoning the form left a hole
   * in a sequence customs officers read; two operators printed the same number.
   */
  it("creating a draft allocates nothing", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "dossierBrief").mockResolvedValue({ dossier_id: "d-1", ref: "SL67", entity_id: "e-1" });
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(null);
    jest.spyOn(repo, "insertTO").mockResolvedValue({ ...ORDER });
    jest.spyOn(repo, "deleteLines").mockResolvedValue({});

    await service.create(c, { dossierId: "d-1" });

    expect(mockAllocate).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
    expect(repo.insertTO.mock.calls[0][1]).toMatchObject({ status: "DRAFT", ot_number: null });
  });

  it("an incomplete order cannot be issued, and burns no number when refused", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, service_direction: null, declared_value: null });

    await expect(service.issue(c, { id: "to-1" })).rejects.toMatchObject({ code: "INCOMPLETE" });
    // Asserted BEFORE allocation, which is the ordering that matters.
    expect(mockAllocate).not.toHaveBeenCalled();
  });

  it("a complete order that nobody approved burns no number either", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER });

    await expect(service.issue(c, { id: "to-1" })).rejects.toMatchObject({ code: "PAPER_NOT_APPROVED" });
    expect(mockAllocate).not.toHaveBeenCalled();
  });

  it("issuing allocates the number, freezes the shipment facts and captures the document", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, approval_state: "APPROVED" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER, status: "ISSUED" });

    await service.issue(c, { id: "to-1", actor: { user_id: "u-1" } });

    expect(update.mock.calls[0][2]).toMatchObject({ status: "ISSUED", ot_number: "SLAS-TRO-2026-0019" });
    // 0661 — the reprint must match the copy the client signed.
    expect(mockSnapshotOnto).toHaveBeenCalledWith(c, { table: "transit_order", id: "to-1", dossierId: "d-1" });
    expect(mockCapture).toHaveBeenCalled();
  });
});

/* ── the signature ───────────────────────────────────────────────────────── */

describe("10692 — the client's signature is the authorisation to declare", () => {
  it("refuses to lodge a declaration with no signed copy attached", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "SIGNED", signature_vault_id: null });

    await expect(service.lodge(c, { id: "to-1", declarationRef: "D-4471" }))
      .rejects.toMatchObject({ code: "NO_SIGNED_COPY" });
  });

  it("refuses to mark an order signed without the scan", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "ISSUED" });

    await expect(service.sign(c, { id: "to-1" })).rejects.toMatchObject({ code: "NO_SIGNED_COPY" });
  });

  it("lodges an order the client signed online, which has no scan", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "SIGNED", signature_request_id: "r-1" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER, status: "LODGED" });

    await service.lodge(c, { id: "to-1", declarationRef: "D-4471" });
    expect(update.mock.calls[0][2]).toMatchObject({ status: "LODGED" });
  });

  it("is signed by the client's online signature, and names it", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "ISSUED" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER, status: "SIGNED" });

    await service.signedOnline(c, { id: "to-1", requestId: "r-1", signedByName: "A. Client", signedAt: "2026-12-23T10:00:00Z" });
    expect(update.mock.calls[0][2]).toEqual({ status: "SIGNED", signature_request_id: "r-1", signed_by_name: "A. Client", signed_at: "2026-12-23T10:00:00Z" });
    expect(mockEmit).toHaveBeenCalledWith(c, expect.objectContaining({ eventTypeKey: "transit_order.signed" }));
  });

  it.each(["DRAFT", "SIGNED", "LODGED", "CANCELLED"])("leaves a %s order alone when an online signature arrives", async (status) => {
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status });
    const update = jest.spyOn(repo, "update");
    await expect(service.signedOnline(fakeClient(), { id: "to-1", requestId: "r-1" })).resolves.toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it("lodges with the declaration reference once a signed copy exists", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "SIGNED", signature_vault_id: "v-1" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER, status: "LODGED" });

    await service.lodge(c, { id: "to-1", declarationRef: "D-4471" });

    expect(update.mock.calls[0][2]).toMatchObject({ status: "LODGED", declaration_ref: "D-4471" });
    expect(mockEmit).toHaveBeenCalledWith(c, expect.objectContaining({ eventTypeKey: "transit_order.lodged" }));
  });

  describe("the file's own declaration number", () => {
    const files = require("../../src/modules/operations/operations_file/operations_file.repo");
    const lodge = async (status) => {
      jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "SIGNED", signature_vault_id: "v-1" });
      jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER, status: "LODGED" });
      jest.spyOn(files, "getForUpdate").mockResolvedValue({ dossier_id: "d-1", status });
      const write = jest.spyOn(files, "update").mockResolvedValue({});
      mockAnswerFor.mockReset().mockResolvedValue({ details_json: { declaration_no: "D-4471" } });
      await service.lodge(fakeClient(), { id: "to-1", declarationRef: "D-4471" });
      return write.mock.calls.map(([, id, patch]) => [id, patch]);
    };

    it("is filled from the lodging, so nobody types it twice", async () => {
      expect(await lodge("IN_PROGRESS")).toEqual([["d-1", { details_json: { declaration_no: "D-4471" } }]]);
      expect(mockAnswerFor).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ role: "CUSTOMS_REF", value: "D-4471" }));
    });

    it("is left alone on a file that is closed", async () => {
      expect(await lodge("COMPLETED")).toEqual([]);
    });
  });

  it("requires a declaration reference — an empty lodging records nothing", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "SIGNED", signature_vault_id: "v-1" });

    await expect(service.lodge(c, { id: "to-1" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

/* ── lifecycle ───────────────────────────────────────────────────────────── */

describe("lifecycle", () => {
  it("a LODGED order is final — it cannot be cancelled by editing a row", () => {
    // Withdrawing a filed declaration is a customs act with its own paperwork.
    expect(() => rules.assertTransition("LODGED", "CANCELLED")).toThrow(/final/i);
  });

  it("an order cannot skip from DRAFT straight to SIGNED", () => {
    expect(() => rules.assertTransition("DRAFT", "SIGNED")).toThrow(/DRAFT/);
  });

  it("cancelling requires a reason, so a gap in the number sequence explains itself", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "ISSUED", ot_number: "SLAS-TRO-2026-0019" });

    await expect(service.cancel(c, { id: "to-1" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("a cancelled order keeps its number — customs sequences are not re-used", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "ISSUED", ot_number: "SLAS-TRO-2026-0019" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER, status: "CANCELLED" });

    await service.cancel(c, { id: "to-1", reason: "Client withdrew the booking" });

    expect(update.mock.calls[0][2]).not.toHaveProperty("ot_number");
  });

  it("an issued order will not let its declared value be rewritten", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "ISSUED" });

    await expect(service.update(c, { id: "to-1", patch: { declared_value: 1 } }))
      .rejects.toMatchObject({ code: "LOCKED" });
  });

  it("nor does its departure date: it is unlocked first, with a reason", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "ISSUED" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER });

    await expect(service.update(c, { id: "to-1", patch: { departure_date: "2026-08-01" } }))
      .rejects.toMatchObject({ code: "LOCKED" });
    expect(update).not.toHaveBeenCalled();
  });
});

/* ── one order per file ──────────────────────────────────────────────────── */

describe("a file has one transit order", () => {
  const FILE = { dossier_id: "d-1", ref: "F-1", entity_id: "e-1" };
  const HAS = { transit_order_id: "to-9", ot_number: "TRO-2026-0018", status: "ISSUED" };

  it("a second one is refused, and the one it has is named", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "dossierBrief").mockResolvedValue(FILE);
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(HAS);
    const insert = jest.spyOn(repo, "insertTO").mockResolvedValue({ ...ORDER });

    await expect(service.create(c, { dossierId: "d-1" })).rejects.toMatchObject({
      code: "DUPLICATE_ORDER", status: 409, message: expect.stringContaining("TRO-2026-0018"), details: { existing: HAS },
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it("nothing a caller sends gets round it", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "dossierBrief").mockResolvedValue(FILE);
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(HAS);
    await expect(service.create(c, { dossierId: "d-1", allowDuplicate: true })).rejects.toMatchObject({ code: "DUPLICATE_ORDER" });
    const { schemas } = require("../../src/modules/operations/transit_order/transit_order.validator");
    expect(Object.keys(schemas.create.shape)).not.toContain("allow_duplicate");
  });

  it("the file is held before it is looked at, so two people cannot each give it one", async () => {
    const c = fakeClient();
    const asked = [];
    jest.spyOn(repo, "dossierBrief").mockResolvedValue(FILE);
    jest.spyOn(repo, "holdDossier").mockImplementation(async () => { asked.push("held"); });
    jest.spyOn(repo, "liveForDossier").mockImplementation(async () => { asked.push("looked"); return HAS; });
    await expect(service.create(c, { dossierId: "d-1" })).rejects.toMatchObject({ code: "DUPLICATE_ORDER" });
    expect(asked).toEqual(["held", "looked"]);
  });

  it("an order is not moved to a file that has one", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER });
    jest.spyOn(repo, "dossierBrief").mockResolvedValue({ ...FILE, dossier_id: "d-2", ref: "F-2", status: "OPEN" });
    const look = jest.spyOn(repo, "liveForDossier").mockResolvedValue(HAS);
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER });

    await expect(service.update(c, { id: "to-1", patch: { dossier_id: "d-2" } })).rejects.toMatchObject({ code: "DUPLICATE_ORDER" });
    expect(look).toHaveBeenCalledWith(expect.anything(), "d-2", { except: "to-1" });
    expect(update).not.toHaveBeenCalled();
  });

  it("the form is told when the file is chosen, before anything is typed", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "dossierForPrefill").mockResolvedValue({ dossier_id: "d-1" });
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(HAS);
    await expect(service.prefill(c, { dossier_id: "d-1" })).resolves.toMatchObject({ existing: HAS });
  });
});

/* ── the checklist ───────────────────────────────────────────────────────── */

describe("submitted documents", () => {
  /**
   * The legacy print template rendered a Certificat d'Origine box
   * (transit-order.php:737) that the form never offered, so it could be printed
   * but never ticked.
   */
  it("offers the certificate of origin the legacy form could print but never tick", () => {
    expect(rules.SUBMITTED_DOC_CODES.has("CERTIFICATE_OF_ORIGIN")).toBe(true);
  });

  it("accepts the legacy short codes so a mid-flight caller is not broken", () => {
    expect(rules.normaliseDocs(["BL", "PACKING"])).toEqual([
      { code: "BL_AWB" }, { code: "PACKING_LIST" },
    ]);
  });

  it("rejects an unknown code instead of storing a typo", () => {
    expect(() => rules.normaliseDocs(["NOT_A_DOC"])).toThrow(/not a known document type/i);
  });

  it("de-duplicates", () => {
    expect(rules.normaliseDocs(["INVOICE", "INVOICE"])).toEqual([{ code: "INVOICE" }]);
  });

  it("keeps every other document that was named, and each name once (TO-1)", () => {
    const other = (note) => ({ code: "OTHER", note });
    expect(rules.normaliseDocs([other("Fumigation certificate"), other("Health certificate"), other("fumigation certificate ")]))
      .toEqual([other("Fumigation certificate"), other("Health certificate")]);
  });
});

/* ── declared value ──────────────────────────────────────────────────────── */

describe("the declared value carries its currency", () => {
  /**
   * Legacy's cargo-value box was FREE TEXT with the placeholder
   * "e.g. 50.000 EUR" — the currency lived inside the string. The rebuild had a
   * bare numeric, which looks precise and is not: duty is assessed in XAF.
   */
  it("converts to XAF at the stated rate, in whole francs", () => {
    const v = rules.computeValues({ declared_value: 47250, declared_fx_to_xaf: 655.957 }, []);
    expect(v.declared_value_xaf).toBe(30993968); // 30,993,968.25
  });

  it("reports when the cargo lines do not sum to the declared value", () => {
    const v = rules.computeValues({ declared_value: 1000, declared_fx_to_xaf: 1 }, [
      { value_amount: 400 }, { value_amount: 300 },
    ]);
    expect(v.lines_total).toBe(700);
    expect(v.reconciles).toBe(false);
  });

  it("does not complain when no line values were entered at all", () => {
    const v = rules.computeValues({ declared_value: 1000, declared_fx_to_xaf: 1 }, [{ label: "x" }]);
    expect(v.reconciles).toBe(true);
  });
});

/* ── the milestone wiring ────────────────────────────────────────────────── */

describe("the file's declaration stage waits for the declaration being lodged (15757)", () => {
  const mockAdvance = jest.fn(async () => ({}));
  const milestone = require("../../src/modules/operations/milestone/milestone.service");
  const { run } = require("../../src/orchestration/handlers/advance-milestone-on-op-event");

  /** Lodge an order of this direction on a file with these stages waiting for it. */
  const lodged = async (direction, codes) => {
    mockAdvance.mockClear();
    jest.spyOn(milestone, "advance").mockImplementation((_c, a) => mockAdvance(a));
    const client = {
      query: jest.fn(async (sql) => {
        if (/FROM transit_order/.test(sql)) return { rows: [{ dossier_id: "d-1", service_direction: direction }] };
        if (/FROM milestone_instance/.test(sql)) return { rows: codes.map((code) => ({ milestone_instance_id: code, code, status: "PENDING" })) };
        return { rows: [] };
      }),
    };
    const out = await run(client, { event_type_key: "transit_order.lodged", entity_ref: "transit_order:to-1" });
    return [out.advanced || null, mockAdvance.mock.calls.map(([a]) => `${a.instanceId}>${a.to}`)];
  };

  it("completes the stage of the side of the border the order is for", async () => {
    expect(await lodged("IMPORT", ["DECLARATION_LODGED"])).toEqual(["DECLARATION_LODGED", ["DECLARATION_LODGED>IN_PROGRESS", "DECLARATION_LODGED>DONE"]]);
    expect(await lodged("EXPORT", ["EXPORT_DECLARATION"])).toEqual(["EXPORT_DECLARATION", ["EXPORT_DECLARATION>IN_PROGRESS", "EXPORT_DECLARATION>DONE"]]);
    // A door to door file: the export side is lodged, the import side still to come.
    expect(await lodged("EXPORT", ["IMPORT_DECLARATION"])).toEqual([null, []]);
    expect((await lodged("IMPORT", ["EXPORT_DECLARATION", "IMPORT_DECLARATION"]))[0]).toBe("IMPORT_DECLARATION");
  });

  it("is so on every service that has one, new companies and existing ones", () => {
    const fs = require("fs");
    const path = require("path");
    const read = (...p) => fs.readFileSync(path.join(__dirname, "..", "..", "migrations", ...p), "utf8");
    const stages = read("seeds", "9091_seed_milestone_templates.sql").split("\n")
      .filter((l) => /^ \('[A-Z_]+',\s*\d+,'/.test(l) && /declaration lodged|'Declaration lodged/i.test(l));
    expect(stages).toHaveLength(9);
    for (const line of stages) expect(line).toMatch(/'transit_order\.lodged'\),?$/);
    const sql = read("tenant", "15757_every_declaration_waits_for_its_order.sql");
    const codes = [...new Set(stages.map((l) => l.match(/\d+,'([A-Z0-9_]+)'/)[1]))].filter((c) => c !== "T1_LODGED");
    for (const code of codes) expect(sql.split(`'${code}'`).length - 1).toBeGreaterThanOrEqual(2);
  });
});

describe("10693 — the T1_LODGED milestone fires on lodging, not on drafting", () => {
  /**
   * 9091 seeded the Hinterland chain's "Transit declaration lodged" stage with
   * `auto_event = 'transit_order.created'`. That stage is client-visible, so a
   * DRAFT order would have told the client a declaration had been filed. 10693
   * re-points both the template and the live instances.
   */
  const fs = require("fs");
  const path = require("path");
  const sql = fs.readFileSync(
    path.join(__dirname, "..", "..", "migrations", "tenant", "10693_transit_order_events.sql"),
    "utf8",
  );

  it("re-points the template stage", () => {
    expect(sql).toMatch(/UPDATE milestone_template_stage[\s\S]*?auto_advance_on_event = 'transit_order\.lodged'/);
  });

  it("re-points milestones already instantiated on open files", () => {
    expect(sql).toMatch(/UPDATE milestone_instance[\s\S]*?auto_advance_on_event = 'transit_order\.lodged'/);
  });

  it("leaves already-completed stages alone", () => {
    expect(sql).toMatch(/status <> 'DONE'/);
  });

  it("catalogues every new event the service emits", () => {
    const events = require("../../src/modules/operations/transit_order/transit_order.events");
    for (const key of [events.ISSUED, events.SIGNED, events.LODGED, events.CANCELLED]) {
      expect(sql).toContain(`'${key}'`);
    }
  });
});

/* ── the read model ──────────────────────────────────────────────────────── */

describe("get() says which shipment facts it used", () => {
  /**
   * A document that cannot tell you whether it is showing current or historic
   * facts is how the legacy reprint problem went unnoticed for years.
   */
  it("reports SNAPSHOT when the order has been frozen", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "getFull").mockResolvedValue({
      ...ORDER, status: "ISSUED", shipment_details_snapshot: { facets: { ORIGIN: { value: "Anvers" } } },
    });

    const out = await service.get(c, "to-1");

    expect(out.shipment_details_source).toBe("SNAPSHOT");
    expect(mockForDossier).not.toHaveBeenCalled();
  });

  it("reports LIVE for a draft, which has nothing frozen yet", async () => {
    const c = fakeClient();
    const out = await service.get(c, "to-1");

    expect(out.shipment_details_source).toBe("LIVE");
    // Issue is only offered once the draft is approved (15754).
    expect(out.allowed_transitions).toEqual(["CANCELLED"]);
  });

  it("offers Issue on an approved draft", async () => {
    jest.spyOn(repo, "getFull").mockResolvedValue({ ...ORDER, approval_state: "APPROVED" });
    expect((await service.get(fakeClient(), "to-1")).allowed_transitions).toEqual(["ISSUED", "CANCELLED"]);
  });

  it("stays readable when the file's service type has lost its field set", async () => {
    const c = fakeClient();
    mockForDossier.mockRejectedValue(new Error("no field set"));

    const out = await service.get(c, "to-1");

    expect(out.transit_order_id).toBe("to-1");
    expect(out.shipment_details).toBeNull();
  });
});

describe("CodeQL — transition() cannot be steered onto Object.prototype", () => {
  /**
   * `TRANSITIONS` is an object literal, so it inherits from Object.prototype.
   * A bare `TRANSITIONS[to]` lookup therefore returns a *callable* for keys
   * like "constructor" or "toString", which then sailed past the `if (!fn)`
   * guard and got invoked with a db client. The HTTP validator pins `to` to an
   * enum so this was never reachable over the wire, but the service is
   * exported and must refuse the input on its own.
   */
  const INHERITED = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf"];

  it.each(INHERITED)("rejects %s with BAD_STATE instead of calling it", async (to) => {
    const c = fakeClient();
    await expect(service.transition(c, { id: "to-1", to })).rejects.toMatchObject({
      code: "BAD_STATE",
      status: 422,
    });
    // and nothing was executed against the database on the way out
    expect(c.query).not.toHaveBeenCalled();
  });

  it.each(["ISSUED", "SIGNED", "LODGED", "CANCELLED"])(
    "still dispatches the real state %s rather than rejecting it",
    async (to) => {
      // The four real states must get past the guard and reach their handler.
      // We only care that the rejection is NOT the guard's BAD_STATE — the
      // handlers themselves are covered by the lifecycle blocks above.
      const err = await service.transition(fakeClient(), { id: "missing", to }).catch((e) => e);
      expect(err.code).not.toBe("BAD_STATE");
    },
  );
});

/**
 * FIELDS THAT WERE ACCEPTED AND ACTED ON BY NOBODY.
 *
 * Both of these validated, returned 201, and changed nothing — the controller
 * mapped one to a service argument that does not exist and dropped the other
 * before the service saw it. A silently ignored field is worse than a refused
 * one: the caller believes it was honoured, and in the FX case believes the
 * order carries a rate it does not carry.
 */
describe("the write surface refuses what it cannot honour", () => {
  const validator = require("../../src/modules/operations/transit_order/transit_order.validator");

  test("a hand-supplied FX rate is refused, by name, on create and update", () => {
    for (const schema of [validator.schemas.create, validator.schemas.update, validator.schemas.aiCreate]) {
      const r = schema.safeParse({ declared_currency: "EUR", declared_fx_to_xaf: 655.957 });
      expect(r.success).toBe(false);
      const errors = r.error.flatten().fieldErrors.declared_fx_to_xaf;
      expect(errors).toBeTruthy();
      // The message has to name the field that DOES work, or a refusal is just
      // a wall — the caller wanted a rate on the order and there is a way.
      expect(errors[0]).toMatch(/declared_currency/);
    }
  });

  test("the rate the order carries still comes from the currency master", () => {
    // The refusal is only correct because the value is derived. `declared_currency`
    // remains writable, and the service resolves the rate for it.
    const r = validator.schemas.create.safeParse({ declared_currency: "eur" });
    expect(r.success).toBe(true);
    expect(r.data.declared_currency).toBe("EUR");
  });

  test("a date on create is refused and points at the endpoint that dates", () => {
    const r = validator.schemas.create.safeParse({ date: "2026-07-27" });
    expect(r.success).toBe(false);
    expect(r.error.flatten().fieldErrors.date[0]).toMatch(/issue/);
    // …and that endpoint still takes it: the number allocation is what a date
    // on a transit order actually means.
    expect(validator.schemas.issue.safeParse({ date: "2026-07-27" }).success).toBe(true);
  });

  test("every field the create schema accepts is one the service writes", () => {
    /*
     * The list below is the transit_order columns `create()` inserts, and it is
     * maintained by hand in two files. This makes a field added to the schema
     * without a home in the service a failed build rather than a 201 that
     * silently drops it — which is the defect the two tests above document.
     */
    const WRITTEN = new Set([
      "entity_id", "dossier_id", "customs_regime", "customs_regime_other",
      "service_direction", "declared_value", "declared_currency",
      "insurance_type", "surveyor_party", "departure_date", "instructions",
      "submitted_docs",
    ]);
    // Control keys: not columns, but they do change what create() does.
    const CONTROL = new Set(["lines"]);
    // Refused on purpose — see the tests above.
    const REFUSED = new Set(["declared_fx_to_xaf", "date"]);

    const accepted = Object.keys(validator.schemas.create.shape);
    for (const key of accepted) {
      expect(
        WRITTEN.has(key) || CONTROL.has(key) || REFUSED.has(key),
      ).toBe(true);
    }
    // …and nothing the service writes has fallen out of the schema.
    for (const key of WRITTEN) expect(accepted).toContain(key);
  });
});

/* ── "From the file" on an edit ──────────────────────────────────────────── */

describe('an edit back to "From the file" re-reads the file\'s entity', () => {
  it("null resolves to the entity of the file the order is on", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, entity_id: "e-picked" });
    const brief = jest.spyOn(repo, "dossierBrief").mockResolvedValue({ entity_id: "e-file", ref: "F-1" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER });

    await service.update(c, { id: "to-1", patch: { entity_id: null } });

    expect(brief).toHaveBeenCalledWith(c, "d-1");
    expect(update.mock.calls[0][2]).toEqual({ entity_id: "e-file" });
  });

  it("follows the file the patch moves the order to", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER });
    const brief = jest.spyOn(repo, "dossierBrief").mockResolvedValue({ entity_id: "e-2", ref: "F-2" });
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER });

    await service.update(c, { id: "to-1", patch: { entity_id: null, dossier_id: "d-2" } });

    expect(brief).toHaveBeenCalledWith(c, "d-2");
    expect(update.mock.calls[0][2]).toMatchObject({ entity_id: "e-2", dossier_id: "d-2" });
  });

  it("an absent entity is still left alone", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER });
    const brief = jest.spyOn(repo, "dossierBrief");
    const update = jest.spyOn(repo, "update").mockResolvedValue({ ...ORDER });

    await service.update(c, { id: "to-1", patch: { instructions: "Handle with care" } });

    expect(brief).not.toHaveBeenCalled();
    expect(update.mock.calls[0][2]).not.toHaveProperty("entity_id");
  });

  it("an issued order still refuses an entity change", async () => {
    const c = fakeClient();
    jest.spyOn(repo, "lockTO").mockResolvedValue({ ...ORDER, status: "ISSUED" });
    await expect(service.update(c, { id: "to-1", patch: { entity_id: null } }))
      .rejects.toMatchObject({ code: "LOCKED" });
  });
});

/** "Choosing Other must let you write which document it is" (TRO-06). */
describe("the other document on the checklist", () => {
  const complete = { entity_id: "e", dossier_id: "d", customs_regime: "IM4", service_direction: "IMPORT", declared_value: 1 };
  const cargo = [{ label: "Pump parts" }];

  /** An order with nothing on it was approved, signed and lodged (review, 26/12/2026). */
  test("an order is not complete without its cargo", () => {
    const needed = ["at least one cargo line with a description"];
    expect(rules.issueBlockers(complete, cargo)).toEqual([]);
    for (const lines of [[], undefined, null, [{ label: "  " }]]) expect(rules.issueBlockers(complete, lines)).toEqual(needed);
    expect(() => rules.assertCanIssue(complete, [])).toThrow(/cargo line/);
  });

  test("an order is not complete until it is named", () => {
    const blockers = (submitted_docs) => rules.issueBlockers({ ...complete, submitted_docs }, cargo);
    expect(blockers([{ code: "INVOICE" }, { code: "OTHER" }])).toEqual(["name of the other document"]);
    expect(blockers([{ code: "OTHER", note: "  " }])).toEqual(["name of the other document"]);
    expect(blockers([{ code: "OTHER", note: "Fumigation certificate" }])).toEqual([]);
    expect(blockers(null)).toEqual([]);
  });

  test("a name that is only spaces is no name", () => {
    expect(rules.normaliseDocs([{ code: "OTHER", note: "   " }, { code: "invoice", note: " original " }])).toEqual([{ code: "OTHER" }, { code: "INVOICE", note: "original" }]);
  });
});
