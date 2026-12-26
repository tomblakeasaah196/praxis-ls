"use strict";
/**
 * The Help Center gate, `scripts/check-guide.js` (doc/HELP_CENTER.md §12.1).
 *
 * One fixture chapter that is right in every way, then one breakage per rule, each
 * asserting the gate names it. Run against the REAL screen registry, areas.ts and
 * client source, so a rule that stops reading them fails here rather than passing
 * every chapter in silence. The manual itself is a temporary folder.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { check, shape, registered, routesOf, lengthOf, HELP_UNCHANGED, isPaused } = require("../../scripts/check-guide");
const src = require("../../scripts/guide/sources");
const { parseChapter } = require("../../packages/shared/guide/parse");

const GOOD = `---
title: Operations
area: operations
summary: Files, from opening to delivery.
---

## Files {#ops-files screen=/operations/files}

Every operations file your company handles. ![The Files list](shot:ops-files)

### Open a file {#ops-open-file needs="MOD-29 create"}

1. Open [Operations · Files](/operations/files).
2. Press **Save**.
3. See [Getting around](#ops-files) and the file's [Containers](/operations/files/:fileId?tab=containers) tab.

\`\`\`shot ops-files
open: /operations/files
as: brice
marks:
  1: button "Save" | Saves the file
\`\`\`
`;

let dir;
const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);

/** Record the picture as current: its files and its hashes. */
function shoot(slug, text) {
  const { chapter } = parseChapter(text, { slug });
  const shots = {};
  for (const spec of Object.values(chapter.shots)) {
    for (const d of src.devicesOf(spec)) {
      fs.mkdirSync(src.imgDir(slug, dir), { recursive: true });
      fs.writeFileSync(src.pictureFile(slug, spec.id, d, dir), "webp");
    }
    shots[spec.id] = { spec: src.hashSpec(spec), source: src.hashSources(src.pictureSources(spec)), devices: src.devicesOf(spec) };
  }
  src.writeShots(slug, shots, dir);
}

const run = (over = {}) =>
  check({ dir, paused: false, change: { changed: [], messages: "" }, cast: new Set(["brice", "serge", "patrick"]), ...over });
const msgs = (r) => r.problems.map((p) => p.msg).join("\n");
// A changed file as git reports it: relative to the repo, forward slashes, on
// every platform (path.relative gives backslashes on Windows).
const asGit = (abs) => path.relative(src.ROOT, abs).split(path.sep).join("/");

beforeEach(() => {
  // realpath.native: on Windows os.tmpdir() can be an 8.3 short name
  // (C:\Users\TOM-BL~1\...), which the gate's own paths never use.
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "guide-gate-")));
  write("README.md", "# How to write a chapter, with an em dash — which is fine here\n");
  write("operations.md", GOOD);
  shoot("operations", GOOD);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("check:guide", () => {
  it("passes a chapter that is right, and never reads the README", () => {
    const r = run();
    expect(r.problems).toEqual([]);
    expect(r.chapters).toBe(1);
  });

  it("1: a chapter that does not parse, an id used twice, an unknown area, a stranger in the cast", () => {
    write("finance.md", "---\ntitle: Finance\narea: cashbook\nsummary: x.\n---\n\n## Files again {#ops-files}\n\nText.\n");
    write("broken.md", "no front matter\n");
    const bad = GOOD.replace("as: brice", "as: somebody");
    write("operations.md", bad);
    shoot("operations", bad);
    const m = msgs(run());
    expect(m).toMatch(/a chapter opens with front matter/);
    expect(m).toMatch(/#ops-files is already used/);
    expect(m).toMatch(/area "cashbook" is not an areas.ts key/);
    expect(m).toMatch(/"somebody" is not in scripts\/video\/cast.js/);
  });

  it("1: a topic's areas are the app's own, each of them", () => {
    const topic = (areas) => write("closing-a-month.md", `---\ntitle: Closing a Month\nareas: ${areas}\nsummary: S.\n---\n\n## Close {#closing-close}\n\nText.\n`);
    topic("hr, operations");
    expect(msgs(run())).toEqual("");
    topic("hr, vault");
    expect(msgs(run())).toMatch(/area "vault" is not an areas\.ts key/);
  });

  it("2: a screen, link or tab the registry does not have, and an old address", () => {
    const bad = GOOD.replace("screen=/operations/files}", "screen=/operations/nowhere}")
      .replace("](/operations/files).", "](/hr/vacancies).")
      .replace("?tab=containers", "?tab=nonsense");
    write("operations.md", bad);
    shoot("operations", bad);
    const m = msgs(run());
    expect(m).toMatch(/screen= \/operations\/nowhere is not a route/);
    expect(m).toMatch(/\/hr\/vacancies is an old address that redirects to \/hr\/recruitment/);
    expect(m).toMatch(/has no tab "nonsense"/);
  });

  it("3: a #slug link that names nothing", () => {
    write("operations.md", GOOD.replace("(#ops-files)", "(#nowhere)"));
    expect(msgs(run())).toMatch(/the link to #nowhere names no section or task/);
  });

  it("4: a needs naming a module no code knows", () => {
    write("operations.md", GOOD.replace("MOD-29 create", "MOD-999 create"));
    expect(msgs(run())).toMatch(/MOD-999 is a module no code knows/);
  });

  it("5: a bold name not on any screen", () => {
    write("operations.md", GOOD.replace("**Save**", "**Frobnicate the widget**"));
    expect(msgs(run())).toMatch(/\*\*Frobnicate the widget\*\* is not found in client\/src/);
  });

  it("6: a picture with no spec, a stale one, an unshown spec, an orphan file", () => {
    write("operations.md", GOOD.replace("as: brice", "as: brice\ncrop: viewport"));
    expect(msgs(run())).toMatch(/shot ops-files is stale: its spec changed/);

    fs.writeFileSync(src.pictureFile("operations", "old-shot", "desktop", dir), "webp");
    fs.mkdirSync(path.join(dir, "img", "ghost"), { recursive: true });
    write("operations.md", GOOD.replace("(shot:ops-files)", "(shot:ops-missing)"));
    const m = msgs(run());
    expect(m).toMatch(/shot:ops-missing has no ```shot ops-missing spec/);
    expect(m).toMatch(/shot ops-files is specified but no picture shows it/);
    expect(m).toMatch(/a picture nothing shows/);
    expect(m).toMatch(/pictures for a chapter that does not exist/);
  });

  it("6: a picture goes stale when the screen it shows changes", () => {
    const shots = src.readShots("operations", dir);
    shots["ops-files"].source = "0000000000000000";
    src.writeShots("operations", shots, dir);
    expect(msgs(run())).toMatch(/stale: its screen changed \(.*client\/src\/features\/operations \(\d+ files\)/);
    fs.rmSync(src.pictureFile("operations", "ops-files", "phone", dir));
    shoot("operations", GOOD);
    fs.rmSync(src.pictureFile("operations", "ops-files", "phone", dir));
    expect(msgs(run())).toMatch(/stale: no phone picture/);
  });

  it("6: a change stales the pictures whose screen draws it, and no others (the Blockages fix, 08/12/2026)", () => {
    const specs = [
      { id: "t", open: "/workspace/tasks", device: "desktop" },
      { id: "c", open: "/workspace/calendar", device: "desktop" },
      { id: "h", open: "/workspace/my-hr", device: "desktop" },
    ];
    const shots = {};
    for (const spec of specs) {
      fs.mkdirSync(src.imgDir("ws", dir), { recursive: true });
      fs.writeFileSync(src.pictureFile("ws", spec.id, "desktop", dir), "webp");
      shots[spec.id] = { spec: src.hashSpec(spec), source: src.hashSources(src.pictureSources(spec)), devices: ["desktop"] };
    }
    const stale = (file) => {
      const target = path.join(src.ROOT, file);
      const real = fs.readFileSync;
      const spy = jest.spyOn(fs, "readFileSync").mockImplementation((p, ...rest) => {
        const out = real(p, ...rest);
        if (path.resolve(String(p)) !== target) return out;
        return typeof out === "string" ? `${out}\n// a fix\n` : Buffer.concat([out, Buffer.from("\n// a fix\n")]);
      });
      try {
        return specs.filter((s) => src.staleness("ws", s, shots, dir)).map((s) => s.id);
      } finally {
        spy.mockRestore();
      }
    };
    expect(stale("client/src/features/workspace/tasks/task-blockage.tsx")).toEqual(["t"]);
    expect(stale("client/src/features/workspace/calendar/calendar-page.tsx")).toEqual(["c"]);
    expect(stale("client/src/features/workspace/hub.tsx")).toEqual(["t", "c", "h"]);
    expect(stale("client/src/features/hr/my-hr.tsx")).toEqual(["h"]);
    expect(stale("client/src/features/workspace/tasks/task-blockage.test.tsx")).toEqual([]);
  });

  it("7: a video moment with no manifest, or past its end", () => {
    write("operations.md", GOOD.replace("2. Press **Save**.", "2. Press **Save**. [Watch](video:ops-1@01:00) [Again](video:ops-2@00:10)"));
    fs.mkdirSync(path.join(dir, "videos"));
    write("videos/ops-1.json", JSON.stringify({ duration: 42, cues: [{ at: 0, en: "Hello", fr: "Bonjour" }] }));
    const m = msgs(run());
    expect(m).toMatch(/video:ops-1@60s is past the video's end \(42s\)/);
    expect(m).toMatch(/video:ops-2 has no manifest/);
  });

  it("8: dashes and a tenant's name, in a chapter and in a manifest", () => {
    write("operations.md", `${GOOD}\nA note — with a dash.\n\nAnother -- with two.\n\nYour Smart LS workspace.\n`);
    fs.mkdirSync(path.join(dir, "videos"));
    write("videos/ops-1.json", JSON.stringify({ duration: 42, cues: [{ at: 0, en: "Welcome to SmartLS", fr: "Bienvenue — ici" }] }));
    const m = msgs(run());
    expect(m).toMatch(/an em or en dash/);
    expect(m).toMatch(/a double dash/);
    expect(m).toMatch(/a tenant's name: the guide says "your company"/);
    expect(m).toMatch(/video ops-1: a dash/);
    expect(m).toMatch(/video ops-1: a tenant's name/);
  });

  describe("9: on a change", () => {
    const changed = ["client/src/features/operations/files-page.tsx"];

    it("fails a branch that changes a covered screen and not its chapter", () => {
      const m = msgs(run({ change: { changed, messages: "feat(ops): a new column" } }));
      expect(m).toMatch(/this branch changes what the chapter covers \(client\/src\/features\/operations\/files-page.tsx\)/);
    });

    it("passes when the chapter or its pictures moved with it", () => {
      expect(run({ change: { changed: [...changed, asGit(path.join(dir, "operations.md"))], messages: "" } }).problems).toEqual([]);
      expect(run({ change: { changed: [...changed, asGit(src.pictureFile("operations", "ops-files", "desktop", dir))], messages: "" } }).problems).toEqual([]);
    });

    it("passes with Help-unchanged and a reason, and ignores tests", () => {
      const r = run({ change: { changed, messages: "fix(ops): a typo in a log line\n\nHelp-unchanged: nothing a person sees moved" } });
      expect(r.problems).toEqual([]);
      expect(r.notes.join()).toMatch(/Help-unchanged: nothing a person sees moved/);
      expect(run({ change: { changed: ["client/src/features/operations/files-page.test.tsx"], messages: "" } }).problems).toEqual([]);
      expect(HELP_UNCHANGED.test("Help-unchanged:")).toBe(false);
    });

    it("does not hold a screen no chapter covers", () => {
      expect(run({ change: { changed: ["client/src/features/finance/journals.tsx"], messages: "" } }).problems).toEqual([]);
    });

    it("says so when there is nothing to compare with", () => {
      expect(run({ change: null }).notes.join()).toMatch(/rule 9 skipped/);
    });
  });

  describe("the pause until 4 January 2027", () => {
    const behind = ["client/src/features/operations/files-page.tsx"];
    /** A renamed button, a picture of the old screen, and a changed screen whose chapter did not move. */
    function moved() {
      write("operations.md", GOOD.replace("Press **Save**", "Press **Zyx Not A Button**"));
      const shots = src.readShots("operations", dir);
      shots["ops-files"].source = "0".repeat(16);
      src.writeShots("operations", shots, dir);
      return { change: { changed: behind, messages: "feat(ops): a new column" } };
    }

    it("counts what a changed screen leaves behind, and fails none of it", () => {
      const r = run({ ...moved(), paused: true });
      expect(r.problems).toEqual([]);
      expect(r.owed.map((p) => p.msg).join("\n")).toMatch(/Zyx Not A Button[\s\S]*ops-files is stale[\s\S]*changes what the chapter covers/);
    });

    it("fails the same three once it is over", () => {
      const r = run(moved());
      expect(r.problems).toHaveLength(3);
      expect(r.owed).toEqual([]);
    });

    it("still fails what no changed screen explains", () => {
      write("operations.md", GOOD.replace("(#ops-files)", "(#nothing-here)"));
      expect(msgs(run({ paused: true }))).toMatch(/#nothing-here names no section or task/);
    });

    it("ends by itself, on the day", () => {
      expect(isPaused("2026-12-26")).toBe(true);
      expect(isPaused("2027-01-03")).toBe(true);
      expect(isPaused("2027-01-04")).toBe(false);
      expect(isPaused("2027-06-01")).toBe(false);
    });
  });

  it("reads routes as shapes, params included", () => {
    const routes = routesOf({ screens: [{ route: "/operations/files/:fileId" }], hubs: [], redirects: [] });
    expect(shape("/operations/files/:id?tab=x")).toBe("/operations/files/:");
    expect(registered(routes, "/operations/files/8f2c")).toBe(true);
    expect(registered(routes, "/operations/files")).toBe(false);
    expect(lengthOf({ cues: [{ at: 3 }, { end: 9.5 }] })).toBe(9.5);
  });

  it("knows which code draws a route, from app.tsx", () => {
    expect(src.screenSources("/accounting/journals")).toEqual(["client/src/features/finance"]);
    expect(src.screenSources("/operations/files/8f2c")).toEqual(["client/src/features/operations"]);
    expect(src.screenSources("/help")).toEqual(["client/src/features/help"]);
    expect(src.screenSources("/no/such/screen")).toEqual([]);
  });
});

describe("shot targets (library chapter, 15/12/2026)", () => {
  // A chip group (`<div role="radiogroup">`) was read as a CSS selector, so a mark on one was
  // "not on screen" while the picture showed it plainly.
  it("reads a radiogroup as a role, not a CSS selector", () => {
    const { parseTarget } = require("../../packages/shared/guide/parse");
    expect(parseTarget('radiogroup "Document View"')).toEqual({ role: "radiogroup", name: "Document View" });
  });
});
