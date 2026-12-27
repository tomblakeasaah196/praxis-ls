"use strict";
/**
 * The From list of every email window, and the mailbox it opens on (owner and
 * CEO, 26/12/2026): "Quotation normally, the default email address should be
 * sales", and otherwise as before. Nobody is offered a mailbox they may not
 * send from, and no address is written in the code.
 */
jest.mock("../../src/services/email.service", () => ({ resolveMail: jest.fn(async () => ({ from: '"The Company" <Support@company.test>' })) }));
jest.mock("../../src/modules/mail/mail/mailbox.repo", () => ({ listForUser: jest.fn() }));
jest.mock("../../src/modules/mail/mail/sendpoint.service", () => ({
  SOURCE: { ENTITY_BINDING: "ENTITY_BINDING", TENANT_BINDING: "TENANT_BINDING", FALLBACK: "FALLBACK" },
  resolve: jest.fn(async () => ({ source: "FALLBACK", identity: null, connection: null })),
}));

const { choices } = require("../../src/modules/mail/mail/send-from");
const { resolveMail } = require("../../src/services/email.service");
const { listForUser } = require("../../src/modules/mail/mail/mailbox.repo");
const sendPoints = require("../../src/modules/mail/mail/sendpoint.service");

const box = (id, over = {}) => ({ email_connection_id: id, email_address: `${id}@company.test`, status: "CONNECTED", access_role: "AGENT", catalogue_key: null, entity_id: null, is_default: false, ...over });
const open = (over = {}) => choices({}, { mail: (fn) => fn({}), actor: { user_id: "u1" }, sendPoint: "quotation.sent", entityId: "e1", ...over });

test("the mailboxes they may send from, and the company's address, which stays the default", async () => {
  listForUser.mockResolvedValue([box("me", { is_default: true, access_role: "OWNER" }), box("read", { access_role: "VIEWER" }), box("gone", { status: "DISCONNECTED" }), box("late", { status: "ERROR" })]);
  await expect(open()).resolves.toEqual({
    mailboxes: [{ id: "me", address: "me@company.test", is_default: true }, { id: "late", address: "late@company.test", is_default: false }],
    company: "support@company.test", selected: null,
  });
});

test("a quotation opens on the sales mailbox, its own company's first; another paper does not", async () => {
  listForUser.mockResolvedValue([box("me"), box("sales-other", { catalogue_key: "SALES", entity_id: "e2" }), box("sales", { catalogue_key: "SALES", entity_id: "e1" })]);
  await expect(open({ prefer: "SALES" })).resolves.toMatchObject({ selected: "sales" });
  await expect(open()).resolves.toMatchObject({ selected: null });
  // One they may only read is not one the window can open on.
  listForUser.mockResolvedValue([box("me"), box("sales", { catalogue_key: "SALES", access_role: "VIEWER" })]);
  await expect(open({ prefer: "SALES" })).resolves.toMatchObject({ selected: null });
});

test("what an administrator chose for quotations comes before sales", async () => {
  listForUser.mockResolvedValue([box("quotes"), box("sales", { catalogue_key: "SALES" })]);
  sendPoints.resolve.mockResolvedValueOnce({ source: "TENANT_BINDING", identity: null, connection: { email_connection_id: "quotes", email_address: "quotes@company.test" } });
  await expect(open({ prefer: "SALES" })).resolves.toMatchObject({ selected: "quotes" });
  sendPoints.resolve.mockResolvedValueOnce({ source: "TENANT_BINDING", identity: { from_address: "offers@company.test" }, connection: null });
  await expect(open({ prefer: "SALES" })).resolves.toMatchObject({ selected: null });
});

test("the company's address that is also one of their mailboxes is one line, already chosen", async () => {
  listForUser.mockResolvedValue([box("me"), box("support")]);
  await expect(open()).resolves.toMatchObject({ company: null, selected: "support" });
});

test("somebody with no mailbox reads the company's address; one that cannot be read does not shut the window", async () => {
  await expect(open({ mail: null })).resolves.toEqual({ mailboxes: [], company: "support@company.test", selected: null });
  resolveMail.mockRejectedValueOnce(new Error("no settings"));
  await expect(open({ mail: null })).resolves.toEqual({ mailboxes: [], company: null, selected: null });
});

test("the records named beside a search are read as records, and nothing else is", () => {
  const { refsOf } = require("../../src/modules/mail/mail/record-conversations");
  expect(refsOf("lead:4f0e6a52-0c1d-4a55-9a53-1f2c1c5b7f10,client:c1")).toEqual(["lead:4f0e6a52-0c1d-4a55-9a53-1f2c1c5b7f10", "client:c1"]);
  expect(refsOf("client:c1' OR 1=1,nothing,")).toEqual([]);
  expect(refsOf(undefined)).toEqual([]);
});
