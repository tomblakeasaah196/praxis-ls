"use strict";
/**
 * The purge console's pieces that need no database (PRG-01, PRG-02, PRG-04):
 * the three emails as a person reads them, the number rule (only the last
 * number of a series is freed), the masked address and the validator.
 * The flow itself is tests/integration/purge-console.test.js.
 */

jest.mock("../../src/services/documents/numbering.service", () => ({
  schemeFor: jest.fn(async () => ({ prefix: "INV" })),
  formatNumber: (_cfg, { year, seq }) => `INV-${year}-${String(seq).padStart(4, "0")}`,
}));

const mail = require("../../src/services/platform/purge/purge-mail");
const { planNumbers, hashOf } = require("../../src/services/platform/purge/plan");
const service = require("../../src/services/platform/purge/purge.service");
const v = require("../../src/modules/platform/purge/purge.validator");

const DASHES = /[—–]|--/;

const plan = {
  counts: { costing: 1, quotation: 2, invoice: 1, journal_entry: 1, costing_line: 3 },
  nodes: [
    { phase: "doc", via: "root", what: "Costing", number: "CST-0001", status: "DRAFT" },
    { phase: "doc", via: "child", what: "Quotation", number: "DEV-2026-0007", status: "CONVERTED" },
    { phase: "doc", via: "related", what: "Invoice", number: "INV-2026-0012", status: "POSTED_LOCKED" },
  ],
  journal: [{ entry_id: "e1" }],
  numbers: [
    { number: "INV-2026-0012", outcome: "freed" },
    { number: "DEV-2026-0007", outcome: "gap" },
  ],
  warnings: [{ message: "Invoice INV-2026-0012 was emailed to the client on 03/12/2026." }],
};
const request = {
  ref: "PG-261210-ABC123", root_label: "Costing CST-0001", reason: "Entered on the wrong file.",
  requested_by_name: "Ada Admin", approval_expires_at: "2026-12-13T09:30:00Z",
  approved_by_name: "Kofi Ceo", approved_via: "link",
};
const tenant = { slug: "smartls", display_name: "Smart LS" };

describe("purge emails", () => {
  test("the CEO's request names what goes, the numbers, the warning, and the link", () => {
    const { html, text } = mail.approvalRequest({ request, tenant, plan, link: "https://console.example/#/purge/approve/tok", consoleUrl: "https://console.example" });
    for (const s of ["Costing CST-0001", "DEV-2026-0007", "INV-2026-0012 becomes free", "the gap is recorded", "emailed to the client", "13/12/2026", "Review and Approve"]) {
      expect(text).toContain(s);
    }
    expect(html).toContain("https://console.example/#/purge/approve/tok");
    expect(text).not.toMatch(DASHES);
  });

  test("one record's emails: the choice is said to the CEO and in the receipt", () => {
    const withMail = (choice) => ({ ...plan, mail: { choice, threads: 1, messages: 2, attachments: 0 } });
    const ask = (p) => mail.approvalRequest({ request, tenant, plan: p, link: "https://console.example/x", consoleUrl: "https://console.example" }).text;
    expect(ask(withMail("unlink"))).toContain("Its emails are kept: 1 email conversation (2 emails, 0 attachments) stay in the mailbox");
    expect(ask(withMail("delete"))).toContain("Its emails are deleted too");
    expect(ask({ ...plan, mail: { choice: "unlink", threads: 0 } })).toContain("No email is linked to it.");
    const { text } = mail.receipt({
      request: { ...request, kind: "record", root_type: "costing", plan: withMail("unlink") }, tenant, quarantineUntil: null, consoleUrl: "https://console.example",
      result: { counts: plan.counts, numbers: [], journal: [], actor_name: "Ada Admin", snapshot_sha256: "b".repeat(64) },
    });
    expect(text).toContain("Its emails are kept");
  });

  test("the admin's code email carries the six digits and nothing to click", () => {
    const { text } = mail.code({ request, tenant, user: { full_name: "Ada Admin" }, code: "042917", minutes: 10, consoleUrl: "https://console.example" });
    expect(text).toContain("042917");
    expect(text).toContain("10 minutes");
    expect(text).not.toMatch(DASHES);
  });

  test("the receipt says what went, how the files are kept, and the seal", () => {
    const { text } = mail.receipt({
      request, tenant, quarantineUntil: "2027-01-09T00:00:00Z", consoleUrl: "https://console.example",
      result: { counts: plan.counts, numbers: plan.numbers, journal: plan.journal, actor_name: "Ada Admin", snapshot_sha256: "a".repeat(64) },
    });
    expect(text).toContain("09/01/2027");
    expect(text).toContain("Kofi Ceo, by email link");
    expect(text).toContain("a".repeat(16));
    expect(text).not.toMatch(DASHES);
  });

  test("counts read as words", () => {
    expect(mail.countsText({ quotation: 1, invoice: 2, costing_line: 3 })).toBe("1 quotation, 2 invoices and credit notes, 3 more records");
    expect(mail.countsText({})).toBe("nothing");
  });
});

describe("removing a person: the emails and the snapshot", () => {
  const personPlan = {
    kind: "person",
    person: { full_name: "Leaving Person", email: "leaving@example.test" },
    counts: { tasks: 2, clients: 1 },
    categories: [
      { key: "tasks", label: "Open Tasks", count: 2, outcome: "Handed over to Taking Over." },
      { key: "clients", label: "Clients, Suppliers and Leads", count: 1, outcome: "They stay, with no account manager." },
      { key: "mailbox", label: "Mailbox Access", count: 0, outcome: "Archived." },
    ],
  };

  test("the CEO reads the handover per category, and that the name stays", () => {
    const { text } = mail.approvalRequest({
      request: { ...request, kind: "person", root_label: "Person Leaving Person" }, tenant, plan: personPlan,
      link: "https://console.example/#/purge/approve/tok", consoleUrl: "https://console.example",
    });
    expect(text).toContain("remove Leaving Person");
    expect(text).toContain("Open Tasks (2): Handed over to Taking Over.");
    expect(text).not.toContain("Mailbox Access (0)");
    expect(text).toContain("employee record is marked Terminated");
    expect(text).toContain("Their name stays");
    expect(text).not.toMatch(DASHES);
  });

  test("the receipt says removed, not deleted", () => {
    const { text } = mail.receipt({
      request: { ...request, kind: "person", root_label: "Person Leaving Person", plan: personPlan }, tenant, quarantineUntil: null, consoleUrl: "https://console.example",
      result: { counts: personPlan.counts, numbers: [], journal: [], actor_name: "Ada Admin", snapshot_sha256: "b".repeat(64) },
    });
    expect(text).toContain("Leaving Person was removed");
    expect(text).not.toMatch(/was deleted/);
  });

  test("counts of a person read as words", () => {
    expect(mail.countsText({ tasks: 1, clients: 2 })).toBe("1 open task, 2 clients, suppliers and leads");
  });

  test("the snapshot never keeps a credential", () => {
    const { scrub } = require("../../src/services/platform/purge/person");
    expect(scrub({ user_id: "u", full_name: "A", password_hash: "x", secret_key: "y", totp_secret: "z", refresh_token: "t" })).toEqual({ user_id: "u", full_name: "A" });
  });
});

describe("numbers: only the tail of a series is freed", () => {
  const client = (seq) => ({ query: jest.fn(async () => ({ rows: [{ entity_id: "e", year: 2026, seq }] })) });
  const doc = (n) => ({ key: `invoice:${n}`, what: "Invoice", number: `INV-2026-${String(n).padStart(4, "0")}`, moduleKey: "MOD-51", entityId: "e" });

  test("the last number issued is freed and the counter steps back", async () => {
    const out = await planNumbers(client(12), [doc(12)], { lock: false });
    expect(out[0].outcome).toBe("freed");
    expect(out.updates).toEqual([{ moduleKey: "MOD-51", entityId: "e", year: 2026, from: 12, to: 11 }]);
  });

  test("an earlier number leaves a gap and the counter stays", async () => {
    const out = await planNumbers(client(12), [doc(10)], { lock: false });
    expect(out[0].outcome).toBe("gap");
    expect(out.updates).toEqual([]);
  });

  test("the last two together are both freed", async () => {
    const out = await planNumbers(client(12), [doc(11), doc(12)], { lock: true });
    expect(out.map((x) => x.outcome)).toEqual(["freed", "freed"]);
    expect(out.updates[0].to).toBe(10);
  });

  test("a document with no known series keeps its number as a gap", async () => {
    const out = await planNumbers(client(12), [{ key: "x", what: "Invoice", number: "X-1" }], { lock: false });
    expect(out[0].outcome).toBe("gap");
  });
});

describe("helpers", () => {
  test("the code's address is masked", () => {
    expect(service._test.maskEmail("ada@praxisls.com")).toBe("ad•@praxisls.com");
  });
  test("an IP is kept only when it is one", () => {
    expect(service._test.safeInet("::ffff:10.0.0.1")).toBe("10.0.0.1");
    expect(service._test.safeInet("<script>")).toBeNull();
  });
  test("a purge reference is dated and unique enough", () => {
    expect(service._test.newRef()).toMatch(/^PG-\d{6}-[0-9A-F]{6}$/);
  });
  test("the plan hash does not depend on order", () => {
    const a = { nodes: [{ key: "a:1" }, { key: "b:2" }], unlink: [] };
    const b = { nodes: [{ key: "b:2" }, { key: "a:1" }], unlink: [] };
    expect(hashOf(a)).toBe(hashOf(b));
  });
});

describe("validator", () => {
  test("a run needs a password and exactly six digits", () => {
    expect(v.BODY_SCHEMAS.run.safeParse({ password: "x", code: "123456" }).success).toBe(true);
    expect(v.BODY_SCHEMAS.run.safeParse({ password: "x", code: "12345" }).success).toBe(false);
    expect(v.BODY_SCHEMAS.run.safeParse({ password: "x", code: "12345a" }).success).toBe(false);
  });
  test("a request needs a reason in a sentence", () => {
    const sel = { slug: "smartls", type: "costing", id: "6f1c1b7e-2b55-4b8a-9d2e-2b9e0a1f4c11" };
    expect(v.BODY_SCHEMAS.request.safeParse({ ...sel, reason: "short" }).success).toBe(false);
    expect(v.BODY_SCHEMAS.request.safeParse({ ...sel, reason: "Entered on the wrong file." }).success).toBe(true);
  });
});
