/**
 * Every lazily loaded piece of the public site recovers when its file does not
 * arrive (fault 2abcb487, 19/12/2026).
 *
 * THE FAULT. A service page was read and complete when the quote form at its
 * foot failed to download, and the crash screen replaced the whole page. Every
 * PAGE already recovers by itself (the router's `lazy`), but the pieces inside
 * the pages were 23 bare `React.lazy` calls that never got the chance.
 *
 * The same check as client/src/lib/chunk-reload-coverage.test.ts, which this app
 * cannot import. A new bare one fails here first.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const SRC = path.resolve(__dirname, "..");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Each `lazy(` call whose first argument is not `withChunkReload(...)`. */
function bareLazyCalls(text: string): number[] {
  const lines: number[] = [];
  // `lazy(` with no space: prose in comments ("screens are lazy (app.tsx)")
  // is not a call.
  const re = /\b(?:React\.)?lazy(?:<[^>]*>)?\(\s*/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    // Skip a definition or mention such as `function lazyNamed(` or `.lazy`.
    const before = text.slice(Math.max(0, m.index - 1), m.index);
    if (/[\w$]/.test(before)) continue;
    const arg = text.slice(m.index + m[0].length);
    if (arg.startsWith(")")) continue; // prose: "what `lazy()` wants"
    if (!arg.startsWith("withChunkReload(")) lines.push(text.slice(0, m.index).split("\n").length);
  }
  return lines;
}

describe("lazy loading", () => {
  it("every lazily loaded piece recovers when it does not arrive (withChunkReload)", () => {
    const bare: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const source = fs.readFileSync(file, "utf8");
      // The router's own `lazy(load, name)` does the wrapping, so there it is the
      // one `React.lazy` inside it that is checked.
      const text = file.endsWith("router.tsx") ? source.replace(/(^|[^.\w])lazy\(/g, "$1routeLazy(") : source;
      if (!/\blazy\(/.test(text)) continue;
      for (const line of bareLazyCalls(text)) bare.push(`${path.relative(SRC, file)}:${line}`);
    }
    expect(bare).toEqual([]);
  });

  it("the check itself sees a bare lazy and accepts a wrapped one", () => {
    expect(bareLazyCalls(`const A = React.lazy(() => import("./a"));`)).toEqual([1]);
    expect(bareLazyCalls(`const A = lazy(\n  () => import("./a"));`)).toEqual([1]);
    expect(bareLazyCalls(`const A = React.lazy(withChunkReload(() => import("./a")));`)).toEqual([]);
    expect(bareLazyCalls(`return lazy(\n    withChunkReload(() => load()),\n  );`)).toEqual([]);
    expect(bareLazyCalls(`function lazyNamed(load) {}`)).toEqual([]);
  });
});
