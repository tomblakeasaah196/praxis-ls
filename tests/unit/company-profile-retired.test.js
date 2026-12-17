"use strict";

/**
 * The Company Profile is retired (ENG-02, Empower and Engage review, 16/12/2026).
 *
 * No screen, no nightly job, no public share page, no About Us section on a
 * quotation and no AI-draft input reads it any more. Its data is kept (the
 * tables are untouched), and Success Stories, which shared its permission
 * (MOD-26), keeps working under that same key.
 *
 * This fails the build if any of those comes back.
 */

const fs = require("fs");
const path = require("path");
const shared = require("@praxis/shared");
const { TEMPLATES } = require("../../src/services/documents/templates/registry");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const exists = (p) => fs.existsSync(path.join(ROOT, p));

describe("the Company Profile is retired", () => {
  test("its modules, job handlers and PDF template are gone", () => {
    for (const p of [
      "src/modules/sales/company_profile",
      "src/modules/sales/company_profile_public",
      "src/jobs/handlers/company-profile-refresh.js",
      "src/jobs/handlers/company-profile-refresh-scheduler.js",
      "src/services/documents/templates/company-profile-document.js",
      "packages/shared/schemas/company-profile.js",
    ]) expect([p, exists(p)]).toEqual([p, false]);
    expect(TEMPLATES.COMPANY_PROFILE).toBeUndefined();
    expect(shared.companyProfile).toBeUndefined();
  });

  test("no worker takes its queues, and boot removes the schedule an earlier release left", () => {
    const workers = read("src/jobs/workers.js");
    expect(workers).not.toMatch(/handlers\/company-profile-refresh/);
    expect(workers).not.toMatch(/enqueue\("company-profile-refresh-scheduler"/);
    expect(workers).toMatch(/for \(const name of \["company-profile-refresh-scheduler", "company-profile-refresh"\]\)/);
  });

  test("a quotation has no About Us section and the AI draft reads no profile", () => {
    expect(shared.quotation.SECTION_KEYS).not.toContain("about_us");
    expect(read("src/modules/commercial/quotation/quotation.generator.js")).not.toMatch(/company_profile/);
    expect(read("src/modules/commercial/quotation/quotation.document.js")).not.toMatch(/company_profile/);
    expect(read("src/modules/commercial/quotation/quotation.service.js")).not.toMatch(/company_profile_version/);
  });

  test("the lead's Activity reads no profile share", () => {
    expect(read("src/modules/sales/sales-360.service.js")).not.toMatch(/company_profile_share/);
  });

  test("no staff screen, and the old address opens Success Stories", () => {
    expect(exists("client/src/features/sales/company-profile.tsx")).toBe(false);
    expect(read("client/src/app/layout/areas.ts")).not.toMatch(/"company-profile"/);
    const registry = JSON.parse(read("client/src/app/screen-registry.json"));
    expect(registry.screens.some((s) => s.route === "/sales/company-profile")).toBe(false);
    expect(registry.redirects).toContainEqual(expect.objectContaining({ route: "/sales/company-profile", to: "/sales/success-stories" }));
    expect(registry.screens.some((s) => s.route === "/sales/success-stories" && s.module_key === "MOD-26")).toBe(true);
  });

  test("no public share page", () => {
    expect(exists("public-web/src/features/profile")).toBe(false);
    expect(read("public-web/src/app/router.tsx")).not.toMatch(/\/profile\/:token/);
  });

  test("MOD-26 is named for the screen it still opens", () => {
    expect(read("packages/shared/data/modules.js")).not.toMatch(/Company Profile/);
    expect(read("packages/shared/data/modules.js")).toMatch(/Sales & CRM: Success Stories/);
  });

  test("15490 deletes the stored data: six tables and the quotation's pin, each declared and rerunnable", () => {
    const sql = read("migrations/tenant/15490_company_profile_delete_data.sql");
    const tables = ["company_profile_share_open", "company_profile_share", "company_profile_section",
      "company_profile_version", "company_profile_logo", "company_profile"];
    for (const t of tables) {
      expect(sql).toMatch(new RegExp(`-- DESTRUCTIVE: [^\\n]+\\nDROP TABLE IF EXISTS ${t};`));
    }
    expect(sql).toMatch(/-- DESTRUCTIVE: [^\n]+\nALTER TABLE IF EXISTS quotation DROP COLUMN IF EXISTS profile_version_id;/);
    // Success Stories keeps its own table, and the down step says the data cannot come back.
    expect(sql).not.toMatch(/DROP TABLE IF EXISTS success_story/);
    expect(sql).toMatch(/-- IRREVERSIBLE:/);
  });
});
