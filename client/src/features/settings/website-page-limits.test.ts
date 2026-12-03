/**
 * The website page editor cannot be typed past what the API accepts.
 *
 * Its Search Title and Search Description had no cap, so a long description
 * typed in full and was refused on Save (VALIDATION_ERROR:
 * meta_description_en, 25 Nov 2026). The limits live in the API's validator;
 * this holds the editor's copy to them and checks each field is capped.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SITE_PAGE_LIMITS } from "@/lib/site-content-api";

const root = resolve(__dirname, "../../../..");
const validator = readFileSync(resolve(root, "src/modules/site/site_content/site_content.validator.js"), "utf8");
const editor = readFileSync(resolve(__dirname, "website-page-editor.tsx"), "utf8");

const apiLimit = (name: string) => {
  const m = new RegExp(`const ${name} = (\\d+);`).exec(validator);
  if (!m) throw new Error(`${name} not found in the API validator`);
  return Number(m[1]);
};

describe("website page limits", () => {
  it.each(["TITLE_MAX", "META_TITLE_MAX", "META_DESCRIPTION_MAX"] as const)("%s matches the API", (name) => {
    expect(SITE_PAGE_LIMITS[name]).toBe(apiLimit(name));
  });

  it.each([
    ["Title", "TITLE_MAX"],
    ["Search title", "META_TITLE_MAX"],
    ["Search description", "META_DESCRIPTION_MAX"],
  ])("the %s field is capped", (label, name) => {
    const at = editor.indexOf(`label={tr("${label}")}`);
    expect(at).toBeGreaterThan(-1);
    const row = editor.slice(at, editor.indexOf("/>", at));
    expect(row).toContain(`maxLength={api.SITE_PAGE_LIMITS.${name}}`);
  });

  it("passes the cap through to the input", () => {
    expect(editor).toMatch(/placeholder=\{half === "fr" \? placeholderFr : placeholderEn\}\s*maxLength=\{maxLength\}/);
  });
});
