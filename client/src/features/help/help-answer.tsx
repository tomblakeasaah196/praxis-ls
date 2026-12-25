/**
 * Ask and the Answer card (doc/HELP_CENTER.md §8.4), shared by the Help panel
 * and the Help Center page.
 *
 * Shown only when the organisation has AI on and budget left (`contents.ask`):
 * every signed-in reader then gets it, whether or not their role holds Praxis
 * AI (decision 23). Ask, or Enter in the box, sends the words; the card shows at
 * most three sentences, each with the numbers of the sources it stands on, then
 * the sources, each opening the guide at its step or the player at its second.
 * No answer is not a failure: the results below stand alone, and one line says
 * so.
 */
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { LoadingRow } from "@/components/ui/states";
import { tr, trc, tv } from "@/lib/i18n";
import type { HelpAnswer } from "./help-api";

export function AskButton({ onAsk, busy, disabled }: { onAsk: () => void; busy: boolean; disabled: boolean }) {
  return (
    <Button type="button" variant="outline" onClick={onAsk} loading={busy} disabled={disabled || busy} icon={null}>
      {trc("Ask", "help")}
    </Button>
  );
}

export function AnswerCard({
  asked,
  data,
  loading,
  failed,
  onPick,
}: {
  asked: string | null;
  data: HelpAnswer | null;
  loading: boolean;
  failed: boolean;
  onPick?: () => void;
}) {
  if (!asked) return null;
  if (loading) return <LoadingRow label={tr("Writing the answer…")} />;
  const answer = data?.answer;
  if (!answer)
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {failed
          ? tr("The answer could not be written. The results below still answer.")
          : tr("Help has no short answer to that. The results below are what it found.")}
      </p>
    );
  return (
    <section aria-labelledby="help-answer" className="space-y-3 rounded-lg border bg-card p-3" role="status">
      <h2 id="help-answer" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {trc("Answer", "noun")}
      </h2>
      <p className="space-x-1 text-sm leading-relaxed">
        {answer.sentences.map((s, i) => (
          <span key={i}>
            {s.text}
            {s.cites.map((n) => (
              <sup key={n} className="ml-0.5 text-micro font-semibold text-primary-ink">
                <a href={`#help-answer-source-${n}`} aria-label={tv("Source {{n}}", { n })}>
                  {n}
                </a>
              </sup>
            ))}
          </span>
        ))}
      </p>
      <ol className="space-y-1">
        {answer.sources.map((src) => (
          <li key={src.n} id={`help-answer-source-${src.n}`} className="flex gap-2 text-sm">
            <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">{src.n}</span>
            <Link to={src.href} onClick={() => onPick?.()} className="min-w-0 text-primary-ink hover:underline">
              {src.title}
              {src.detail ? <span className="text-muted-foreground"> · {src.detail}</span> : null}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
