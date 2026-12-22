/**
 * The articles in folders (doc/HELP_CENTER.md §5.5, JBS Praxis 22/12/2026):
 * Getting Started, then each family of the reader's own top bar, then its
 * modules, then the articles; and Topics, the articles that cover several
 * modules. The same folders the videos sit in (video-folders.ts).
 *
 * NOTHING IS TYPED BY HAND but where a chapter belongs, in its own file:
 *
 *   area: hr            it explains one module, and sits in it
 *   areas: hr, master   a topic: in Topics, AND in each module it covers, as a
 *                       video that explains several modules is in each of them
 *   neither             Getting Started
 *
 * and a PART about another module's screen is listed in that module too: the
 * Sales chapter explains Costing Requests, which is a tab of Costing, so
 * someone in Operations who cannot open Sales still finds it under Costing.
 *
 * The families are the reader's own ribbon, so the folders read exactly as the
 * top bar does, a module they cannot open is never a folder (rule seven), and a
 * folder with nothing in it for them is not drawn (decision 34). An article
 * that ends in no folder is still found by the search.
 */
import { areaForPath, areaRoute, sectionRoute, type Area } from "@/app/layout/areas";
import type { RibbonFamily } from "@/app/layout/ribbon-model";
import { START, START_LABEL, TOPICS, TOPICS_LABEL } from "@praxis/shared/guide/folders";
import type { Folder } from "./folder-place";
import type { HelpContents } from "./help-api";

export type Chapter = HelpContents["chapters"][number];
/** One `##` section of a chapter: a page of its own, unless its chapter opens whole. */
export type Part = Chapter["sections"][number];

/** A chapter as one folder lists it. */
export type ArticleGroup = {
  chapter: Chapter;
  /** Its name in this folder: "Your People" inside People & HR, not "People & HR · Your People". */
  title: string;
  /** What is listed here: the reader's parts, or only this module's when the chapter is another module's. */
  parts: Part[];
  /** Parts of another module's chapter, listed here because their screen is this module's. */
  elsewhere: boolean;
};
export type ArticleModule = { key: string; label: string; groups: ArticleGroup[] };
export type ArticleFamily = Folder<ArticleModule>;

const pathOf = (screen: string | null) => (screen ?? "").split(/[?#]/)[0];
/** `areas` is absent from an answer older than this build (a tab open across a release). */
const areasOf = (c: Chapter): string[] => c.areas ?? [];

/**
 * A chapter's name inside its own module: "Treasury, Currencies and Tax", not
 * "Master Data · Treasury, Currencies and Tax". The one named after the module
 * alone, among others, is its Overview: the page is already headed Master Data.
 */
function nameInside(title: string, alone: boolean, overview: string): string {
  const cut = title.indexOf(" · ");
  if (cut >= 0) return title.slice(cut + 3);
  return alone ? title : overview;
}

/**
 * A chapter's place among its module's tabs, the first of them it explains, so
 * a module's articles read in the order the top bar shows them and not by
 * their titles (which would differ between English and French). The chapter
 * about the module's own page comes before every tab.
 */
function firstTab(area: Area, chapter: Chapter): number {
  const tabs = area.sections.map((s) => sectionRoute(area, s));
  let first = Infinity;
  for (const part of chapter.sections) {
    const path = pathOf(part.screen);
    if (!path) continue;
    if (path === areaRoute(area) && !tabs.includes(path)) return -1;
    const at = tabs.findIndex((t) => path === t || path.startsWith(`${t}/`));
    if (at >= 0 && at < first) first = at;
  }
  return first;
}

const listed = (chapter: Chapter, title: string): ArticleGroup => ({
  chapter,
  title,
  parts: chapter.sections,
  elsewhere: false,
});

/** What a module's folder holds: its own chapters, the topics that cover it, then the parts other chapters have about it. */
function groupsOf(chapters: Chapter[], area: Area, overview: string): ArticleGroup[] {
  const own = chapters
    .filter((c) => c.area === area.key)
    .map((c) => ({ c, at: firstTab(area, c) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map(({ c }, _i, all) => listed(c, nameInside(c.title, all.length === 1, overview)));
  const topics = chapters.filter((c) => areasOf(c).includes(area.key)).map((c) => listed(c, c.title));
  const others = chapters
    .filter((c) => c.area && c.area !== area.key)
    .map((c) => ({
      ...listed(c, c.title),
      parts: c.sections.filter((s) => s.screen && areaForPath(pathOf(s.screen))?.key === area.key),
      elsewhere: true,
    }))
    .filter((g) => g.parts.length > 0);
  return [...own, ...topics, ...others];
}

/**
 * The reader's folders. `label` turns an English name (a family's, an area's,
 * "Overview") into the reader's language, as the ribbon does.
 */
export function buildArticleFolders(
  chapters: Chapter[],
  families: RibbonFamily[],
  lang: "en" | "fr",
  label: (english: string) => string = (s) => s,
): ArticleFamily[] {
  const all = Array.isArray(chapters) ? chapters : [];
  const flat = (key: string, name: string, groups: ArticleGroup[]): ArticleFamily => ({
    key,
    label: name,
    flat: true,
    modules: [{ key, label: name, groups }],
  });
  const out: ArticleFamily[] = [];
  const start = all.filter((c) => !c.area && !areasOf(c).length);
  if (start.length) out.push(flat(START, START_LABEL[lang], start.map((c) => listed(c, c.title))));
  for (const f of families) {
    const modules = f.areas
      .map(({ area }) => ({ key: area.key, label: label(area.label), groups: groupsOf(all, area, label("Overview")) }))
      .filter((m) => m.groups.length > 0);
    if (modules.length) out.push({ key: f.key, label: label(f.label), flat: false, modules });
  }
  const topics = all.filter((c) => areasOf(c).length > 0);
  if (topics.length) out.push(flat(TOPICS, TOPICS_LABEL[lang], topics.map((c) => listed(c, c.title))));
  return out;
}

/** The pages a group leads to: the article itself when it opens whole, else one per part. */
const pagesOf = (g: ArticleGroup) => (g.chapter.whole ? [g.chapter.slug] : g.parts.map((p) => p.id));

/** How many articles some modules hold, each counted once however many of them list it. */
export function articleCount(modules: ArticleModule[]): number {
  return new Set(modules.flatMap((m) => m.groups.flatMap(pagesOf))).size;
}

/** Past this many, a list is read by its groups and not row by row. */
const LONG_LIST = 12;

/**
 * The parts of an article as a list. In a long one, the parts about a screen's
 * tabs (`/workspace/my-hr?tab=leave`) sit under the part about the screen
 * itself, so My Workspace reads as its fifteen screens and not as twenty-nine
 * rows with two "My Requests" among them.
 */
export function nestParts(parts: Part[]): { part: Part; under: Part[] }[] {
  const out: { part: Part; under: Part[] }[] = [];
  for (const part of parts) {
    const [path, query] = (part.screen ?? "").split("?");
    const last = out[out.length - 1];
    if (parts.length > LONG_LIST && query && last?.part.screen === path) last.under.push(part);
    else out.push({ part, under: [] });
  }
  return out;
}

/**
 * A module's one long article, when it has just the one: its parts ARE the
 * module's page, with no single card to press on the way.
 */
export function soleArticle(m: ArticleModule): ArticleGroup | null {
  const own = m.groups.filter((g) => !g.elsewhere);
  return own.length === 1 && !own[0].chapter.whole ? own[0] : null;
}

/** What is in a module's folder, as its page lists it: its one article's parts, or its articles. */
export function insideModule(m: ArticleModule): string[] {
  const sole = soleArticle(m);
  return m.groups.flatMap((g) => {
    if (g === sole) return nestParts(g.parts).map(({ part }) => part.title);
    return g.elsewhere ? g.parts.map((p) => p.title) : [g.title];
  });
}

/** What is in a family's folder: its modules, or what a flat one holds. */
export function insideFamily(f: ArticleFamily): string[] {
  return f.flat ? insideModule(f.modules[0]) : f.modules.map((m) => m.label);
}

export type ArticlePlace = { family: ArticleFamily; module: ArticleModule };

/**
 * The folder an article is read from, for the trail above it: its own module,
 * Topics for a topic, or, for a part of a chapter whose module this reader
 * cannot open, the module that lists it. Null when no folder of theirs does.
 */
export function placeOf(folders: ArticleFamily[], slug: string, partId?: string): ArticlePlace | null {
  let other: ArticlePlace | null = null;
  for (const family of folders) {
    for (const module of family.modules) {
      for (const g of module.groups) {
        if (g.chapter.slug !== slug) continue;
        if (g.elsewhere && partId && !g.parts.some((p) => p.id === partId)) continue;
        const home = !g.elsewhere && (family.key === TOPICS || !areasOf(g.chapter).length);
        if (home) return { family, module };
        other = other ?? { family, module };
      }
    }
  }
  return other;
}

/**
 * The chapter, and the part of it, an address names: `?id=` is a section or a
 * task of one, `?chapter=` a chapter. Null when this reader has neither.
 */
export function findArticle(
  contents: HelpContents,
  slug: string | null,
  id: string | null,
): { chapter: Chapter; part: Part | null } | null {
  if (id) {
    for (const chapter of contents.chapters) {
      const part = chapter.sections.find((s) => s.id === id || s.tasks.some((t) => t.id === id));
      if (part) return { chapter, part };
    }
  }
  const chapter = slug ? contents.chapters.find((c) => c.slug === slug) : undefined;
  return chapter ? { chapter, part: null } : null;
}
