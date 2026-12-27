"use strict";

/**
 * What an application's emails link to, and in which language (POR-11).
 *
 * 27 Dec 2026, walked through before the first client was invited. The
 * registry answers `workspaceOrigin` with an object, and two emails printed it:
 * the team's "Open the Application", and the invitation of a company with no
 * website of its own, both read "[object Object]/...". The invitation was in
 * French for a client who had applied in English, and one that did not leave
 * was stamped as sent.
 */

const mockSent = [];
const mockInvites = [];
let mockPublic = null;
let mockEmailed = true;
let mockUpdates = {};
let mockApp = null;

jest.mock("../../src/services/tenant/registry.service", () => ({
  tenantIdOf: () => "t1",
  publicSurfaceOrigin: async () => mockPublic,
  workspaceOrigin: async () => ({ slug: "acme", origin: "https://acme.praxisls.com" }),
}));
jest.mock("../../src/services/email.service", () => ({ send: async (c, m) => { mockSent.push(m); return {}; } }));
jest.mock("../../src/services/mail-brand", () => ({ mailBrand: async () => ({ name: "Acme" }) }));
jest.mock("../../src/services/documents/paper-language", () => ({ fixedInFamily: async () => null }));
jest.mock("../../src/modules/hr/careers/careers.link", () => ({ careersBase: async () => "" }));
jest.mock("../../src/modules/portal_auth/portal_auth.service", () => ({
  inviteUser: async (c, a) => { mockInvites.push(a); return { emailed: mockEmailed }; },
}));
jest.mock("../../src/modules/master/client_application/client_application.repo", () => ({
  get: async () => mockApp,
  form: async () => ({ notify_emails: ["sales@acme.example"], notify_user_ids: [] }),
  people: async () => [],
  update: async (c, id, set) => { mockUpdates = { ...mockUpdates, ...set }; return { ...mockApp, ...set }; },
}));

const { deliver } = require("../../src/modules/master/client_application/client_application.mail");

const conn = { query: async () => ({ rows: [{ default_language: "fr" }] }), [Symbol.for("praxis.conn.env")]: "live" };
const run = async (over = {}, opts = { invite: true }) => {
  mockApp = {
    client_application_id: "a1", ref: "AO-1", entity_id: "e1", status: "APPROVED", language: "en", company_name: "Trial SARL", supplier_name: "Acme",
    signatory_email: "ada@client.test", signatory_name: "Ada Trial", signed_at: "2026-12-27", signed_copy_sent_at: "2026-12-27",
    decision_mail_sent_at: "2026-12-27", team_notified_at: "2026-12-27", portal_invited_at: null, answers: {}, ...over,
  };
  // A failure is raised for the worker to retry; what matters here is what was written.
  await deliver(conn, { applicationId: "a1", ...opts }).catch(() => {});
};

beforeEach(() => {
  mockSent.length = 0;
  mockInvites.length = 0;
  mockUpdates = {};
  mockPublic = null;
  mockEmailed = true;
});

it("links the team to the application on the workspace", async () => {
  await run({ status: "SUBMITTED", team_notified_at: null }, {});
  const mail = mockSent.find((m) => [].concat(m.to).includes("sales@acme.example"));
  expect(mail.html).toContain("https://acme.praxisls.com/master/clients?application=a1");
  expect(mail.html + mail.text).not.toContain("[object Object]");
});

it("invites to the website's address, else the workspace's, never an object", async () => {
  await run();
  mockPublic = "https://acme.example";
  await run();
  expect(mockInvites.map((i) => i.origin)).toEqual(["https://acme.praxisls.com", "https://acme.example"]);
});

it("invites in the language they applied in", async () => {
  await run();
  await run({ language: "fr" });
  expect(mockInvites.map((i) => i.language)).toEqual(["en", "fr"]);
});

it("does not stamp an invitation that never left, and says why", async () => {
  mockEmailed = false;
  await run();
  expect(mockUpdates.portal_invited_at).toBeUndefined();
  expect(mockUpdates.mail_error).toMatch(/invitation did not leave/);
  mockEmailed = true;
  mockUpdates = {};
  await run();
  expect(mockUpdates.portal_invited_at).toBeInstanceOf(Date);
});
