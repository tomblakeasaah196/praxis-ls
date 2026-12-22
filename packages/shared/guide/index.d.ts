/**
 * Types for index.js, the guide engine (doc/HELP_CENTER.md §4): what the client's
 * tests use to read the real guide as the server cuts it. The app itself never
 * runs the engine, it receives what the API sends.
 */
import type { HelpContents } from "..";

/** A parsed guide, opaque to the client. */
export type Guide = { lang: "en" | "fr"; problems: { chapter: string; line: number; msg: string }[] };
export type GuideReader = {
  canOpen?: (route: string) => boolean;
  canDo?: (module: string, action: string) => boolean;
  canSeeVideo?: (slug: string) => boolean;
};
export function buildGuide(
  files: { slug: string; source: string; fr?: string }[],
  opts?: { areaOrder?: string[]; lang?: "en" | "fr" },
): Guide;
export function contentsFor(guide: Guide, reader: GuideReader): Pick<HelpContents, "chapters">;
