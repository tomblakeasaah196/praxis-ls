/**
 * What the Help Videos screen shows for a video's state and files, apart from
 * the screen so it can be tested on its own (doc/HELP_CENTER.md §7.4).
 */
import type { HelpVideoFileKind, HelpVideoState } from "@/lib/api";
import type { Tone } from "@/components/ui";

export const STATE_LABEL: Record<HelpVideoState, { label: string; tone: Tone }> = {
  none: { label: "No File", tone: "mute" },
  draft: { label: "Draft", tone: "info" },
  published: { label: "Published", tone: "ok" },
  stale: { label: "Needs New File", tone: "warn" },
  orphan: { label: "Not In This Release", tone: "bad" },
};

export const KIND_LABEL: Record<HelpVideoFileKind, string> = {
  video: "Video",
  captions_en: "English Captions",
  captions_fr: "French Captions",
  poster: "Poster",
};
export const KINDS: HelpVideoFileKind[] = ["video", "captions_en", "captions_fr", "poster"];
export const MB = 1024 * 1024;
export const LIMIT: Record<HelpVideoFileKind, number> = { video: 100 * MB, captions_en: 2 * MB, captions_fr: 2 * MB, poster: 5 * MB };

export function clock(seconds: number | null | undefined): string {
  if (seconds == null || !isFinite(seconds)) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Which of a video's four files this is. The manifest's own name decides
 * first; failing that, the extension (a `.en.vtt` is the English captions).
 */
export function kindOf(file: File, names: Record<HelpVideoFileKind, string> | null): HelpVideoFileKind | null {
  const name = file.name.toLowerCase();
  if (names) {
    for (const k of KINDS) if (names[k] && names[k].toLowerCase() === name) return k;
  }
  if (name.endsWith(".mp4")) return "video";
  if (name.endsWith(".en.vtt")) return "captions_en";
  if (name.endsWith(".fr.vtt")) return "captions_fr";
  if (/\.(jpe?g|png|webp)$/.test(name)) return "poster";
  return null;
}

