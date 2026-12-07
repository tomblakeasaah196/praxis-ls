/**
 * Where a reader is in a chapter, for the desktop's On This Page rail
 * (chapter-rails.tsx, doc/HELP_CENTER.md decision 29).
 */
import * as React from "react";
import type { HelpChapter } from "./help-api";

/** The sections and tasks of a chapter, in reading order, as the right rail lists them. */
export function placesOf(
  chapter: HelpChapter,
): { id: string; title: string; task: boolean }[] {
  const out: { id: string; title: string; task: boolean }[] = [];
  for (const s of chapter.sections) {
    out.push({ id: s.id, title: s.title, task: false });
    for (const b of s.blocks)
      if (b.kind === "task") out.push({ id: b.id, title: b.title, task: true });
  }
  return out;
}

/**
 * The place being read: the last section or task whose heading has passed the
 * top fifth of the screen. Null where the browser cannot say (no
 * IntersectionObserver), and then nothing is marked rather than the wrong one.
 */
export function usePlaceInView(ids: string[]): string | null {
  const [active, setActive] = React.useState<string | null>(null);
  const key = ids.join("|");
  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const els = key
      .split("|")
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!els.length) return undefined;
    const above = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          // Above the line: scrolled past it, or on it.
          if (
            e.isIntersecting ||
            e.boundingClientRect.top < (e.rootBounds?.top ?? 0)
          )
            above.add(e.target.id);
          else above.delete(e.target.id);
        }
        const last = els.filter((el) => above.has(el.id)).pop();
        setActive(last ? last.id : els[0].id);
      },
      { rootMargin: "0px 0px -80% 0px" },
    );
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, [key]);
  return active;
}
