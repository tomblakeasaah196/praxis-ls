import * as React from "react";
import { withChunkReload } from "@/lib/report";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useBranding } from "@/app/branding";
import { p } from "@/lib/base-path";
import { dateFmt } from "@/lib/format";
import { cn } from "@/lib/cn";
import { PublicApiError, messageFor } from "@/lib/api";
import { useDocumentMeta } from "@/lib/use-document-meta";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState, EmptyState } from "@/components/state";
import { BrandGlyph, CheckIcon, ClockIcon, DocumentIcon, DownloadIcon, ShieldIcon, ArrowRightIcon } from "@/components/ui/icons";
import {
  blankFormUrl,
  getApplication,
  getFormConfig,
  listOpenForms,
  signedCopyUrl,
  type AoConfig,
  type AoLang,
  type AoView,
  type ApplicationStatus,
  type OpenForm,
} from "@/lib/account-opening-api";
import { countryName, firstLanguage, useWords, type Words } from "./use-words";
import type { WizardProps } from "./wizard";

/*
 * The steps load after the page's own header, title and promises have
 * painted: the wizard (its fields, upload, signing pad and code entry) is the
 * heaviest part of this route, and a visitor reads the title before touching
 * the first field (public-web check:bundle, F-18).
 */
const LazyWizard = React.lazy(withChunkReload(() => import("./wizard").then((m) => ({ default: m.Wizard }))));
function Wizard(props: WizardProps) {
  return (
    <React.Suspense fallback={<Skeleton className="h-96" />}>
      <LazyWizard {...props} />
    </React.Suspense>
  );
}

/**
 * The Account Opening Form B2B on the website (owner, 18/12/2026).
 *
 *   /open-account                 the companies whose form is open (straight to
 *                                 the form when there is one)
 *   /open-account/<token>         a company's form: the general link it shares
 *   /open-account/status/<token>  the applicant's own page: finish, correct,
 *                                 follow, download the signed copy
 *
 * The page speaks the applicant's language, English, French or German, chosen
 * at the top and remembered for the visit; the company's letterhead and name
 * head it, because the applicant is opening an account with THAT company.
 */

const LANGS: AoLang[] = ["en", "fr", "de"];
const LANG_KEY = "praxis.ao.lang";

/** `offered` is what the company writes in: with one language, that is the page's, and there is nothing to choose. */
function useApplicantLanguage(fallback: AoLang | null, offered: AoLang[] = LANGS): [AoLang, (l: AoLang) => void] {
  const [lang, setLangState] = React.useState<AoLang>(() => {
    try {
      const saved = sessionStorage.getItem(LANG_KEY);
      if (saved === "en" || saved === "fr" || saved === "de") return saved;
    } catch {
      /* @silent:fallback private mode: the browser's language */
    }
    return firstLanguage(fallback);
  });
  const set = React.useCallback((l: AoLang) => {
    setLangState(l);
    try {
      sessionStorage.setItem(LANG_KEY, l);
    } catch {
      /* @silent:fallback private mode: the choice holds for this page only */
    }
  }, []);
  return [offered.length === 1 ? offered[0] : lang, set];
}

/** The header every page here shares: the brand, the languages offered, and the paper form. */
function Header({ lang, setLang, languages = LANGS, w, blankHref }: { lang: AoLang; setLang: (l: AoLang) => void; languages?: AoLang[]; w: Words; blankHref?: string | null }) {
  const { branding } = useBranding();
  return (
    <header className="no-print border-b border-border bg-background/90 backdrop-blur">
      <div className="wrap flex items-center justify-between gap-4 py-3.5">
        <Link to={p()} className="flex min-w-0 items-center gap-2.5">
          {branding.logoUrl ? (
            <img src={branding.logoUrl} alt={branding.name || ""} className="h-7 w-auto max-w-40 object-contain object-left" />
          ) : (
            <>
              <BrandGlyph name={branding.name || "Praxis"} size={26} />
              <span className="truncate font-display text-sm font-semibold tracking-tight">{branding.name || "Praxis"}</span>
            </>
          )}
        </Link>
        <div className="flex items-center gap-2">
          {languages.length > 1 && (
            <div role="group" aria-label={w("langSwitch")} className="flex items-center gap-1 rounded-[calc(var(--radius)-2px)] border border-border p-0.5">
              {languages.map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={lang === l}
                  data-on={lang === l}
                  onClick={() => setLang(l)}
                  className="h-8 rounded-[calc(var(--radius)-4px)] px-2.5 text-xs font-semibold uppercase data-[on=true]:bg-accent"
                >
                  {l}
                </button>
              ))}
            </div>
          )}
          {blankHref ? (
            <ButtonLink href={blankHref} size="sm" variant="outline" className="hidden items-center gap-2 whitespace-nowrap sm:inline-flex">
              <DownloadIcon size={15} />
              {w("printBlank")}
            </ButtonLink>
          ) : null}
        </div>
      </div>
    </header>
  );
}

function Shell({ children, header }: { children: React.ReactNode; header: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      {header}
      <main className="wrap py-8 md:py-12">
        <div className="mx-auto max-w-4xl">{children}</div>
      </main>
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-96" />
    </div>
  );
}

/* ── /open-account ─────────────────────────────────────────────────────── */

export function AccountOpeningIndex() {
  const [forms, setForms] = React.useState<OpenForm[] | null>(null);
  const languages = forms?.[0]?.languages;
  const [lang, setLang] = useApplicantLanguage(null, languages);
  const w = useWords(lang);
  const [error, setError] = React.useState<string | null>(null);
  useDocumentMeta({ title: w("chooseTitle") });
  React.useEffect(() => {
    let alive = true;
    listOpenForms()
      .then((f) => alive && setForms(f))
      .catch((e) => alive && setError(messageFor(e, w("failed"))));
    return () => {
      alive = false;
    };
  }, [w]);
  if (forms && forms.length === 1) return <Navigate to={p(`/open-account/${encodeURIComponent(forms[0].token)}`)} replace />;
  return (
    <Shell header={<Header lang={lang} setLang={setLang} languages={languages} w={w} />}>
      <div className="grid gap-6">
        <div>
          <p className="eyebrow">{w("cta")}</p>
          <h1 className="section-title text-balance">{w("chooseTitle")}</h1>
          <p className="mt-2 text-muted-foreground">{w("chooseLead")}</p>
        </div>
        {error ? (
          <ErrorState message={error} />
        ) : !forms ? (
          <Loading />
        ) : !forms.length ? (
          <Card padded>
            <EmptyState title={w("noForms")} icon={<DocumentIcon size={22} />} />
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {forms.map((f) => (
              <Link key={f.token} to={p(`/open-account/${encodeURIComponent(f.token)}`)} className="lux-card lift flex items-center justify-between gap-3 p-5">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{f.name}</span>
                  {/* Where it is: two companies of one group often share a name. */}
                  <span className="block truncate text-sm text-muted-foreground">
                    {[f.legal_name !== f.name ? f.legal_name : null, f.country_code ? countryName(f.country_code, lang) : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <ArrowRightIcon size={18} className="shrink-0 text-primary-ink" />
              </Link>
            ))}
          </div>
        )}
      </div>
    </Shell>
  );
}

/* ── /open-account/<token> ─────────────────────────────────────────────── */

function Hero({ config, w }: { config: AoConfig; w: Words }) {
  const promises = [
    { icon: ClockIcon, text: w("promiseTime") },
    { icon: ShieldIcon, text: w("promiseSign") },
    { icon: CheckIcon, text: w("promiseSaved") },
  ];
  return (
    <div className="grid gap-4">
      <div>
        <p className="eyebrow">{w("withCompany", { company: config.company.name })}</p>
        <h1 className="section-title text-balance">{w("title")}</h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">{w("lead")}</p>
      </div>
      <ul className="flex flex-wrap gap-2">
        {promises.map(({ icon: Icon, text }) => (
          <li key={text} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-sm">
            <Icon size={14} className="text-primary-ink" />
            {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AccountOpeningPage() {
  const { token: raw = "" } = useParams();
  const token = decodeURIComponent(raw);
  const navigate = useNavigate();
  const [state, setState] = React.useState<{ kind: "loading" } | { kind: "ok"; config: AoConfig } | { kind: "gone" } | { kind: "error"; message: string }>({ kind: "loading" });
  const config = state.kind === "ok" ? state.config : null;
  const [lang, setLang] = useApplicantLanguage(config ? config.company.default_language : null, config?.languages);
  const w = useWords(lang);
  useDocumentMeta({ title: config ? `${w("title")} · ${config.company.name}` : w("title") });

  React.useEffect(() => {
    let alive = true;
    getFormConfig(token)
      .then((c) => alive && setState({ kind: "ok", config: c }))
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof PublicApiError && e.isNotFound) setState({ kind: "gone" });
        else setState({ kind: "error", message: messageFor(e) });
      });
    return () => {
      alive = false;
    };
  }, [token]);

  const blank = config ? blankFormUrl(token, lang) : null;
  return (
    <Shell header={<Header lang={lang} setLang={setLang} languages={config?.languages} w={w} blankHref={blank} />}>
      {state.kind === "loading" ? (
        <Loading />
      ) : state.kind === "error" ? (
        <ErrorState message={state.message} />
      ) : state.kind === "gone" || !config ? (
        <Card padded>
          <EmptyState title={w("unavailable")} hint={w("unavailableHint")} icon={<DocumentIcon size={22} />} />
        </Card>
      ) : (
        <div className="grid gap-8">
          <Hero config={config} w={w} />
          <Wizard
            config={config}
            lang={lang}
            w={w}
            formToken={token}
            onSigned={({ follow }) => navigate(p(`/open-account/status/${encodeURIComponent(follow)}?signed=1`))}
          />
          {blank ? (
            <p className="flex flex-wrap items-center justify-center gap-2 text-center text-sm text-muted-foreground">
              {w("printHint")}
              <a href={blank} className="font-semibold text-primary-ink hover:underline">
                {w("printBlank")}
              </a>
            </p>
          ) : null}
        </div>
      )}
    </Shell>
  );
}

/* ── /open-account/status/<token> ──────────────────────────────────────── */

const TONE: Record<ApplicationStatus, Tone> = { AWAITING_SIGNATURE: "warn", SUBMITTED: "blue", RETURNED: "orange", APPROVED: "ok", REJECTED: "mute" };

function Timeline({ v, w }: { v: AoView; w: Words }) {
  const decided = v.status === "APPROVED" || v.status === "REJECTED";
  const rows = [
    { key: "started", at: v.created_at, done: true },
    { key: "signed", at: v.signed_at, done: Boolean(v.signed_at) },
    { key: "review", at: v.submitted_at, done: v.status === "SUBMITTED" || decided },
    { key: "decision", at: v.decided_at, done: decided },
  ];
  return (
    <ol className="grid gap-0">
      {rows.map((r, i) => (
        <li key={r.key} className="relative flex gap-3 pb-5 last:pb-0">
          {i < rows.length - 1 ? <span className={cn("absolute left-[11px] top-6 h-[calc(100%-1rem)] w-px", r.done ? "bg-[rgb(var(--ok))]" : "bg-border")} aria-hidden /> : null}
          <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border", r.done ? "border-[rgb(var(--ok))] bg-[rgb(var(--ok))] text-white" : "border-border bg-background")}>
            {r.done ? <CheckIcon size={13} /> : null}
          </span>
          <div className="min-w-0">
            <p className={cn("text-sm", r.done ? "font-semibold" : "text-muted-foreground")}>
              {r.key === "decision" && decided ? w(`status.${v.status}`) : w(`status.${r.key}`)}
            </p>
            {r.done && r.at ? <p className="text-xs text-muted-foreground">{dateFmt(r.at)}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function ApplicationStatusPage() {
  const { token: raw = "" } = useParams();
  const token = decodeURIComponent(raw);
  const navigate = useNavigate();
  const [state, setState] = React.useState<{ kind: "loading" } | { kind: "ok"; v: AoView } | { kind: "gone" } | { kind: "error"; message: string }>({ kind: "loading" });
  const [editing, setEditing] = React.useState(false);
  const [nonce, setNonce] = React.useState(0);
  const v = state.kind === "ok" ? state.v : null;
  const [lang, setLang] = useApplicantLanguage(v ? v.language : null, v?.languages);
  const w = useWords(lang);
  const justSigned = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("signed") === "1";
  useDocumentMeta({ title: v ? `${w("status.title")} ${v.reference}` : w("status.title") });

  React.useEffect(() => {
    let alive = true;
    getApplication(token)
      .then((x) => {
        if (!alive) return;
        setState({ kind: "ok", v: x });
        // Not signed yet: the form is what the applicant came back for.
        if (x.status === "AWAITING_SIGNATURE") setEditing(true);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof PublicApiError && e.isNotFound) setState({ kind: "gone" });
        else setState({ kind: "error", message: messageFor(e) });
      });
    return () => {
      alive = false;
    };
  }, [token, nonce]);

  return (
    <Shell header={<Header lang={lang} setLang={setLang} languages={v?.languages} w={w} />}>
      {state.kind === "loading" ? (
        <Loading />
      ) : state.kind === "error" ? (
        <ErrorState message={state.message} />
      ) : state.kind === "gone" || !v ? (
        <Card padded>
          <EmptyState title={w("status.gone")} hint={w("status.goneHint")} icon={<DocumentIcon size={22} />} />
        </Card>
      ) : editing && v.can_edit && v.config ? (
        <div className="grid gap-8">
          <div>
            <p className="eyebrow">{v.reference}</p>
            <h1 className="section-title text-balance">{v.status === "RETURNED" ? w("status.correct") : w("status.finish")}</h1>
            <p className="mt-2 text-muted-foreground">{w("status.with", { company: v.supplier_name })}</p>
          </div>
          {v.status === "RETURNED" && v.returned_reason ? (
            <Card padded className="border-[rgb(var(--brand-orange)/0.5)]">
              <p className="font-semibold">{w("status.returnedTitle")}</p>
              <p className="mt-1 whitespace-pre-line text-sm">{v.returned_reason}</p>
            </Card>
          ) : null}
          <Wizard
            config={v.config}
            lang={lang}
            w={w}
            followToken={token}
            initial={v.answers}
            existingDocuments={v.documents}
            onSigned={() => {
              setEditing(false);
              navigate(p(`/open-account/status/${encodeURIComponent(token)}?signed=1`), { replace: true });
              setNonce((n) => n + 1);
            }}
          />
        </div>
      ) : (
        <div className="grid gap-6">
          {justSigned && v.signed_at ? (
            <Card padded className="flex items-start gap-3 border-[rgb(var(--ok)/0.5)] bg-[rgb(var(--ok)/0.06)]">
              <CheckIcon size={22} className="mt-0.5 shrink-0 text-[rgb(var(--ok))]" />
              <div>
                <p className="text-title font-semibold">{w("done.title")}</p>
                <p className="mt-1 text-sm">{w("done.body", { ref: v.reference })}</p>
              </div>
            </Card>
          ) : null}
          <div>
            <p className="eyebrow">
              {w("status.reference")} {v.reference}
            </p>
            <h1 className="section-title text-balance">{v.company_name}</h1>
            <p className="mt-2 text-muted-foreground">{w("status.with", { company: v.supplier_name })}</p>
            <div className="mt-3">
              <Pill tone={TONE[v.status]}>
                <>{w(`status.${v.status}`)}</>
              </Pill>
            </div>
          </div>
          <div className="grid gap-6 md:grid-cols-[1fr_16rem]">
            <Card padded className="grid gap-4">
              <p className="text-sm">
                {v.status === "AWAITING_SIGNATURE"
                  ? w("status.awaitingBody")
                  : v.status === "SUBMITTED"
                    ? w("status.submittedBody")
                    : v.status === "RETURNED"
                      ? w("status.returnedBody")
                      : v.status === "APPROVED"
                        ? w("status.approvedBody")
                        : w("status.rejectedBody")}
              </p>
              {v.status === "RETURNED" && v.returned_reason ? (
                <div className="rounded-[var(--radius)] border border-[rgb(var(--brand-orange)/0.5)] p-3">
                  <p className="text-sm font-semibold">{w("status.returnedTitle")}</p>
                  <p className="mt-1 whitespace-pre-line text-sm">{v.returned_reason}</p>
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {v.can_edit && v.config ? (
                  <Button onClick={() => setEditing(true)}>
                    {v.status === "RETURNED" ? w("status.correct") : w("status.finish")}
                  </Button>
                ) : null}
                {v.can_download ? (
                  <ButtonLink href={signedCopyUrl(token)} variant="outline" className="inline-flex items-center gap-2">
                    <DownloadIcon size={15} />
                    {w("done.download")}
                  </ButtonLink>
                ) : null}
                {v.status === "APPROVED" ? (
                  <ButtonLink href="/portal" className="inline-flex items-center gap-2">
                    {w("status.portal")}
                    <ArrowRightIcon size={15} />
                  </ButtonLink>
                ) : null}
              </div>
            </Card>
            <Card padded>
              <Timeline v={v} w={w} />
            </Card>
          </div>
          <p className="text-center text-xs text-muted-foreground">{w("status.keepPrivate")}</p>
        </div>
      )}
    </Shell>
  );
}
