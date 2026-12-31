"use strict";
/**
 * "Every approval must appear on the approval list. EVERY." (owner, 10/12/2026)
 *
 * A WIRING guard, like approval-wiring.test.js: it reads the source, so it
 * catches a module that stops opening its decision, or opens one and never
 * closes it (a row that sits on everybody's list for ever). The behaviour, on
 * a real schema, is tests/integration/approvals-everything-listed.test.js.
 *
 * Adding a decision somewhere new: add its file here. Removing one: say why in
 * the PR, because the list just lost a row nobody will notice is missing.
 */
const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");

// file → the file that closes what it opens (itself, unless said otherwise)
const DECIDED_ON_THEIR_OWN_SCREEN = {
  "src/modules/hr/payroll/advance_request.service.js": null,
  "src/modules/hr/hr_sanction/hr_sanction.service.js": null,
  "src/modules/hr/leave_allowance/leave_allowance.service.js": null,
  "src/modules/hr/attendance/attendance.service.js": null,
  "src/modules/master/reconciliation/reconciliation.service.js": null,
  // The costing's validation step was retired on 17/12/2026 (E2E-02); its
  // approval is listed by START_WITH_FALLBACK below, and its unlocking here (CST-17).
  "src/modules/costing/costing/costing.service.js": null,
  "src/modules/costing/dossier_reconciliation/dossier_reconciliation.service.js": null,
  "src/modules/finance/tax_declaration/tax_declaration.service.js": null,
  "src/modules/procurement/purchase_order/purchase_order.service.js": null,
  "src/modules/security/audit_ledger/audit_ledger.service.js": null,
  "src/modules/portal/portal_client.service.js": null,
  "src/modules/vault/compliance_flag/compliance_request.intake.js":
    "src/modules/vault/compliance_flag/compliance_request.service.js",
  "src/modules/hr/payroll/payroll.service.js": null,
};

// A chain bound to the event decides it; with none bound, the record still
// waits on its own Approve button, so the start carries a fallback that puts
// that wait on the list. (Starts that go straight through when no chain is
// bound, a régie advance or a final invoice, have nothing waiting and need none.)
const START_WITH_FALLBACK = [
  "src/modules/costing/costing/costing.service.js",
  "src/modules/procurement/purchase_order/purchase_order.service.js",
  "src/modules/procurement/purchase_request/purchase_request.service.js",
  "src/modules/procurement/supplier_invoice/supplier_invoice.service.js",
  "src/modules/costing/cash_request/cash_request.service.js",
  "src/modules/hr/payroll/payroll.service.js",
  // Master-data changes (D1, 14/12/2026): a chain per register; deleted, the
  // 360's Approve decides and settles the fallback task.
  "src/modules/master/_shared/change-request.service.js",
];

describe("every decision taken on its own screen is on the Approvals list", () => {
  test.each(Object.entries(DECIDED_ON_THEIR_OWN_SCREEN))("%s opens it and closes it", (file, closer) => {
    const src = read(file);
    // `askToUnlock` is `open`, asked of the people of the paper's approval chain.
    expect(src).toMatch(/decisions\.(open|askToUnlock)\(/);
    const closes = read(closer || file);
    expect(closes).toMatch(/decisions\.(settle|cancel)\(/);
  });

  test.each(START_WITH_FALLBACK)("%s: with no chain bound, the wait is still listed", (file) => {
    const src = read(file);
    const starts = src.split("executor.start(").slice(1);
    expect(starts.length).toBeGreaterThan(0);
    // Every start in these files that leaves the record waiting carries one.
    expect(starts.some((s) => /fallback\s*:/.test(s.slice(0, 600)))).toBe(true);
  });

  test("a master-data change decided on its 360 closes its own fallback task", () => {
    expect(read("src/modules/master/_shared/change-request.service.js")).toMatch(/decisions\(\)\.settle\(/);
  });

  test("the queue's own Approve refuses a decision that belongs to its record", () => {
    const src = read("src/services/workflow/executor.js");
    expect(src).toMatch(/DECIDE_ON_RECORD/);
  });

  test("a module's own decision never blocks its own route", () => {
    expect(read("src/services/workflow/pending-guard.js")).toMatch(/workflow_id IS NOT NULL/);
  });

  test("settle closes only the record's own decision, never a chain's task", () => {
    expect(read("src/services/workflow/decisions.js")).toMatch(/status = 'PENDING' AND workflow_id IS NULL/);
  });
});
