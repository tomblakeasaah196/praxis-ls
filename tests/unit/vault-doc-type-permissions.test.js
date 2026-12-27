"use strict";
/**
 * Who may OPEN an uploaded master-data scan.
 *
 * `document_vault.routes.js` resolves the grant that governs reading a stored
 * file from the row's `doc_type` (`moduleKeyForDocType`), and its fallback for
 * an unregistered type is MOD-70 — the Settings grant. That fallback is correct
 * as a default (unknown types should be gated conservatively) and wrong for the
 * three types the master-data registers now upload every day: it would mean the
 * operator who administers clients cannot reopen the KYC scan they just
 * attached unless they also administer the application, while every holder of
 * Settings could read every ID document in the tenant.
 *
 * So the mapping is pinned here. If someone drops these registry rows, this
 * fails rather than the permission quietly widening to Settings.
 */
const {
  moduleKeyForDocType,
  isDocType,
} = require("../../src/modules/vault/document_vault/document_vault.types");

describe("vault doc types — master-data scans", () => {
  it("gates each scan on the register it belongs to", () => {
    expect(moduleKeyForDocType("ENTITY_DOCUMENT")).toBe("MOD-01");
    expect(moduleKeyForDocType("CLIENT_DOCUMENT")).toBe("MOD-03");
    expect(moduleKeyForDocType("SUPPLIER_DOCUMENT")).toBe("MOD-04");
  });

  // 15872: a file's estimate is read with the file; a simulation where simulations are.
  it("gates the extra charges estimate on the record it is about", () => {
    expect(moduleKeyForDocType("EXTRA_CHARGES")).toBe("MOD-29");
    expect(moduleKeyForDocType("EXTRA_CHARGE_SIMULATION")).toBe("MOD-28");
  });

  it("registers them, so a capture under one of these codes is accepted", () => {
    expect(isDocType("ENTITY_DOCUMENT")).toBe(true);
    expect(isDocType("CLIENT_DOCUMENT")).toBe(true);
    expect(isDocType("SUPPLIER_DOCUMENT")).toBe(true);
  });

  /**
   * The same failure, found again on the public-site media types.
   *
   * `SUCCESS_STORY_MEDIA` was registered when its upload shipped. `INSIGHT_MEDIA`
   * (12757/13773) and `SERVICE_TYPE_MEDIA` (12755) were not, though all three are
   * the same thing: bytes a tenant uploads to put on their own public page.
   *
   * `createDocument` does not call `assertDocType` — deliberately, because ad-hoc
   * uploads are free-form — so nothing refused the unregistered code and the
   * fallback quietly gated an article cover on SETTINGS. The marketing writer who
   * had just uploaded it could not open it back unless they also administered the
   * workspace, and every Settings holder could read all of them.
   *
   * Pinned here for the same reason as the scans above: dropping a registry row
   * fails this rather than widening a permission in silence.
   */
  it("gates public-site media on the module that owns the page", () => {
    expect(moduleKeyForDocType("INSIGHT_MEDIA")).toBe("MOD-80");
    expect(moduleKeyForDocType("SERVICE_TYPE_MEDIA")).toBe("MOD-80");
    expect(moduleKeyForDocType("SUCCESS_STORY_MEDIA")).toBe("MOD-26");
  });

  it("registers the public-site media types", () => {
    expect(isDocType("INSIGHT_MEDIA")).toBe(true);
    expect(isDocType("SERVICE_TYPE_MEDIA")).toBe(true);
  });

  /**
   * The payslip was never registered either (fixed in 14790), so downloading
   * one asked for SETTINGS: the payroll officer could not open the payslips
   * of the run they had just computed, and every Settings holder could read
   * everybody's pay.
   */
  it("gates payslips and the evidence behind a deduction on Payroll", () => {
    expect(moduleKeyForDocType("PAYSLIP")).toBe("MOD-17");
    expect(moduleKeyForDocType("PAYROLL_DEDUCTION_EVIDENCE")).toBe("MOD-17");
    expect(isDocType("PAYSLIP")).toBe(true);
  });

  /**
   * Papers the app prints, found missing one at a time until every template was
   * asked: the ten reports could not be filed at all, and the View button of a
   * work order, a trip sheet, a warehouse receipt and a count sheet asked the
   * storekeeper for the SETTINGS right.
   */
  it.each([
    ["GRN", "MOD-33"], ["CYCLE_COUNT_SHEET", "MOD-38"], ["WORK_ORDER", "MOD-41"], ["TRIP_SHEET", "MOD-42"],
    ["DUNNING_LETTER", "MOD-52"], ["VAT_RETURN", "MOD-07"], ["ORG_CHART", "MOD-02"], ["trial_balance", "MOD-63"],
  ])("%s is read by whoever may read its own screen (%s)", (docType, moduleKey) => {
    expect(moduleKeyForDocType(docType)).toBe(moduleKey);
  });

  it("every paper with a template is registered, and none is left to Settings", () => {
    const { TEMPLATES } = require("../../src/services/documents/templates/registry");
    const forgotten = Object.keys(TEMPLATES).filter((docType) => !isDocType(docType) || moduleKeyForDocType(docType) === "MOD-70");
    expect(forgotten).toEqual([]);
  });

  it("every type has its name in French, as the vault writes it", () => {
    const { DOC_TYPES } = require("../../src/modules/vault/document_vault/document_vault.types");
    const { titled } = require("../../src/modules/vault/document_vault/document_vault.library");
    const { readDictionary, frenchOf } = require("../../scripts/french/dictionary");
    const french = frenchOf(readDictionary());
    expect(Object.values(DOC_TYPES).map((t) => titled(t.label)).filter((name) => !french.has(name))).toEqual([]);
  });

  it("still falls back to Settings for anything unregistered", () => {
    // A party document TYPE code (the master-data registry) is not a vault doc
    // type — passing one through would land on this branch, which is the
    // mistake the client-side control's doc comment warns about.
    expect(moduleKeyForDocType("TAX_CLEARANCE")).toBe("MOD-70");
    expect(moduleKeyForDocType(undefined)).toBe("MOD-70");
  });
});
