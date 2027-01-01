import * as React from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { useBranding } from "@/app/branding";
import i18n, { detectLang, getLang, setLang } from "@/lib/i18n";
import { BrandGlyph, DocumentIcon, DownloadIcon } from "@/components/ui/icons";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/state";
import "@/features/quotation/quotation.css";

export type PaperLang = "en" | "fr";

/**
 * The page speaks the paper's language while it is open, whatever the site's
 * own visitors get, and hands the site its language back when it closes.
 */
export function useSpeaks(lang: PaperLang | null) {
  const { i18n: current } = useTranslation();
  React.useEffect(() => {
    if (lang && getLang() !== lang) void i18n.changeLanguage(lang);
  }, [lang, current.language]);
  React.useEffect(() => () => void i18n.changeLanguage(detectLang()), []);
}

/**
 * The page a client opens from a link we emailed, one look for a quotation and
 * for a paper to sign: the company, the languages it may be read in, the PDF,
 * then the paper (`children`), or what there is to say instead of it.
 */
export function PaperPage({
  languages,
  lang,
  pdf,
  newTab = false,
  loading,
  error,
  missing,
  children,
}: {
  languages: PaperLang[];
  lang: PaperLang;
  /** The PDF's address, once there is a paper. */
  pdf: string | null;
  newTab?: boolean;
  loading: boolean;
  error: string | null;
  /** No paper behind this link: what the page says. */
  missing: { title: string; hint: string };
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { branding } = useBranding();
  const [params, setParams] = useSearchParams();
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="no-print border-b border-border">
        <div className="wrap">
          <div className="quotation-frame flex items-center justify-between gap-4 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {branding.logoUrl ? (
                <img src={branding.logoUrl} alt={branding.name || ""} className="quotation-logo" />
              ) : (
                <>
                  <BrandGlyph name={branding.name || "Praxis"} size={26} />
                  <span className="truncate font-display text-sm font-semibold tracking-tight">{branding.name || "Praxis"}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2">
              {languages.length > 1 ? (
                <div
                  role="group"
                  aria-label={t("site.signing.langSwitch")}
                  className="flex items-center gap-1 rounded-[calc(var(--radius)-2px)] border border-border p-0.5"
                >
                  {languages.map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={lang === l}
                      data-on={lang === l}
                      className="h-8 rounded-[calc(var(--radius)-4px)] px-2.5 text-xs font-semibold data-[on=true]:bg-accent"
                      onClick={() => {
                        // The URL is the state: a forwarded link opens in the
                        // language the sender and the reader agreed on.
                        const next = new URLSearchParams(params);
                        next.set("lang", l);
                        setParams(next, { replace: true });
                        setLang(l);
                      }}
                    >
                      {l.toUpperCase()}
                    </button>
                  ))}
                </div>
              ) : null}
              {pdf ? (
                <ButtonLink
                  href={pdf}
                  {...(newTab ? { target: "_blank", rel: "noreferrer" } : {})}
                  size="sm"
                  aria-label={t("site.signing.download")}
                  className="inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <DownloadIcon size={15} />
                  {/* "Télécharger le PDF" wraps beside the logo on a phone. */}
                  <span className="sm:hidden" aria-hidden="true">PDF</span>
                  <span className="hidden sm:inline" aria-hidden="true">{t("site.signing.download")}</span>
                </ButtonLink>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <main className="wrap py-8 md:py-12">
        <div className="quotation-frame">
          {loading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="desk-sheet desk-wait" />
            </div>
          ) : error ? (
            <ErrorState message={error} />
          ) : (
            children || (
              <Card padded>
                <EmptyState {...missing} icon={<DocumentIcon size={22} />} />
              </Card>
            )
          )}
        </div>
      </main>
    </div>
  );
}
