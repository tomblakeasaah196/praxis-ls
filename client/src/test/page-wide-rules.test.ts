/**
 * No style rule asks the whole page what is in it.
 *
 * `:root:has(…)`, and the same on `html`, `body` or `*`, is asked again each
 * time anything is added anywhere, and the answer restyles the whole page: three
 * such rules froze every screen that shows a document (APP-56, 01/01/2027).
 * Say it on `<html>` instead: `usePageMark` (lib/page-mark.ts). `:has()` on a
 * small box of its own is fine.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const sheets = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"));

/** The rules whose subject is the page itself, comments left out. */
const pageWide = (css: string): string[] =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .match(/(?:^|[\s,{}])(?::root|html|body|\*|#root)(?:[.[#:][^\s,{]*?)?:has\([^{]*/gm)
    ?.map((rule) => rule.trim()) ?? [];

describe("a style rule about the whole page", () => {
  it("is found however it is written", () => {
    expect(pageWide(":root:has([data-a]) .b { top: 0 }")).toHaveLength(1);
    expect(pageWide(".a { top: 0 }\nhtml.dark:has(.b) .c { top: 0 }")).toHaveLength(1);
    expect(pageWide("body:not(:has(.b)) .c { top: 0 }")).toHaveLength(1);
    expect(pageWide(".chip:has(> input:checked) { top: 0 } /* :root:has(.b) */")).toEqual([]);
  });

  it("is in none of our style sheets", () => {
    expect(sheets.length).toBeGreaterThan(0);
    expect(sheets.flatMap((f) => pageWide(readFileSync(join(SRC, f), "utf8")).map((rule) => `${f}: ${rule}`))).toEqual([]);
  });
});
