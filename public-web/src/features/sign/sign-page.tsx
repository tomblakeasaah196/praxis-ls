import * as React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
/* Side-effect import: registers `site.sign.*` as this chunk is evaluated,
   before anything here renders. */
import "@/components/signing/signing-i18n";
import "./sign-i18n";
import { DeclineFlow } from "@/components/signing/decline-flow";
import { useNameFirst } from "@/components/signing/name-first";
import { PaperPage, useSpeaks } from "@/components/signing/paper-page";
import { SignedBy, StampPreview } from "@/components/signing/signed-by";
import { SigningCode } from "@/components/signing/signing-code";
import { useRefusal, useStep } from "@/components/signing/use-step";
import { Choices, NameBox, RoleBox } from "@/components/signing/who";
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
import { getLang, tStatic } from "@/lib/i18n";
import { dateFmt } from "@/lib/format";
import { reportLater, withChunkReload } from "@/lib/report";
import { useDocumentMeta } from "@/lib/use-document-meta";
import { CheckIcon } from "@/components/ui/icons";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { DocumentPages, useDocumentPagesWords } from "@/components/document-pages";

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
        // Opened afresh it asks for a new code: the one typed is held here only (SIG-35).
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
 * 4. NOTHING SIGNS, AND NOTHING REFUSES (SIG-30), WITHOUT THE CODE, except paper, which is signed by hand, sent
 *    back from here, and confirmed by us (SIG-27). The code is typed once, kept
 *    in this page's memory and sent with the signature (SIG-35), so a page opened
 *    again asks for a new one. The server refuses regardless of this page.
 *
 * ── LANGUAGE ───────────────────────────────────────────────────────────────
 *
 * The reader's own choice (`?lang=`), else the language the server holds for
 * this signer, else the paper's. Where the company allows this paper one
 * language (LAN-02) the server answers in it, and no other is offered.
 */
export function SignPage() {
  const { t } = useTranslation();
  const { token = "" } = useParams();
  const [params] = useSearchParams();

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
  useSpeaks(speaks);
  const lang: SignLang = speaks || (getLang() === "en" ? "en" : "fr");

  const heading = data ? data.request.doc_type_label : t("site.sign.title");
  useDocumentMeta({ title: [heading, data?.request.doc_number].filter(Boolean).join(" · ") });

  const off = state.kind === "off";
  return (
    <PaperPage
      languages={data?.language_fixed ? [] : ["en", "fr"]}
      lang={lang}
      pdf={data && signingPdfUrl(link)}
      newTab
      loading={state.kind === "loading"}
      error={state.kind === "error" ? state.message : null}
      missing={{ title: t(off ? "site.sign.title" : "site.sign.unavailable"), hint: t(off ? "site.sign.noWay" : "site.sign.unavailableHint") }}
    >
      {data ? <SignView data={data} link={link} lang={lang} onChanged={() => setNonce((n) => n + 1)} /> : null}
    </PaperPage>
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
  const words = useDocumentPagesWords();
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

/** Emails the code for something other than signing, and says where it went. */
const codeFor = ({ data, link }: { data: SignPayload; link: SignLink }, purpose: "decline" | "copy") => async (name: string) =>
  (await sendCode(link, name, purpose))?.sent_to || data.signer.email_masked;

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
        signer={data.signer.full_name}
        ask={codeFor({ data, link }, "copy")}
        explain={explain}
        onDone={() => {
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
      {signed ? <SignedBy name={signed.name} role={signed.role} at={signed.signed_at} code={signed.verify_code} test={test} /> : null}
      <p className="text-sm text-muted-foreground">{t("site.sign.signedNote")}</p>
    </Card>
  );
}

/** The paper is no longer what was on screen: read it again. */
const MOVED_ON = /^(ALREADY_|REQUEST_CLOSED|DOCUMENT_AMENDED|PRESET_NOT_ALLOWED|NOT_ON_PAPER|COPY_FULL|NOT_FOUND)/;
/** Refusals the page words itself, by the key of `site` that says it. */
const OWN_WORDS: Record<string, string> = {
  EMPTY_SIGNATURE: "sign.pictureFailed",
  COPY_FULL: "sign.copyReceived",
  NOT_AUTHORISED_SIGNATORY: "signing.notListed",
  SIGNING_UNAVAILABLE: "sign.noWay",
};
const ownWords = (why: string) => (/FILE/.test(why) ? "sign.copyTypes" : OWN_WORDS[why]);
const useSignError = () => useRefusal(ownWords, MOVED_ON);

type Shared = { data: SignPayload; link: SignLink; lang: SignLang; onChanged: () => void };

function Answer({ onPaper, ...shared }: Shared & { onPaper: () => void }) {
  const { t } = useTranslation();
  const explain = useSignError();
  const [declining, setDeclining] = React.useState(false);
  const { data, link, lang, onChanged } = shared;
  const { cards } = data.menu;
  return (
    <Card padded className="grid gap-4">
      <h2 className="text-title font-semibold tracking-tight">{t("site.sign.heading")}</h2>
      {declining ? (
        <DeclineFlow
          reasons={data.decline_reasons}
          signer={data.signer.full_name}
          send={t("site.sign.declineSend")}
          ask={codeFor(shared, "decline")}
          decline={(answer) => declineSigning(link, { ...answer, lang })}
          explain={explain}
          onDone={onChanged}
          onStale={onChanged}
          onCancel={() => setDeclining(false)}
        />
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
  /** `code` was accepted on this page, which signs with it. */
  const [verified, setVerified] = React.useState(false);
  // A code already sent (the page was opened again): ask for it, do not send another.
  const [sent, setSent] = React.useState(() => Boolean(data.otp && new Date(data.otp.expires_at).getTime() > Date.now()));
  const [goesTo, setGoesTo] = React.useState(data.otp?.sent_to || data.signer.email_masked);
  // Whose code it is. Somebody else of the same company needs one of their own.
  const [codeFor, setCodeFor] = React.useState(data.signer.full_name);
  const [mark, setMark] = React.useState<{ image: string; picture: boolean } | null>(null);
  const [comments, setComments] = React.useState("");

  const card = cards.find((c) => c.preset_code === way) || cards[0];
  const onPaperOnly = card.assurance_level === "WET";
  const drawn = card.visual_mark === "DRAWN";
  const { Pad, failed: noPad, retry: retryPad } = usePad(drawn && step !== "who");
  const nameFirst = useNameFirst(name);
  const listed = data.signer.listed_only === true;
  const theirs = !listed || name.trim().toLowerCase() === codeFor.trim().toLowerCase();
  const hasCode = sent && !verified && theirs && !onPaperOnly;

  const { busy, run, setNote, says } = useStep(explain, onChanged, () => {
    setCode("");
    setVerified(false);
    setMark(null);
    setStep("code");
  });

  const complete = () =>
    completeSigning(link, {
      code: code || undefined,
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
      setCode(typed);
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
          <NameBox field={nameFirst.field} value={name} onChange={setName} hint={t("site.sign.nameHint")} />
          <RoleBox value={role} onChange={setRole} />
          {cards.length > 1 ? (
            <Choices name="sign-way" title={t("site.signing.how")} options={cards.map((c) => ({ key: c.preset_code, label: c.label, about: c.blurb }))} value={card.preset_code} onChange={setWay} />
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
          <SigningCode
            sentTo={goesTo}
            value={code}
            onChange={(v) => {
              setCode(v);
              // The sixth digit is the answer: no second press is asked for.
              if (v.length === 6 && !busy) void check(v);
            }}
            disabled={busy}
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
            <StampPreview name={name.trim()} role={role.trim()} />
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
      {says}
    </div>
  );
}
