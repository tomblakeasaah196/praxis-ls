/**
 * A document as it prints: the PDF's own pages, white, on a desk (owner,
 * 22/12/2026: what you see is what prints).
 *
 * The server draws them (`src/services/pdf-pictures.js`), so a client on a
 * phone downloads a picture a page and no document reader, and any browser
 * shows them. On a phone the sheet is scaled down whole, margins included, and
 * stays sharp when it is pinched into. Behind each picture are the page's own
 * words, for whoever listens to a page instead of looking at it.
 *
 * `load` fetches the pages; a new `stamp` fetches them again, and the ones on
 * screen stay until the new ones are there.
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button, ButtonLink } from "@/components/ui/button";
import "./document-pages.css";

export type DocumentPage = { width: number; height: number; text: string; src: string };
export type DocumentPictures = { total: number; pages: DocumentPage[] };

/** The words, which the page that shows a document owns (its copy is in its own chunk). */
export type DocumentPagesWords = { page: (n: number, total: number) => string; loading: string; failed: string; more: string; retry: string; download: string };

export function DocumentPages({
  load,
  stamp,
  words,
  downloadHref,
}: {
  load: () => Promise<DocumentPictures>;
  stamp: string;
  words: DocumentPagesWords;
  /** The PDF itself: where a page that cannot be shown, or the rest of a very long document, is read. */
  downloadHref: string;
}) {
  const [shown, setShown] = React.useState<DocumentPictures | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [again, setAgain] = React.useState(0);
  const fetchPages = React.useRef(load);
  fetchPages.current = load;

  React.useEffect(() => {
    let alive = true;
    setFailed(false);
    fetchPages.current().then(
      (d) => {
        if (alive) setShown(d);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [stamp, again]);

  const inThePdf = shown ? shown.total - shown.pages.length : 0;

  return (
    <div className="desk" aria-busy={!shown && !failed}>
      {shown ? (
        shown.pages.map((page, i) => (
          <div key={i}>
            <img src={page.src} width={page.width} height={page.height} alt={words.page(i + 1, shown.total)} className="desk-sheet" />
            <div className="sr-only">{page.text}</div>
          </div>
        ))
      ) : failed ? (
        <div role="alert" className="mx-auto max-w-md space-y-4 px-4 py-16 text-center text-sm text-muted-foreground">
          <p>{words.failed}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setAgain((n) => n + 1)}>{words.retry}</Button>
            <ButtonLink href={downloadHref} size="sm">{words.download}</ButtonLink>
          </div>
        </div>
      ) : (
        <div>
          <div className="desk-sheet desk-wait animate-pulse motion-reduce:animate-none" />
          <p role="status" className="sr-only">{words.loading}</p>
        </div>
      )}
      {inThePdf ? <p className="text-center text-sm text-muted-foreground">{words.more}</p> : null}
    </div>
  );
}

/** The usual words, from a page's own dictionary section (`<section>.pages.*`), with the button both links share. */
export function useDocumentPagesWords(section: string): DocumentPagesWords {
  const { t } = useTranslation();
  return {
    page: (n, total) => t(`${section}.pages.page`, { n, total }),
    loading: t(`${section}.pages.loading`),
    failed: t(`${section}.pages.failed`),
    more: t(`${section}.pages.more`),
    retry: t("common.retry"),
    download: t("site.signing.download"),
  };
}
