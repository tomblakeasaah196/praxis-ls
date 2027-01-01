"use strict";
/**
 * What happens to a record when its approval chain is missing, empty or off
 * (tracker ACC-13). The Approval Chains screen says it before the chain is
 * switched off, so it has to be what the submitting code really does: the last
 * tests read that code.
 */
const fs = require("fs");
const path = require("path");
const { withoutChain, ASKED, ASKED_WHILE_NEEDED, POSTER } = require("../../src/services/workflow/without-chain");

const SRC = path.join(__dirname, "../../src");
const read = (file) => fs.readFileSync(path.join(SRC, file), "utf8");

describe("without a chain", () => {
  it.each(["disbursal.requested", "disbursal.validated", "po.issued", "payroll.submitted", "supplier_invoice.matched"])(
    "%s is still put to somebody, even when it needs no approval",
    (key) => expect(withoutChain(key)).toEqual({ no_chain: "ASKED", not_needed: "ASKED" }),
  );

  it("one kind of payment request follows the general chain of its step", () => {
    expect(withoutChain("disbursal.requested.salary_advance").no_chain).toBe("GENERAL");
    expect(withoutChain("disbursal.validated.tax").not_needed).toBe("GENERAL");
  });

  it("the cash leg, which is optional, goes through", () => {
    expect(withoutChain("disbursal.approved").no_chain).toBe("PASSES");
  });

  it("a change to master data is asked about until the company says it needs no approval", () => {
    expect(withoutChain("supplier.change_requested")).toEqual({ no_chain: "ASKED", not_needed: "PASSES" });
    expect(withoutChain("client.account_opening")).toEqual({ no_chain: "ASKED", not_needed: "PASSES" });
  });

  it("a credit note waits for whoever may post it", () => {
    expect(withoutChain("credit_note.submitted").no_chain).toBe("POSTER");
  });

  it.each(["quotation.submitted", "invoice.issued", "transit_order.submitted", "bank_authorisation.submitted", "an.event.nobody.wrote"])(
    "%s goes through as it stands",
    (key) => expect(withoutChain(key)).toEqual({ no_chain: "PASSES", not_needed: "PASSES" }),
  );
});

describe("and that is what the code does", () => {
  /** Every start that carries a fallback, by file, and the events it is for. */
  const FALLBACK_IN = {
    "modules/costing/cash_request/cash_request.service.js": ["disbursal.requested", "disbursal.validated"],
    "modules/costing/costing/costing.service.js": ["costing.submitted"],
    "modules/costing/costing/costing.version.js": ["costing.submitted"],
    "modules/finance/debt/debt.service.js": ["debt.engaged"],
    "modules/hr/payroll/payroll.service.js": ["payroll.submitted"],
    "modules/master/client_application/client_application.service.js": ["client.account_opening"],
    "modules/master/_shared/change-request.service.js": [
      "client.change_requested", "corporate_entity.change_requested", "supplier.change_requested", "treasury_account.change_requested",
    ],
    "modules/procurement/purchase_order/purchase_order.service.js": ["po.issued"],
    "modules/procurement/purchase_request/purchase_request.service.js": ["pr.submitted"],
    "modules/procurement/supplier_invoice/supplier_invoice.service.js": ["supplier_invoice.matched"],
    "modules/treasury/treasury_transfer/treasury_transfer.service.js": ["treasury_transfer.submitted"],
  };

  const files = (dir) => fs.readdirSync(path.join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
    const at = `${dir}/${e.name}`;
    if (e.isDirectory()) return files(at);
    return e.name.endsWith(".js") ? [at] : [];
  });

  it("every file that starts a chain with a fallback is in the table, and no other", () => {
    const found = [...files("modules"), ...files("services"), ...files("shared")]
      .filter((f) => f !== "services/workflow/executor.js")
      .filter((f) => read(f).split("executor.start(").slice(1).some((s) => /\bfallback\s*:/.test(s.slice(0, 700))));
    expect(found.sort()).toEqual(Object.keys(FALLBACK_IN).sort());
  });

  it("the table and the answers name the same events", () => {
    const listed = [...new Set(Object.values(FALLBACK_IN).flat())].sort();
    // Leave is put to HR by `announce`, chain or not, so it has no fallback.
    const answered = [...ASKED, ...ASKED_WHILE_NEEDED].filter((k) => k !== "leave_allowance.created").sort();
    expect(answered).toEqual(listed);
    expect(read("modules/hr/leave_allowance/leave_allowance.service.js")).toMatch(/async function announce[\s\S]{0,200}decisions\.open\(/);
  });

  it("the ones made at once when switched off are the ones that read the switch", () => {
    const readers = Object.keys(FALLBACK_IN).filter((f) => /approval_needed === false/.test(read(f)));
    expect(readers.flatMap((f) => FALLBACK_IN[f]).sort()).toEqual([...ASKED_WHILE_NEEDED].sort());
  });

  it("a credit note is refused when nobody would be asked", () => {
    expect([...POSTER]).toEqual(["credit_note.submitted"]);
    expect(read("modules/finance/credit_note/credit_note.service.js")).toMatch(/autoApproved\)[\s\S]{0,80}NOBODY_APPROVES/);
  });
});

describe("the Approval Chains list", () => {
  it("says it for every event", async () => {
    const repo = require("../../src/modules/workflow/workflow.repo");
    const rows = [
      { event_type_key: "disbursal.requested", module_key: "MOD-49", steps: [] },
      { event_type_key: "quotation.submitted", module_key: "MOD-27", steps: [] },
    ];
    jest.spyOn(repo, "approvalChains").mockResolvedValue(rows);
    jest.spyOn(repo, "approvingRoles").mockResolvedValue({ ceo: [], byModule: new Map() });
    jest.spyOn(repo, "capabilitiesHeld").mockResolvedValue([]);
    const out = await require("../../src/modules/workflow/workflow.service").approvalChains({});
    expect(out.map((c) => c.without_chain)).toEqual([
      { no_chain: "ASKED", not_needed: "ASKED" },
      { no_chain: "PASSES", not_needed: "PASSES" },
    ]);
    jest.restoreAllMocks();
  });
});
