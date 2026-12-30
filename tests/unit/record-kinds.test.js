"use strict";

/**
 * The kinds of record whose last change is kept, and what counts as a change
 * (src/shared/records, owner 30/12/2026): "an edit, a status change, or something
 * added inside: a contact or document on a client, a payment on an invoice.
 * Opening a page and automatic checks never count."
 *
 * The registers sort by that day and the 360s name who was behind it, so a name
 * misspelt here is not an error anywhere: the record would simply keep the day it
 * was created for ever. Hence every table, key and module is checked against the
 * schema the migrations make and the catalogue of modules.
 */

const fs = require("fs");
const path = require("path");
const { moduleNames: { MODULE_NAMES }, recordModules: { RECORD_MODULES } } = require("@praxis/shared");
const { KINDS, isKind } = require("../../src/shared/records/kinds");
const { ALSO_CALLED, INSIDE, NOT_A_CHANGE, READS, recordOf, recordsIn, isChange, changeIn } = require("../../src/shared/records/change");
const { buildCatalogue } = require("../../scripts/db/check-query-columns");

const ID = "91ccc9ef-0000-4000-8000-000000000001";
const PARENT = "5d1b6f0a-0000-4000-8000-000000000002";
const ME = "0a3c1d2e-0000-4000-8000-000000000003";

describe("the kinds of record", () => {
  const cat = buildCatalogue();

  it.each(Object.entries(KINDS))("%s is a table with that key, in a module that exists", (name, kind) => {
    expect([name, cat.tables.has(kind.table), cat.gone.has(kind.table)]).toEqual([name, true, false]);
    const columns = cat.tables.get(kind.table);
    expect([name, columns.has(kind.pk)]).toEqual([name, true]);
    // The day a record was created stands in until somebody changes it.
    expect([name, columns.has("created_at")]).toEqual([name, !kind.undated]);
    expect([name, Object.keys(MODULE_NAMES)]).toEqual([name, expect.arrayContaining([kind.module])]);
  });

  // The pages read the module from the shared package, and the server from here.
  it("are the ones the shared package names, with their type", () => {
    const typed = /export type RecordKind =([^;]+);/.exec(fs.readFileSync(path.join(__dirname, "../../packages/shared/index.d.ts"), "utf8"))[1];
    expect(Object.keys(RECORD_MODULES).sort()).toEqual(Object.keys(KINDS).sort());
    expect(typed.match(/"([a-z_]+)"/g).map((n) => JSON.parse(n)).sort()).toEqual(Object.keys(KINDS).sort());
  });

  it("gives each table one name, so a record has one last change", () => {
    const tables = Object.values(KINDS).map((k) => k.table);
    expect(tables.filter((t, i) => tables.indexOf(t) !== i)).toEqual([]);
  });

  it("every other name, and every record something sits inside, leads to one of them", () => {
    for (const [other, kind] of Object.entries(ALSO_CALLED)) {
      expect([other, isKind(kind), isKind(other)]).toEqual([other, true, false]);
    }
    for (const [name, parents] of Object.entries(INSIDE)) {
      for (const [parent, column] of parents) expect([name, parent, isKind(parent), column]).toEqual([name, parent, true, expect.stringMatching(/_id$/)]);
    }
  });
});

describe("the record a line of the trail names", () => {
  it("has one name, whatever the paper is called", () => {
    expect(recordOf(`invoice:${ID}`)).toBe(`invoice:${ID}`);
    expect(recordOf(`credit_note:${ID}`)).toBe(`invoice:${ID}`);
    expect(recordOf(`employment_contract:${ID}`)).toBe(`hr_contract:${ID}`);
    // A paper is signed under a name of its own, and signing it changes the record.
    expect(recordOf(`salary_advance_agreement:${ID}`)).toBe(`salary_advance_request:${ID}`);
    expect(recordOf(`account_opening:${ID}`)).toBe(`client_application:${ID}`);
    expect(recordOf("currency:USD")).toBe("currency:USD");
  });

  it("is the same record when the line names a part of it, or writes its id in capitals", () => {
    expect(recordOf(`meeting:${ID}#minutes`)).toBe(`meeting:${ID}`);
    expect(recordOf(`reconciliation_statement:${ID}:rev2`)).toBe(`dossier_reconciliation:${ID}`);
    expect(recordOf(`client:${ID.toUpperCase()}`)).toBe(`client:${ID}`);
  });

  // Every code of the financial dictionary: cut at its #, no line of it was ever changed.
  it("keeps the # a code of the dictionary begins with", () => {
    expect(recordOf("dict:#D035")).toBe("dict:#D035");
    expect(changeIn({ actorUserId: ME, action: "dictionary_item.updated", entityRef: "dict:#D035" })).toEqual({ refs: ["dict:#D035"], by: ME });
    expect(recordsIn({ entityRef: `expense_rate:${ID}`, partOf: "dict:#D035" })).toEqual([`expense_rate:${ID}`, "dict:#D035"]);
  });

  it("is nothing for a name with no register or page, or no id", () => {
    for (const ref of [null, "", "client", "client:", ":abc", `email_thread:${ID}`, "toString:1", `constructor:${ID}`]) {
      expect(recordOf(ref)).toBeNull();
    }
  });
});

describe("what one line of the trail changes", () => {
  const by = { actorUserId: ME };

  it("the record itself, on an edit or a status change", () => {
    expect(changeIn({ ...by, action: "client.updated", entityRef: `client:${ID}` })).toEqual({ refs: [`client:${ID}`], by: ME });
    expect(changeIn({ ...by, action: "invoice.posted", entityRef: `invoice:${ID}` })).toEqual({ refs: [`invoice:${ID}`], by: ME });
  });

  it("the client, when a contact is added to it, changed or taken off", () => {
    const refs = [`client:${PARENT}`];
    expect(changeIn({ ...by, action: "client_contact.created", entityRef: `client_contact:${ID}`, after: { client_id: PARENT } }).refs).toEqual(refs);
    expect(changeIn({ ...by, action: "client_contact.archived", entityRef: `client_contact:${ID}`, before: { client_id: PARENT } }).refs).toEqual(refs);
  });

  it("the invoice as well as the receipt, when money is put on it", () => {
    expect(changeIn({ ...by, action: "receipt.allocated", entityRef: `payment_receipt:${ID}`, after: { invoice_id: PARENT } }).refs)
      .toEqual([`payment_receipt:${ID}`, `invoice:${PARENT}`]);
  });

  it("the records the caller names, when the row does not say", () => {
    expect(changeIn({ ...by, action: "document_vault.created", entityRef: `document_vault:${ID}`, partOf: [`dossier:${PARENT}`, null, false] }).refs)
      .toEqual([`document_vault:${ID}`, `dossier:${PARENT}`]);
    expect(recordsIn({ entityRef: `service_type_field_set:${ID}`, partOf: `service_type:${PARENT}` })).toEqual([`service_type:${PARENT}`]);
  });

  it("each record once, however often the line names it", () => {
    expect(recordsIn({ entityRef: `client:${ID}`, before: { client_id: ID }, after: { client_id: ID }, partOf: `client:${ID}` })).toEqual([`client:${ID}`]);
  });

  it("nothing, when the system did it: no person is behind it", () => {
    expect(changeIn({ actorUserId: null, action: "client.compliance_checked", entityRef: `client:${ID}` })).toBeNull();
    expect(changeIn({ action: "invoice.reminder_sent", entityRef: `invoice:${ID}` })).toBeNull();
  });

  it("the record all the same, when somebody without an account did it from a link", () => {
    expect(changeIn({ actorUserId: null, outsider: true, action: "quotation.accepted", entityRef: `quotation:${ID}` })).toEqual({ refs: [`quotation:${ID}`], by: null });
  });

  it("nothing, when a person only read, copied, signed in or reminded somebody", () => {
    for (const action of ["client.bank_revealed", "sop.rendered", "employee.exported", "certified_copy.downloaded", "costing.nudged", "auth.login_succeeded", "document_signature.scanned"]) {
      expect([action, isChange({ ...by, action })]).toEqual([action, false]);
    }
    // A word that only ends like one of those is a change like any other.
    for (const action of ["dossier.spread_saved", "meeting.thread_linked"]) expect([action, isChange({ ...by, action })]).toEqual([action, true]);
  });

  it("nothing, when it is about no record of ours", () => {
    expect(changeIn({ ...by, action: "mail.folder.emptied", entityRef: `email_folder:${ID}` })).toBeNull();
  });
});

/**
 * An act in NOT_A_CHANGE is spelt as the code that writes it spells it. One that
 * nothing writes any more is a rule about nothing, and a typo is a page view that
 * moves the date.
 */
it("every act that is not a change is one the code writes", () => {
  const src = path.join(__dirname, "../../src");
  const code = fs.readdirSync(src, { recursive: true })
    .filter((f) => f.endsWith(".js") && f !== path.join("shared", "records", "change.js"))
    .map((f) => fs.readFileSync(path.join(src, f), "utf8")).join("\n");
  expect([...NOT_A_CHANGE].filter((action) => !code.includes(`"${action}"`) && !code.includes(`\`${action}\``))).toEqual([]);
  expect([...NOT_A_CHANGE].filter((action) => READS.test(action))).toEqual([]);
});
