/**
 * "Ask Praxis AI" under a question written in a note, and what it found (owner,
 * 29/12/2026; doc/DOCUMENT_LIBRARY.md §12): the page of Learning that answers,
 * the sentence that is on it, and the way there.
 *
 * It finds the page and does not explain the law: the sentence is the text's
 * own, and a page too hard to read is opened and not quoted. The text being
 * read is asked first. Nothing here is kept in the note: to keep a sentence,
 * the reader selects it on the page.
 */
import * as React from "react";
import { createPortal } from "react-dom";
import { tr, tv } from "@/lib/i18n";
import { readingApi, type FoundPage } from "@/lib/reading-api";
import { nameOf } from "@/lib/reference-api";
import { errMsg } from "@/lib/use-resource";
import { quoted } from "@/components/reader/words";
import { Button } from "@/components/ui/button";
import { SparklesIcon } from "@/components/ui/icons";
import type { Question } from "./ask-line";
import { textBeingRead } from "./notes-store";
import { useOpenFrom } from "./task-lines";

/** "page 52", or "Labour Code, page 52" when it is not the text being read. */
function placeOf(p: FoundPage, here: boolean): string {
  return here ? tv("page {{n}}", { n: p.page }) : tv("{{name}}, page {{n}}", { name: nameOf(p), n: p.page });
}

function Ask({ question }: { question: string }) {
  const [busy, setBusy] = React.useState(false);
  const [found, setFound] = React.useState<{ pages: FoundPage[]; within: string | null } | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const openFrom = useOpenFrom();
  const gone = React.useRef(false);
  React.useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  const ask = async () => {
    const within = textBeingRead();
    setBusy(true);
    setFailed(null);
    try {
      const pages = await readingApi.ask(question, within);
      if (!gone.current) setFound({ pages, within });
    } catch (e) {
      if (!gone.current) setFailed(errMsg(e));
    } finally {
      if (!gone.current) setBusy(false);
    }
  };
  const open = (p: FoundPage) => openFrom({ name: nameOf(p), page: p.page, to: p.shown });
  const close = () => {
    setFound(null);
    setFailed(null);
  };

  const [best, ...others] = found?.pages ?? [];
  const inside = (p: FoundPage) => p.file_id === found?.within;
  return (
    <>
      <Button size="sm" variant="outline" icon={<SparklesIcon width={15} height={15} />} disabled={busy} onClick={() => void ask()} className="text-primary-ink">
        {busy ? tr("Looking in Learning…") : tr("Ask Praxis AI")}
      </Button>
      <div aria-live="polite">
        {(found || failed) && (
          <div className="mt-2 rounded-lg border bg-card px-3.5 py-3 text-sm">
            {failed ? (
              <p>{failed}</p>
            ) : !best ? (
              <p>{tr("No text in Learning answers this. Try the words the law would use, or the number of the article.")}</p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {best.chapter ? tv("Found on {{place}}, {{chapter}}", { place: placeOf(best, inside(best)), chapter: best.chapter }) : tv("Found on {{place}}", { place: placeOf(best, inside(best)) })}
                </p>
                <p className="mt-1" lang={best.language === "both" ? undefined : best.language ?? undefined}>
                  {best.sentence
                    ? quoted(best.sentence)
                    : best.check_figures
                      ? tr("This page is a scan, so its figures are not repeated here. Open it and check them on the page.")
                      : tr("This page is hard to read, so it is not quoted. Open it to read it yourself.")}
                </p>
              </>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {best && !failed && (
                <Button size="sm" variant="outline" onClick={() => open(best)}>
                  {tv("Open Page {{n}}", { n: best.page })}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={close}>{tr("Close")}</Button>
            </div>
            {others.length > 0 && !failed && (
              <div className="mt-2.5 border-t pt-2 text-xs text-muted-foreground">
                <p>{tr("It may also be on:")}</p>
                <ul>
                  {others.map((p) => (
                    <li key={`${p.file_id}:${p.page}`}>
                      <button type="button" onClick={() => open(p)} className="min-h-8 text-left text-primary-ink underline-offset-2 hover:underline max-md:min-h-11">
                        {placeOf(p, inside(p))}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** Each one drawn under its own line of the note. */
export function AskUnder({ questions }: { questions: readonly Question[] }) {
  return <>{questions.map((q) => createPortal(<Ask question={q.words} />, q.el, q.key))}</>;
}
