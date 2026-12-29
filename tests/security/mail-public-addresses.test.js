"use strict";

/**
 * Every address of /mail, asked for through the REAL server by a visitor who is
 * not signed in.
 *
 * Six files share /mail, mounted in the order of their names, and five of their
 * addresses are for people and machines with no session: Microsoft's and
 * Google's return pages, and the notices they send. From 25/12 to 30/12/2026 a
 * new file, mounted before the one that owns them, asked everybody to sign in:
 * nobody could finish connecting a mailbox, and every notice was refused. Each
 * file was right on its own, so only the whole server can say it.
 */

const express = require("express");
const request = require("supertest");

const mockTenant = { tenant_id: "t-1", slug: "acme", status: "LIVE", is_live: true, live_schema: "live", sandbox_schema: "sandbox", db_name: "tenant_acme" };
const MAILBOX = { email_connection_id: "11111111-1111-4111-8111-111111111111", provider: "google_gmail", email_address: "team@example.com", status: "CONNECTED" };

const mockQuery = jest.fn();
jest.mock("../../src/services/tenant/registry.service", () => ({
  ...jest.requireActual("../../src/services/tenant/registry.service"),
  resolveByHost: async () => mockTenant,
  resolveBySlug: async () => mockTenant,
  acquire: async () => ({ query: mockQuery, release: () => {} }),
  withTenantConnection: async (_tenant, _env, fn) => fn({ query: mockQuery }),
}));
const mockEnqueue = jest.fn(async () => ({}));
jest.mock("../../src/jobs/queue-producer", () => ({
  ...jest.requireActual("../../src/jobs/queue-producer"),
  enqueue: (...args) => mockEnqueue(...args),
}));
const mockTopic = "projects/praxis/topics/mail";
jest.mock("../../src/config/env", () => {
  const actual = jest.requireActual("../../src/config/env");
  return { ...actual, config: { ...actual.config, GOOGLE_PUBSUB_TOPIC: mockTopic } };
});

const { config } = require("../../src/config/env");
const { discover } = require("../../src/shared/http/module-loader");
const { publicReader } = require("../../src/middleware/public-reader");
const { errorHandler, notFoundHandler } = require("../../src/middleware/error-handler");

const HOST = `acme.${config.APP_BASE_DOMAIN}`;
const ID = "22222222-2222-4222-8222-222222222222";

/** Every file mounted at /mail, in the order the server mounts them, with its addresses. */
const files = discover()
  .map((m) => ({ name: m.module, def: require(m.routesFile) }))
  .filter(({ def }) => def.basePath === "/mail")
  .map(({ name, def }) => ({
    name,
    router: def.router,
    addresses: def.router.stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((method) => ({
      method,
      path: `/mail${l.route.path.replace(/:\w+/g, ID)}`,
      open: l.route.stack.some((h) => h.handle === publicReader),
    }))),
  }));
const every = files.flatMap((f) => f.addresses);
const open = every.filter((a) => a.open);
const closed = every.filter((a) => !a.open);
const title = (a) => `${a.method.toUpperCase()} ${a.path.replaceAll(ID, ":id")}`;
const listed = (list) => list.map((a) => [title(a), a]);

/** What a visitor is told: the status, and the code of the refusal if there is one. */
const answer = (res) => `${res.status} ${(res.body && res.body.error && res.body.error.code) || ""}`.trim();
const SIGN_IN = "401 AUTH_REQUIRED";

let server;
const visit = ({ method, path }) => request(server)[method](`/api/tenant${path}`).set("Host", HOST);

beforeAll(() => { server = require("../../src/server").buildApp(); });
beforeEach(() => {
  mockEnqueue.mockClear();
  mockQuery.mockReset().mockImplementation(async (sql, params) => ({
    rows: /FROM email_connection WHERE email_address/.test(sql) && params[0] === MAILBOX.email_address ? [MAILBOX] : [],
  }));
});

test("the addresses open to a visitor are these five, and no other", () => {
  expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(["assist", "binding", "certified_copy", "mail", "signature", "triage"]));
  expect(closed.length).toBeGreaterThan(130);
  expect(open.map(title).sort()).toEqual([
    "GET /mail/oauth/google/callback",
    "GET /mail/oauth/microsoft/admin-consent/callback",
    "GET /mail/oauth/microsoft/callback",
    "POST /mail/webhook/google",
    "POST /mail/webhook/microsoft",
  ]);
});

describe("through the server, not signed in", () => {
  test.each(listed(open))("%s answers", async (_title, address) => {
    const res = await visit(address);
    expect(answer(res)).not.toMatch(/^401/);
    expect(res.status).not.toBe(404);
    expect(res.status).toBeLessThan(500);
  });

  test.each(listed(closed))("%s asks for a sign-in", async (_title, address) => {
    expect(answer(await visit(address))).toBe(SIGN_IN);
  });
});

describe("what Microsoft and Google do", () => {
  const page = (res) => {
    expect(res.status).toBe(302);
    const to = new URL(res.headers.location);
    expect([to.hostname, to.pathname]).toEqual([HOST, "/comms/setup"]);
    return to.searchParams;
  };

  test.each(["microsoft", "google"])("a person who comes back from %s lands on the mail setup page", async (provider) => {
    const res = await visit({ method: "get", path: `/mail/oauth/${provider}/callback?error=access_denied&state=x` });
    expect(page(res).get("mail_error")).toBeTruthy();
  });

  test("an administrator who agreed at Microsoft lands there too", async () => {
    const res = await visit({ method: "get", path: "/mail/oauth/microsoft/admin-consent/callback?admin_consent=True&state=x" });
    expect(page(res).get("mail_adminconsent")).toBe("granted");
  });

  test("Microsoft's test of the address gets its own word back, which is what creates the subscription", async () => {
    const res = await visit({ method: "post", path: "/mail/webhook/microsoft?validationToken=hello" });
    expect([res.status, res.text]).toEqual([200, "hello"]);
  });

  /** The body Google documents for a push: the subscription is named, the topic is not. */
  const notice = (subscription) => ({
    message: { data: Buffer.from(JSON.stringify({ emailAddress: MAILBOX.email_address, historyId: "42" })).toString("base64"), messageId: "1" },
    subscription,
  });

  test("a notice of new Google mail is accepted, and the mailbox is read", async () => {
    const res = await visit({ method: "post", path: "/mail/webhook/google" }).send(notice("projects/praxis/subscriptions/mail-push"));
    expect(res.status).toBe(204);
    expect(mockEnqueue).toHaveBeenCalledWith("mail-sync", "sync", expect.objectContaining({ env: "live" }), expect.anything());
  });

  test("a notice from somebody else's Google project reads nothing", async () => {
    const res = await visit({ method: "post", path: "/mail/webhook/google" }).send(notice("projects/other/subscriptions/mail-push"));
    expect(res.status).toBe(204);
    expect(mockEnqueue).not.toHaveBeenCalled();
  });
});

/**
 * Behind mail/mail, whose own sign-in covers whatever comes after it, a file
 * that forgot one of its paths would look right for as long as nobody renames
 * it. Alone, it cannot hide.
 */
describe.each(files.filter((f) => f.name !== "mail"))("$name, on its own", ({ router, addresses }) => {
  const alone = express();
  alone.use("/api/tenant/mail", router);
  alone.use(notFoundHandler);
  alone.use(errorHandler);
  const ask = ({ method, path }) => request(alone)[method](`/api/tenant${path}`);

  test("asks for a sign-in on every address it has", async () => {
    const without = [];
    for (const a of addresses) if (answer(await ask(a)) !== SIGN_IN) without.push(title(a));
    expect(without).toEqual([]);
  });

  test("lets by what is not its own", async () => {
    for (const a of open) expect([title(a), (await ask(a)).status]).toEqual([title(a), 404]);
  });
});
