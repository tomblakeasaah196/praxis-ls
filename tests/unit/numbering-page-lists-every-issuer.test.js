"use strict";

/**
 * Settings > Numbering & Signatures lists every numbered document (Configure review
 * SET-12, 10/12/2026). The page listed 17 types while costing, goods received
 * notes, HR contracts and three more were numbered under keys nobody could
 * configure: a tenant's scheme stopped at the page's edge without anyone
 * deciding it should.
 *
 * This reads every `numbering.allocate(` and `recordNumber.take(` (SIG-08) call
 * in src/, resolves the key it passes (a literal, a const of the same file, or
 * MODULE / NUMBER_KEY / NUMBERING_KEY from the module's own events.js), and
 * requires the key on the page. And it proves the setting
 * is what the next costing reads.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const PAGE = fs.readFileSync(path.join(ROOT, "client/src/features/settings/numbering.tsx"), "utf8");
const listed = new Set([...PAGE.matchAll(/key:\s*"([^"]+)"/g)].map((m) => m[1]));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
}

/** Each of those calls' key, resolved, with where it was found. */
function issuers() {
  const found = [];
  for (const file of walk(path.join(ROOT, "src", "modules"))) {
    const src = fs.readFileSync(file, "utf8");
    const calls = [...src.matchAll(/(?:numbering\.allocate|recordNumber\.take)\(\s*\w+\s*,\s*\{([\s\S]{0,200}?)\}/g)];
    for (const call of calls) {
      const arg = /moduleKey\s*:\s*([^,\n}]+)/.exec(call[1]);
      if (!arg) continue;
      const expr = arg[1].trim();
      const literal = /^"([^"]+)"$/.exec(expr);
      if (literal) {
        found.push({ key: literal[1], file });
        continue;
      }
      const viaEvents = /^events\.(\w+)$/.exec(expr);
      if (viaEvents) {
        const events = file.replace(/\.(service|repo)\.js$/, ".events.js");
        const evSrc = fs.existsSync(events) ? fs.readFileSync(events, "utf8") : "";
        const m = new RegExp(`${viaEvents[1]}\\s*:\\s*"([^"]+)"`).exec(evSrc);
        found.push({ key: m ? m[1] : `unresolved ${expr}`, file });
        continue;
      }
      const local = /^[A-Z_]+$/.test(expr) && new RegExp(`const ${expr} = "([^"]+)"`).exec(src);
      if (local) {
        found.push({ key: local[1], file });
        continue;
      }
      // A variable key (master/_shared/nested.js passes each record's own
      // `numberingKey`, the MOD-xx-DOC families listed under Master documents).
      found.push({ key: null, expr, file });
    }
  }
  return found;
}

describe("Document Numbering lists every numbered document", () => {
  const all = issuers();

  test("it found the issuers it is meant to guard", () => {
    const keys = all.map((i) => i.key).filter(Boolean);
    expect(keys).toEqual(expect.arrayContaining(["MOD-46", "MOD-33", "MOD-12", "MOD-51", "MOD-60", "MOD-33-WH", "MOD-38", "MOD-41", "MOD-42", "MOD-16"]));
  });

  test("every key a service numbers under is on the page", () => {
    const missing = all
      .filter((i) => i.key && !listed.has(i.key))
      .map((i) => `${i.key} (${path.relative(ROOT, i.file).split(path.sep).join("/")})`);
    expect(missing).toEqual([]);
  });

  test("the only variable keys are the master-document families, all listed", () => {
    const variable = all.filter((i) => !i.key).map((i) => path.relative(ROOT, i.file).split(path.sep).join("/"));
    expect([...new Set(variable)]).toEqual(["src/modules/master/_shared/nested.js"]);
    for (const k of ["MOD-01-DOC", "MOD-03-DOC", "MOD-04-DOC"]) expect(listed.has(k)).toBe(true);
  });

  test("the page lists only series the server lets a tenant configure (DN-10)", () => {
    const { isConfigurable } = require("../../src/services/documents/numbering.service");
    expect([...listed].filter((k) => !isConfigurable(k))).toEqual([]);
    // Operation files take a random reference: a scheme for them changed nothing.
    expect(listed.has("MOD-29")).toBe(false);
  });

  test("Costing is first", () => {
    expect([...PAGE.matchAll(/key:\s*"([^"]+)"/g)][0][1]).toBe("MOD-46");
  });

  test("the next costing number follows the scheme saved for Costing", async () => {
    const { allocate } = require("../../src/services/documents/numbering.service");
    const client = {
      query: async (sql, params) => {
        if (/FROM corporate_entity/.test(sql)) return { rows: [{ doc_prefix: "ENT" }] };
        if (/FROM setting/i.test(sql)) {
          return { rows: params.includes("MOD-46") ? [{ value: { code: "BUD", padding: 3, separator: "/" } }] : [] };
        }
        if (/INSERT INTO doc_sequence/.test(sql)) return { rows: [{ seq: 7 }] };
        return { rows: [] };
      },
    };
    const { number } = await allocate(client, { moduleKey: "MOD-46", entityId: "e-1", date: "2026-12-10" });
    expect(number).toBe("ENT/BUD/2026/007");
  });
});
