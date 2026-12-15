"use strict";

/**
 * The website has its own permission and one copy (Settings & Admin audit
 * 15/12/2026: D1, D9; findings WS-01, WS-03, WP-01).
 *
 * WS-01: the website rode MOD-29 (Operations Files), so every operations user
 * could publish pages and the Super Admin could not. It is MOD-80 now.
 * WP-01: every editor followed the environment header, so a TEST edit went to a
 * copy no visitor read. The editors now read and write LIVE.
 */

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const { moduleNames } = require("../../packages/shared");
const { oneWebsite, settingsFollowsEnv } = require("../../src/modules/site/one-website");

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) walk(rel, out);
    else if (rel.endsWith(".js")) out.push(rel);
  }
  return out;
}

describe("the Website permission (D1, WS-01)", () => {
  it("is MOD-80, named in both languages, and MOD-29 is Operations files only", () => {
    expect(moduleNames.moduleText("MOD-80").name).toBe("Website");
    expect(moduleNames.moduleText("MOD-80").name_fr).toBe("Site web");
    expect(moduleNames.moduleText("MOD-29").about).not.toMatch(/website|site/i);
  });

  it("grants the Super Admin everything and Management read, and nobody else", () => {
    for (const rel of [
      "migrations/tenant/15290_website_permission.sql",
      "migrations/seeds/909995_seed_website_permission.sql",
    ]) {
      const sql = read(rel).split("-- DOWN")[0];
      expect(sql).toMatch(/'MOD-80'/);
      expect(sql).toMatch(/r\.code IN \('SUPER_ADMIN', 'MANAGEMENT'\)/);
      expect(sql).not.toMatch(/OPERATIONS|FINANCE|WAREHOUSE|FLEET/);
      expect(sql).toMatch(/ON CONFLICT \(role_id, module_key\) DO NOTHING/);
    }
  });

  it("files MOD-80 in the catalogue and the website feature under it", () => {
    const sql = read("migrations/seeds/9200_catalogue_website_module.sql");
    expect(sql).toMatch(/'MOD-80'/);
    expect(sql).toMatch(/SET module_key\s*=\s*'MOD-80'\s+WHERE feature_key\s*=\s*'website'/);
  });

  it("leaves no website route, event or manifest on MOD-29", () => {
    const files = [
      ...walk("src/modules/site"),
      ...walk("src/modules/content/insight"),
      ...walk("src/modules/operations/service_type_web"),
    ];
    // Code only: a comment may still tell the history.
    const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const hits = files.filter((f) => code(f).includes("MOD-29"));
    expect(hits).toEqual([]);
  });

  it("gates the website screens on MOD-80 and leaves Operations Files on MOD-29", () => {
    const reg = JSON.parse(read("client/src/app/screen-registry.json"));
    const screens = reg.screens || [];
    const website = screens.filter((s) => /^settings_website(?!_messages)/.test(s.id));
    expect(website.length).toBeGreaterThan(5);
    for (const s of website) expect([s.id, s.module_key]).toEqual([s.id, "MOD-80"]);
    for (const id of ["ops_files", "ops_file_360"]) {
      const s = screens.find((x) => x.id === id);
      if (s) expect(s.module_key).toBe("MOD-29");
    }
  });

  it("stays on with the website package off, so a site can be prepared (WS-03)", () => {
    // The owner's fix keeps the tab and the page, with "The public site is
    // off". A module is off only when EVERY route checking it is behind an off
    // feature; the editor routes declare none, so MOD-80 is never in off[].
    const { offModulesFrom } = require("../../src/shared/http/feature-modules");
    const gates = new Map([["MOD-80", new Set([null, "website"])]]);
    const off = offModulesFrom([{ feature_key: "website", state: "off" }], gates);
    expect([...(off || [])]).not.toContain("MOD-80");
    for (const rel of [
      "src/modules/site/site_content/site_content.routes.js",
      "src/modules/site/site_brand/site_brand.routes.js",
      "src/modules/site/site_settings/site_settings.routes.js",
      "src/modules/content/insight/insight.routes.js",
    ]) {
      expect(require(path.join(root, rel)).feature || null).toBeNull();
    }
  });
});

describe("one website, edited from TEST or LIVE (D9, WP-01)", () => {
  const reqWith = (extra = {}) => {
    const seen = [];
    const req = {
      tenantDb: () => "env",
      tenantDbIn: (env, fn) => { seen.push(env); return fn ? fn("client") : env; },
      path: "/",
      ...extra,
    };
    return { req, seen };
  };

  it("pins the request's tenant connection to live", () => {
    const { req, seen } = reqWith();
    let nexted = false;
    oneWebsite()(req, {}, () => { nexted = true; });
    expect(nexted).toBe(true);
    req.tenantDb(() => null);
    expect(seen).toEqual(["live"]);
  });

  it("leaves a request it is told follows the environment alone", () => {
    const { req } = reqWith();
    const before = req.tenantDb;
    oneWebsite({ follows: () => true })(req, {}, () => {});
    expect(req.tenantDb).toBe(before);
  });

  it("keeps business records (Public Story, role photographs) in the request's environment", () => {
    expect(settingsFollowsEnv({ path: "/entities/abc/story" })).toBe(true);
    expect(settingsFollowsEnv({ path: "/service-types" })).toBe(true);
    expect(settingsFollowsEnv({ path: "/media", body: { slot: "entity-cover" } })).toBe(true);
    expect(settingsFollowsEnv({ path: "/media/vacancy-cover/x" })).toBe(true);
    expect(settingsFollowsEnv({ path: "/media", body: { slot: "hero" } })).toBe(false);
    expect(settingsFollowsEnv({ path: "/switches" })).toBe(false);
    expect(settingsFollowsEnv({ path: "/theme" })).toBe(false);
  });

  it("is mounted after auth on every website editor router", () => {
    for (const rel of [
      "src/modules/site/site_content/site_content.routes.js",
      "src/modules/site/site_brand/site_brand.routes.js",
      "src/modules/site/site_settings/site_settings.routes.js",
      "src/modules/content/insight/insight.routes.js",
    ]) {
      const src = read(rel);
      const auth = src.indexOf("router.use(authMiddleware)");
      const pin = src.indexOf("router.use(oneWebsite(");
      expect([rel, auth > -1, pin > auth]).toEqual([rel, true, true]);
    }
  });

  it("removes the TEST copies only in the sandbox schema", () => {
    const sql = read("migrations/tenant/15295_website_one_copy.sql");
    const body = sql.slice(sql.indexOf("DO $$"));
    expect(body.indexOf("IF current_schema() IS DISTINCT FROM 'sandbox' THEN")).toBeGreaterThan(-1);
    expect(body.indexOf("IF current_schema()")).toBeLessThan(body.indexOf("DELETE FROM"));
    for (const t of ["site_page", "site_theme", "site_switches", "insight_article"]) {
      expect(body).toMatch(new RegExp(`DELETE FROM ${t};`));
    }
  });
});

describe("the seeded home page reads like the shipped site (WP-03)", () => {
  it("carries no literal em dash", () => {
    const sql = read("migrations/seeds/909996_seed_website_home_matches_site.sql");
    expect(sql.includes("—")).toBe(false);
    expect(sql).toMatch(/Freight that moves your business forward/);
  });
});
