/**
 * A chapter's two rails on a computer (doc/HELP_CENTER.md §3, decision 29).
 *
 *   left   (lg and up)  every chapter the reader has, the one being read open on
 *                       its sections: the manual's own table of contents
 *   right  (xl and up)  On This Page, the sections and tasks of this chapter with
 *                       the one in view marked, then the video moments spoken on
 *                       its screens
 *
 * Both stay in view while the chapter scrolls under them. Below those widths
 * neither is drawn and the chapter reads as it always has on a phone, with its
 * In This Chapter box at the top.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import type { HelpChapter, HelpContents } from "./help-api";
import { placesOf, usePlaceInView } from "./use-place-in-view";
import { MomentList } from "./help-results";

/** Tall enough to stay in view under the shell's chrome, and scroll on its own when longer. */
const RAIL =
  "sticky top-0 max-h-[calc(100dvh-10rem)] overflow-y-auto overscroll-contain pb-4";

export function ChaptersRail({
  contents,
  current,
}: {
  contents: HelpContents;
  current: HelpChapter;
}) {
  return (
    <nav aria-labelledby="help-chapters-rail" className={RAIL}>
      <h2
        id="help-chapters-rail"
        className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {tr("Chapters")}
      </h2>
      <ul className="space-y-0.5 text-sm">
        {contents.chapters.map((c) => {
          const here = c.slug === current.slug;
          return (
            <li key={c.slug}>
              <Link
                to={`/help?chapter=${encodeURIComponent(c.slug)}`}
                aria-current={here ? "page" : undefined}
                className={cn(
                  "block rounded-md px-2 py-1.5 transition-colors hover:bg-accent",
                  here
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {c.title}
              </Link>
              {here ? (
                <ul className="mb-1 ml-2 space-y-0.5 border-l pl-2">
                  {current.sections.map((s) => (
                    <li key={s.id}>
                      <a
                        href={`#${s.id}`}
                        className="block rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        {s.title}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function PageRail({ chapter }: { chapter: HelpChapter }) {
  const places = React.useMemo(() => placesOf(chapter), [chapter]);
  const active = usePlaceInView(places.map((p) => p.id));
  return (
    <div className={cn(RAIL, "space-y-6")}>
      <nav aria-labelledby="help-on-this-page">
        <h2
          id="help-on-this-page"
          className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          {tr("On This Page")}
        </h2>
        <ul className="space-y-0.5 border-l text-sm">
          {places.map((p) => (
            <li key={p.id}>
              <a
                href={`#${p.id}`}
                aria-current={active === p.id ? "location" : undefined}
                className={cn(
                  "-ml-px block border-l py-1 transition-colors hover:text-foreground",
                  p.task ? "pl-6" : "pl-3",
                  active === p.id
                    ? "border-primary font-medium text-primary-ink"
                    : "border-transparent text-muted-foreground",
                )}
              >
                {p.title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {chapter.moments.length ? (
        <MomentList
          moments={chapter.moments}
          headingId="help-chapter-moments"
        />
      ) : null}
    </div>
  );
}
