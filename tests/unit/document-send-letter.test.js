"use strict";

/**
 * "Send this document" writes a letter about it (owner, 23/12/2026).
 *
 * The email used to carry the whole A4 sheet as its body, with the PDF of the
 * same sheet attached and a bare "Purchase order" as its subject. With the PDF
 * attached, the body says who sends what; without one, the sheet stays the body,
 * because then it is the only copy the reader gets.
 */

const mockSend = jest.fn(async () => ({ messageId: "m" }));
const mockPdf = jest.fn();
jest.mock("../../src/services/email.service", () => ({ send: (...a) => mockSend(...a) }));
jest.mock("../../src/services/pdf.service", () => ({ renderHtml: (...a) => mockPdf(...a) }));
jest.mock("../../src/config/logger", () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() } }));
jest.mock("../../src/shared/observability/capture", () => ({ capture: jest.fn(), captureIfOurs: jest.fn() }));
jest.mock("../../src/shared/events/emit", () => ({ audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}) }));

const service = require("../../src/modules/documents/template/template.service");

const client = { query: jest.fn(async () => ({ rows: [] })) };
const send = (language) => service.send(client, { docType: "PURCHASE_ORDER", to: "supplier@example.test", language });

beforeEach(() => mockSend.mockClear());

test("the PDF is attached, and the email is a letter about it", async () => {
  mockPdf.mockResolvedValue(Buffer.from("%PDF"));
  await send("fr");
  const mail = mockSend.mock.calls[0][1];
  expect(mail.attachments).toHaveLength(1);
  expect(mail.subject).toMatch(/^Bon de commande \S+/);
  expect(mail.text).toContain("Madame, Monsieur,");
  expect(mail.text).toContain("Veuillez trouver ci-joint notre bon de commande");
  expect(mail.html).toMatch(/<h1[^>]*>Bon de commande<\/h1>/);
  expect(mail.language).toBe("fr");
});

test("no PDF could be made: the sheet itself is the email", async () => {
  mockPdf.mockRejectedValue(new Error("no browser here"));
  await send("en");
  const mail = mockSend.mock.calls[0][1];
  expect(mail.attachments).toBeNull();
  expect(mail.subject).toMatch(/^Purchase order \S+/);
  expect(mail.html).toContain("<title>Purchase Order ");
  expect(mail.html).not.toContain("Please find attached");
});
