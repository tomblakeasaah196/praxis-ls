/**
 * The reader's side of the help video library (doc/HELP_CENTER.md §7.4): what
 * the API sends, and the small arithmetic the player does on it.
 *
 * The server has already cut both answers to the reader: a video they may not
 * see is a 404, and a line's screen is null when they cannot open it, so the
 * player never offers a link the shell would refuse.
 */
import { tenant } from "@/lib/api-client";
import { trIn } from "@/lib/i18n";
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
  /**
   * The modules it sits in (areas.ts keys, or "start" for Getting Started), from
   * the chapters that link to it, cut to the modules this reader can open
   * (doc/HELP_CENTER.md §7.5).
   */
  modules: string[];
  poster: string;
  /** This reader's own mark: they opened it, or played it to the end. Null when never opened. */
  seen?: "opened" | "finished" | null;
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

/** The server sends a list; anything else (an older build, a stub) reads as no videos. */
export const fetchLibrary = () =>
  tenant<LibraryVideo[]>("/help/videos").then((v) => (Array.isArray(v) ? v : []));
export const fetchVideo = (slug: string) => tenant<PlayerVideo>(`/help/videos/${encodeURIComponent(slug)}`);

/* ── who watched (help-video-views.service.js) ── */

/** What the player has counted for one opening so far. */
export type ViewProgress = { watched: number; furthest: number; ended?: boolean };

export const openView = (slug: string) =>
  tenant<{ view_id: string }>(`/help/videos/${encodeURIComponent(slug)}/views`, { method: "POST" });

/** `keepalive` lets the last update leave while the page closes. */
export const sendProgress = (slug: string, viewId: string, p: ViewProgress, keepalive = false) =>
  tenant(`/help/videos/${encodeURIComponent(slug)}/views/${encodeURIComponent(viewId)}`, {
    method: "PATCH",
    body: p,
    keepalive,
  });

export type VideoViewer = {
  user_id: string;
  name: string;
  avatar_ref: string | null;
  opens: number;
  watched_seconds: number;
  furthest_seconds: number;
  finished: boolean;
  first_opened_at: string;
  last_seen_at: string;
};
export type VideoViewers = {
  slug: string;
  title: Bilingual;
  duration: number;
  viewers: VideoViewer[];
  not_watched: { user_id: string; name: string; avatar_ref: string | null }[];
};

export const fetchViewers = (slug: string) =>
  tenant<VideoViewers>(`/help/videos/${encodeURIComponent(slug)}/viewers`);

/**
 * Counts the seconds a video actually PLAYS, for its view record. Fed every
 * `timeupdate`: a step forward of at most `MAX_STEP` seconds while the video
 * plays in a visible tab is watching; anything else (a seek, a pause, a tab in
 * the background, the first event after one) only moves the clock it measures
 * from. `furthest` grows only by watching, so skipping to the end is not
 * reaching it.
 */
export class WatchCounter {
  static MAX_STEP = 2;
  watched = 0;
  furthest = 0;
  private last: number | null = null;

  tick(position: number, playing: boolean): void {
    const prev = this.last;
    this.last = position;
    if (!playing || prev == null) return;
    const step = position - prev;
    if (step <= 0 || step > WatchCounter.MAX_STEP) return;
    this.watched += step;
    if (position > this.furthest) this.furthest = position;
  }

  /** A seek or a pause: the next tick starts a new run. */
  reset(): void {
    this.last = null;
  }

  snapshot(): ViewProgress {
    return { watched: Math.round(this.watched), furthest: Math.round(this.furthest) };
  }
}

/** "1 h 05 min", "4 min 07 s", "35 s": time watched, as a person reads it. */
export function watchedFmt(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m) return `${m} min ${String(r).padStart(2, "0")} s`;
  return `${r} s`;
}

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

/** "Monitor, Part 1 of 2", or « Pilotage, partie 1 sur 2 »: a series is named like its place in the menu. */
export function seriesLine(v: { series: string | null; part: number | null; parts: number | null }, lang: Lang): string {
  if (!v.series) return "";
  const series = trIn(lang, v.series);
  if (!v.part) return series;
  return lang === "fr" ? `${series}, partie ${v.part} sur ${v.parts}` : `${series}, Part ${v.part} of ${v.parts}`;
}

/**
 * Captions start OFF (support ticket, 8 Dec 2026). The video already prints
 * its English line in the bar along its bottom edge, so a browser caption on
 * top of it said everything twice. A reader who turns captions on, in either
 * language, keeps that choice on this device for the next video, and one who
 * turns them off again keeps that too.
 */
export type CaptionChoice = Lang | "off";
export const CAPTIONS_KEY = "praxis.help.captions";

export function savedCaptions(): CaptionChoice {
  try {
    const v = window.localStorage.getItem(CAPTIONS_KEY);
    return v === "en" || v === "fr" ? v : "off";
  } catch {
    /* @silent:storage: no storage (a private window), so captions start off, which is the default anyway */
    return "off";
  }
}

export function saveCaptions(choice: CaptionChoice): void {
  try {
    if (choice === "off") window.localStorage.removeItem(CAPTIONS_KEY);
    else window.localStorage.setItem(CAPTIONS_KEY, choice);
  } catch {
    /* @silent:storage: no storage, so the choice lasts for this video only */
  }
}

/** The slice of a TextTrack the player reads and writes; jsdom has no TextTrack. */
export type CaptionTrack = { kind: string; language: string; mode: string };

/** Show the chosen language's captions and hide the others. */
export function applyCaptions(tracks: ArrayLike<CaptionTrack>, choice: CaptionChoice): void {
  for (const t of Array.from(tracks)) {
    if (t.kind !== "subtitles" && t.kind !== "captions") continue;
    const want = choice !== "off" && t.language === choice ? "showing" : "disabled";
    if (t.mode !== want) t.mode = want;
  }
}

/** What the reader picked in the player's own captions menu. */
export function shownCaptions(tracks: ArrayLike<CaptionTrack>): CaptionChoice {
  const on = Array.from(tracks).find((t) => (t.kind === "subtitles" || t.kind === "captions") && t.mode === "showing");
  return on && (on.language === "en" || on.language === "fr") ? on.language : "off";
}

export { formatMoment };
