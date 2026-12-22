/**
 * The two rails beside an article on a computer (doc/HELP_CENTER.md §3,
 * decisions 29 and 40).
 *
 *   left   (lg and up)  the articles of the module it is in, the one being read
 *                       open on its parts: the folder it came from, still in reach
 *   right  (xl and up)  On This Page, the tasks of the part being read with the
 *                       one in view marked, then the video moments its text
 *                       points to
 *
 * Both stay in view while the text scrolls under them. Below those widths the
 * left one is the trail above the title, and On This Page a box over the text.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import {
  chapterHref,
  helpHref,
  momentHref,
  type HelpBlock,
  type HelpInline,
  type HelpMoment,
  type HelpSection,
} from "./help-api";
import { nestParts, soleArticle, type ArticlePlace, type Chapter, type Part } from "./article-folders";
import { folderHref } from "./folder-place";
import { formatMoment } from "./help-format";
import { MomentList } from "./help-results";
import { usePlaceInView, type Place } from "./use-place-in-view";

/** Tall enough to stay in view under the shell's chrome, and scroll on its own when longer. */
const RAIL =
  "sticky top-0 max-h-[calc(100dvh-10rem)] overflow-y-auto overscroll-contain pb-4";
const HEADING = "mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground";

function RailLink({ to, here, children }: { to: string; here: boolean; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      aria-current={here ? "page" : undefined}
      className={cn(
        "block rounded-md px-2 py-1.5 transition-colors hover:bg-accent",
        here ? "bg-accent font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

/** An article's parts, a screen's tabs shown only while one of them, or the screen, is read. */
function RailParts({ parts, current }: { parts: Part[]; current: string | null }) {
  return (
    <ul className="space-y-0.5">
      {nestParts(parts).map(({ part, under }) => {
        const inside = part.id === current || under.some((p) => p.id === current);
        return (
          <li key={part.id}>
            <RailLink to={helpHref(part.id)} here={part.id === current}>
              {part.title}
            </RailLink>
            {inside && under.length ? (
              <ul className="my-0.5 ml-2 space-y-0.5 border-l pl-2">
                {under.map((p) => (
                  <li key={p.id}>
                    <RailLink to={helpHref(p.id)} here={p.id === current}>
                      {p.title}
                    </RailLink>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function ArticleRail({
  chapter,
  part,
  place,
}: {
  chapter: Chapter;
  part: Part | null;
  place: ArticlePlace | null;
}) {
  const current = part?.id ?? null;
  const heading = place
    ? { label: place.module.label, to: folderHref("/help", place.family.key, place.module.key) }
    : { label: chapter.title, to: chapterHref(chapter.slug) };
  return (
    <nav aria-labelledby="help-article-rail" className={cn(RAIL, "text-sm")}>
      <h2 id="help-article-rail" className="mb-2 px-2 font-semibold">
        <Link to={heading.to} className="hover:text-primary-ink hover:underline">
          {heading.label}
        </Link>
      </h2>
      {!place || soleArticle(place.module) ? (
        <RailParts parts={chapter.sections} current={current} />
      ) : (
        <ul className="space-y-0.5">
          {place.module.groups.map((g) => {
            const open = g.chapter.slug === chapter.slug;
            if (g.elsewhere) {
              return (
                <li key={`${g.chapter.slug}+`}>
                  <RailParts parts={g.parts} current={current} />
                </li>
              );
            }
            return (
              <li key={g.chapter.slug}>
                <RailLink to={chapterHref(g.chapter.slug)} here={open && !part}>
                  {g.title}
                </RailLink>
                {open && part ? (
                  <div className="my-0.5 ml-2 border-l pl-2">
                    <RailParts parts={g.parts} current={current} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}

/** The places on the page, each a jump to it; `active` is the one in view, where the page says. */
export function OnThisPage({
  places,
  headingId,
  active = null,
}: {
  places: Place[];
  headingId: string;
  active?: string | null;
}) {
  return (
    <nav aria-labelledby={headingId}>
      <h2 id={headingId} className={HEADING}>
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
                p.task && places.some((x) => !x.task) ? "pl-6" : "pl-3",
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
  );
}

const words = (nodes: HelpInline[]): string => nodes.map((n) => ("v" in n ? n.v : words(n.text))).join("");

/**
 * The video moments a text points to itself (`[Watch: …](video:slug@mm:ss)`), in
 * its order, each once. The guide's writer chose them for this very part; the
 * moments merely spoken on the same screen are often about something else.
 */
function linkedMoments(sections: HelpSection[]): { slug: string; at: number; text: string }[] {
  const out = new Map<string, { slug: string; at: number; text: string }>();
  const read = (nodes: HelpInline[]) => {
    for (const n of nodes) {
      if (n.t === "video") {
        const key = `${n.slug}@${n.at}`;
        if (!out.has(key)) out.set(key, { slug: n.slug, at: n.at, text: words(n.text) });
      }
    }
  };
  const walk = (blocks: HelpBlock[]) => {
    for (const b of blocks) {
      if (b.kind === "para") read(b.inlines);
      else if (b.kind === "note") b.paras.forEach(read);
      else if (b.kind === "table") b.rows.forEach((r) => r.cells.forEach(read));
      else if (b.kind === "task") walk(b.blocks);
      else if (b.kind === "list" || b.kind === "steps") {
        for (const it of b.items) {
          read(it.inlines);
          walk(it.blocks);
        }
      }
    }
  };
  for (const s of sections) walk(s.blocks);
  return [...out.values()];
}

export function PageRail({
  places,
  sections,
  moments,
}: {
  places: Place[];
  sections: HelpSection[];
  /** The moments spoken on a whole article's screens; a part lists the ones its text points to. */
  moments: HelpMoment[];
}) {
  const active = usePlaceInView(places.map((p) => p.id));
  const linked = moments.length ? [] : linkedMoments(sections);
  return (
    <div className={cn(RAIL, "space-y-6")}>
      {places.length ? <OnThisPage places={places} headingId="help-on-this-page" active={active} /> : null}
      {moments.length ? <MomentList moments={moments} headingId="help-article-moments" /> : null}
      {linked.length ? (
        <section aria-labelledby="help-article-moments">
          <h2 id="help-article-moments" className={HEADING}>
            {tr("Video Moments")}
          </h2>
          <ul className="divide-y rounded-lg border bg-card text-sm">
            {linked.map((m) => (
              <li key={`${m.slug}@${m.at}`}>
                <Link
                  to={momentHref(m.slug, m.at)}
                  className="flex items-baseline justify-between gap-3 px-3 py-2 transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <span>{m.text}</span>
                  <span className="micro shrink-0 tabular-nums">{formatMoment(m.at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
