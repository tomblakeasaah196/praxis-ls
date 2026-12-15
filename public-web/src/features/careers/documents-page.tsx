/**
 * The page a candidate opens from a document request (14760).
 *
 * A recruiter ticked what they need (a diploma, an ID, references) and the
 * candidate received a private link. This page greets them by name, names the
 * role, and gives one upload per item with a preview, a percentage and a tick
 * once the server has the file. What they send lands on their candidate page
 * at once; when the last item arrives the recruiter is told.
 *
 * It speaks the language the recruiter chose for the request, whatever the
 * site's own language switch says: the email they clicked was in that
 * language, and the page should read as its continuation.
 *
 * Nothing here can be enumerated: an expired link, a cancelled request and a
 * made-up token all show the same "no longer active" card.
 *
 * `StaffDocumentsPage` (15280) is the same page for an EMPLOYEE whose HR asked
 * for staff papers: the same chunk, the same upload, the same card. What
 * differs is what a staff request carries: the employer instead of a role, and
 * a paper HR sent back with the reason they gave.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import * as api from "@/lib/candidate-documents-api";
import * as staffApi from "@/lib/staff-documents-api";
import { PublicApiError } from "@/lib/api";
import { PageContainer, PageShell } from "@/components/site/page-shell";
import { Section } from "@/components/site/section";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageSkeleton } from "@/components/ui/skeleton";
import { FileInput, type Attachment } from "@/components/ui/file-input";
import { SectionHead } from "@/components/site/section-head";
import { BgMap } from "@/components/ui/bg-map";
import { StagedLines } from "@/components/ui/type";
import { BadgePill } from "@/components/ui/badge-pill";
import { PageHero } from "@/components/site/page-hero";
import { useDocumentMeta } from "@/lib/use-document-meta";
import { cn } from "@/lib/cn";
import "./careers-i18n";
import "./documents-i18n";

/** dd/mm/yyyy in either language: the corridor reads dates day-first. */
function dayFirst(iso: string, lang: "en" | "fr"): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

function ItemRow({
  token,
  item,
  lang,
  onReceived,
}: {
  token: string;
  item: api.RequestedItem;
  lang: "en" | "fr";
  onReceived: (complete: boolean) => void;
}) {
  const { t } = useTranslation();
  const [file, setFile] = React.useState<Attachment | null>(null);
  const [percent, setPercent] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [replacing, setReplacing] = React.useState(false);
  const sending = percent !== null && percent < 100;
  const received = item.received && !replacing;

  async function send() {
    if (!file) return;
    setError(null);
    setPercent(0);
    try {
      const out = await api.uploadItem(token, item.id, { data_url: file.dataUrl, filename: file.filename }, setPercent);
      setFile(null);
      setReplacing(false);
      onReceived(out.complete);
    } catch (e) {
      setPercent(null);
      setError(e instanceof PublicApiError ? e.message : String(e));
    }
  }

  return (
    <li className={cn("rounded-[var(--radius)] border p-4", received && "border-ok/40 bg-ok/5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{item.label}</span>
        {received && (
          <span className="flex items-center gap-2 text-sm text-ok">
            <span aria-hidden>✓</span>
            {t("site.candidateDocs.received", { lng: lang })}
          </span>
        )}
      </div>
      {received ? (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <span className="truncate text-xs text-muted-foreground">{item.filename}</span>
          <button type="button" className="text-xs underline" onClick={() => setReplacing(true)}>
            {t("site.candidateDocs.replace", { lng: lang })}
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <FileInput
            id={`doc-${item.id}`}
            label={t("site.candidateDocs.choose", { lng: lang })}
            value={file}
            onChange={(a) => {
              setFile(a);
              setPercent(null);
              setError(null);
            }}
            allowWord
          />
          {file && (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={() => void send()} disabled={sending}>
                {sending
                  ? t("site.candidateDocs.sending", { lng: lang, percent: String(percent) })
                  : t("site.candidateDocs.send", { lng: lang })}
              </Button>
              {percent !== null && (
                <span
                  className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-[rgb(var(--ink)/0.08)]"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  aria-label={item.label}
                >
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
                </span>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export function CandidateDocumentsPage() {
  const { t } = useTranslation();
  const { token = "" } = useParams();
  const decoded = decodeURIComponent(token);
  const [view, setView] = React.useState<api.DocumentRequestView | null>(null);
  const [gone, setGone] = React.useState(false);
  const [allDone, setAllDone] = React.useState(false);
  useDocumentMeta({ title: t("site.candidateDocs.title", { lng: view?.language }) });

  const load = React.useCallback(() => {
    api
      .getRequest(decoded)
      .then((v) => {
        setView(v);
        setGone(false);
      })
      .catch(() => setGone(true));
  }, [decoded]);
  React.useEffect(load, [load]);

  const lang = view?.language || "en";

  return (
    <PageShell overlayHeader label={t("site.candidateDocs.title", { lng: lang })} footer>
      <PageHero slot="careers-hero" fallback={<BgMap />}>
        <PageContainer className="relative">
          <BadgePill onDark>{t("site.careers.list", { lng: lang })}</BadgePill>
          <SectionHead
            className="mt-4"
            as="h1"
            titleClass="hero-title"
            onDark
            title={<StagedLines paintImmediately text={t("site.candidateDocs.title", { lng: lang })} />}
          />
        </PageContainer>
      </PageHero>
      <Section>
        <div className="mx-auto max-w-2xl">
          {!view && !gone && <PageSkeleton />}
          {gone && (
            <Card className="p-8 text-center sm:p-10">
              <p className="font-medium">{t("site.candidateDocs.gone", { lng: lang })}</p>
              <p className="mx-auto mt-2 max-w-measure text-sm text-muted-foreground">
                {t("site.candidateDocs.goneNote", { lng: lang })}
              </p>
            </Card>
          )}
          {view && (
            <Card className="space-y-5 p-6 sm:p-8">
              {view.environment !== "live" && (
                <p className="rounded-[var(--radius)] bg-warn/10 px-3 py-2 text-sm">
                  {t("site.candidateDocs.test", { lng: lang })}
                </p>
              )}
              <div className="space-y-2">
                <p className="font-medium">{t("site.candidateDocs.hello", { lng: lang, name: view.full_name })}</p>
                <p className="text-sm text-muted-foreground">
                  {view.role
                    ? t("site.candidateDocs.introRole", { lng: lang, role: view.role })
                    : t("site.candidateDocs.intro", { lng: lang })}
                  {view.due_on ? ` ${t("site.candidateDocs.due", { lng: lang, date: dayFirst(view.due_on, lang) })}` : ""}
                </p>
                {view.message && <p className="whitespace-pre-wrap rounded-[var(--radius)] bg-[rgb(var(--ink)/0.04)] px-3 py-2 text-sm">{view.message}</p>}
                <p className="text-xs text-muted-foreground">{t("site.candidateDocs.formats", { lng: lang })}</p>
              </div>
              {allDone ? (
                <div className="rounded-[var(--radius)] border border-ok/40 bg-ok/5 p-5 text-center">
                  <p className="font-medium">{t("site.candidateDocs.allDone", { lng: lang })}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{t("site.candidateDocs.allDoneNote", { lng: lang })}</p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {view.items.map((item) => (
                    <ItemRow
                      key={item.id}
                      token={decoded}
                      item={item}
                      lang={lang}
                      onReceived={(complete) => {
                        if (complete) setAllDone(true);
                        else load();
                      }}
                    />
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </Section>
    </PageShell>
  );
}

/** One paper on an employee's link: the upload, or the tick once it is in. */
function StaffItemRow({
  token,
  item,
  lang,
  onReceived,
}: {
  token: string;
  item: staffApi.StaffItem;
  lang: "en" | "fr";
  onReceived: (remaining: number) => void;
}) {
  const { t } = useTranslation();
  const [file, setFile] = React.useState<Attachment | null>(null);
  const [percent, setPercent] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [replacing, setReplacing] = React.useState(false);
  const sending = percent !== null && percent < 100;
  const received = item.status === "SUBMITTED" && !replacing;

  async function send() {
    if (!file) return;
    setError(null);
    setPercent(0);
    try {
      const out = await staffApi.uploadStaffItem(token, item.id, { data_url: file.dataUrl, filename: file.filename }, setPercent);
      setFile(null);
      setReplacing(false);
      onReceived(out.remaining);
    } catch (e) {
      setPercent(null);
      setError(e instanceof PublicApiError ? e.message : String(e));
    }
  }

  return (
    <li className={cn("rounded-[var(--radius)] border p-4", received && "border-ok/40 bg-ok/5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{item.name}</span>
        {received && (
          <span className="flex items-center gap-2 text-sm text-ok">
            <span aria-hidden>✓</span>
            {t("site.candidateDocs.received", { lng: lang })}
          </span>
        )}
      </div>
      {item.status === "REJECTED" && item.review_note && !received && (
        <p className="mt-1 text-sm text-bad">{t("site.candidateDocs.sentBack", { lng: lang, reason: item.review_note })}</p>
      )}
      {item.note && !received && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{item.note}</p>}
      {received ? (
        <div className="mt-1 flex justify-end">
          <button type="button" className="text-xs underline" onClick={() => setReplacing(true)}>
            {t("site.candidateDocs.replace", { lng: lang })}
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <FileInput
            id={`staff-doc-${item.id}`}
            label={t("site.candidateDocs.choose", { lng: lang })}
            value={file}
            onChange={(a) => {
              setFile(a);
              setPercent(null);
              setError(null);
            }}
            allowWord
          />
          {file && (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" onClick={() => void send()} disabled={sending}>
                {sending
                  ? t("site.candidateDocs.sending", { lng: lang, percent: String(percent) })
                  : t("site.candidateDocs.send", { lng: lang })}
              </Button>
              {percent !== null && (
                <span
                  className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-[rgb(var(--ink)/0.08)]"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  aria-label={item.name}
                >
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
                </span>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-bad">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export function StaffDocumentsPage() {
  const { t } = useTranslation();
  const { token = "" } = useParams();
  const decoded = decodeURIComponent(token);
  const [view, setView] = React.useState<staffApi.StaffRequestView | null>(null);
  const [gone, setGone] = React.useState(false);
  const [allDone, setAllDone] = React.useState(false);
  useDocumentMeta({ title: t("site.candidateDocs.title", { lng: view?.language }) });

  const load = React.useCallback(() => {
    staffApi
      .getStaffRequest(decoded)
      .then((v) => {
        setView(v);
        setGone(false);
      })
      .catch(() => setGone(true));
  }, [decoded]);
  React.useEffect(load, [load]);

  const lang = view?.language || "fr";
  const due = view?.items.map((i) => i.due_on).filter((d): d is string => Boolean(d)).sort()[0] || null;
  const waiting = view ? view.items.filter((i) => i.status !== "SUBMITTED").length : 0;

  return (
    <PageShell overlayHeader label={t("site.candidateDocs.title", { lng: lang })} footer>
      <PageHero slot="careers-hero" fallback={<BgMap />}>
        <PageContainer className="relative">
          <SectionHead
            className="mt-4"
            as="h1"
            titleClass="hero-title"
            onDark
            title={<StagedLines paintImmediately text={t("site.candidateDocs.title", { lng: lang })} />}
          />
        </PageContainer>
      </PageHero>
      <Section>
        <div className="mx-auto max-w-2xl">
          {!view && !gone && <PageSkeleton />}
          {gone && (
            <Card className="p-8 text-center sm:p-10">
              <p className="font-medium">{t("site.candidateDocs.gone", { lng: lang })}</p>
              <p className="mx-auto mt-2 max-w-measure text-sm text-muted-foreground">
                {t("site.candidateDocs.staffGoneNote", { lng: lang })}
              </p>
            </Card>
          )}
          {view && (
            <Card className="space-y-5 p-6 sm:p-8">
              {view.environment !== "live" && (
                <p className="rounded-[var(--radius)] bg-warn/10 px-3 py-2 text-sm">
                  {t("site.candidateDocs.test", { lng: lang })}
                </p>
              )}
              <div className="space-y-2">
                <p className="font-medium">{t("site.candidateDocs.hello", { lng: lang, name: view.full_name })}</p>
                <p className="text-sm text-muted-foreground">
                  {view.employer
                    ? t("site.candidateDocs.staffIntroEmployer", { lng: lang, employer: view.employer })
                    : t("site.candidateDocs.staffIntro", { lng: lang })}
                  {due ? ` ${t("site.candidateDocs.due", { lng: lang, date: dayFirst(due, lang) })}` : ""}
                </p>
                <p className="text-xs text-muted-foreground">{t("site.candidateDocs.formats", { lng: lang })}</p>
              </div>
              {allDone || (view.items.length > 0 && waiting === 0) ? (
                <div className="rounded-[var(--radius)] border border-ok/40 bg-ok/5 p-5 text-center">
                  <p className="font-medium">{t("site.candidateDocs.staffAllDone", { lng: lang })}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{t("site.candidateDocs.staffAllDoneNote", { lng: lang })}</p>
                </div>
              ) : null}
              {!allDone && (
                <ul className="space-y-3">
                  {view.items.map((item) => (
                    <StaffItemRow
                      key={item.id}
                      token={decoded}
                      item={item}
                      lang={lang}
                      onReceived={(remaining) => {
                        if (remaining === 0) setAllDone(true);
                        load();
                      }}
                    />
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </Section>
    </PageShell>
  );
}
