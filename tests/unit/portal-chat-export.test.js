"use strict";

/**
 * The client's copy of its conversation (PRD §11.1), since the chat learned to
 * carry photos, voice notes and pins (14170).
 *
 * A message with no words used to print as an empty box, and every timestamp
 * printed as "Mon Sep 28 2026" — `String(date).slice(0, 16)` over the Date pg
 * hands back. The copy now says what was sent and when, day-first, in the
 * client's own timezone.
 */

let mockHtml = null;
let mockZone = "Africa/Douala";

jest.mock("../../src/modules/portal/portal.repo", () => ({
  clientMessages: async () => [
    { message_id: "m1", direction: "CLIENT", author_email: "marie@acme.cm", body: "", dossier_ref: "PRX-1", created_at: new Date("2026-09-28T10:00:00Z"), location_lat: null },
    { message_id: "m2", direction: "CLIENT", author_email: "marie@acme.cm", body: "", dossier_ref: "PRX-1", created_at: new Date("2026-09-28T10:05:00Z"), location_lat: null },
    { message_id: "m3", direction: "CLIENT", author_email: "marie@acme.cm", body: "", dossier_ref: null, created_at: new Date("2026-09-28T10:06:00Z"), location_lat: "4.047211", location_lng: "9.704562", location_label: "Warehouse B" },
    { message_id: "m4", direction: "STAFF", author_name: "Paul Ekambi", body: "Seal intact.", dossier_ref: "PRX-1", created_at: new Date("2026-09-28T10:07:00Z"), location_lat: null },
  ],
}));
jest.mock("../../src/services/pdf.service", () => ({
  renderAndStore: async (c, { html }) => {
    mockHtml = html;
    return { doc_id: "d1" };
  },
}));
jest.mock("../../src/modules/documents/template/template.service", () => ({
  resolveCfg: async (client, docType, entityId, override, { language }) => ({
    cfg: { ...jest.requireActual("../../src/services/documents/templates/kit").mergeCfg({}, { language: language || "en" }), time_zone: "Africa/Douala" },
    entity: { legal_name: "Example Logistics SARL" },
  }),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  fetchBytes: async () => ({ buffer: Buffer.from("%PDF") }),
}));

const service = require("../../src/modules/portal/portal.service");
const { text, boxes, box } = require("../helpers/printed-paper");

const client = {
  query: async (sql) => {
    if (/client_message_attachment/.test(sql)) {
      return {
        rows: [
          { message_id: "m1", kind: "IMAGE", file_name: "seal.jpg", duration_ms: null },
          { message_id: "m2", kind: "VOICE", file_name: "voice.webm", duration_ms: 14000 },
        ],
      };
    }
    if (/timezone FROM client_master/.test(sql)) return { rows: [{ name: "Acme Trading", timezone: mockZone }] };
    return { rows: [] };
  },
};

it("says what each message carried, and when, day-first in the client's timezone", async () => {
  const out = await service.exportClientChat(client, { clientId: "c1" });
  expect(out.count).toBe(4);
  expect(mockHtml).toContain("[Photo: seal.jpg]");
  expect(mockHtml).toContain("[Voice note, 0:14]");
  expect(mockHtml).toContain("[Location: Warehouse B, 4.04721, 9.70456]");
  expect(mockHtml).toContain("Seal intact.");
  // Douala is UTC+1: 10:00Z is 11:00 on the client's wall. Which shipment a
  // message was about rides in its header line.
  expect(mockHtml).toContain("28/09/2026 11:00 · marie@acme.cm · PRX-1");
  expect(mockHtml).not.toMatch(/Mon Sep/);
});

it("prints on the company's letterhead, names the client and says whose clock it keeps", async () => {
  mockZone = "Europe/Paris";
  await service.exportClientChat(client, { clientId: "c1" });
  mockZone = "Africa/Douala";
  expect(text(mockHtml)).toContain("Example Logistics SARL");
  // A paper without a number is named by its title alone, in the viewer's tab too.
  expect(mockHtml).toContain("<title>Copy of the Conversation</title>");
  expect(box(mockHtml, "Client")).toBe("Acme Trading");
  expect(box(mockHtml, "Times Shown In")).toBe("Paris time");
  expect(mockHtml).toContain("28/09/2026 12:00 · marie@acme.cm");
  expect(text(mockHtml)).toMatch(/Taken from the client portal on \d\d\/\d\d\/\d{4} \d\d:\d\d/);
});

it("is in the reader's language around the messages, which stay as they were written", async () => {
  await service.exportClientChat(client, { clientId: "c1", language: "fr" });
  const fr = text(mockHtml);
  for (const words of ["[Photo : seal.jpg]", "[Note vocale, 0:14]", "[Position : Warehouse B, 4.04721, 9.70456]", "Seal intact.", "Copie prise dans l'espace client le"]) expect(fr).toContain(words);
  expect(boxes(mockHtml).map((b) => b.label)).toEqual(["Client", "Messages", "Heures affichées en"]);
  expect(box(mockHtml, "Heures affichées en")).toBe("Heure de Douala");
  expect(fr).not.toMatch(/Voice note|Location:|Copy of|Taken from/i);
});
