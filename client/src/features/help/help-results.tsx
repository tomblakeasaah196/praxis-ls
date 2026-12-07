/**
 * Search results, shared by the Help Center page and the Help panel: a section
 * or task, the step that answers, and its line. Each opens the guide at that
 * step. Only what the reader may receive ever arrives (§5.3).
 */
import { Link } from "react-router-dom";
import { LoadingRow } from "@/components/ui/states";
import { tr, tv } from "@/lib/i18n";
import { helpHref, type HelpSearchResult } from "./help-api";

export function HelpResults({
  results,
  loading,
  error,
  onPick,
}: {
  results: HelpSearchResult[] | null;
  loading: boolean;
  error: string | null;
  onPick?: () => void;
}) {
  if (error) return <p className="text-sm text-bad">{tr("Help could not be searched. Try again in a moment.")}</p>;
  if (!results) return loading ? <LoadingRow label={tr("Searching…")} /> : null;
  if (!results.length) return <p className="py-2 text-sm text-muted-foreground">{tr("Nothing in Help matches these words.")}</p>;
  return (
    <ul className="divide-y rounded-lg border bg-card" aria-busy={loading || undefined}>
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
  );
}
