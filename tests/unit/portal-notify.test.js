"use strict";

/**
 * 14180 — telling clients what is waiting in their portal, by email and push.
 *
 *   PRODUCER (shared/notifications/notify-portal.js)
 *     1. Only the listed events, only the kind worth telling (a team reply,
 *        not the client's own message; a stage DONE, not started).
 *     2. Never from a sandbox, never without a tenant to queue for.
 *     3. The outbox row is written inside a savepoint, so a failure cannot
 *        abort the business transaction — and nothing throws.
 *     4. One job per client, topic and window: a burst is one message.
 *
 *   DELIVERY (modules/portal/portal_notify.service.js)
 *     5. Switches: defaults (shipment steps off by email), per-scope topics,
 *        a hidden topic kept as it was.
 *     6. A chat reply pushed only to people who have not read it; emailed at
 *        most once an hour per conversation.
 *     7. Everything else batched into one email per person, with the send
 *        point an administrator can route; a person told once is not told
 *        again on a retry; a failed send gives its claim back and the job
 *        is retried.
 *     8. A push endpoint must be a real push service (the worker POSTs to it).
 */

let mockRows;
let mockPushes;
let mockEmails;
let mockEnqueued;
let mockCtx;
let mockDb;

jest.mock("../../src/config/request-context", () => ({
  getTenant: () => (mockCtx ? mockCtx.tenant : null),
  getEnv: () => (mockCtx ? mockCtx.env : null),
  get: () => mockCtx,
}));
jest.mock("../../src/jobs/queue-producer", () => ({
  enqueue: async (...args) => {
    mockEnqueued.push(args);
    return { id: "job" };
  },
}));
jest.mock("../../src/services/tenant/registry.service", () => ({
  resolveBySlug: async (slug) => ({ slug, tenant_id: "t-1", db_name: "db" }),
  publicSurfaceOrigin: async () => "https://acme.example",
  workspaceOrigin: async () => ({ origin: "https://acme.praxis.test" }),
}));
jest.mock("../../src/shared/push/push.service", () => ({
  sendToPortalUser: async (c, p) => {
    mockPushes.push(p);
    return { sent: 1, failed: 0, total: 1 };
  },
  getPublicKey: async () => "BPUBLIC",
  currentKeyFingerprint: async () => "fp",
}));
jest.mock("../../src/services/email.service", () => ({
  send: async (c, m) => {
    if (m.to === "fails@acme.cm") throw new Error("SMTP down");
    mockEmails.push(m);
    return { messageId: "m" };
  },
}));
// The sender's own mailboxes (MAI-40).
const mockPosted = [];
jest.mock("../../src/modules/mail/mail/record-conversations", () => ({
  suggested: async () => null,
  send: async (m, a) => {
    if (a.into.refuses) throw a.into.refuses;
    mockPosted.push(a);
    return { suppressed: false };
  },
}));
jest.mock("../../src/modules/mail/mail/send-from", () => ({ choices: async () => ({ mailboxes: [], company: "hello@acme.cm", selected: null }) }));
// A team message's files, read once for every recipient (Send by email, B4).
jest.mock("../../src/services/storage.service", () => ({
  get: async () => Buffer.from("%PDF-1.4"),
}));
jest.mock("../../src/modules/branding/branding.service", () => ({
  getBranding: async () => ({ name: "Acme Logistics", primary: "#0a7d5a", primaryForeground: "#ffffff", logoUrl: "/media/logo.png" }),
}));
jest.mock("../../src/modules/portal/portal_notify.repo", () =>
  new Proxy({}, {
    get: (_t, name) => (...args) => {
      if (!mockDb[name]) throw new Error(`repo.${String(name)} not mocked`);
      return mockDb[name](...args);
    },
  }));

const producer = require("../../src/shared/notifications/notify-portal");
const notify = require("../../src/modules/portal/portal_notify.service");
const { isPushService, schemas } = require("../../src/modules/portal_auth/portal_auth.validator");

const CLIENT = "22222222-2222-4222-8222-222222222222";
const SHIP = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";
const STAGE = "55555555-5555-4555-8555-555555555555";
const INV = "66666666-6666-4666-8666-666666666666";
const QUOTE = "77777777-7777-4777-8777-777777777777";

/** A connection that records what it was asked, and answers from `mockRows`. */
function conn(env) {
  const calls = [];
  const c = {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push({ sql, params });
      for (const [re, answer] of mockRows) {
        if (re.test(sql)) {
          if (answer instanceof Error) throw answer;
          return typeof answer === "function" ? answer(sql, params) : answer;
        }
      }
      return { rows: [], rowCount: 0 };
    }),
  };
  if (env) c[Symbol.for("praxis.conn.env")] = env;
  return c;
}
const inserts = (c) => c.calls.filter((x) => /INSERT INTO portal_notify_outbox/.test(x.sql));

beforeEach(() => {
  mockRows = [];
  mockPushes = [];
  mockEmails = [];
  mockEnqueued = [];
  mockCtx = { tenant: "acme", env: "live" };
  mockDb = {};
});

/* ── the producer ─────────────────────────────────────────────────────── */

describe("which events reach a client", () => {
  test("an event that is not on the list costs nothing — no query at all", async () => {
    const c = conn("live");
    expect(await producer.onEvent(c, { eventTypeKey: "invoice.drafted", entityRef: `invoice:${INV}`, payload: {} })).toBeNull();
    expect(c.calls).toEqual([]);
    expect(mockEnqueued).toEqual([]);
  });

  test("a team reply is recorded for its conversation and queued twice: a quick push, a slow email", async () => {
    const c = conn("live");
    const out = await producer.onEvent(c, {
      eventTypeKey: "portal.client_message",
      entityRef: `client_message:${MSG}`,
      payload: { client_id: CLIENT, dossier_id: SHIP, direction: "STAFF", kind: "TEXT" },
    });
    expect(out).toMatchObject({ clientId: CLIENT, topic: "MESSAGES", thread: SHIP });
    expect(inserts(c)[0].params).toEqual([CLIENT, "MESSAGES", SHIP, "portal.client_message", `client_message:${MSG}`]);
    // Inside a savepoint, released after.
    expect(c.calls[0].sql).toBe("SAVEPOINT portal_notify");
    expect(c.calls.map((x) => x.sql)).toContain("RELEASE SAVEPOINT portal_notify");
    expect(mockEnqueued.map((e) => [e[0], e[1]])).toEqual([
      ["portal-notify-deliver", "push"],
      ["portal-notify-deliver", "email"],
    ]);
    const [push, email] = mockEnqueued.map((e) => e[3].delay);
    expect(push).toBeGreaterThanOrEqual(12_000);
    expect(push).toBeLessThanOrEqual(20_000);
    expect(email).toBeGreaterThanOrEqual(10 * 60_000);
  });

  test("the client's OWN message is not news to them", async () => {
    const c = conn("live");
    const out = await producer.onEvent(c, {
      eventTypeKey: "portal.client_message",
      entityRef: `client_message:${MSG}`,
      payload: { client_id: CLIENT, dossier_id: null, kind: "TEXT" },
    });
    expect(out).toBeNull();
    expect(c.calls).toEqual([]);
  });

  test("a stage is told when it is DONE and client-visible — read, not trusted from the payload", async () => {
    mockRows = [[/FROM milestone_instance mi/, { rows: [{ client_id: CLIENT }] }]];
    const c = conn("live");
    await producer.onEvent(c, {
      eventTypeKey: "milestone.advanced",
      entityRef: `dossier:${SHIP}`,
      payload: { milestone_instance_id: STAGE, to: "IN_PROGRESS" },
    });
    expect(inserts(c)).toEqual([]);

    const out = await producer.onEvent(c, {
      eventTypeKey: "milestone.advanced",
      entityRef: `dossier:${SHIP}`,
      payload: { milestone_instance_id: STAGE, to: "DONE" },
    });
    expect(out).toMatchObject({ topic: "SHIPMENTS", item: `milestone_instance:${STAGE}` });
    const read = c.calls.find((x) => /FROM milestone_instance mi/.test(x.sql));
    expect(read.sql).toMatch(/is_client_visible/);
  });

  test("an internal stage — no client-visible row — records nothing", async () => {
    const c = conn("live");
    const out = await producer.onEvent(c, {
      eventTypeKey: "milestone.advanced",
      entityRef: `dossier:${SHIP}`,
      payload: { milestone_instance_id: STAGE, to: "DONE" },
    });
    expect(out).toBeNull();
    expect(inserts(c)).toEqual([]);
    expect(mockEnqueued).toEqual([]);
  });

  test("never from a sandbox, never without a tenant", async () => {
    const sandbox = conn("sandbox");
    const evt = { eventTypeKey: "client_request.created", entityRef: `client_request:${MSG}`, payload: { client_id: CLIENT } };
    expect(await producer.onEvent(sandbox, evt)).toBeNull();
    expect(sandbox.calls).toEqual([]);

    mockCtx = null;
    const live = conn("live");
    expect(await producer.onEvent(live, evt)).toBeNull();
    expect(live.calls).toEqual([]);
  });

  test("a failed write rolls back to the savepoint and does not throw into the business operation", async () => {
    mockRows = [[/INSERT INTO portal_notify_outbox/, new Error("relation does not exist")]];
    const c = conn("live");
    const out = await producer.onEvent(c, {
      eventTypeKey: "invoice_bundle.published", entityRef: `final_invoice:${INV}`, payload: { client_id: CLIENT },
    });
    expect(out).toBeNull();
    expect(c.calls.map((x) => x.sql)).toContain("ROLLBACK TO SAVEPOINT portal_notify");
    expect(mockEnqueued).toEqual([]);
  });

  test("a burst is one job: the same client, topic and window share a job id", async () => {
    const meta = { slug: "acme" };
    const t0 = 28_333_334 * 60_000 + 40_000; // 40 s into a minute
    await producer.schedule(meta, { clientId: CLIENT, topic: "BILLING" }, t0);
    await producer.schedule(meta, { clientId: CLIENT, topic: "BILLING" }, t0 + 5_000);
    await producer.schedule(meta, { clientId: CLIENT, topic: "BILLING" }, t0 + 30_000);
    const ids = mockEnqueued.map((e) => e[3].jobId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(ids[0]).not.toMatch(/:/);
  });
});

/* ── the switches ─────────────────────────────────────────────────────── */

describe("a person's own switches", () => {
  test("defaults: everything on, except shipment steps by email", async () => {
    mockDb.setting = async () => null;
    const s = await notify.settings(null, { clientId: CLIENT, email: "marie@acme.cm", scope: "ALL" });
    expect(s.topics.map((x) => x.topic)).toEqual(["MESSAGES", "REQUESTS", "QUOTES", "BILLING", "PROPOSALS", "SHIPMENTS"]);
    // A quote request's news is emailed by default (tenant review 29 Sep 2026, B3).
    expect(s.topics.find((x) => x.topic === "QUOTES")).toEqual({ topic: "QUOTES", email: true, push: true });
    expect(s.topics.find((x) => x.topic === "SHIPMENTS")).toEqual({ topic: "SHIPMENTS", email: false, push: true });
    expect(s.topics.find((x) => x.topic === "BILLING")).toEqual({ topic: "BILLING", email: true, push: true });
  });

  test("a colleague given Billing only is offered the General conversation and billing — nothing else", async () => {
    mockDb.setting = async () => null;
    const s = await notify.settings(null, { clientId: CLIENT, email: "fin@acme.cm", scope: "BILLING" });
    expect(s.topics.map((x) => x.topic)).toEqual(["MESSAGES", "BILLING"]);
  });

  test("saving keeps a topic this person cannot see exactly as it was", async () => {
    let saved = null;
    mockDb.setting = async () => (saved ? { email_off: saved.emailOff, push_off: saved.pushOff } : { email_off: ["SHIPMENTS", "PROPOSALS"], push_off: [] });
    mockDb.saveSetting = async (c, s) => {
      saved = s;
      return s;
    };
    await notify.saveSettings(null, {
      clientId: CLIENT, email: "fin@acme.cm", scope: "BILLING",
      topics: [{ topic: "BILLING", email: false, push: true }, { topic: "SHIPMENTS", email: true, push: true }],
    });
    // BILLING turned off by email; SHIPMENTS and PROPOSALS untouched — this
    // person cannot see them, so their choice cannot be changed from here.
    expect(saved.emailOff.sort()).toEqual(["BILLING", "PROPOSALS", "SHIPMENTS"]);
    expect(saved.pushOff).toEqual([]);
  });
});

/* ── delivery ─────────────────────────────────────────────────────────── */

const MARIE = { email: "marie@acme.cm", scope: "ALL", granted_at: "2026-01-01", portal_user_id: "pu-1", devices: 1, language: "en" };
const PAUL = { email: "paul@acme.cm", scope: "OPERATIONS", granted_at: "2026-01-01", portal_user_id: "pu-2", devices: 2, language: "fr" };
const FIN = { email: "fin@acme.cm", scope: "BILLING", granted_at: "2026-01-01", portal_user_id: "pu-3", devices: 1, language: "en" };

function deliveryDb({ people, waiting, unread = {}, told = false, claim = () => 1, emailed = [] }) {
  const marked = [];
  const released = [];
  Object.assign(mockDb, {
    audience: async () => people,
    clientProfile: async () => ({ name: "Acme Trading", preferred_language: "en" }),
    waiting: async (c, { channel }) => (waiting[channel] || []),
    markDone: async (c, { ids, channel }) => marked.push([channel, ids]),
    unreadReplies: async (c, { portalUserId }) => unread[portalUserId] || [],
    recentlyTold: async () => told,
    claim: async (c, a) => claim(a),
    release: async (c, id) => released.push(id),
    sweep: async () => {},
    staleGroups: async () => [],
    invoices: async () => [{ invoice_id: INV, doc_number: "FA-2026-0012", currency: "XAF", total_ttc: "1250000", payment_due_on: "2026-10-30", documents: 3 }],
    proofs: async () => [],
    requests: async () => [],
    quotations: async (c, { ids }) => (ids.includes(QUOTE) ? [{ quotation_id: QUOTE, doc_number: "QT-2026-0004" }] : []),
    stages: async () => [],
    manuallySent: async () => new Set(),
    quoteRequests: async () => [],
    emailedPackages: async () => new Map(emailed.map(([invoiceId, ...readers]) => [invoiceId, new Set(readers)])),
    emailedRequests: async () => new Map(),
  });
  return { marked, released };
}

const TENANT = { slug: "acme", tenant_id: "t-1" };

describe("a reply from the team", () => {
  const rows = [{ outbox_id: 7, event_key: "portal.client_message", item_ref: `client_message:${MSG}` }];

  test("is pushed to whoever has not read it, and opens that conversation", async () => {
    const { marked } = deliveryDb({
      people: [MARIE, PAUL],
      waiting: { push: rows },
      unread: { "pu-1": [{ message_id: MSG, body: "The truck left Douala", author: "Awa", dossier_ref: null }] },
    });
    const out = await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "MESSAGES", thread: "general", stage: "push" });
    // Paul read it in the portal already: nothing for him.
    expect(mockPushes).toHaveLength(1);
    expect(mockPushes[0]).toMatchObject({
      portal_user_id: "pu-1",
      title: "Acme Logistics",
      body: "Awa: The truck left Douala",
      url: "/portal?chat=general",
      tag: "messages:general",
      urgency: "high",
    });
    expect(out.pushed).toBe(1);
    expect(marked).toEqual([["push", [7]]]);
  });

  test("a shipment's conversation says which shipment, and a Billing-only colleague is not told", async () => {
    deliveryDb({
      people: [FIN, MARIE],
      waiting: { push: rows },
      unread: {
        "pu-1": [{ message_id: MSG, body: "", attachment_kind: "IMAGE", author: "Awa", dossier_ref: "PRX-2026-0418" }],
        "pu-3": [{ message_id: MSG, body: "x", author: "Awa", dossier_ref: "PRX-2026-0418" }],
      },
    });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "MESSAGES", thread: SHIP, stage: "push" });
    expect(mockPushes.map((p) => p.portal_user_id)).toEqual(["pu-1"]);
    expect(mockPushes[0].title).toBe("Acme Logistics · PRX-2026-0418");
    expect(mockPushes[0].body).toBe("Awa: Photo");
    expect(mockPushes[0].url).toBe(`/portal?chat=${SHIP}`);
  });

  test("is emailed at most once an hour per conversation", async () => {
    const { marked } = deliveryDb({
      people: [MARIE],
      waiting: { email: rows },
      unread: { "pu-1": [{ message_id: MSG, body: "Hello", author: "Awa" }] },
      told: true,
    });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "MESSAGES", thread: "general", stage: "email" });
    expect(mockEmails).toEqual([]);
    // Handled, not left waiting: the earlier email already said the thread moved.
    expect(marked).toEqual([["email", [7]]]);
  });

  test("the email greets them by the first name on their login (POR-06)", async () => {
    deliveryDb({ people: [{ ...PAUL, full_name: "NDI Paul" }], waiting: { email: rows }, unread: { "pu-2": [{ message_id: MSG, body: "Le camion est parti", author: "Awa" }] } });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "MESSAGES", thread: "general", stage: "email" });
    expect(mockEmails[0].text).toContain("\n\nBonjour Paul,\n\n");
    expect(mockEmails[0].text).not.toContain("Madame, Monsieur,");
  });

  test("the email is in the person's language, with French punctuation", async () => {
    deliveryDb({
      people: [PAUL],
      waiting: { email: rows },
      unread: { "pu-2": [{ message_id: MSG, body: "Le camion est parti", author: "Awa" }] },
    });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "MESSAGES", thread: "general", stage: "email" });
    expect(mockEmails).toHaveLength(1);
    expect(mockEmails[0].subject).toBe("Awa vous a écrit");
    expect(mockEmails[0].text).toContain("\n\nMadame, Monsieur,\n\n");
    expect(mockEmails[0].html).toContain("Madame, Monsieur,");
    // The message itself, in full view, and whose it is under it.
    expect(mockEmails[0].text).toContain("\n\nLe camion est parti\nAwa\n\n");
    expect(mockEmails[0].html).toContain('lang="fr"');
    expect(mockEmails[0].text).toContain("https://acme.example/portal?chat=general");
    expect(mockEmails[0].sendPoint).toBe("portal.notify");
  });

  test("a portal the admin console allows one language writes in it to everybody (LAN-03)", async () => {
    deliveryDb({
      people: [PAUL],
      waiting: { email: rows },
      unread: { "pu-2": [{ message_id: MSG, body: "Le camion est parti", author: "Awa" }] },
    });
    mockRows = [[/live\.site_switches/, { rows: [{ allowed_languages: ["en"] }] }]];
    await notify.deliver(conn(), { tenant: TENANT, clientId: CLIENT, topic: "MESSAGES", thread: "general", stage: "email" });
    expect(mockEmails.map((m) => m.language)).toEqual(["en"]);
    expect(mockEmails[0].text).toContain("Dear Sir or Madam,");
  });

  test("and the link staff share says the same language for everybody", async () => {
    const { languages } = require("../../src/modules/portal/portal_admin.service");
    const db = (allowed) => {
      mockRows = [
        [/live\.site_switches/, { rows: [{ allowed_languages: allowed }] }],
        [/portal_notify_setting/, { rows: [{ email: PAUL.email, language: "fr" }] }],
        [/client_master/, { rows: [{ preferred_language: "en" }] }],
      ];
      return conn();
    };
    const both = await languages(db(["en", "fr"]), { clientId: CLIENT });
    expect([both(PAUL.email), both(MARIE.email)]).toEqual(["fr", "en"]);
    const one = await languages(db(["fr"]), { clientId: CLIENT });
    expect([one(PAUL.email), one(MARIE.email)]).toEqual(["fr", "fr"]);
  });
});

describe("everything else, batched", () => {
  const rows = [
    { outbox_id: 11, event_key: "invoice.posted", item_ref: `invoice:${INV}` },
    { outbox_id: 12, event_key: "invoice_bundle.published", item_ref: `final_invoice:${INV}` },
  ];

  test("one email and one push per person for the whole batch, to those who handle billing", async () => {
    const { marked } = deliveryDb({ people: [MARIE, PAUL, FIN], waiting: { push: rows, email: rows } });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "BILLING", thread: null, stage: "both" });
    // Paul has the operations side only.
    expect(mockEmails.map((m) => m.to).sort()).toEqual(["fin@acme.cm", "marie@acme.cm"]);
    expect(mockPushes.map((p) => p.portal_user_id).sort()).toEqual(["pu-1", "pu-3"]);
    const mail = mockEmails[0];
    // An invoice and the documents behind it are one piece of news.
    expect(mail.subject).toBe("Your invoice FA-2026-0012");
    expect(mail.text).toContain("Total: 1,250,000 XAF\nDue 30 October 2026");
    expect(mail.text).toContain("Supporting documents: 3 to download");
    // The phone still says how many things there are.
    expect(mockPushes[0].body).toBe("2 billing updates");
    // One invoice: the link opens it.
    expect(mail.text).toContain(`https://acme.example/portal/billing?invoice=${INV}`);
    expect(mail.html).toContain("#0a7d5a");
    expect(mail.html).not.toMatch(/<script/i);
    expect(marked).toEqual([["push", [11, 12]], ["email", [11, 12]]]);
  });

  test("whoever the invoice and its bills were just emailed to is not emailed about them again; phones and the others are", async () => {
    const shared = [rows[1]];
    deliveryDb({ people: [MARIE, FIN], waiting: { push: shared, email: shared } });
    const asked = [];
    mockDb.emailedPackages = async (_c, ids) => {
      asked.push(ids);
      return new Map([[INV, new Set(["marie@acme.cm"])]]);
    };
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "BILLING", thread: null, stage: "both" });
    expect(asked).toEqual([[INV]]);
    expect(mockEmails.map((m) => m.to)).toEqual(["fin@acme.cm"]);
    expect(mockPushes.map((p) => p.portal_user_id).sort()).toEqual(["pu-1", "pu-3"]);
  });

  test("and so for something they were just asked for by email: the portal does not write to them again (MAI-40)", async () => {
    const ASKED = "99999999-9999-4999-8999-999999999999";
    const waiting = [{ outbox_id: 31, event_key: "client_request.created", item_ref: `client_request:${ASKED}` }];
    deliveryDb({ people: [MARIE, { ...FIN, scope: "ALL" }], waiting: { push: waiting, email: waiting } });
    Object.assign(mockDb, {
      // What `repo.requests` reads for the requests still open.
      requests: async (_c, { ids }) => (ids.includes(ASKED) ? [{ client_request_id: ASKED, kind: "DOCUMENT", title: "Packing list", status: "OPEN" }] : []),
      emailedRequests: async (_c, ids) => new Map([[ids[0], new Set(["marie@acme.cm"])]]),
    });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "REQUESTS", thread: null, stage: "both" });
    expect(mockEmails.map((m) => m.to)).toEqual(["fin@acme.cm"]);
    expect(mockPushes).toHaveLength(2);
  });

  test("the rest of a batch still reaches whoever was emailed the package", async () => {
    deliveryDb({ people: [MARIE], waiting: { email: rows } });
    mockDb.emailedPackages = async () => new Map([[INV, new Set(["marie@acme.cm"])]]);
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "BILLING", thread: null, stage: "email" });
    expect(mockEmails).toHaveLength(1);
    expect(mockEmails[0].subject).toBe("Your invoice FA-2026-0012");
    expect(mockEmails[0].text).not.toContain("Supporting documents");
  });

  /** The one email a batch about one thing sends, in this person's language. */
  async function emailFor(topic, event, ref, db, person = MARIE) {
    deliveryDb({ people: [person], waiting: { email: [{ outbox_id: 40, event_key: event, item_ref: ref }] } });
    Object.assign(mockDb, db);
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic, thread: null, stage: "email" });
    expect(mockEmails).toHaveLength(1);
    const [mail] = mockEmails;
    expect(mail.html).toContain("Acme Logistics");
    expect(mail.html).toContain("https://acme.example/media/logo.png");
    expect(`${mail.subject} ${mail.text} ${mail.html.replace(/<!--[\s\S]*?-->/g, "")}`).not.toMatch(/[\u2013\u2014]/);
    return mail;
  }
  const PDF = "88888888-8888-4888-8888-888888888888";

  test("a document asked for is named, with its shipment and its day", async () => {
    const mail = await emailFor("REQUESTS", "client_request.created", `client_request:${PDF}`, {
      requests: async () => [{ kind: "DOCUMENT", status: "OPEN", doc_type_en: "Packing List", doc_type_fr: "Liste de colisage", dossier_ref: "PRX-2026-0418", due_on: "2026-10-30" }],
    });
    expect(mail.subject).toBe("Document needed: Packing List · PRX-2026-0418");
    expect(mail.text).toContain("Document: Packing List\nShipment: PRX-2026-0418\nSend it before: 30 October 2026");
    expect(mail.text).toContain("Open my documents: https://acme.example/portal/documents");
  });

  test("a document sent back says why, and a question is read in the email", async () => {
    const back = await emailFor("REQUESTS", "client_request.rejected", `client_request:${PDF}`, {
      requests: async () => [{ kind: "DOCUMENT", status: "REJECTED", doc_type_en: "Packing List", doc_type_fr: "Liste de colisage", review_note: "Page 2 is missing", due_on: "2026-10-30" }],
    }, { ...MARIE, language: "fr" });
    expect(back.subject).toBe("À renvoyer\u202f: Liste de colisage");
    expect(back.text).toContain("Motif\u00a0: Page 2 is missing");
    expect(back.text).not.toContain("30 octobre");
    mockEmails.length = 0;
    const asked = await emailFor("REQUESTS", "client_request.created", `client_request:${PDF}`, {
      requests: async () => [{ kind: "INFO", status: "OPEN", title: "Who will sign for the delivery?" }],
    });
    expect(asked.subject).toBe("We have a question for you");
    expect(asked.text).toContain("Who will sign for the delivery?");
  });

  test("several things asked for are listed, each with what it needs", async () => {
    const mail = await emailFor("REQUESTS", "client_request.created", `client_request:${PDF}`, {
      requests: async () => [
        { kind: "DOCUMENT", status: "OPEN", doc_type_en: "Packing List", dossier_ref: "PRX-1", due_on: "2026-10-30" },
        { kind: "DOCUMENT", status: "REJECTED", doc_type_en: "Tax Card", review_note: "Out of date" },
      ],
    });
    expect(mail.subject).toBe("We are waiting for 2 things from you");
    expect(mail.text).toContain("- Packing List\n  PRX-1 · by 30/10/2026\n- Please send again: Tax Card\n  Out of date");
  });

  test("a payment: confirmed with thanks, or not, with the reason", async () => {
    const proof = (status, review_note = null) => ({ proofs: async () => [{ payment_proof_id: PDF, status, amount: "1250000", currency: "XAF", review_note }] });
    const yes = await emailFor("BILLING", "payment_proof.confirmed", `payment_proof:${PDF}`, proof("CONFIRMED"));
    expect(yes.subject).toBe("Your payment is confirmed");
    expect(yes.text).toContain("Payment: 1,250,000 XAF");
    mockEmails.length = 0;
    const no = await emailFor("BILLING", "payment_proof.rejected", `payment_proof:${PDF}`, proof("REJECTED", "The slip is for another account"));
    expect(no.subject).toBe("We could not confirm your payment");
    expect(no.text).toContain("Reason: The slip is for another account");
  });

  test("a quotation: its number, its total and how long it holds", async () => {
    const mail = await emailFor("PROPOSALS", "quotation.sent", `quotation:${QUOTE}`, {
      quotations: async () => [{ quotation_id: QUOTE, doc_number: "QT-2026-0004", currency: "XAF", total_ttc: "4284973", valid_until: "2027-01-22" }],
    });
    expect(mail.subject).toBe("Your quotation QT-2026-0004");
    expect(mail.text).toContain("Total: 4,284,973 XAF\nValid until 22 January 2027");
    expect(mail.text).toContain(`Review the quotation: https://acme.example/portal/quotations/${QUOTE}`);
  });

  test("a quote request and a shipment show the journey", async () => {
    const asked = await emailFor("QUOTES", "quote_request.quoted", `quote_request:${PDF}`, {
      quoteRequests: async () => [{ quote_request_id: PDF, public_ref: "SQ-2026-0003", stage: "QUOTED", origin_location: "Lomé", destination_location: "Parakou" }],
    });
    expect(asked.subject).toBe("Your quotation is ready · SQ-2026-0003");
    expect(asked.text).toContain("From: Lomé\nTo: Parakou");
    mockEmails.length = 0;
    const moved = await emailFor("SHIPMENTS", "milestone.advanced", `milestone_instance:${STAGE}`, {
      stages: async () => [{ milestone_instance_id: STAGE, label: "Dédouanement terminé", label_en: "Customs cleared", completed_at: "2026-12-22T09:00:00Z", dossier_id: SHIP, dossier_ref: "PRX-2026-0418", origin: "Douala", destination: "Bangui" }],
    }, { ...MARIE, email_off: [], push_off: [] });
    expect(moved.subject).toBe("Shipment PRX-2026-0418: Customs cleared");
    expect(moved.text).toContain("From: Douala\nTo: Bangui");
    expect(moved.text).toContain("Stage: Customs cleared\nDone on: 22 December 2026");
    expect(moved.text).toContain(`Track my shipment: https://acme.example/portal/shipments/${SHIP}`);
  });

  test("several stages of one shipment name it, and never say your shipments", async () => {
    const stage = (id, dossier, ref) => ({ milestone_instance_id: id, label: "Navire arrivé", label_en: "Vessel arrived", completed_at: "2027-01-05T09:00:00Z", dossier_id: dossier, dossier_ref: ref });
    const told = async (list, language) => {
      mockEmails.length = 0;
      mockPushes.length = 0;
      const waiting = list.map((s, i) => ({ outbox_id: 50 + i, event_key: "milestone.advanced", item_ref: `milestone_instance:${s.milestone_instance_id}` }));
      deliveryDb({ people: [{ ...MARIE, language, email_off: [], push_off: [] }], waiting: { push: waiting, email: waiting } });
      Object.assign(mockDb, { stages: async () => list });
      await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "SHIPMENTS", thread: null, stage: "both" });
      return { subject: mockEmails[0].subject, text: mockEmails[0].text, phone: mockPushes[0].body };
    };
    const same = [stage(STAGE, SHIP, "PRX-2026-0418"), stage(MSG, SHIP, "PRX-2026-0418")];
    const en = await told(same, "en");
    expect(en).toMatchObject({ subject: "Shipment PRX-2026-0418: 2 stages done", phone: "PRX-2026-0418: 2 stages done" });
    expect(en.text).toContain("These stages of your shipment are done.");
    expect(en.text).toContain("Track my shipment: ");
    expect(en.text).not.toMatch(/shipments (have|updates)|my shipments/);
    const fr = await told(same, "fr");
    expect(fr).toMatchObject({ subject: "Expédition PRX-2026-0418\u202f: 2 étapes terminées", phone: "PRX-2026-0418\u202f: 2 étapes terminées" });
    expect(fr.text).toContain("Ces étapes de votre expédition sont terminées.");
    const two = await told([same[0], stage(MSG, INV, "PRX-2026-0419")], "en");
    expect(two).toMatchObject({ subject: "Acme Logistics: 2 shipment updates", phone: "2 shipment updates" });
    expect(two.text).toContain("Here is how far your shipments have come.");
  });

  test("somebody who switched a topic off by email is not emailed about it", async () => {
    deliveryDb({ people: [{ ...MARIE, email_off: ["BILLING"], push_off: [] }], waiting: { push: rows, email: rows } });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "BILLING", thread: null, stage: "both" });
    expect(mockEmails).toEqual([]);
    expect(mockPushes).toHaveLength(1);
  });

  test("whoever was just emailed the invoice with its bills is not emailed that it is shared; the others are, and every phone hears", async () => {
    const shared = [rows[1]];
    deliveryDb({ people: [MARIE, FIN], waiting: { push: shared, email: shared }, emailed: [[INV, "marie@acme.cm"]] });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "BILLING", thread: null, stage: "both" });
    expect(mockEmails.map((m) => m.to)).toEqual(["fin@acme.cm"]);
    expect(mockPushes).toHaveLength(2);
  });

  test("a person already told (a retried job) is not told again", async () => {
    deliveryDb({ people: [MARIE], waiting: { push: rows, email: rows }, claim: () => null });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "BILLING", thread: null, stage: "both" });
    expect(mockEmails).toEqual([]);
    expect(mockPushes).toEqual([]);
  });

  test("a failed send gives its claim back, leaves the rows waiting and fails the job for a retry", async () => {
    let n = 0;
    const { marked, released } = deliveryDb({
      people: [{ ...MARIE, email: "fails@acme.cm" }],
      waiting: { email: rows },
      claim: () => ++n,
    });
    await expect(
      notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "BILLING", thread: null, stage: "email" }),
    ).rejects.toThrow("SMTP down");
    expect(released).toEqual([1]);
    expect(marked).toEqual([]);
  });

  // Meeting 6, PR 4: a commercial quotation reaches the client on the offers
  // switch, and opens on its own page in the portal. Since the lean revamp it
  // is the only offer there is.
  test("a sent quotation is pushed, and opens its page in Quotations", async () => {
    const { marked } = deliveryDb({
      people: [MARIE],
      waiting: { push: [{ outbox_id: 21, event_key: "quotation.sent", item_ref: `quotation:${QUOTE}` }] },
    });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "PROPOSALS", thread: null, stage: "push" });
    expect(mockPushes).toHaveLength(1);
    expect(mockPushes[0]).toMatchObject({ body: "Quotation QT-2026-0004", url: `/portal/quotations/${QUOTE}`, tag: "proposals:all" });
    expect(marked).toEqual([["push", [21]]]);
  });

  test("nothing still true, nothing sent: an answered quotation is no longer news", async () => {
    const { marked } = deliveryDb({
      people: [MARIE],
      waiting: { push: [{ outbox_id: 20, event_key: "quotation.sent", item_ref: `quotation:${INV}` }] },
    });
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "PROPOSALS", thread: null, stage: "push" });
    expect(mockPushes).toEqual([]);
    expect(marked).toEqual([["push", [20]]]);
  });
});

describe("a device", () => {
  test("must belong to a real push service — the worker POSTs to it", () => {
    expect(isPushService("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushService("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isPushService("https://web.push.apple.com/QGx")).toBe(true);
    expect(isPushService("https://wns2-db5p.notify.windows.com/w/?token=x")).toBe(true);
    expect(isPushService("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isPushService("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isPushService("https://fcm.googleapis.com.evil.example/x")).toBe(false);
    expect(isPushService("https://fcm.googleapis.com:8443/x")).toBe(false);
    const bad = schemas.pushSubscribe.safeParse({
      subscription: { endpoint: "https://internal.local/hook", keys: { p256dh: "a", auth: "b" } },
    });
    expect(bad.success).toBe(false);
  });

  test("settings take the six topics and nothing else", () => {
    expect(schemas.notifySettings.safeParse({ topics: [{ topic: "QUOTES", email: true, push: true }] }).success).toBe(true);
    expect(schemas.notifySettings.safeParse({ topics: [{ topic: "BILLING", email: false, push: true }] }).success).toBe(true);
    expect(schemas.notifySettings.safeParse({ topics: [{ topic: "PAYROLL", email: false, push: true }] }).success).toBe(false);
    expect(schemas.notifySettings.safeParse({ topics: [], client_id: CLIENT }).success).toBe(false);
  });
});


/* ── tenant review 29 Sep 2026, PR 1 (B3, B4, B5) ─────────────────────── */

const QR = "77777777-7777-4777-8777-777777777777";

describe("a quote request made in the portal (B3)", () => {
  test("is read off its row — and only a PORTAL request reaches a client", async () => {
    mockRows = [[/FROM quote_request WHERE quote_request_id/, { rows: [{ client_id: CLIENT }] }]];
    const c = conn("live");
    const out = await producer.onEvent(c, { eventTypeKey: "quote_request.created", entityRef: `quote_request:${QR}`, payload: {} });
    expect(out).toMatchObject({ clientId: CLIENT, topic: "QUOTES", item: `quote_request:${QR}` });
    const read = c.calls.find((x) => /FROM quote_request WHERE quote_request_id/.test(x.sql));
    // A website enquiry is never emailed: anyone can type any address into the public form.
    expect(read.sql).toMatch(/intake_channel = 'PORTAL'/);
  });

  test("a website enquiry — no PORTAL row — records nothing", async () => {
    const c = conn("live");
    expect(await producer.onEvent(c, { eventTypeKey: "quote_request.created", entityRef: `quote_request:${QR}`, payload: {} })).toBeNull();
    expect(inserts(c)).toEqual([]);
  });

  test("the acknowledgement and QUOTED are emailed and pushed; UNDER_REVIEW is a push only", async () => {
    const rows = [
      { outbox_id: 31, event_key: "quote_request.created", item_ref: `quote_request:${QR}` },
      { outbox_id: 32, event_key: "quote_request.under_review", item_ref: `quote_request:${QR}` },
      { outbox_id: 33, event_key: "quote_request.quoted", item_ref: `quote_request:${QR}` },
    ];
    const { marked } = deliveryDb({ people: [MARIE], waiting: { push: rows, email: rows } });
    mockDb.quoteRequests = async () => [{ quote_request_id: QR, public_ref: "SQ-2026-0003", stage: "QUOTED" }];
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "QUOTES", thread: null, stage: "both" });
    expect(mockEmails).toHaveLength(1);
    expect(mockEmails[0].text).toContain("We received your request SQ-2026-0003");
    expect(mockEmails[0].text).toContain("Your quotation for SQ-2026-0003 is ready");
    expect(mockEmails[0].text).not.toContain("We are reviewing");
    expect(mockPushes).toHaveLength(1);
    expect(mockPushes[0].url).toBe("/portal/requests");
    // Every row is handled on both channels, the push-only one included.
    expect(marked).toEqual([["push", [31, 32, 33]], ["email", [31, 32, 33]]]);
  });

  // Lean revamp PR 6: a request is told by its STAGE, never the retiring status.
  // The first move out of New is a push only, as "under review" was.
  test("a stage move is a push only, never an email", async () => {
    const rows = [{ outbox_id: 52, event_key: "quote_request.stage_moved", item_ref: `quote_request:${QR}` }];
    deliveryDb({ people: [MARIE], waiting: { push: rows, email: rows } });
    mockDb.quoteRequests = async () => [{ quote_request_id: QR, public_ref: "SQ-2026-0003", stage: "CONTACTED" }];
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "QUOTES", thread: null, stage: "both" });
    expect(mockEmails).toHaveLength(0);
    expect(mockPushes).toHaveLength(1);
    expect(mockPushes[0].body).toContain("We are reviewing your request SQ-2026-0003");
  });

  test("the producer tells only the first move out of New, so a move is never told twice", () => {
    const spec = producer.EVENTS["quote_request.stage_moved"];
    expect(spec.when({ from: "NEW", to: "CONTACTED" })).toBe(true);
    expect(spec.when({ from: "NEW", to: "MEETING" })).toBe(true);
    expect(spec.when({ from: "CONTACTED", to: "QUOTED" })).toBe(false);
    expect(spec.when({ from: "MEETING", to: "LOST" })).toBe(false);
  });

  test("a win and a loss read the request's stage in the client's words", async () => {
    const cases = [
      ["QUOTED", "Your quotation for SQ-2026-0003 is ready"],
      ["WON", "You accepted our quotation for SQ-2026-0003. Thank you."],
      ["LOST", "Your request SQ-2026-0003 is closed"],
    ];
    for (const [stage, words] of cases) {
      mockEmails.length = 0;
      const ev = stage === "WON" ? "quote_request.won" : stage === "LOST" ? "quote_request.lost" : "quote_request.quoted";
      const rows = [{ outbox_id: 51, event_key: ev, item_ref: `quote_request:${QR}` }];
      deliveryDb({ people: [MARIE], waiting: { email: rows } });
      mockDb.quoteRequests = async () => [{ quote_request_id: QR, public_ref: "SQ-2026-0003", stage }];
      await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "QUOTES", thread: null, stage: "email" });
      expect(mockEmails).toHaveLength(1);
      expect(mockEmails[0].text).toContain(words);
    }
  });

  test("each stage has its words, in English and French", () => {
    expect(notify.QUOTE_WORDS).toEqual({ NEW: "received", CONTACTED: "review", MEETING: "review", QUOTED: "quoted", WON: "won", LOST: "lost" });
    for (const lang of ["en", "fr"]) {
      for (const w of new Set(Object.values(notify.QUOTE_WORDS))) expect(typeof notify.COPY[lang].quotes[w]).toBe("function");
    }
    // The legacy status events name the stage they move to.
    expect(notify.stageOfEvent("quote_request.created", { stage: "QUOTED" })).toBe("NEW");
    expect(notify.stageOfEvent("quote_request.clarification_required", null)).toBe("CONTACTED");
    expect(notify.stageOfEvent("quote_request.stage_moved", { stage: "MEETING" })).toBe("MEETING");
  });

  test("only UNDER_REVIEW waiting on email: nothing is emailed, the row is still handled", async () => {
    const rows = [{ outbox_id: 41, event_key: "quote_request.under_review", item_ref: `quote_request:${QR}` }];
    const { marked } = deliveryDb({ people: [MARIE], waiting: { email: rows } });
    mockDb.quoteRequests = async () => [{ quote_request_id: QR, public_ref: "SQ-2026-0003", stage: "CONTACTED" }];
    await notify.deliver(null, { tenant: TENANT, clientId: CLIENT, topic: "QUOTES", thread: null, stage: "email" });
    expect(mockEmails).toEqual([]);
    expect(marked).toEqual([["email", [41]]]);
  });
});

const TEAM_MSG = {
  message_id: MSG, client_id: CLIENT, dossier_id: SHIP, direction: "STAFF", body: "The truck left Douala.\n\nETA Bangui Friday.",
  created_at: "2026-09-30T10:00:00Z", client_name: "GOUM", dossier_ref: "PRX-2026-0418", origin: "Douala", destination: "Bangui",
  author_email: "tom@smartls.cm", author_name: "Tom Blake",
  attachments: [{ attachment_id: "a1", kind: "FILE", file_name: "BL.pdf", mime_type: "application/pdf", byte_size: 1200, storage_path: "v/bl.pdf" }],
};
const ELISHA = { email: "elisha@goum.cm", full_name: "Elisha Godwin", scope: "ALL", portal_user_id: "pu-9", status: "ACTIVE", last_login_at: "2026-09-29T08:00:00Z", language: "en" };

describe("Send by email (B4)", () => {
  function sendDb({ people = [ELISHA], claimed = () => 1 } = {}) {
    const released = [];
    Object.assign(mockDb, {
      teamMessage: async () => TEAM_MSG,
      reachList: async () => people,
      clientProfile: async () => ({ name: "GOUM", preferred_language: "en" }),
      claimManual: async (c, a) => claimed(a),
      release: async (c, id) => released.push(id),
      messageOutbox: async () => [],
      threadEmails: async () => [],
      threadCursors: async () => [],
    });
    return { released };
  }

  test("sends one branded email with the sender's signature, the file attached and a reply-to", async () => {
    sendDb();
    const c = conn("live");
    const out = await notify.emailTeamMessage(c, {
      messageId: MSG, recipients: ["Elisha@goum.cm"], requestKey: "k-1", actor: { user_id: "u-tom" }, tenant: TENANT,
    });
    expect(out.emailed).toEqual(["elisha@goum.cm"]);
    expect(mockEmails).toHaveLength(1);
    const mail = mockEmails[0];
    expect(mail.subject).toBe("GOUM · PRX-2026-0418");
    expect(mail.signature).toBe("auto");
    expect(mail.actorUserId).toBe("u-tom");
    expect(mail.replyTo).toBe("tom@smartls.cm");
    expect(mail.attachments).toEqual([expect.objectContaining({ filename: "BL.pdf" })]);
    expect(mail.text).toContain("The truck left Douala.");
    expect(mail.text).toContain("Shipment: PRX-2026-0418\nRoute: Douala → Bangui\nFiles: 1 file attached");
    expect(mail.text).toContain(`https://acme.example/portal?chat=${SHIP}`);
    expect(mail.html).toContain("#0a7d5a");
    expect(mail.html).not.toMatch(/<script/i);
  });

  test("a double click — the same key, the claim already taken — sends nothing twice", async () => {
    sendDb({ claimed: () => null });
    const out = await notify.emailTeamMessage(conn("live"), {
      messageId: MSG, recipients: ["elisha@goum.cm"], requestKey: "k-1", actor: {}, tenant: TENANT,
    });
    expect(out.already).toEqual(["elisha@goum.cm"]);
    expect(mockEmails).toEqual([]);
  });

  test("reaches someone who has not signed in, never a disabled login or a stranger", async () => {
    sendDb({ people: [{ ...ELISHA, last_login_at: null }, { ...ELISHA, email: "gone@goum.cm", status: "DISABLED" }] });
    const ok = await notify.emailTeamMessage(conn("live"), { messageId: MSG, recipients: ["elisha@goum.cm"], requestKey: "k", actor: {}, tenant: TENANT });
    expect(ok.emailed).toEqual(["elisha@goum.cm"]);
    await expect(notify.emailTeamMessage(conn("live"), { messageId: MSG, recipients: ["gone@goum.cm"], requestKey: "k", actor: {}, tenant: TENANT }))
      .rejects.toMatchObject({ code: "RECIPIENT_NOT_ALLOWED" });
    await expect(notify.emailTeamMessage(conn("live"), { messageId: MSG, recipients: ["someone@else.cm"], requestKey: "k", actor: {}, tenant: TENANT }))
      .rejects.toMatchObject({ code: "RECIPIENT_NOT_ALLOWED" });
  });

  test("never from TEST", async () => {
    sendDb();
    await expect(notify.emailTeamMessage(conn("sandbox"), { messageId: MSG, recipients: ["elisha@goum.cm"], requestKey: "k", actor: {}, tenant: TENANT }))
      .rejects.toMatchObject({ code: "SANDBOX_NO_EMAIL" });
    expect(mockEmails).toEqual([]);
  });

  test("a failed send gives its claim back so the next click can send", async () => {
    const { released } = sendDb({ people: [{ ...ELISHA, email: "fails@acme.cm" }], claimed: () => 5 });
    await expect(notify.emailTeamMessage(conn("live"), { messageId: MSG, recipients: ["fails@acme.cm"], requestKey: "k", actor: {}, tenant: TENANT }))
      .rejects.toMatchObject({ code: "EMAIL_FAILED" });
    expect(released).toEqual([5]);
  });

  const FIRST = { ...ELISHA, email: "first@client.example", full_name: "First Person" };
  const SECOND = { ...ELISHA, email: "second@client.example", full_name: "Second Person", portal_user_id: "pu-10", language: "fr" };
  const send = { actor: { user_id: "u-tom" }, mail: (fn) => fn({}), env: "live", slug: "acme" };
  const both = { messageId: MSG, recipients: ["first@client.example", "second@client.example"], requestKey: "k-1", actor: send.actor, tenant: TENANT };

  test("the window opens on who may receive it, the client's subject and the company's address (MAI-40)", async () => {
    sendDb({ people: [FIRST, SECOND] });
    const w = await notify.messageWindow(conn("live"), { messageId: MSG, tenant: TENANT, send });
    expect(w.recipients.map((r) => r.email)).toEqual(["first@client.example", "second@client.example"]);
    expect(w.email).toMatchObject({ subject: `${TEAM_MSG.client_name} · ${TEAM_MSG.dossier_ref}`, from: { company: "hello@acme.cm" }, conversation: { suggested: null } });
    expect(w.email.refs).toEqual([`dossier:${TEAM_MSG.dossier_id}`, `client:${TEAM_MSG.client_id}`]);
  });

  test("one email each, in each one's language, until somebody is in copy; then one to them all", async () => {
    sendDb({ people: [FIRST, SECOND] });
    await notify.emailTeamMessage(conn("live"), { ...both, window: { ctx: send, choice: {}, into: null } });
    expect(mockEmails.map((m) => [m.to, m.language])).toEqual([["first@client.example", "en"], ["second@client.example", "fr"]]);
    mockEmails.length = 0;
    const out = await notify.emailTeamMessage(conn("live"), { ...both, window: { ctx: send, choice: { cc: ["boss@client.example"] }, into: null } });
    expect(mockEmails).toHaveLength(1);
    expect(mockEmails[0]).toMatchObject({ to: ["first@client.example", "second@client.example"], cc: ["boss@client.example"], language: "en" });
    expect(mockEmails[0].text).not.toContain("First");
    expect(out.emailed).toEqual(["first@client.example", "second@client.example"]);
  });

  test("into a conversation: one email, signed, in that mailbox; a refusal is the mailbox's own, and gives the claims back", async () => {
    let n = 0;
    const { released } = sendDb({ people: [FIRST, SECOND], claimed: () => (n += 1) });
    const into = { thread: { email_thread_id: "th-1" }, subject: "Re: Your container" };
    await notify.emailTeamMessage(conn("live"), { ...both, window: { ctx: send, choice: {}, into } });
    expect(mockEmails).toEqual([]);
    expect(mockPosted).toHaveLength(1);
    expect(mockPosted[0]).toMatchObject({
      signed: true, entityRef: `client:${TEAM_MSG.client_id}`,
      message: { to: ["first@client.example", "second@client.example"], subject: "Re: Your container", files: [expect.objectContaining({ filename: "BL.pdf" })] },
    });
    const { AppError } = require("../../src/utils/errors");
    const refuses = new AppError("MAILBOX_SIGN_IN", "Connect this mailbox again.", 422);
    await expect(notify.emailTeamMessage(conn("live"), { ...both, window: { ctx: send, choice: {}, into: { ...into, refuses } } })).rejects.toBe(refuses);
    expect(released).toEqual([3, 4]);
  });

  test("the shared body is strict: who, and the key that makes it once", () => {
    const { clientPortal } = require("@praxis/shared");
    expect(clientPortal.messageEmail.safeParse({ recipients: ["a@b.cm"], request_key: "00000000-0000-4000-8000-000000000001" }).success).toBe(true);
    expect(clientPortal.messageEmail.safeParse({ recipients: [], request_key: "00000000-0000-4000-8000-000000000001" }).success).toBe(false);
    expect(clientPortal.messageEmail.safeParse({ recipients: ["a@b.cm"] }).success).toBe(false);
  });
});

describe("what each team message's email did (B5)", () => {
  const at = "2026-09-30T10:00:00Z";
  const msg = { message_id: MSG, direction: "STAFF", created_at: at };
  const people = [
    ELISHA,
    { ...ELISHA, email: "paul@goum.cm", full_name: "Paul", portal_user_id: "pu-2" },
    { ...ELISHA, email: "new@goum.cm", full_name: "New", portal_user_id: "pu-3", last_login_at: null },
    { ...ELISHA, email: "off@goum.cm", full_name: "Off", portal_user_id: "pu-4", email_off: ["MESSAGES"] },
    { ...ELISHA, email: "late@goum.cm", full_name: "Late", portal_user_id: "pu-5" },
  ];

  test("emailed, read in the portal, never signed in, switched off — read from what the sender recorded", async () => {
    Object.assign(mockDb, {
      reachList: async () => people,
      messageOutbox: async () => [{ outbox_id: 70, item_ref: `client_message:${MSG}`, created_at: at, email_done_at: "2026-09-30T10:12:00Z" }],
      threadEmails: async () => [
        { email: "elisha@goum.cm", dedupe_key: `email:MESSAGES:${SHIP}:70`, sent_at: "2026-09-30T10:12:00Z", message_id: null },
      ],
      threadCursors: async () => [{ portal_user_id: "pu-2", last_read_at: "2026-09-30T10:03:00Z" }],
    });
    const out = await notify.messageDelivery(null, { clientId: CLIENT, thread: SHIP, messages: [msg] });
    const state = Object.fromEntries(out[MSG].map((p) => [p.email, p.state]));
    expect(state).toEqual({
      "elisha@goum.cm": "EMAILED",
      "paul@goum.cm": "READ",
      "new@goum.cm": "NEVER_SIGNED_IN",
      "off@goum.cm": "SWITCHED_OFF",
      "late@goum.cm": "NOT_EMAILED",
    });
  });

  test("a deliberate send says who sent it; an email pass not run yet is on its way", async () => {
    Object.assign(mockDb, {
      reachList: async () => [ELISHA, { ...ELISHA, email: "paul@goum.cm", portal_user_id: "pu-2" }],
      messageOutbox: async () => [{ outbox_id: 71, item_ref: `client_message:${MSG}`, created_at: new Date().toISOString(), email_done_at: null }],
      threadEmails: async () => [
        { email: "elisha@goum.cm", dedupe_key: `manual:${MSG}:k`, sent_at: "2026-09-30T10:42:00Z", message_id: MSG, sent_by_name: "Tom Blake" },
      ],
      threadCursors: async () => [],
    });
    const out = await notify.messageDelivery(null, { clientId: CLIENT, thread: SHIP, messages: [{ ...msg, created_at: new Date(Date.now() - 60_000).toISOString() }] });
    expect(out[MSG][0]).toMatchObject({ state: "EMAILED", manual: true, by: "Tom Blake" });
    expect(out[MSG][1]).toMatchObject({ state: "PENDING" });
  });
});
