"use strict";
/**
 * The document put on a milestone, read by the client (MIL-2, 15971): only where
 * somebody ticked "Show to the client", never on a milestone marked Internal, and
 * only by the client whose file it is.
 */
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null),
}));

const repo = require("../../src/modules/operations/milestone/milestone.repo");
const service = require("../../src/modules/operations/milestone/milestone.service");
const validator = require("../../src/modules/operations/milestone/milestone.validator");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const portalRepo = require("../../src/modules/portal/portal_client.repo");
const portalClient = require("../../src/modules/portal/portal_client.service");

const client = { query: jest.fn(async () => ({ rows: [] })) };
const DOC = "11111111-1111-4111-8111-111111111111";
let stage;

beforeEach(() => {
  jest.restoreAllMocks();
  stage = { milestone_instance_id: "m-1", dossier_id: "d-1", code: "LODGED", status: "DONE", is_client_visible: true, evidence_vault_id: null, document_shown_to_client: false };
  jest.spyOn(repo, "getInstance").mockImplementation(async () => ({ ...stage }));
  jest.spyOn(repo, "updateInstance").mockImplementation(async (_c, _id, fields) => Object.assign(stage, fields));
  jest.spyOn(repo, "fileDocuments").mockResolvedValue([{ doc_id: DOC, name: "declaration.pdf" }, { doc_id: "other" }]);
});

describe("a document given to a milestone", () => {
  const add = (more = {}) => service.addDocument(client, { instanceId: "m-1", evidenceVaultId: DOC, ...more });

  test.each([[true, true], [false, false], [undefined, false]])("ticked %s, the client may open it: %s", async (showToClient, shown) => {
    await add({ showToClient });
    expect(stage).toMatchObject({ evidence_vault_id: DOC, document_shown_to_client: shown });
  });

  test("the same one given again stays as it was; another one stays with the team", async () => {
    Object.assign(stage, { evidence_vault_id: DOC, document_shown_to_client: true });
    await add();
    expect(stage.document_shown_to_client).toBe(true);
    await service.addDocument(client, { instanceId: "m-1", evidenceVaultId: "other" });
    expect(stage).toMatchObject({ evidence_vault_id: "other", document_shown_to_client: false });
  });

  test("is refused to the client on an Internal milestone", async () => {
    stage.is_client_visible = false;
    await expect(add({ showToClient: true })).rejects.toMatchObject({ code: "STAGE_NOT_SHOWN", status: 422 });
    expect(stage.evidence_vault_id).toBeNull();
    await add({ showToClient: false });
    expect(stage.document_shown_to_client).toBe(false);
  });
});

describe("the box on a milestone that has its document", () => {
  const show = (showToClient) => service.showDocument(client, { instanceId: "m-1", showToClient });

  test("shows it, and takes it back", async () => {
    stage.evidence_vault_id = DOC;
    await show(true);
    expect(stage.document_shown_to_client).toBe(true);
    await show(false);
    expect(stage.document_shown_to_client).toBe(false);
  });

  test("shows nothing where there is no document, or on an Internal milestone", async () => {
    await expect(show(true)).rejects.toMatchObject({ code: "NO_DOCUMENT" });
    Object.assign(stage, { evidence_vault_id: DOC, is_client_visible: false });
    await expect(show(true)).rejects.toMatchObject({ code: "STAGE_NOT_SHOWN" });
  });

  test("is a yes or a no, never left out", () => {
    expect(validator.schemas.documentShown.safeParse({}).success).toBe(false);
    expect(validator.schemas.documentShown.safeParse({ show_to_client: true }).success).toBe(true);
  });
});

describe("in the client's portal", () => {
  const stored = { doc: { doc_id: DOC, storage_path: "acme/vault/declaration.png" }, buffer: Buffer.from("bytes") };

  test("both the journey and the download ask for the box, a visible milestone and a document that still counts", async () => {
    const asked = [];
    const c = { query: async (sql, params) => { asked.push([sql, params]); return { rows: [] }; } };
    await portalRepo.stageIds(c, "d-1");
    await portalRepo.stageDocument(c, { clientId: "c-1", dossierId: "d-1", stageId: "m-1" });
    for (const [sql] of asked) {
      expect(sql).toMatch(/mi\.document_shown_to_client/);
      expect(sql).toMatch(/mi\.is_client_visible/);
      expect(sql).toMatch(/v\.trashed_at IS NULL/);
    }
    expect(asked[1][0]).toMatch(/dossier_visible d ON d\.dossier_id = mi\.dossier_id AND d\.client_id = \$1/);
    expect(asked[1][1]).toEqual(["c-1", "d-1", "m-1"]);
  });

  test("it comes back as the file it is; anything else is not found", async () => {
    const fetched = jest.spyOn(vault, "fetchBytes").mockResolvedValue(stored);
    const found = jest.spyOn(portalRepo, "stageDocument").mockResolvedValue({ doc_id: DOC, original_name: "declaration.png" });
    const mine = { clientId: "c-1", dossierId: "d-1", stageId: "m-1" };
    await expect(portalClient.stageDocument(client, mine)).resolves.toEqual({ buffer: stored.buffer, name: "declaration.png", type: "image/png" });
    found.mockResolvedValue(null);
    fetched.mockClear();
    await expect(portalClient.stageDocument(client, { ...mine, clientId: "c-2" })).rejects.toMatchObject({ status: 404 });
    expect(fetched).not.toHaveBeenCalled();
  });
});
