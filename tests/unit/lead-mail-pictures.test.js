"use strict";

/**
 * The pictures of a lead's emails (LED-13): the same as in Mail, for a
 * colleague who has no Mail. One is fetched only for an email linked to the
 * lead, and only when that email draws it.
 */

jest.mock("../../src/modules/mail/mail/remote-image.service", () => ({ imageFor: jest.fn() }));
jest.mock("../../src/modules/mail/mail/image-trust.service", () => ({
  annotate: jest.fn(async (_c, _actor, thread) => {
    for (const m of thread.messages) m.image_trust = { trusted: m.direction === "OUT", reason: null };
    return thread;
  }),
}));

const fs = require("fs");
const path = require("path");
const images = require("../../src/modules/mail/mail/remote-image.service");
const trust = require("../../src/modules/mail/mail/image-trust.service");
const leadMail = require("../../src/modules/sales/lead/lead.mail");

const SCOPE = { refs: ["lead:1"], files: ["dossier:3"], addresses: ["buyer@example.test"] };
const URL = "https://pictures.example.test/logo.png";
const db = (...answers) => {
  const calls = [];
  return { calls, query: async (text, params) => { calls.push({ text: String(text), params }); return { rows: answers.shift() || [] }; } };
};

beforeEach(() => jest.clearAllMocks());

test("a picture is fetched for an email linked to the lead", async () => {
  images.imageFor.mockResolvedValue({ contentType: "image/png", buffer: Buffer.from("x") });
  const c = db([{ email_message_id: "m1" }]);
  expect(await leadMail.image(c, SCOPE, "m1", URL)).toEqual({ contentType: "image/png", buffer: Buffer.from("x") });
  expect(images.imageFor).toHaveBeenCalledWith(c, "m1", URL);
  const { text, params } = c.calls[0];
  expect(params).toEqual([SCOPE.refs, SCOPE.files, SCOPE.addresses, "m1"]);
  expect(text).toMatch(/t\.entity_ref = ANY\(\$1::text\[\]\)/);
  expect(text).toMatch(/NOT IN \('TRASH', 'SPAM', 'DRAFTS'\)/);
});

test("an email that is not linked to the lead has none, and nobody's server is asked", async () => {
  await expect(leadMail.image(db([]), SCOPE, "m9", URL)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  expect(images.imageFor).not.toHaveBeenCalled();
});

test("one the email does not draw, or its server refused, is not found", async () => {
  images.imageFor.mockResolvedValue(null);
  await expect(leadMail.image(db([{ email_message_id: "m1" }]), SCOPE, "m1", URL)).rejects.toMatchObject({ code: "NOT_FOUND" });
});

test("each email carries the parts it draws, and what Mail would decide about its sender", async () => {
  const c = db(
    [{ email_thread_id: "t1", email_connection_id: "box", mailbox_address: "sales@example.test", can_open: false }],
    [{ email_message_id: "m1", direction: "OUT", from_address: "sales@example.test", attachments: [], inline_parts: [] }],
  );
  const thread = await leadMail.read(c, SCOPE, "t1", { userId: "user-1" });
  expect(trust.annotate).toHaveBeenCalledWith(c, { user_id: "user-1" }, expect.objectContaining({ email_connection_id: "box" }));
  expect(thread.messages[0].image_trust).toEqual({ trusted: true, reason: null });
  expect(c.calls[1].text).toMatch(/m\.auth_verdict/);
  expect(c.calls[1].text).toMatch(/'content_id', a\.content_id/);
  expect(c.calls[1].text).toMatch(/AS inline_parts/);
});

test("the route asks for the lead's own view, and shares Mail's limit on pictures", () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "src", "modules", f), "utf8");
  expect(src("sales/lead/lead.routes.js")).toMatch(/"\/:id\/mails\/messages\/:messageId\/remote-image", requirePermission\(MODULE, "view"\), remoteImageLimiter/);
  expect(src("mail/mail/mail.routes.js")).toMatch(/remoteImageLimiter,\s+requireVisibleMessage\("id"\), c\.remoteImage/);
});
