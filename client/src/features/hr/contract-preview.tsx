/**
 * The contract as it will print, beside the editor, updating as you type.
 *
 * The HTML is the server's: the same template, letterhead, seals and verify
 * block the PDF is rendered from (services/documents/templates/
 * employment-contract.js), so what is checked here is what is sent. Only the
 * editor's unsaved state is laid over the saved contract, and blanks show as
 * the field they wait for.
 *
 * ── THE FRAME, AND WHY IT IS NOT REMOUNTED ─────────────────────────────────
 *
 * Sandboxed and same-origin only, like components/document-view: the page
 * carries a full stylesheet and must not inherit or reach into the app's. It
 * runs no script of its own. The parent reads its document to do two things:
 *
 *   · keep the reader's place. A new `srcDoc` is a new document scrolled to
 *     the top, which on a six-page contract is the article you were looking
 *     at vanishing every time you type a letter. The scroll position is
 *     tracked as the reader scrolls and put back when the next page loads.
 *   · make a value clickable. Every merged value and every blank carries
 *     `data-field`; clicking one asks the editor to open that field, which is
 *     the quickest route from "this is wrong" to the input that fixes it.
 *
 * The old page stays on screen while the next one renders, with a quiet
 * marker, so the document never flashes blank between keystrokes.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";

export function ContractPreview({
  html,
  updating = false,
  error = null,
  focusField = null,
  onFieldClick,
  className,
}: {
  html: string | null;
  /** A newer page is being rendered; the current one stays visible. */
  updating?: boolean;
  error?: string | null;
  /** The field being edited, outlined on the page and scrolled to. */
  focusField?: string | null;
  onFieldClick?: (key: string) => void;
  className?: string;
}) {
  const frame = React.useRef<HTMLIFrameElement | null>(null);
  const scroll = React.useRef(0);
  const clickRef = React.useRef(onFieldClick);
  clickRef.current = onFieldClick;
  const focusRef = React.useRef(focusField);
  focusRef.current = focusField;

  const mark = React.useCallback((key: string | null, reveal: boolean) => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    for (const el of Array.from(doc.querySelectorAll(".is-focused"))) el.classList.remove("is-focused");
    if (!key) return;
    const hits = Array.from(doc.querySelectorAll<HTMLElement>(`[data-field="${CSS.escape(key)}"]`));
    for (const el of hits) el.classList.add("is-focused");
    if (reveal && hits[0]) hits[0].scrollIntoView({ block: "center", behavior: "smooth" });
  }, []);

  const onLoad = React.useCallback(() => {
    const win = frame.current?.contentWindow;
    const doc = frame.current?.contentDocument;
    if (!win || !doc) return;
    if (scroll.current > 0) win.scrollTo(0, scroll.current);
    // The outline the focused value gets. Injected here rather than in the
    // template: it is editor chrome, and the PDF must never carry it.
    const style = doc.createElement("style");
    style.textContent =
      "[data-field]{cursor:pointer}[data-field]:hover{outline:1px dashed rgba(0,0,0,.35);outline-offset:1px}" +
      ".is-focused{outline:2px solid rgba(37,99,235,.65)!important;outline-offset:2px;border-radius:2px}";
    doc.head.appendChild(style);
    doc.addEventListener("click", (e) => {
      const el = (e.target as Element | null)?.closest?.("[data-field]");
      const key = el?.getAttribute("data-field");
      if (key && clickRef.current) {
        e.preventDefault();
        clickRef.current(key);
      }
    });
    doc.addEventListener("scroll", () => {
      scroll.current = win.scrollY;
    });
    mark(focusRef.current, false);
  }, [mark]);

  /* The load listener goes on through the ref: a frame is not an
     interactive element, and an `onLoad` prop on one reads to the a11y
     linter as a handler on something a person cannot operate. */
  const attach = React.useCallback(
    (el: HTMLIFrameElement | null) => {
      if (frame.current) frame.current.removeEventListener("load", onLoad);
      frame.current = el;
      if (el) el.addEventListener("load", onLoad);
    },
    [onLoad],
  );

  React.useEffect(() => {
    mark(focusField, true);
  }, [focusField, mark]);

  if (error && !html) return <ErrorState message={error} />;
  if (!html) return <Skeleton className={cn("h-[70vh] w-full rounded-lg", className)} />;

  return (
    <div className={cn("relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-muted p-3", className)}>
      {(updating || error) && (
        <div
          role="status"
          className={cn(
            "absolute right-5 top-5 z-10 rounded-full px-2.5 py-1 text-xs shadow-sm",
            error ? "bg-bad-fill/10 text-bad" : "bg-background text-muted-foreground",
          )}
        >
          {error ? tr("Preview could not update") : tr("Updating…")}
        </div>
      )}
      <iframe
        ref={attach}
        title={tr("Contract Preview")}
        srcDoc={html}
        sandbox="allow-same-origin"
        className="h-full min-h-[70vh] w-full flex-1 rounded-md bg-white shadow-sm"
      />
    </div>
  );
}
