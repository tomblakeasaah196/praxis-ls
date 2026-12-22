/**
 * Where a reader is on a page of the guide, for the desktop's On This Page rail
 * (chapter-rails.tsx, doc/HELP_CENTER.md decision 29).
 */
import * as React from "react";
import type { HelpBlock, HelpSection } from "./help-api";

export type Place = { id: string; title: string; task: boolean };

const tasksOf = (blocks: HelpBlock[]): Place[] =>
  blocks.flatMap((b) => (b.kind === "task" ? [{ id: b.id, title: b.title, task: true }] : []));

/**
 * The places on a page, in reading order: the sections and tasks of an article
 * that opens whole, or the tasks of the one part a page is about (its title is
 * the page's, so it is not listed under itself).
 */
export function placesOf(sections: HelpSection[], onePart: boolean): Place[] {
  return sections.flatMap((s) => [
    ...(onePart ? [] : [{ id: s.id, title: s.title, task: false }]),
    ...tasksOf(s.blocks),
  ]);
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
