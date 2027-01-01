"use strict";

/**
 * Approvals means decisions (owner, 23/12/2026).
 *
 * The category used to hold every costing, cash request and reconciliation event
 * as well. Turning its email on by default would have mailed that money news to
 * everybody who can see it, so the news moved to "Costing & Cash" (off by
 * default) and Approvals kept only what waits on somebody or answers them.
 */

const fs = require("node:fs");
const path = require("node:path");
const { categoryFor, CATEGORIES } = require("../../src/shared/notifications/categories");
const { emailDefaultFor } = require("../../packages/shared/rules/notification-email-default");
const { entityRoute } = require("../../packages/shared");

describe("which switch an alert is under", () => {
  it.each([
    ["approval.pending", "approvals"], ["approval.approved", "approvals"], ["approval.overdue", "approvals"],
    ["costing.approved", "cash"], ["cash_request.disbursed", "cash"], ["reconciliation.settled", "cash"],
    ["costing_request.requested", "operations"], ["candidate.mentioned", "operations"],
    ["quote_request.won", "sales"], ["compliance.documents_received", "compliance"], ["receipt.posted", "finance"],
  ])("%s is %s", (key, category) => {
    expect(categoryFor(key)).toBe(category);
  });

  it("emails a decision and not the money news", () => {
    expect(emailDefaultFor("approvals")).toBe(true);
    expect(emailDefaultFor("cash")).toBe(false);
    expect(CATEGORIES.find((c) => c.key === "cash")).toEqual({ key: "cash", label: "Costing & Cash", security: false });
  });
});

describe("migration 15742: nobody's own answer changes", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15742_cash_notification_category.sql"), "utf8");
  it("copies what a person said about approvals to the new row, for both switches, and never over an answer", () => {
    for (const table of ["notification_preference", "notification_interrupt_preference"]) {
      expect(sql).toMatch(new RegExp(`INSERT INTO ${table}[\\s\\S]*?ON CONFLICT[\\s\\S]*?DO NOTHING`));
    }
    expect(sql).toMatch(/-- DOWN:/);
  });
});

describe("the button opens the record, not the list", () => {
  const ID = "91ccc9ef-0000-4000-8000-000000000001";
  it.each([
    ["proforma", "/billing/proformas"],
    ["employee", "/hr/employees"], ["vehicle", "/fleet/vehicles"],
    ["client", "/master/clients"], ["supplier", "/master/suppliers"], ["document_vault", "/library/documents"], ["service_type", "/master/service-types"],
  ])("%s", (type, section) => {
    expect(entityRoute.linkFor(`${type}:${ID}`)).toEqual({ url: `${section}?focus=${ID}`, precision: "record" });
  });

  it.each([
    ["purchase_order", "/procurement/purchase-orders"], ["supplier_invoice", "/payments/payables"],
    ["invoice", "/billing/invoices"], ["credit_note", "/billing/credit-notes"],
  ])("opens a %s on its own page (APP-51)", (type, list) => {
    const url = `${list}/${ID}`;
    expect(entityRoute.linkFor(`${type}:${ID}`)).toEqual({ url, precision: "record" });
    expect(entityRoute.parseUrl(url)).toMatchObject({ type, id: ID });
  });

  it("gives every list it promises a row on a page that reads ?focus=", () => {
    // The promise is only true where the screen honours the parameter: itself, or through useRegister.
    const client = path.join(__dirname, "../../client/src/features");
    const reads = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.tsx$/.test(e.name) && !/\.test\./.test(e.name) && /use(FocusRow|RecordParam|FocusOpen)\(|useRegister[<(]/.test(fs.readFileSync(full, "utf8"))) reads.push(e.name);
      }
    })(client);
    expect(reads).toEqual(expect.arrayContaining([
      "invoices.tsx", "deposit-invoice-list.tsx", "purchase-orders.tsx", "supplier-invoices.tsx", "employee-360.tsx", "vehicle.tsx", "client-360.tsx", "suppliers.tsx", "service-types.tsx",
    ]));
  });
});
