/**
 * Search results, shared by the Help Center page and the Help panel: a section
 * or task, the step that answers, and its line, each opening the guide at that
 * step; then, as a group of their own, at most three video moments, each opening
 * the player at its second (JBS Praxis, 07/12/2026: two groups). Only what the
 * reader may receive ever arrives (§5.3, §7.4).
 */
import { Link } from "react-router-dom";
import { LoadingRow } from "@/components/ui/states";
import { tr, tv } from "@/lib/i18n";
import { helpHref, momentHref, type HelpMoment, type HelpSearchResult } from "./help-api";

export function HelpResults({
  results,
  moments = [],
  loading,
  error,
  onPick,
}: {
  results: HelpSearchResult[] | null;
  moments?: HelpMoment[];
  loading: boolean;
  error: string | null;
  onPick?: () => void;
}) {
  if (error) return <p className="text-sm text-bad">{tr("Help could not be searched. Try again in a moment.")}</p>;
  if (!results) return loading ? <LoadingRow label={tr("Searching…")} /> : null;
  if (!results.length && !moments.length)
    return <p className="py-2 text-sm text-muted-foreground">{tr("Nothing in Help matches these words.")}</p>;
  return (
    <div className="space-y-4" aria-busy={loading || undefined}>
      {results.length ? (
        <ul className="divide-y rounded-lg border bg-card">
          {results.map((r) => (
            <li key={r.id}>
              <Link
                to={helpHref(r.id, r.step)}
                onClick={() => onPick?.()}
                className="block px-3 py-2.5 transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span className="block text-sm font-medium">{r.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {r.kind === "task" ? `${r.chapterTitle} · ${r.section.title}` : r.chapterTitle}
                  {r.step ? ` · ${tv("Step {{n}}", { n: r.step })}` : ""}
                </span>
                {r.text ? <span className="mt-0.5 line-clamp-2 block text-xs text-foreground">{r.text}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {moments.length ? <MomentList moments={moments} onPick={onPick} headingId="help-results-moments" /> : null}
    </div>
  );
}

/**
 * Video moments: "Video title · 02:14", then the line. The panel's For This
 * Screen lists the route's moments with the same rows.
 */
export function MomentList({
  moments,
  onPick,
  headingId,
}: {
  moments: HelpMoment[];
  onPick?: () => void;
  headingId: string;
}) {
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h2 id={headingId} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {tr("Video Moments")}
      </h2>
      <ul className="divide-y rounded-lg border bg-card">
        {moments.map((m) => (
          <li key={`${m.slug}@${m.at}`}>
            <Link
              to={momentHref(m.slug, m.at)}
              onClick={() => onPick?.()}
              lang={m.lang}
              className="block px-3 py-2.5 transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            >
              <span className="block text-sm font-medium">
                {m.title} · <span className="tabular-nums">{m.time}</span>
              </span>
              <span className="block text-xs text-muted-foreground">{m.chapter.title}</span>
              <span className="mt-0.5 line-clamp-2 block text-xs text-foreground">{m.line}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
