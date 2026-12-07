/**
 * The reader's side of the help video library (doc/HELP_CENTER.md §7.4): what
 * the API sends, and the small arithmetic the player does on it.
 *
 * The server has already cut both answers to the reader: a video they may not
 * see is a 404, and a line's screen is null when they cannot open it, so the
 * player never offers a link the shell would refuse.
 */
import { tenant } from "@/lib/api-client";
import { formatMoment, parseMoment } from "@praxis/shared/guide/manifest";

export type Lang = "en" | "fr";
export type Bilingual = { fr: string; en: string };
export type VideoChapter = { n: number; title: Bilingual; start: number; end?: number };
export type VideoCue = { start: number; end: number; chapter: number; route: string | null; fr: string; en: string };

/** One card in the library. `poster` carries its own ticket. */
export type LibraryVideo = {
  slug: string;
  title: Bilingual;
  series: string | null;
  part: number | null;
  parts: number | null;
  duration: number;
  chapters: VideoChapter[];
  poster: string;
};

/** One video for the player. Every address carries a ticket of a few hours. */
export type PlayerVideo = {
  slug: string;
  title: Bilingual;
  series: string | null;
  part: number | null;
  parts: number | null;
  voice: string;
  duration: number;
  chapters: Required<VideoChapter>[];
  cues: VideoCue[];
  media: { video: string; captions: Bilingual; poster: string; expires_in: number };
};

export const fetchLibrary = () => tenant<LibraryVideo[]>("/help/videos");
export const fetchVideo = (slug: string) => tenant<PlayerVideo>(`/help/videos/${encodeURIComponent(slug)}`);

/** `?t=` as seconds: "134", "02:14" and "1:02:14" all work; anything else is the start. */
export function momentFromQuery(t: string | null, duration: number): number {
  if (!t) return 0;
  const n = /^\d+(\.\d+)?$/.test(t.trim()) ? Number(t) : parseMoment(t);
  if (n == null || !isFinite(n) || n < 0) return 0;
  return Math.min(n, Math.max(0, duration - 0.5));
}

/** The line being spoken at a moment, or the last one before it (a pause between lines keeps it lit). */
export function cueIndexAt(cues: VideoCue[], seconds: number): number {
  let at = -1;
  for (let i = 0; i < cues.length; i += 1) {
    if (cues[i].start <= seconds) at = i;
    else break;
  }
  return at;
}

/** The address of this video at this moment, as the reader would share it. */
export function momentLink(origin: string, slug: string, seconds: number): string {
  return `${origin}/help/videos/${encodeURIComponent(slug)}?t=${Math.floor(Math.max(0, seconds))}`;
}

/** "Introduction, Part 1 of 2" in English; the French reads the same shape. */
export function seriesLine(v: { series: string | null; part: number | null; parts: number | null }, lang: Lang): string {
  if (!v.series) return "";
  if (!v.part) return v.series;
  return lang === "fr" ? `${v.series}, partie ${v.part} sur ${v.parts}` : `${v.series}, Part ${v.part} of ${v.parts}`;
}

export { formatMoment };
