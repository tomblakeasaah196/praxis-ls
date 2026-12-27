"use strict";

/**
 * The Delivery Summary of a file (DEL-10): one list of every container, the note
 * it left on, the day and who signed, offered only once no container is left,
 * and never signed itself.
 */

const mockRepo = {
  progressForDossier: jest.fn(), capturesContainers: jest.fn(), signedOnDossier: jest.fn(), listContainers: jest.fn(), listLines: jest.fn(), fileOfSummary: jest.fn(),
};
jest.mock("../../src/modules/operations/delivery_note/delivery_note.repo", () => mockRepo);
jest.mock("../../src/modules/operations/_shared/file-facts", () => ({
  forDocument: async () => ({ value: () => "BL-1", label: () => ({ fr: "Connaissement", en: "Bill of Lading" }) }),
}));

const summary = require("../../src/modules/operations/delivery_note/delivery_summary.document");
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const types = require("../../src/modules/vault/document_vault/document_vault.types");

const unit = (id, state) => ({ id, container_no: id, is_delivered: state === "DELIVERED", is_issued: state === "ISSUED" });
const ENTITY = { legal_name: "Example Logistics", address_lines: [], identifiers: [] };
const printed = (data, language) => {
  const html = registry.get("DELIVERY_SUMMARY").build(data, kit.mergeCfg({}, { language }), ENTITY, null);
  return (typeof html === "string" ? html : html.html).replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
};

beforeEach(() => {
  mockRepo.capturesContainers.mockResolvedValue(true);
  mockRepo.fileOfSummary.mockResolvedValue({ ref: "SFI-1", entity_id: "e1", client_name: "Example Client" });
  mockRepo.progressForDossier.mockResolvedValue({ units: [unit("BOX1", "DELIVERED"), unit("BOX2", "DELIVERED")], lines: [] });
  mockRepo.signedOnDossier.mockResolvedValue([
    { delivery_note_id: "n1", doc_number: "DN-1", received_at: "2026-12-10", received_by_name: "Awa N." },
    { delivery_note_id: "n2", doc_number: "DN-2", received_at: "2026-12-18", received_by_name: "Paul T.", reservations: "One dent on the door" },
  ]);
  mockRepo.listContainers.mockImplementation(async (_c, id) => [{ container_no: id === "n1" ? "BOX1" : "BOX2", seal_no: `S-${id}`, qty: 1, type_code: "40HC" }]);
  mockRepo.listLines.mockResolvedValue([]);
});

test("offered only when the client has signed for every container", async () => {
  expect((await summary.forFile({}, "f1")).notes).toHaveLength(2);

  // Still on the road: it is not signed for, so it is left.
  mockRepo.progressForDossier.mockResolvedValue({ units: [unit("BOX1", "DELIVERED"), unit("BOX2", "ISSUED")], lines: [] });
  expect(await summary.forFile({}, "f1")).toBeNull();
  await expect(summary.data({}, "f1")).rejects.toMatchObject({ code: "CONTAINERS_LEFT", status: 409 });
});

test("a file that moves no containers has none, and says why", async () => {
  mockRepo.capturesContainers.mockResolvedValue(false);
  expect(await summary.forFile({}, "f1")).toBeNull();
  await expect(summary.data({}, "f1")).rejects.toMatchObject({ code: "NO_CONTAINERS_ON_FILE" });
  mockRepo.fileOfSummary.mockResolvedValue(null);
  expect(await summary.data({}, "f1")).toBeNull();
});

test.each(["en", "fr"])("prints each container with its note, its day and who signed (%s)", async (language) => {
  const { data, entity_id: entity } = await summary.data({}, "f1");
  expect(entity).toBe("e1");
  const text = printed(data, language);
  for (const word of ["SFI-1", "Example Client", "BOX1", "BOX2", "DN-1", "DN-2", "Awa N.", "Paul T.", "One dent on the door", "2 / 2"]) expect(text).toContain(word);
  expect(text).toContain(language === "fr" ? "ne porte pas de signature" : "carries no signature");
});

test("says which shipment it belongs to, as every client paper does", () => {
  const text = printed(registry.get("DELIVERY_SUMMARY").sampleData, "en");
  for (const word of ["Bill of Lading", "Containers Delivered 3 / 3"]) expect(text).toContain(word);
});

test("it can never be sent for signature", () => {
  expect(types.signaturePolicyFor("DELIVERY_SUMMARY").signable).toBe(false);
  expect(types.moduleKeyForDocType("DELIVERY_SUMMARY")).toBe("MOD-32");
});
