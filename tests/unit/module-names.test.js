"use strict";

/**
 * Every permission has a name and an ⓘ, in English and French, from ONE source
 * (owner, 08/12/2026). packages/shared/data/modules.js is laid over the
 * catalogue by catalogue.repo.js and read by the access editor, so a module
 * missing from it shows its old internal name with an empty ⓘ, and nothing else
 * would say so.
 *
 * Also pins the Smart Comms split: one switch per tab, each tab's route on its
 * own key, and the seed that copies yesterday's grants so nobody gains or loses
 * access on the day.
 */

const fs = require("fs");
const path = require("path");
const { MODULE_NAMES, SMART_COMMS_TABS, moduleText } = require("../../packages/shared/data/modules");

const root = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const noComments = (sql) =>
  sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");

/** Every key the catalogue still holds: inserted by some migration, not deleted by a later one. */
function cataloguedKeys() {
  const files = ["migrations/platform", "migrations/seeds", "migrations/tenant"].flatMap((dir) =>
    fs
      .readdirSync(path.join(root, dir))
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => noComments(read(`${dir}/${f}`))),
  );
  const keys = new Set();
  for (const sql of files) {
    for (const block of sql.matchAll(/INSERT INTO platform\.module_catalogue[\s\S]*?;/g)) {
      for (const m of block[0].matchAll(/\(\s*'(MOD-[0-9A-Z]+)'/g)) keys.add(m[1]);
    }
    for (const del of sql.matchAll(/DELETE FROM platform\.module_catalogue[^;]*;/g)) {
      for (const m of del[0].matchAll(/'(MOD-[0-9A-Z]+)'/g)) keys.delete(m[1]);
    }
  }
  return keys;
}

const registry = JSON.parse(read("client/src/app/screen-registry.json"));
const registryKeys = new Set(
  [...(registry.screens || []), ...(registry.tabs || [])]
    .flatMap((s) => [].concat(s.module_key || []))
    .filter(Boolean),
);

describe("every permission is named and explained, once", () => {
  const catalogued = cataloguedKeys();

  it("finds the catalogue (a sanity check on the reader above)", () => {
    expect(catalogued.size).toBeGreaterThan(60);
    expect(catalogued.has("MOD-64T")).toBe(true);
  });

  it.each([...catalogued].sort())("%s has an entry", (key) => {
    expect(MODULE_NAMES[key]).toBeDefined();
  });

  it.each([...registryKeys].sort())("%s, which gates a screen, has an entry", (key) => {
    expect(MODULE_NAMES[key]).toBeDefined();
  });

  it.each(Object.keys(MODULE_NAMES).sort())("%s reads in both languages, with no em dash", (key) => {
    const t = moduleText(key);
    for (const s of [t.name, t.name_fr, t.about, t.about_fr]) {
      expect(typeof s).toBe("string");
      expect(s.trim().length).toBeGreaterThan(0);
      expect(s).not.toMatch(/[—–]|--/);
    }
    // "Area: screen" in English, "Zone : écran" in French, as everywhere in the app.
    for (const s of [t.name, t.about]) expect(s).not.toMatch(/ :/);
    for (const s of [t.name_fr, t.about_fr]) expect(s).not.toMatch(/\S:(\s|$)/);
    for (const level of Object.values(t.levels || {})) {
      expect(level.en.trim()).not.toBe("");
      expect(level.fr.trim()).not.toBe("");
    }
  });
});

describe("Smart Comms: one switch per tab", () => {
  const routeKey = (route) => (registry.screens.find((s) => s.route === route) || {}).module_key;

  it("names the five tabs as the menu does", () => {
    expect(SMART_COMMS_TABS.map((t) => [t.label, t.key])).toEqual([
      ["Chat", "MOD-64T"],
      ["Mail", "MOD-72"],
      ["Client Inbox", "MOD-64C"],
      ["Calls", "MOD-64V"],
      ["Email Setup", "MOD-64S"],
    ]);
    for (const t of SMART_COMMS_TABS) expect(moduleText(t.key).name).toBe(`Smart Comms: ${t.label}`);
  });

  it("gates each tab's screen on its own key, so one can go without the rest", () => {
    for (const t of SMART_COMMS_TABS) expect(routeKey(t.route)).toBe(t.key);
    expect(routeKey("/comms/calls/:callId")).toBe("MOD-64V");
  });

  it("leaves MOD-64 to the Library, where it still gates documents and signatures", () => {
    expect(moduleText("MOD-64").name).toBe("Library: Documents & Signatures");
    const comms = registry.screens.filter((s) => s.route.startsWith("/comms"));
    expect(comms.some((s) => s.module_key === "MOD-64")).toBe(false);
  });

  it("guards each server route by the tab it belongs to", () => {
    const routes = noComments(read("src/modules/smartcomm/smartcomm.routes.js"));
    expect(routes).toMatch(/const M = "MOD-64T"/);
    expect(routes).toMatch(/"MOD-64V"/);
    expect(routes).toMatch(/"MOD-64S"/);
    expect(routes).not.toMatch(/"MOD-64"[^TVSC]/);
  });

  it("copies every existing grant onto the new keys, so nobody gains or loses access on the day", () => {
    const seed = noComments(read("migrations/seeds/909990_seed_smart_comms_tab_grants.sql"));
    expect(seed).toMatch(/VALUES \('MOD-64T'\), \('MOD-64V'\), \('MOD-64S'\)/);
    expect(seed).toMatch(/WHERE p\.module_key = 'MOD-64'/);
    // All nine ticks, Test included (test calls).
    for (const col of ["can_create", "can_read", "can_update", "can_delete", "can_approve", "can_export", "can_validate", "can_disburse", "can_test"]) {
      expect(seed).toContain(`p.${col}`);
    }
    expect(seed).toMatch(/ON CONFLICT \(role_id, module_key\) DO NOTHING/);
  });
});
