/** Types for manifest.js: a help video's manifest, schema 1 (doc/HELP_CENTER.md §7.2). */
export type Bilingual = { fr: string; en: string };
export type ManifestChapter = { n: number; title: Bilingual; start: number; end: number };
export type ManifestCue = { start: number; end: number; chapter: number; route: string | null; fr: string; en: string };
export type VideoManifest = {
  schema: 1;
  slug: string;
  title: Bilingual;
  series?: string;
  part?: number;
  parts?: number;
  voice: string;
  duration: number;
  file: string;
  captions: { en: string; fr: string };
  poster: string;
  audience?: "all";
  routes: string[];
  chapters: ManifestChapter[];
  cues: ManifestCue[];
};
export const SCHEMA: 1;
export const SLUG_RE: RegExp;
export const FILE_RE: RegExp;
export const LENGTH_TOLERANCE: number;
export function checkManifest(m: unknown, opts?: { routeExists?: (route: string) => boolean }): string[];
export function parseManifest(text: string, opts?: { routeExists?: (route: string) => boolean }): { manifest: VideoManifest | null; problems: string[] };
export function visibleTo(m: VideoManifest, canOpen: (route: string) => boolean): boolean;
/** The chapter a moment falls in, or null. */
export function chapterAt<C extends { start: number; end: number }>(m: { chapters?: C[] }, seconds: number): C | null;
export function holdsMoment(m: VideoManifest, seconds: number): boolean;
export function lengthMatches(m: VideoManifest, seconds: number): boolean;
/** "02:14" or "1:02:14" to seconds; null when it is not a moment. */
export function parseMoment(text: string | null | undefined): number | null;
/** Seconds to "02:14" (or "1:02:14" past an hour). */
export function formatMoment(seconds: number): string;
