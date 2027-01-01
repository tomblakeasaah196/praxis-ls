import * as React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
/* Side-effect import: registers `site.sign.*` as this chunk is evaluated,
   before anything here renders. */
import "@/components/signing/signing-i18n";
import "./sign-i18n";
import { useNameFirst } from "@/components/signing/name-first";
import { loadLater, loadPad } from "./load-pad";
import {
  checkCode,
  completeSigning,
  declineSigning,
  getSigning,
  getSigningPages,
  printCopyUrl,
  sendCode,
  signingPdfUrl,
  type SignLang,
  type SignLink,
  type SignPayload,
} from "@/lib/sign-api";
import { PublicApiError, messageFor } from "@/lib/api";
import { useBranding } from "@/app/branding";
import i18n, { detectLang, getLang, setLang, tStatic } from "@/lib/i18n";
import { dateFmt } from "@/lib/format";
import { reportLater, withChunkReload } from "@/lib/report";
import { useDocumentMeta } from "@/lib/use-document-meta";
import { BrandGlyph, CheckIcon, CloseIcon, DocumentIcon, DownloadIcon, ShieldIcon } from "@/components/ui/icons";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/state";
import { DocumentPages, useDocumentPagesWords } from "@/components/document-pages";
/* What every emailed code on this site uses, and the page frame of the client's
   quotation: one look for what a client signs. */
import { CodeInput } from "@/features/portal/ui/code-input";
import "@/features/quotation/quotation.css";

/* The upload, for whoever signs by hand: nobody else waits for it to open the paper. */
const SendSignedCopy = React.lazy(withChunkReload(() => loadLater().then((m) => ({ default: m.SendSignedCopy }))));

type Pad = Awaited<ReturnType<typeof loadPad>>;

/**
 * The pad and the picture come last, after the code, so they are fetched while
 * the code is typed and opening the link waits for neither. Not `React.lazy`:
 * by then the code is accepted, and a page that reloads itself, or stays empty,
 * would leave somebody with nothing to sign on. Here they are told, and try again.
 */
function usePad(wanted: boolean) {
  const [pad, setPad] = React.useState<{ Pad: Pad } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const load = React.useCallback((again: boolean) => {
    setFailed(false);
    loadPad().then(
      (Pad) => setPad({ Pad }),
      (e) => {
        // The first time is a slow connection, or an update that replaced the
        // file: trying again is the whole cure. A second time is a fault of ours.
        if (again) reportLater(e, "sign: the signature area");
        // Some browsers keep the first failure for as long as the page is open.
        // The server remembers that the code was accepted, so nothing is lost.
        if (again && navigator.onLine) window.location.reload();
        else setFailed(true);
      },
    );
  }, []);
  React.useEffect(() => {
    if (wanted) load(false);
  }, [wanted, load]);
  return { Pad: pad?.Pad, failed, retry: () => load(true) };
}

/**
 * `/sign/<token>`: where a client, a supplier or a new employee signs a paper
 * we sent them (SIG-04, doc/SIGNATURE_ENGINEERING_GUIDE.md §6.6).
 *
 * ── WHY IT IS HERE AND NOT IN THE STAFF APP ────────────────────────────────
 *
 * It used to be a page of the staff app, on the staff address. On a computer
 * where that app had been open, its sign-in screen covered the page and asked
 * a client to log in (25/12/2026). This app has no session to lock, and it is
 * what the company shows to the public.
 *
 * ── THE PAPER IS THE PDF ───────────────────────────────────────────────────
 *
 * The page shows the pages of the file on record, drawn by the server, so what
 * is read is what is signed, on a phone too.
 *
 * ── FOUR RULES IT KEEPS ────────────────────────────────────────────────────
 *
 * 1. THE EMAIL IS SHOWN MASKED AND CANNOT BE CHANGED. No field here writes an
 *    address and the API refuses one: the code goes where the sender sent the
 *    link. A wrong address is the sender's to correct.
 * 2. THE NAME IS THEIRS TO STATE. What is proved is the email.
 * 3. ONLY THE WAYS TO SIGN THAT WORK ARE SHOWN (SIG-06). With one way there is
 *    no question to answer.
 * 4. NOTHING SIGNS WITHOUT THE CODE, except paper, which is signed by hand, sent
 *    back from here, and confirmed by us (SIG-27). The server refuses regardless
 *    of this page.
 *
 * ── LANGUAGE ───────────────────────────────────────────────────────────────
 *
 * The reader's own choice (`?lang=`), else the language the server holds for
 * this signer, else the paper's. Where the company allows this paper one
 * language (LAN-02) the server answers in it, and no other is offered.
 */
export function SignPage() {
  const { t, i18n: current } = useTranslation();
  const { token = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { branding } = useBranding();

  const asked = params.get("lang")?.toLowerCase();
  const chosen: SignLang | null = asked === "en" || asked === "fr" ? asked : null;
  const test = params.get("e") === "sandbox";
  const link = React.useMemo<SignLink>(() => ({ token, test, lang: chosen }), [token, test, chosen]);

  const [state, setState] = React.useState<
    { kind: "loading" } | { kind: "found"; data: SignPayload } | { kind: "gone" } | { kind: "off" } | { kind: "error"; message: string }
  >({ kind: "loading" });
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    getSigning(link)
      .then((data) => {
        if (alive) setState({ kind: "found", data });
      })
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof PublicApiError && e.isNotFound) setState({ kind: "gone" });
        // The link is good; this server cannot sign right now.
        else if (e instanceof PublicApiError && ["SIGNING_UNAVAILABLE", "EMPTY_SIGNATURE_MENU"].includes(e.code)) setState({ kind: "off" });
        else setState({ kind: "error", message: messageFor(e, tStatic("errors.loadFailed")) });
      });
    return () => {
      alive = false;
    };
  }, [link, nonce]);

  const data = state.kind === "found" ? state.data : null;
  const speaks = data ? data.language : chosen;
  React.useEffect(() => {
    if (speaks && getLang() !== speaks) void i18n.changeLanguage(speaks);
  }, [speaks, current.language]);
  React.useEffect(() => () => void i18n.changeLanguage(detectLang()), []);
  const lang: SignLang = speaks || (getLang() === "en" ? "en" : "fr");

  const heading = data ? data.request.doc_type_label : t("site.sign.title");
  useDocumentMeta({ title: [heading, data?.request.doc_number].filter(Boolean).join(" · ") });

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
              {data?.language_fixed ? null : (
                <div
                  role="group"
                  aria-label={t("site.signing.langSwitch")}
                  className="flex items-center gap-1 rounded-[calc(var(--radius)-2px)] border border-border p-0.5"
                >
                  {(["en", "fr"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={lang === l}
                      data-on={lang === l}
                      className="h-8 rounded-[calc(var(--radius)-4px)] px-2.5 text-xs font-semibold data-[on=true]:bg-accent"
                      onClick={() => {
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
              )}
              {data ? (
                <ButtonLink
                  href={signingPdfUrl(link)}
                  target="_blank"
                  rel="noreferrer"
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
          {state.kind === "loading" ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="desk-sheet desk-wait" />
            </div>
          ) : state.kind === "error" ? (
            <ErrorState message={state.message} />
          ) : !data ? (
            <Card padded>
              <EmptyState
                title={t(state.kind === "off" ? "site.sign.title" : "site.sign.unavailable")}
                hint={t(state.kind === "off" ? "site.sign.noWay" : "site.sign.unavailableHint")}
                icon={<DocumentIcon size={22} />}
              />
            </Card>
          ) : (
            <SignView data={data} link={link} lang={lang} onChanged={() => setNonce((n) => n + 1)} />
          )}
        </div>
      </main>
    </div>
  );
}

const Said = ({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "warn" }) => (
  <p
    role="status"
    className={`rounded-[var(--radius)] border px-4 py-3 text-sm ${tone === "warn" ? "st-warn border-transparent" : "border-border bg-muted"}`}
  >
    {children}
  </p>
);

function SignView({ data, link, lang, onChanged }: { data: SignPayload; link: SignLink; lang: SignLang; onChanged: () => void }) {
  const { t } = useTranslation();
  const words = useDocumentPagesWords("site.sign");
  const side = React.useRef<HTMLElement>(null);
  const [paper, setPaper] = React.useState(Boolean(data.paper));
  const { branding } = useBranding();
  const { request, state } = data;
  const open = state === "OPEN" && !paper;
  // A paper that names no company of the group is asked for by the site's own.
  const company = data.company || branding.name;

  return (
    <article className="quotation">
      <header className="grid gap-2">
        {request.doc_number ? <p className="eyebrow">{request.doc_number}</p> : null}
        <h1 className="text-balance font-display text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{request.doc_type_label}</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {company ? <span>{t("site.sign.requestedBy", { company })}</span> : null}
          {open && request.expires_at ? <span>{t("site.sign.signBefore", { date: dateFmt(request.expires_at) })}</span> : null}
        </p>
        {data.test_environment ? <Said tone="warn">{t("site.sign.test")}</Said> : null}
        {/* On a phone the paper comes first and may be long: one tap to the answer. */}
        {open ? (
          <div className="lg:hidden">
            <Button variant="outline" size="sm" onClick={() => side.current?.scrollIntoView({ block: "start" })}>
              {t("site.sign.goToSign")}
            </Button>
          </div>
        ) : null}
      </header>

      <DocumentPages load={() => getSigningPages(link)} stamp={state} words={words} downloadHref={signingPdfUrl(link)} />

      <aside ref={side} className="quotation-side grid gap-4">
        {request.message ? (
          <Card padded>
            <p className="text-sm text-muted-foreground">{t("site.sign.messageFrom")}</p>
            <p className="mt-1 whitespace-pre-line text-sm">{request.message}</p>
          </Card>
        ) : null}
        {state === "SIGNED" ? (
          <SignedCard signed={data.signed} test={link.test} />
        ) : state === "DECLINED" ? (
          <Said>{t("site.sign.declined")}</Said>
        ) : state === "AMENDED" ? (
          <Said tone="warn">{t("site.sign.amended")}</Said>
        ) : state === "CLOSED" ? (
          <Said>{t("site.sign.closed")}</Said>
        ) : paper ? (
          <PaperCard data={data} link={link} onChanged={onChanged} onOnline={() => setPaper(false)} />
        ) : (
          <Answer data={data} link={link} lang={lang} onChanged={onChanged} onPaper={() => setPaper(true)} />
        )}
      </aside>
    </article>
  );
}

/** They print it, sign it by hand, and send it back from here. */
function PaperCard({ data, link, onChanged, onOnline }: { data: SignPayload; link: SignLink; onChanged: () => void; onOnline: () => void }) {
  const { t } = useTranslation();
  const explain = useSignError();
  // Another page of the same copy, once we have the first.
  const [more, setMore] = React.useState(false);
  const received = data.copy?.state === "RECEIVED";
  const back = (
    <React.Suspense fallback={<Skeleton className="h-28" />}>
      <SendSignedCopy
        link={link}
        explain={explain}
        onSent={() => {
          setMore(false);
          onChanged();
        }}
        onStale={onChanged}
      />
    </React.Suspense>
  );
  if (received)
    return (
      <Card padded className="grid gap-3">
        <h2 className="text-title font-semibold tracking-tight">{t("site.sign.copyTitle")}</h2>
        <Said>{t("site.sign.copyReceived")}</Said>
        {more ? back : (
          <div>
            <Button variant="outline" onClick={() => setMore(true)}>{t("site.sign.copyMore")}</Button>
          </div>
        )}
      </Card>
    );
  return (
    <Card padded className="grid gap-3">
      <h2 className="text-title font-semibold tracking-tight">{t("site.sign.paperTitle")}</h2>
      {data.copy ? (
        <Said tone="warn">
          {t("site.sign.copyRefused", { reason: data.copy.reason || "" })}
        </Said>
      ) : null}
      {/* The link opened again: say what was decided, not only what is left to do. */}
      {data.paper ? <p className="text-sm">{t("site.sign.paperChosen")}</p> : null}
      <p className="text-sm text-muted-foreground">{t("site.sign.paperBody")}</p>
      <div className="flex flex-wrap gap-2">
        <ButtonLink href={printCopyUrl(link)} target="_blank" rel="noreferrer">{t("site.sign.paperOpen")}</ButtonLink>
        {data.menu.cards.some((c) => c.assurance_level !== "WET") ? (
          <Button variant="outline" onClick={onOnline}>{t("site.sign.paperOnline")}</Button>
        ) : null}
      </div>
      {back}
    </Card>
  );
}

/** Who signed, when, and the code anyone can check it with. */
function SignedCard({ signed, test }: { signed: SignPayload["signed"]; test: boolean }) {
  const { t } = useTranslation();
  return (
    <Card padded className="grid gap-3">
      <p role="status" className="font-semibold">{t("site.sign.signed")}</p>
      {signed ? (
        <div className="flex items-start gap-3">
          <ShieldIcon size={20} className="mt-0.5 shrink-0 text-primary-ink" />
          <div className="min-w-0">
            <p className="font-semibold">{t("site.signing.signedBy", { name: signed.name })}</p>
            <p className="text-sm text-muted-foreground">{[signed.role, dateFmt(signed.signed_at)].filter(Boolean).join(" · ")}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("site.signing.verify")}{" "}
              <a
                className="font-mono font-semibold text-primary-ink underline-offset-2 hover:underline"
                href={`/v/${encodeURIComponent(signed.verify_code.replace(/-/g, ""))}${test ? "?e=sandbox" : ""}`}
              >
                {signed.verify_code}
              </a>
            </p>
          </div>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">{t("site.sign.signedNote")}</p>
    </Card>
  );
}

/** What a refused step means for the page: a code to type again, a paper that moved on, or try again. */
const MOVED_ON = new Set(["ALREADY_SIGNED", "ALREADY_DECLINED", "ALREADY_SETTLED", "REQUEST_CLOSED", "DOCUMENT_AMENDED", "PRESET_NOT_ALLOWED", "NOT_ON_PAPER", "COPY_FULL"]);
/** Refusals the page words itself, by the key of `site` that says it. */
const OWN_WORDS: Record<string, string> = {
  EMPTY_SIGNATURE: "sign.pictureFailed",
  COPY_FULL: "sign.copyReceived",
  NOT_AUTHORISED_SIGNATORY: "signing.notListed",
  SIGNING_UNAVAILABLE: "sign.noWay",
};

function useSignError() {
  const { t } = useTranslation();
  return React.useCallback(
    (e: unknown): { message: string; code: boolean; stale: boolean } => {
      const why = e instanceof PublicApiError ? e.code : "";
      if (/^OTP_/.test(why)) {
        const key = `site.signing.otp.${why}`;
        const words = t(key);
        return { message: words === key ? t("site.signing.otp.OTP_INVALID") : words, code: true, stale: false };
      }
      const own = /FILE/.test(why) ? "sign.copyTypes" : OWN_WORDS[why];
      const stale = MOVED_ON.has(why) || (e instanceof PublicApiError && e.isNotFound);
      return { message: own ? t(`site.${own}`) : messageFor(e, t("site.signing.failed")), code: false, stale };
    },
    [t],
  );
}

type Shared = { data: SignPayload; link: SignLink; lang: SignLang; onChanged: () => void };

function Answer({ onPaper, ...shared }: Shared & { onPaper: () => void }) {
  const { t } = useTranslation();
  const [declining, setDeclining] = React.useState(false);
  const { cards } = shared.data.menu;
  return (
    <Card padded className="grid gap-4">
      <h2 className="text-title font-semibold tracking-tight">{t("site.sign.heading")}</h2>
      {declining ? (
        <DeclineFlow {...shared} onCancel={() => setDeclining(false)} />
      ) : cards.length ? (
        <SignFlow {...shared} onPaper={onPaper} onDecline={() => setDeclining(true)} />
      ) : (
        <Said tone="warn">{t("site.sign.noWay")}</Said>
      )}
    </Card>
  );
}

/** Sign: who (and how, when there is a choice), then the emailed code, then the mark. */
function SignFlow({ data, link, lang, onChanged, onPaper, onDecline }: Shared & { onPaper: () => void; onDecline: () => void }) {
  const { t } = useTranslation();
  const explain = useSignError();
  const { cards } = data.menu;
  const [step, setStep] = React.useState<"who" | "code" | "mark">("who");
  const [name, setName] = React.useState(data.signer.full_name);
  const [role, setRole] = React.useState(data.signer.party_role || "");
  const [way, setWay] = React.useState(data.menu.default || cards[0].preset_code);
  const [code, setCode] = React.useState("");
  const [verified, setVerified] = React.useState(Boolean(data.otp?.verified_at));
  // A code already sent (the page was opened again): ask for it, do not send another.
  const [sent, setSent] = React.useState(() => Boolean(data.otp && !data.otp.verified_at && new Date(data.otp.expires_at).getTime() > Date.now()));
  const [goesTo, setGoesTo] = React.useState(data.otp?.sent_to || data.signer.email_masked);
  // Whose code it is. Somebody else of the same company needs one of their own.
  const [codeFor, setCodeFor] = React.useState(data.signer.full_name);
  const [mark, setMark] = React.useState<{ image: string; picture: boolean } | null>(null);
  const [comments, setComments] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);

  const card = cards.find((c) => c.preset_code === way) || cards[0];
  const onPaperOnly = card.assurance_level === "WET";
  const drawn = card.visual_mark === "DRAWN";
  const { Pad, failed: noPad, retry: retryPad } = usePad(drawn && step !== "who");
  const nameFirst = useNameFirst(name);
  const listed = data.signer.listed_only === true;
  const theirs = !listed || name.trim().toLowerCase() === codeFor.trim().toLowerCase();
  const hasCode = sent && !verified && theirs && !onPaperOnly;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      const why = explain(e);
      setError(why.message);
      if (why.code) {
        setCode("");
        setVerified(false);
        setStep("code");
      }
      if (why.stale) onChanged();
    } finally {
      setBusy(false);
    }
  }

  const complete = () =>
    completeSigning(link, {
      preset_code: card.preset_code,
      full_name: name.trim(),
      party_role: role.trim(),
      ...(comments.trim() ? { comments: comments.trim() } : {}),
      ...(drawn && mark ? { mark_image_b64: mark.image, ...(mark.picture ? { mark_source: "UPLOADED" as const } : {}) } : {}),
      lang,
    });

  const send = async () => {
    const out = await sendCode(link, name.trim());
    if (out?.sent_to) setGoesTo(out.sent_to);
    setCodeFor(name);
    setVerified(false);
    setSent(true);
  };

  const begin = () =>
    run(async () => {
      if (onPaperOnly) {
        await complete();
        onPaper();
        return;
      }
      if (verified && theirs) {
        setStep("mark");
        return;
      }
      await send();
      setCode("");
      setStep("code");
    });

  const check = (typed: string) =>
    run(async () => {
      await checkCode(link, typed);
      setVerified(true);
      setStep("mark");
    });

  const resend = () =>
    run(async () => {
      await send();
      setCode("");
      setNote(t("site.signing.resent"));
    });

  const sign = () =>
    run(async () => {
      await complete();
      onChanged();
    });

  return (
    <div className="grid gap-4">
      {step === "who" ? (
        <>
          <Input {...nameFirst.field} label={t("site.signing.name")} hint={t("site.sign.nameHint")} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="name" required />
          <Input label={t("site.signing.role")} value={role} onChange={(e) => setRole(e.target.value)} maxLength={120} autoComplete="organization-title" />
          {cards.length > 1 ? (
            <fieldset className="grid gap-2">
              <legend className="field-label mb-1">{t("site.signing.how")}</legend>
              {cards.map((c) => (
                <label key={c.preset_code} className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input type="radio" name="sign-way" className="mt-1" value={c.preset_code} checked={card.preset_code === c.preset_code} onChange={() => setWay(c.preset_code)} />
                  <span>
                    <span className="font-semibold">{c.label}</span>
                    {c.blurb ? <span className="block text-muted-foreground">{c.blurb}</span> : null}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {verified && theirs && !onPaperOnly ? null : (
            <p className="text-sm text-muted-foreground">
              {onPaperOnly
                ? t("site.sign.paperBody")
                : listed
                  ? t("site.sign.codeGoesListed")
                  : t("site.sign.codeGoes", { email: data.signer.email_masked })}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {hasCode ? (
              <Button onClick={() => nameFirst.then(() => setStep("code"))} disabled={busy}>{t("site.sign.haveCode")}</Button>
            ) : null}
            <Button variant={hasCode ? "outline" : "default"} onClick={() => nameFirst.then(begin)} loading={busy}>
              {t(onPaperOnly ? "site.sign.paperGet" : verified && theirs ? "site.signing.next" : hasCode ? "site.signing.resend" : "site.signing.sendCode")}
            </Button>
            <Button variant="ghost" onClick={onDecline} disabled={busy}>{t("site.signing.decline")}</Button>
          </div>
        </>
      ) : step === "code" ? (
        <>
          <p className="text-sm">{t("site.signing.codeSent", { email: goesTo })}</p>
          <CodeInput
            value={code}
            onChange={(v) => {
              setCode(v);
              // The sixth digit is the answer: no second press is asked for.
              if (v.length === 6 && !busy) void check(v);
            }}
            disabled={busy}
            label={t("site.signing.codeLabel")}
            digitLabel={(n) => t("site.signing.digit", { n })}
            className="grid max-w-sm grid-cols-6 gap-2"
            inputClassName="field h-14 w-full px-0 text-center font-mono text-2xl font-semibold"
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void check(code)} disabled={code.length !== 6 || busy} loading={busy}>{t("site.sign.checkCode")}</Button>
            <Button variant="ghost" onClick={() => void resend()} disabled={busy}>{t("site.signing.resend")}</Button>
            <Button variant="ghost" onClick={() => setStep("who")} disabled={busy}>{t("common.back")}</Button>
          </div>
        </>
      ) : (
        <>
          {drawn ? (
            Pad ? (
              <Pad onMark={setMark} busy={busy} />
            ) : noPad ? (
              <div role="alert" className="space-y-3">
                <p>{t("site.sign.padFailed")}</p>
                <Button onClick={retryPad}>{t("common.retry")}</Button>
              </div>
            ) : (
              <div role="status" className="grid gap-2">
                <p className="text-sm text-muted-foreground">{t("site.sign.padWait")}</p>
                <Skeleton className="h-40 max-w-lg" />
              </div>
            )
          ) : (
            <div className="max-w-sm rounded-[var(--radius)] border border-border px-4 py-3" aria-hidden="true">
              <span className="block font-semibold">{name.trim()}</span>
              {role.trim() ? <span className="block text-sm text-muted-foreground">{role.trim()}</span> : null}
              <span className="mt-1 block text-xs text-muted-foreground">{dateFmt(new Date())}</span>
            </div>
          )}
          {data.takes_comments ? (
            <Textarea label={t("site.sign.comments")} hint={t("site.sign.commentsHint")} value={comments} onChange={(e) => setComments(e.target.value)} rows={3} maxLength={1000} />
          ) : null}
          <p className="text-sm text-muted-foreground">{t("site.sign.agree")}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void sign()} disabled={busy || (drawn && !mark)} loading={busy}>
              <CheckIcon size={18} />
              {t("site.sign.sign")}
            </Button>
            {/* The pad opens empty again, so what was drawn goes with it. */}
            <Button
              variant="ghost"
              onClick={() => {
                setMark(null);
                setStep("who");
              }}
              disabled={busy}
            >
              {t("common.back")}
            </Button>
          </div>
        </>
      )}
      {note ? <p role="status" className="text-sm text-muted-foreground">{note}</p> : null}
      {error ? <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">{error}</p> : null}
    </div>
  );
}

/** Decline: a reason from the list, and a line if they want. */
function DeclineFlow({ data, link, lang, onChanged, onCancel }: Shared & { onCancel: () => void }) {
  const { t } = useTranslation();
  const explain = useSignError();
  const [reason, setReason] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function send() {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await declineSigning(link, { reason_code: reason, ...(note.trim() ? { note: note.trim() } : {}), lang });
      onChanged();
    } catch (e) {
      const why = explain(e);
      setError(why.message);
      if (why.stale) onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <fieldset className="grid gap-2">
        <legend className="field-label">{t("site.signing.declineTitle")}</legend>
        {data.decline_reasons.map((r) => (
          <label key={r.reason_code} className="flex cursor-pointer items-center gap-2.5 text-sm">
            <input type="radio" name="decline-reason" value={r.reason_code} checked={reason === r.reason_code} onChange={() => setReason(r.reason_code)} />
            {r.label}
          </label>
        ))}
      </fieldset>
      <Textarea label={t("site.signing.declineNote")} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={400} />
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void send()} disabled={!reason || busy} loading={busy}>
          <CloseIcon size={18} />
          {t("site.sign.declineSend")}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>{t("site.signing.cancel")}</Button>
      </div>
      {error ? <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">{error}</p> : null}
    </div>
  );
}
