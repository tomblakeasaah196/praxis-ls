/**
 * The REAL guide, filed into folders (doc/HELP_CENTER.md §5.5): `doc/manual/`
 * in English and French, cut to three real roles (the seed fixture) as the
 * server cuts it, then filed as the page files it.
 *
 * So the rules hold for chapters nobody has written yet: no article ends where
 * its reader cannot browse to it, no folder is one their top bar does not show,
 * and French files itself exactly as English does.
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { routeAccess } from "@praxis/shared";
import { buildGuide, contentsFor } from "@praxis/shared/guide";
import registry from "@/app/screen-registry.json";
import areasSource from "@/app/layout/areas.ts?raw";
import { AREAS } from "@/app/layout/areas";
import { buildRibbon } from "@/app/layout/ribbon-model";
import seed from "@/app/layout/seed-access.fixture.json";
import type { NavAccess } from "@/lib/nav-access";
import {
  articleCount,
  buildArticleFolders,
  insideModule,
  nestParts,
  placeOf,
  type ArticleFamily,
  type Chapter,
} from "./article-folders";
import { articleSteps } from "./article-steps";

const ROLES = ["CEO", "OPERATIONS", "FINANCE"] as const;
type Role = (typeof ROLES)[number];
type Lang = "en" | "fr";
const LANGS: Lang[] = ["en", "fr"];
const accessOf = (role: Role): NavAccess => ({ ...(seed[role] as unknown as NavAccess), version: role });

const MANUAL = resolve(process.cwd(), "../doc/manual");
const read = (file: string) => readFileSync(resolve(MANUAL, file), "utf8");
const files = readdirSync(MANUAL)
  .filter((f) => /^[a-z0-9-]+\.md$/.test(f))
  .map((f) => ({ slug: f.replace(/\.md$/, ""), source: read(f), fr: read(f.replace(/\.md$/, ".fr.md")) }));
const areaOrder = AREAS.map((a) => a.key);
const guides = { en: buildGuide(files, { areaOrder }), fr: buildGuide(files, { areaOrder, lang: "fr" }) };
const model = routeAccess.buildRouteModel({ registry, areas: areasSource });

function chaptersOf(role: Role, lang: Lang = "en"): Chapter[] {
  const access = accessOf(role);
  return contentsFor(guides[lang], {
    canOpen: (route: string) => routeAccess.canOpenRoute(access, route, model),
    canDo: (module: string, action: string) => routeAccess.canDo(access, module, action),
    canSeeVideo: () => true,
  }).chapters;
}
const foldersOf = (role: Role, lang: Lang = "en") =>
  buildArticleFolders(chaptersOf(role, lang), buildRibbon(accessOf(role)), lang);
function moduleIn(folders: ArticleFamily[], key: string) {
  const m = folders.flatMap((f) => f.modules).find((x) => x.key === key);
  if (!m) throw new Error(`no folder ${key}`);
  return m;
}

describe("the real guide in folders", () => {
  it("opens on Getting Started, then the families in the top bar's order, then Topics", () => {
    const folders = foldersOf("CEO");
    const families = buildRibbon(accessOf("CEO")).map((f) => f.key);
    const middle = folders.slice(1, -1).map((f) => f.key);
    expect(folders[0]).toMatchObject({ key: "start", label: "Getting Started", flat: true });
    expect(folders[folders.length - 1]).toMatchObject({ key: "topics", label: "Topics", flat: true });
    expect(middle).toEqual(families.filter((k) => middle.includes(k)));
    expect(middle).toEqual(expect.arrayContaining(["monitor", "configure", "empower", "engage"]));
  });

  it("lists a topic in Topics and in each module it covers", () => {
    const where = foldersOf("CEO").flatMap((f) =>
      f.modules.filter((m) => m.groups.some((g) => g.chapter.slug === "finance-law-rates")).map((m) => `${f.key}/${m.key}`),
    );
    expect([...where].sort()).toEqual(["configure/master", "empower/hr", "topics/topics"]);
  });

  it("counts an article once, however many folders list it", () => {
    const modules = foldersOf("CEO").flatMap((f) => f.modules);
    const pages = chaptersOf("CEO").reduce((n, c) => n + (c.whole ? 1 : c.sections.length), 0);
    expect(articleCount(modules)).toBe(pages);
  });

  it("orders a module's articles as its tabs are, and names them without the module's name in front", () => {
    // The one named after the module alone is its Overview, and comes first.
    expect(insideModule(moduleIn(foldersOf("CEO"), "hr"))).toEqual([
      "Overview",
      "Your People",
      "Pay and Performance",
      "Hiring and Training",
      "Time and Conduct",
      "Updating Rates for a New Finance Law",
    ]);
  });

  it("files a part about another module's screen there too: Costing Requests, for Operations, who cannot open Sales", () => {
    const folders = foldersOf("OPERATIONS");
    expect(folders.flatMap((f) => f.modules.map((m) => m.key))).not.toContain("sales");
    expect(insideModule(moduleIn(folders, "costing"))).toEqual(["Costing Requests"]);
    expect(placeOf(folders, "sales-leads", "sales-costing-requests")?.module.key).toBe("costing");
    // Someone who can open Sales reads it from the Sales article it belongs to.
    expect(placeOf(foldersOf("CEO"), "sales-leads", "sales-costing-requests")?.module.key).toBe("sales");
  });

  for (const role of ROLES) {
    it(`leaves ${role} no article out of reach, and no folder their top bar does not show`, () => {
      const shown = new Set(buildRibbon(accessOf(role)).flatMap((f) => f.areas.map((a) => a.area.key)));
      for (const lang of LANGS) {
        const folders = foldersOf(role, lang);
        for (const f of folders) {
          for (const m of f.modules) {
            expect([m.key, f.flat || shown.has(m.key)]).toEqual([m.key, true]);
            expect([m.key, m.groups.length > 0]).toEqual([m.key, true]);
          }
        }
        const listed = new Set(folders.flatMap((f) => f.modules.flatMap((m) => m.groups.flatMap((g) => g.parts.map((p) => p.id)))));
        // Every part about a screen this person can open is in a folder of theirs.
        for (const c of chaptersOf(role, lang)) {
          for (const s of c.sections) if (s.screen) expect([s.id, listed.has(s.id)]).toEqual([s.id, true]);
        }
      }
    });
  }

  it("files the French guide exactly as the English one", () => {
    const shape = (lang: Lang) =>
      foldersOf("CEO", lang).map((f) => [f.key, f.modules.map((m) => [m.key, m.groups.map((g) => [g.chapter.slug, g.parts.map((p) => p.id)])])]);
    expect(shape("fr")).toEqual(shape("en"));
    const folders = foldersOf("CEO", "fr");
    expect(folders[0].label).toBe("Premiers pas");
    expect(folders[folders.length - 1].label).toBe("Sujets transversaux");
  });
});

describe("how the real articles open", () => {
  it("opens the short ones whole and the long ones a part at a time, the same in French", () => {
    const whole = (lang: Lang) =>
      chaptersOf("CEO", lang)
        .filter((c) => c.whole)
        .map((c) => c.slug)
        .sort();
    expect(whole("en")).toEqual(expect.arrayContaining(["finance-law-rates", "hr", "master-data"]));
    for (const slug of ["my-workspace", "control", "getting-started"]) expect(whole("en")).not.toContain(slug);
    expect(whole("fr")).toEqual(whole("en"));
  });

  it("reads My Workspace as its screens, a screen's tabs under it", () => {
    const { sections } = chaptersOf("CEO").find((c) => c.slug === "my-workspace")!;
    const rows = nestParts(sections);
    expect(rows.length).toBeLessThan(sections.length);
    expect(rows.reduce((n, r) => n + 1 + r.under.length, 0)).toBe(sections.length);
    expect(rows.find((r) => r.part.id === "ws-my-hr")!.under.map((p) => p.id)).toContain("ws-my-hr-leave");
    // Two parts are called My Requests: one is a tab of My HR, the other a screen of its own.
    expect(rows.filter((r) => r.part.title === "My Requests")).toHaveLength(1);
  });

  it("names a screen's own part above the part about one of its tabs, in the trail", () => {
    const workspace = chaptersOf("CEO").find((c) => c.slug === "my-workspace")!;
    const leave = workspace.sections.find((s) => s.id === "ws-my-hr-leave")!;
    const steps = articleSteps(placeOf(foldersOf("CEO"), "my-workspace", leave.id), workspace, leave);
    expect(steps.map((s) => s.label)).toEqual(["Articles", "Monitor", "My Workspace", "My HR", "Leave"]);
    expect(steps[steps.length - 1].to).toBeUndefined();
  });
});
