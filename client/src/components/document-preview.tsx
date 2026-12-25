/**
 * DocumentPreview: a document exactly as it prints, wherever a screen shows
 * one before it is sent, signed or saved (owner, 22/12/2026: a white A4 sheet
 * with its real margins, on a desk, with the page breaks where the PDF has
 * them).
 *
 * Previews used to put the document's HTML in a frame. A frame has no paper:
 * the text ran to its edges, a second page was more of the same scroll, and
 * what was checked was not what printed. This shows the PDF's own pages
 * (`PdfPages`), so there is nothing to keep in step.
 *
 * `load` fetches the pages; a new `stamp` fetches them again. The ones on
 * screen stay, with a quiet marker, until the new ones are ready to be shown.
 * For another document altogether, give the component a new `key`. While `load`
 * is null (the record is still coming) an empty sheet waits.
 */
import * as React from "react";
import { PAPER_SIZE, PdfPages, type PdfLinks, type PdfPagesHandle } from "@/components/pdf-pages";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { errMsg } from "@/lib/use-resource";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";

/** How long an editor's preview waits after the last change, so it prints a sentence and not a letter. */
export const SETTLE_MS = 450;

type Props = {
  load: ((signal: AbortSignal) => Promise<Blob>) | null;
  /** Changes whenever the document does. */
  stamp: string | number;
  title: string;
  className?: string;
  /** Wait this long after a change before fetching: `SETTLE_MS` for a page that follows typing. */
  settleMs?: number;
  links?: PdfLinks;
  /** The words for a page that could not be made, when the screen has better ones than `errMsg`. */
  errorText?: (e: unknown) => string;
};

export const DocumentPreview = React.forwardRef<PdfPagesHandle, Props>(function DocumentPreview(
  { load, stamp, title, className = "h-[78dvh]", settleMs = 0, links, errorText = errMsg },
  ref,
) {
  const [blob, setBlob] = React.useState<Blob | null>(null);
  const [state, setState] = React.useState<"loading" | "ready" | "failed">("loading");
  const [error, setError] = React.useState("");
  const [again, setAgain] = React.useState(0);
  const fetchPages = React.useRef(load);
  fetchPages.current = load;
  const words = React.useRef(errorText);
  words.current = errorText;
  const first = React.useRef(true);
  const waiting = !load;

  React.useEffect(() => {
    if (waiting) return;
    const ctl = new AbortController();
    setState("loading");
    const timer = window.setTimeout(() => {
      fetchPages.current?.(ctl.signal).then(
        (b) => {
          if (ctl.signal.aborted) return;
          first.current = false;
          setBlob(b);
          setState("ready");
        },
        (e: unknown) => {
          if (ctl.signal.aborted) return;
          setError(words.current(e));
          setState("failed");
        },
      );
    }, first.current ? 0 : settleMs);
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [stamp, again, settleMs, waiting]);

  const retry = (
    <Button variant="outline" size="sm" onClick={() => setAgain((n) => n + 1)}>
      {tr("Try Again")}
    </Button>
  );
  if (state === "failed" && !blob) return <ErrorState message={error} action={retry} />;

  const note =
    !blob || state === "ready" ? null : (
      <div
        role="status"
        className={cn(
          "flex items-center gap-2 rounded-full px-3 py-1 text-xs shadow-sm",
          state === "failed" ? "bg-card text-bad" : "bg-card text-muted-foreground",
        )}
      >
        <span>{state === "failed" ? tr("Preview could not update") : tr("Updating…")}</span>
        {state === "failed" ? retry : null}
      </div>
    );
  return <PdfPages ref={ref} blob={blob} title={title} className={className} links={links} fitCap={PAPER_SIZE} note={note} />;
});
