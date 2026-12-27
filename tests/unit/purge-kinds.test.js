"use strict";
/**
 * The kinds of record a purge can start from (the purge brief of 26/12/2026,
 * part B), without a database: the console's list is the server's, every kind
 * can be asked for alone or in a list, and what an approved check already
 * counted is said to the CEO under its own heading.
 */
const fs = require("fs");
const path = require("path");
const { TYPES, GROUPS, RECORD_TYPES } = require("../../src/services/platform/purge/types");
const batch = require("../../src/services/platform/purge/batch");
const mail = require("../../src/services/platform/purge/purge-mail");
const service = require("../../src/services/platform/purge/purge.service");
const labels = require("../../src/services/platform/purge/labels");
const v = require("../../src/modules/platform/purge/purge.validator");

const ID = "00000000-0000-4000-8000-000000000001";
const consoleFile = fs.readFileSync(path.join(__dirname, "../../platform-console/src/lib/purge.ts"), "utf8");

describe("the kinds a purge can start from", () => {
  test("every kind is in exactly one group, and the employee behind a person is never offered", () => {
    const listed = GROUPS.flatMap(([, , types]) => types);
    expect([...listed].sort()).toEqual([...RECORD_TYPES, "person"].sort());
    expect(listed).not.toContain("employee");
    expect(service.types().map((t) => t.key)).toEqual(listed);
    expect(service.types().find((t) => t.key === "cash_count")).toEqual({ key: "cash_count", label: "Cash Count", kind: "record", group: "money", group_label: "Money", party: false });
  });

  test("the console lists the same groups, in the same order, under the same names", () => {
    const groups = [...consoleFile.matchAll(/\{ key: "(\w+)", label: "([^"]+)", types: \[([^\]]+)\] \}/g)].map((m) => [m[1], m[2], m[3].match(/\w+/g)]);
    expect(groups).toEqual(GROUPS);
    const block = /TYPE_LABEL[^{]+\{([^}]+)\}/.exec(consoleFile)[1];
    const names = Object.fromEntries([...block.matchAll(/(\w+): "([^"]+)"/g)].map((m) => [m[1], m[2]]));
    expect(names).toEqual({ person: "Person", ...Object.fromEntries(RECORD_TYPES.map((t) => [t, TYPES[t].label])) });
  });

  test("each has a search, children, a plain name for several, and a table a key can name", () => {
    for (const t of RECORD_TYPES) {
      const type = TYPES[t];
      expect([t, typeof type.find, typeof type.children, typeof type.related, typeof type.describe]).toEqual([t, "function", "function", "function", "function"]);
      expect([t, !!labels.WORDS[type.table]]).toEqual([t, true]);
      expect(type.table).toMatch(/^[a-z_]+$/);
    }
  });

  test("a request may name any of them, alone or in a list; a person only alone", () => {
    const preview = v.BODY_SCHEMAS.preview;
    for (const type of RECORD_TYPES) {
      expect([type, preview.safeParse({ type, id: ID }).success]).toEqual([type, true]);
      expect([type, preview.safeParse({ items: [{ type, id: ID }] }).success]).toEqual([type, true]);
      expect([type, v.QUERY_SCHEMAS.search.safeParse({ type }).success]).toEqual([type, true]);
    }
    expect(preview.safeParse({ type: "person", id: ID }).success).toBe(true);
    for (const type of ["person", "employee", "journal_entry", "payroll_run", "payment_receipt"]) {
      expect([type, preview.safeParse({ items: [{ type, id: ID }] }).success]).toEqual([type, false]);
    }
    expect(preview.safeParse({ type: "employee", id: ID }).success).toBe(false);
  });
});

describe("a request of several kinds", () => {
  test("is named in plain words", () => {
    const of = (...ts) => batch.label(ts.map((type) => ({ type, label: type })));
    expect(of("invoice", "invoice", "hr_contract")).toBe("2 invoices and 1 HR contract");
    expect(of("quote_request", "cash_request", "cash_request", "treasury_transfer")).toBe("1 quote request, 2 payment requests and 1 treasury transfer");
  });

  test("keeps the emails unless every record is a client, a supplier or a lead", () => {
    const choice = (...ts) => batch.selectionOf({ items: ts.map((type) => ({ type, id: ID })) }).mail;
    expect(choice("client", "lead")).toBe("delete");
    expect(choice("client", "hr_contract")).toBe("unlink");
    expect(choice("transit_order")).toBe("unlink");
    expect(batch.selectionOf({ items: [{ type: "client", id: ID }], mail: "unlink" }).mail).toBe("unlink");
  });
});

describe("what the CEO is told before saying yes", () => {
  const request = { ref: "PG-261226-ABC123", root_label: "Treasury Transfer TRF-2026-0004", reason: "Made during the training week.", requested_by_name: "Ada Admin", approval_expires_at: "2026-12-29T09:30:00Z" };
  const plan = (warnings) => ({ counts: { treasury_transfer: 1 }, nodes: [], journal: [], numbers: [], warnings });
  const ask = (warnings) => mail.approvalRequest({ request, tenant: { slug: "acme", display_name: "Acme Freight" }, plan: plan(warnings), link: "https://console.example/x", consoleUrl: "https://console.example" }).text;
  const sent = { code: "sent", message: "HR Contract CTR-1 was signed by Zoelle Testperson on 20/12/2026." };
  const counted = { code: "counted", message: "Main Till was checked and approved with this money in it: Cash Count CC-1 of 20/12/2026." };

  test("money an approved check counted has a heading of its own, only when there is some", () => {
    const both = ask([sent, counted]);
    expect(both).toMatch(/already sent, received or signed/i);
    expect(both).toMatch(/already counted/i);
    expect(both).toContain(counted.message);
    expect(ask([sent])).not.toMatch(/already counted/i);
    expect(ask([counted])).not.toMatch(/already sent/i);
    expect(both).not.toMatch(/[—–]|--/);
  });
});
