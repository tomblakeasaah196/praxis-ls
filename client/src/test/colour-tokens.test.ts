/**
 * Two kinds of colour token live in index.css. Some are channel triplets (`--warn: 133 95 11`) and are
 * used as `rgb(var(--warn))` or `rgb(var(--warn) / 0.5)`. Others are complete colours
 * (`--primary: rgb(245 130 31)`, and the tenant's brand colour replaces it at runtime) and are used as
 * `var(--primary)`, or through color-mix for an alpha.
 *
 * Wrapping a complete colour in rgb() gives `rgb(rgb(245 130 31))`, which is not a colour. Nothing fails:
 * the browser drops the declaration. Filming My Workspace on 08/12/2026 met three of them on screen. The
 * hover band of every bar chart painted a solid black block over the bars (an invalid SVG fill is black),
 * the charts' grid lines were never drawn, and a Normal notification's unread dot in the bell was not there.
 * The selected language of a printed document was white text on no background.
 *
 * So: no `rgb(var(--X)` where every definition of --X in index.css is a complete colour.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    // `__scaffold_check__` is the trial screen new-screen.test.ts writes and deletes while this may run.
    if (name.startsWith("__")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(tsx?|css)$/.test(p) && !/\.test\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}

/** The tokens every definition of which is a complete colour, read from index.css. */
function completeColourTokens(): string[] {
  const css = readFileSync(join(SRC, "index.css"), "utf8");
  const seen = new Map<string, boolean>();
  for (const m of css.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gm)) {
    const complete = /^(rgba?\(|hsla?\(|#|color-mix\(|oklch\()/.test(m[2].trim());
    seen.set(m[1], (seen.get(m[1]) ?? true) && complete);
  }
  return [...seen].filter(([, complete]) => complete).map(([name]) => name);
}

describe("colour tokens", () => {
  it("knows the complete-colour tokens (the scan below is not vacuous)", () => {
    const tokens = completeColourTokens();
    expect(tokens).toEqual(expect.arrayContaining(["--primary", "--muted-foreground", "--border", "--accent"]));
    expect(tokens).not.toContain("--warn");
  });

  it("never wraps a complete colour in rgb(), where the browser drops it", () => {
    const tokens = completeColourTokens();
    const wrap = new RegExp(`rgba?\\(\\s*var\\((${tokens.join("|")})\\)`, "g");
    const found: string[] = [];
    for (const file of sources(SRC)) {
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        for (const m of line.matchAll(wrap)) found.push(`${file.split("/src/")[1]}:${i + 1} ${m[1]}`);
      });
    }
    expect(found).toEqual([]);
  });

  // A box of amber at 40% is mustard on the dark theme, and the grey text in it was 3.07:1. <Callout> is at 10%.
  it("never writes on a status colour stronger than a tint", () => {
    const strong = sources(SRC).flatMap((file) => [...readFileSync(file, "utf8").matchAll(/\bbg-(?:ok|warn|bad)-fill\/(\d+)/g)]
      .filter((m) => Number(m[1]) > 20).map((m) => `${file.split("/src/")[1]} ${m[0]}`));
    expect(strong).toEqual([]);
  });
});
