"use strict";

/**
 * A costing priced on a request, with no operations file (ENG-04), moves onto
 * the file the win opens (quote_request.win.js, step win_attach_costing).
 * Once, and never over a costing the file already has: a file has one costing.
 */

jest.mock("../../src/modules/finance/final_invoice/final_invoice.service", () => ({ ensureDraftForCosting: jest.fn() }));
jest.mock("../../src/services/documents/numbering.service", () => ({ allocate: jest.fn() }));
jest.mock("../../src/services/workflow/executor", () => ({ start: jest.fn() }));
jest.mock("../../src/services/workflow/on-approved", () => ({ register: jest.fn(), registerReject: jest.fn() }));
jest.mock("../../src/services/workflow/pending-guard", () => ({ assertNoPendingChain: jest.fn() }));
jest.mock("../../src/modules/operations/shipment_details/shipment_details.service", () => ({ snapshotOnto: jest.fn() }));
const mockAudit = jest.fn();
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(),
  audit: (...a) => mockAudit(...a),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/config/logger", () => ({ logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() } }));

const repo = require("../../src/modules/costing/costing/costing.repo");
const service = require("../../src/modules/costing/costing/costing.service");

const client = { query: jest.fn() };

afterEach(() => {
  jest.restoreAllMocks();
  mockAudit.mockReset();
});

describe("attachToFile", () => {
  it("moves the request's costing onto the new file and audits it", async () => {
    jest.spyOn(repo, "liveForRequest").mockResolvedValue({ costing_id: "c1" });
    jest.spyOn(repo, "liveForDossier").mockResolvedValue(null);
    const update = jest.spyOn(repo, "update").mockResolvedValue({ costing_id: "c1", dossier_id: "d1" });
    const out = await service.attachToFile(client, { quoteRequestId: "q1", dossierId: "d1" });
    expect(out).toEqual({ costing_id: "c1", dossier_id: "d1" });
    expect(update).toHaveBeenCalledWith(client, "c1", { dossier_id: "d1" });
    expect(mockAudit).toHaveBeenCalledWith(client, expect.objectContaining({
      entityRef: "costing:c1",
      after: { dossier_id: "d1", source: "request_won" },
    }));
  });

  it("leaves a file that already has a costing alone", async () => {
    jest.spyOn(repo, "liveForRequest").mockResolvedValue({ costing_id: "c1" });
    jest.spyOn(repo, "liveForDossier").mockResolvedValue({ costing_id: "c0" });
    const update = jest.spyOn(repo, "update");
    expect(await service.attachToFile(client, { quoteRequestId: "q1", dossierId: "d1" })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it("does nothing when the request was never priced", async () => {
    jest.spyOn(repo, "liveForRequest").mockResolvedValue(null);
    const update = jest.spyOn(repo, "update");
    expect(await service.attachToFile(client, { quoteRequestId: "q1", dossierId: "d1" })).toBeNull();
    expect(await service.attachToFile(client, { quoteRequestId: null, dossierId: "d1" })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});
