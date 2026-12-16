/**
 * The help videos in folders (doc/HELP_CENTER.md §7.5): Getting Started, then
 * each family of the reader's own top bar, then its modules, then the videos.
 *
 * The server says which modules each video sits in (`modules`, areas.ts keys,
 * worked out from the chapters that link to it, and only the modules this reader
 * can open); this file files those modules under the families the reader's
 * ribbon puts them in, so the folders read exactly as the top bar does and a
 * module the reader cannot open is never a folder (rule seven). A folder with
 * no video for this reader is not drawn (decision 34).
 *
 * The search (decisions 35, 36) looks through every folder, open or not, with
 * the access editor's forgiving match: family and module names, each video's
 * titles and its chapters' names, in English and French.
 */
import type { RibbonFamily } from "@/app/layout/ribbon-model";
import { fuzzyMatches } from "@/lib/fuzzy-match";
import { START, START_LABEL } from "@praxis/shared/guide/folders";
import type { Lang, LibraryVideo } from "./video-api";

export type VideoModuleFolder = { key: string; label: string; videos: LibraryVideo[] };
export type VideoFamilyFolder = {
  key: string;
  label: string;
  /** Getting Started holds its videos directly: one module of the same key. */
  flat: boolean;
  modules: VideoModuleFolder[];
};

/** Where a folder opens: the library page, at a family, or at one of its modules. */
export function folderLink(family?: string, module?: string): string {
  if (!family) return "/help/videos";
  const q = new URLSearchParams({ family });
  if (module && module !== family) q.set("module", module);
  return `/help/videos?${q.toString()}`;
}

/**
 * The reader's folders. `label` turns an English name (a family's, an area's)
 * into the reader's language, as the ribbon does.
 */
export function buildFolders(
  videos: LibraryVideo[],
  families: RibbonFamily[],
  lang: Lang,
  label: (english: string) => string = (s) => s,
): VideoFamilyFolder[] {
  // An answer that is not a list (a stub, an error body) is no videos, never a crash.
  const list = Array.isArray(videos) ? videos : [];
  const inModule = (key: string) =>
    list.filter((v) => (Array.isArray(v.modules) ? v.modules : []).includes(key));
  const out: VideoFamilyFolder[] = [];
  const start = inModule(START);
  if (start.length) {
    out.push({
      key: START,
      label: START_LABEL[lang],
      flat: true,
      modules: [{ key: START, label: START_LABEL[lang], videos: start }],
    });
  }
  for (const f of families) {
    const modules = f.areas
      .map((a) => ({ key: a.area.key, label: label(a.area.label), videos: inModule(a.area.key) }))
      .filter((m) => m.videos.length > 0);
    if (modules.length) out.push({ key: f.key, label: label(f.label), flat: false, modules });
  }
  return out;
}

/** The number of distinct videos in a family. */
export function videoCount(family: VideoFamilyFolder): number {
  return new Set(family.modules.flatMap((m) => m.videos.map((v) => v.slug))).size;
}

export type FolderPlace = { family: VideoFamilyFolder; module: VideoModuleFolder };

/** "Monitor · Control Tower", or "Getting Started" for the flat folder. */
export function placeLine(p: FolderPlace): string {
  return p.family.flat ? p.family.label : `${p.family.label} · ${p.module.label}`;
}

/** Every folder a video sits in, in the folders' order. */
export function placesOf(folders: VideoFamilyFolder[], slug: string): FolderPlace[] {
  const out: FolderPlace[] = [];
  for (const family of folders) {
    for (const module of family.modules) {
      if (module.videos.some((v) => v.slug === slug)) out.push({ family, module });
    }
  }
  return out;
}

export type FolderSearch = { modules: FolderPlace[]; videos: { video: LibraryVideo; places: FolderPlace[] }[] };

/**
 * What a search finds, modules first, then videos (decision 37): a module by its
 * own name or its family's; a video by its titles, its series, its chapters'
 * names, or the names of the folders it sits in.
 */
export function searchFolders(folders: VideoFamilyFolder[], query: string): FolderSearch {
  const modules: FolderPlace[] = [];
  const seen = new Map<string, { video: LibraryVideo; places: FolderPlace[] }>();
  for (const family of folders) {
    for (const module of family.modules) {
      const place = { family, module };
      const names = family.flat ? [family.label] : [family.label, module.label];
      if (fuzzyMatches(query, names)) modules.push(place);
      for (const v of module.videos) {
        if (seen.has(v.slug)) continue;
        const places = placesOf(folders, v.slug);
        const texts = [
          v.title.en,
          v.title.fr,
          v.series,
          ...v.chapters.flatMap((c) => [c.title.en, c.title.fr]),
          ...places.flatMap((p) => [p.family.label, p.module.label]),
        ];
        if (fuzzyMatches(query, texts)) seen.set(v.slug, { video: v, places });
      }
    }
  }
  return { modules, videos: [...seen.values()] };
}
