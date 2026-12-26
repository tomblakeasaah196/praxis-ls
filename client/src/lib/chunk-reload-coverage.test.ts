/**
 * Every lazily loaded piece of the app recovers from an update (fault
 * 9315b139, 16/12/2026).
 *
 * THE FAULT. A person opened "New message" on a candidate's page after an
 * update had gone live. The message editor is loaded only when that window
 * opens, its file had been replaced by the update, and the window showed
 * "This screen couldn't be displayed". Every screen of the app recovers from
 * exactly this by reloading onto the new version (lib/chunk-reload.ts,
 * `withChunkReload`), but the editor was loaded with a bare `React.lazy`, so
 * it never got the chance. Four other pieces were loaded the same way: the
 * reply editor, the charts and the map.
 *
 * So this reads the source: every `lazy(` in the app goes through
 * `withChunkReload`. A new bare one fails here, before it can fail in a
 * person's hands.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const SRC = path.resolve(__dirname, "..");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    // `__scaffold_check__` is the trial screen new-screen.test.ts writes and deletes while this may run.
    if (e.name.startsWith("__")) continue;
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
    if (!arg.startsWith("withChunkReload(")) lines.push(text.slice(0, m.index).split("\n").length);
  }
  return lines;
}

describe("lazy loading", () => {
  it("every lazily loaded piece recovers from an update (withChunkReload)", () => {
    const bare: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const text = fs.readFileSync(file, "utf8");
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
