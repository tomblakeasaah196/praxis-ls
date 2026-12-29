"use strict";
/**
 * A hub route (`workspace/:section`) draws another feature's page for some
 * sections. The guide must follow the hub's section map to that page, or a My
 * HR picture never goes stale when My HR changes and its tabs are looked for
 * in the wrong folder (found writing the My Workspace chapter, 08/12/2026).
 */
const { screenSources } = require("../../scripts/guide/sources");

describe("screenSources follows a hub to the page a section draws", () => {
  test.each([
    ["/workspace/my-hr", "client/src/features/hr"],
    ["/workspace/my-signature", "client/src/features/vault"],
    ["/workspace/notifications", "client/src/features/governance"],
    ["/workspace/my-security", "client/src/features/security"],
  ])("%s draws %s", (url, folder) => {
    expect(screenSources(url)).toEqual(expect.arrayContaining(["client/src/features/workspace", folder]));
  });

  test("a section inside the hub's own feature adds nothing else", () => {
    expect(screenSources("/workspace/today")).toEqual(["client/src/features/workspace"]);
  });

  test("a plain route is unchanged", () => {
    expect(screenSources("/")).toEqual(["client/src/features/dashboard"]);
  });
});

/*
 * What a picture COUNTS (doc/HELP_CENTER.md §6.2): the files its screen's component imports,
 * directly or through others, not the whole feature folder. On 08/12/2026 a one-component fix to
 * the Blockages card (tasks/task-blockage.tsx) staled all 40 My Workspace pictures and cost a
 * whole chapter retake; under this rule it stales the Tasks section's pictures only.
 */
const fs = require("fs");
const path = require("path");
const src = require("../../scripts/guide/sources");

const WS = "client/src/features/workspace";

describe("importsOf reads what a module imports", () => {
  test("static, default, namespace, side effect, re-export and a lazy page", () => {
    const { imports, unsure } = src.importsOf(
      [
        'import A, { b as B, type C } from "./a";',
        'import * as NS from "@/features/x/ns";',
        'import "./side.css";',
        'export { d } from "./d";',
        'export * from "./e";',
        'const Page = lazyNamed(() => import("@/features/p/page"), "Page");',
      ].join("\n"),
    );
    const by = Object.fromEntries(imports.map((i) => [i.spec, i.names]));
    expect(by["./a"]).toEqual(["A", "B"]);
    expect(by["@/features/x/ns"]).toEqual(["NS"]);
    expect(by["./side.css"]).toBeNull();
    expect(by["./d"]).toBeNull();
    expect(by["./e"]).toBeNull();
    expect(by["@/features/p/page"]).toEqual(["Page"]);
    expect(unsure).toEqual([]);
  });

  test("a type-only import draws nothing, so it is not followed", () => {
    const { imports } = src.importsOf('import type { A } from "./a";\nimport { type B, type C } from "./b";\nexport type { D } from "./d";');
    expect(imports).toEqual([]);
  });

  test("a comment inside the braces does not hide an import (use-control-tower.ts)", () => {
    const { imports } = src.importsOf('import {\n  a,\n  // Human Capital (PR-4): one "builder" per tile\n  b,\n} from "./drilldowns";');
    expect(imports.map((i) => i.spec)).toContain("./drilldowns");
  });

  test("an import no file can be named from is unsure; prose about import() is not", () => {
    expect(src.importsOf("const m = import(`./locales/${lang}.ts`);").unsure).toHaveLength(1);
    expect(src.importsOf("const m = import(name);").unsure).toHaveLength(1);
    expect(src.importsOf('const all = import.meta.glob("./pages/*.tsx");').unsure).toHaveLength(1);
    expect(src.importsOf("// behind a dynamic `import()` from x, see import(...)").unsure).toEqual([]);
  });

  test("the walk goes through shared code to the feature file it draws", () => {
    const g = src.importGraph([path.join(src.ROOT, "client/src/components/document-view.tsx")]);
    expect(g.files.map((f) => path.relative(src.ROOT, f).split(path.sep).join("/"))).toContain(
      "client/src/features/comms/inbox/composer/new-message.tsx",
    );
  });
});

describe("a hub section counts its own page, not the hub's other sections", () => {
  test("Tasks counts the hub, its page, the panel and the Blockages card, and no other section", () => {
    const tasks = src.screenCode("/workspace/tasks").files;
    expect(tasks).toEqual(
      expect.arrayContaining([`${WS}/hub.tsx`, `${WS}/tasks/tasks-page.tsx`, `${WS}/tasks/task-panel.tsx`, `${WS}/tasks/task-blockage.tsx`]),
    );
    for (const other of [`${WS}/today.tsx`, `${WS}/calendar/calendar-page.tsx`, `${WS}/analytics/analytics-page.tsx`, WS]) {
      expect(tasks).not.toContain(other);
    }
  });

  test.each(["today", "calendar", "analytics", "my-hr", "my-signature", "notifications", "my-security"])(
    "the Blockages card is not counted by %s",
    (section) => {
      expect(src.screenCode(`/workspace/${section}`).files).not.toContain(`${WS}/tasks/task-blockage.tsx`);
    },
  );

  test("a section another feature draws counts that page, and only the hub from the hub's feature", () => {
    const hr = src.screenCode("/workspace/my-hr").files;
    expect(hr).toContain("client/src/features/hr/my-hr.tsx");
    expect(hr.filter((f) => f.startsWith(`${WS}/`))).toEqual([`${WS}/hub.tsx`]);
  });

  test("a hub that switches tabs without changing the URL leaves nothing out", () => {
    const hub = 'import { A } from "./a";\nimport { B } from "./b";\nexport const H = () => <TabbedHub tabs={hubTabs("/h", { one: A, "two-x": B })} />;';
    expect([...src.otherSections(hub, "one")]).toEqual(["B"]);
    expect([...src.otherSections(hub, "two-x")]).toEqual(["A"]);
    expect(src.otherSections(hub, "three")).toBeNull();
    expect(src.otherSections(hub.replace("<TabbedHub", "<TabbedHub inPlace"), "one")).toBeNull();
    // B is drawn somewhere else in the hub too, so it is never left out.
    expect([...src.otherSections(`${hub}\nconst X = () => <B />;`, "one")]).toEqual([]);
  });
});

describe("what else a picture counts", () => {
  test("an import followed into another feature is counted (a comms page drawing the task dialog)", () => {
    expect(src.screenCode("/workspace/tasks/new?from_mail=1").files).toContain(`${WS}/tasks/task-dialog.tsx`);
  });

  test("shared code is walked through but never counted", () => {
    for (const f of src.screenCode("/").files) expect(f.startsWith("client/src/features/")).toBe(true);
  });

  test("the frame is counted for a screen of its own feature, as before, and not for others", () => {
    const frame = src.frameCode();
    expect(frame).toEqual(expect.arrayContaining(["client/src/features/comms/comms-live.tsx", "client/src/features/auth/lock-screen.tsx"]));
    expect(frame).not.toContain(`${WS}/hub.tsx`);
    expect(frame).not.toContain("client/src/features/dashboard/index.tsx");
    expect(src.screenCode("/comms/chat").files).toContain("client/src/features/comms/comms-live.tsx");
    expect(src.screenCode("/workspace/tasks").files).not.toContain("client/src/features/comms/comms-live.tsx");
  });

  test("a window opened only by a press is counted by its own screen, and is not in the frame", () => {
    const text = 'const A = lazy(() => import(/* @guide:pressed */ "./a"));\nconst B = lazy(() => import("./b"));';
    expect(src.importsOf(text).imports).toEqual([{ spec: "./a", names: ["A"], pressed: true }, { spec: "./b", names: ["B"] }]);
    // The task form a line of My Notes is made into a task with.
    const form = `${WS}/tasks/task-dialog.tsx`;
    expect(src.frameCode()).toContain("client/src/features/notes/note-tools.tsx");
    expect(src.frameCode()).not.toContain(form);
    expect(src.screenCode("/workspace/notes").files).toContain(form);
    // The reader is shared code: My Notes beside a page of it is not My HR, where a document was opened.
    expect(src.screenCode("/workspace/my-hr").files).not.toContain("client/src/features/notes/notes-beside.tsx");
  });

  test("a screen no route draws has no code, and a shell picture keeps its own sources", () => {
    expect(src.screenCode("/no/such/screen").files).toEqual([]);
    expect(src.pictureSources({ open: "/", sources: ["client/src/app/layout/ribbon.tsx"] })).toContain("client/src/app/layout/ribbon.tsx");
  });

  test("an import the walk cannot follow counts the whole folder, as the rule before did", () => {
    const target = path.join(src.ROOT, "client/src/features/workspace/tasks/tasks-page.tsx");
    const real = fs.readFileSync;
    const spy = jest.spyOn(fs, "readFileSync").mockImplementation((p, ...rest) => {
      const out = real(p, ...rest);
      return path.resolve(String(p)) === target ? `${out}\nconst late = import(\`./views/\${name}.tsx\`);\n` : out;
    });
    try {
      jest.isolateModules(() => {
        const fresh = require("../../scripts/guide/sources");
        const code = fresh.screenCode("/workspace/tasks");
        expect(code.unsure).toEqual([expect.objectContaining({ file: `${WS}/tasks/tasks-page.tsx` })]);
        expect(code.files).toContain(WS);
        expect(code.files.filter((f) => f.startsWith(`${WS}/`))).toEqual([]);
      });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("a picture that ends on another screen", () => {
  const spec = { id: "x", open: "/workspace/tasks" };

  test("is fine on its own screen, query and all", () => {
    expect(src.endsElsewhere(spec, "/workspace/tasks?task=42")).toBeNull();
  });

  test("is refused when its sources do not count the screen it ends on", () => {
    expect(src.endsElsewhere(spec, "/workspace/calendar")).toMatch(
      /ends on \/workspace\/calendar, whose code it does not count \(client\/src\/features\/workspace\/calendar\//,
    );
    expect(src.endsElsewhere({ ...spec, sources: [WS] }, "/workspace/calendar")).toBeNull();
  });

  test("reads a picture's sources per folder", () => {
    expect(
      src.describeSources([
        "client/src/features/a/x.tsx",
        "client/src/features/a/y.tsx",
        "client/src/features/b",
        "client/src/components/c.tsx",
        "client/src/features/d/z.tsx",
      ]),
    ).toBe("client/src/features/a (2 files), client/src/features/b, client/src/components/c.tsx, client/src/features/d/z.tsx");
  });
});
