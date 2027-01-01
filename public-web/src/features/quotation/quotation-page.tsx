import * as React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
/* Side-effect import: registers `site.quotation.*` as this chunk is evaluated,
   before anything here renders. */
import "@/components/signing/signing-i18n";
import "./quotation-i18n";
import { DeclineFlow } from "@/components/signing/decline-flow";
import { useNameFirst } from "@/components/signing/name-first";
import { PaperPage, useSpeaks, type PaperLang } from "@/components/signing/paper-page";
import { SignedBy, StampPreview } from "@/components/signing/signed-by";
import { SigningCode } from "@/components/signing/signing-code";
import { useRefusal, useStep } from "@/components/signing/use-step";
import { NameBox, RoleBox } from "@/components/signing/who";
import {
  getQuotation,
  getQuotationPages,
  quotationPdfUrl,
  startAccept,
  resendCode,
  completeAccept,
  confirmAccept,
  declineQuotation,
  startDecline,
  sendShipmentAnswers,
  type PublicQuotation,
  type ShipmentAnswers,
  type QuotationLang,
  type QuotationSignature,
  type SignCard,
  type SigningStart,
} from "@/lib/quotation-api";
import { PublicApiError, messageFor } from "@/lib/api";
import { getLang, setLang, tStatic } from "@/lib/i18n";
import { dateFmt, money } from "@/lib/format";
import { CheckIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { DateField } from "@/components/ui/date-field";
import { OriginQuestion } from "@/components/ui/origin-question";
import { NO_ORIGIN, originAnswer, type OriginAsked } from "@/lib/origin";
import { Pill, type Tone } from "@/components/ui/pill";
import { DocumentPages, useDocumentPagesWords } from "@/components/document-pages";
import { useDocumentMeta } from "@/lib/use-document-meta";
/* The pad the portal signs with, reused rather than copied, as the six boxes of
   the emailed code are (signing-code.tsx). It takes the page's own words and the
   site's look as props, so the portal's dictionary and stylesheet stay in the
   portal's chunk. */
import { SignaturePad } from "@/features/portal/ui/signature-pad";

/** The quotation's language as the site writes it. */
const spoken = (l: QuotationLang): PaperLang => (l === "FR" ? "fr" : "en");

/**
 * `/q/:token`: a quotation sent to one recipient, the public link of the lean
 * revamp (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.4 "The link", §3.8). It
 * replaces the proposal page; `/proposal/:token` and `/proposals/:token`
 * redirect here, and an old proposal token opens the quotation it became.
 *
 * ── THE DOCUMENT IS THE PDF ────────────────────────────────────────────────
 *
 * The page shows the PDF's own pages, drawn by the server, so a reader who
 * downloads it and a reader who scrolls the page read one document, on a phone
 * too. The page speaks the quotation's language: it was written for this
 * reader, whatever the website's own visitors get.
 *
 * ── TWO ANSWERS, ONLY WHILE IT IS OPEN ─────────────────────────────────────
 *
 * Accept: a name and a role, then the code emailed to the address the
 * quotation was sent to, then a stamp or a drawn mark (the signature
 * programme). Where the tenant offers no e-signature, a named, confirmed
 * accept stands in, and is never called a signature. Decline: a reason from
 * the list, a line, and the same name and code (SIG-30). Anything but SENT and in date reads as what it is,
 * with no buttons. An answer shows at once, before the page reads itself again.
 *
 * ── THE TOKEN IS THE CREDENTIAL ────────────────────────────────────────────
 *
 * Unknown, revoked, expired-link and draft are one 404, and every 404 is the
 * same calm page: ask your contact for an updated link. No sign-in prompt.
 */
export function QuotationPage() {
  const { t } = useTranslation();
  const { token: raw = "" } = useParams();
  const token = decodeURIComponent(raw);
  const [params] = useSearchParams();

  // `?lang=` is the reader asking for the other language of THIS document;
  // without it, the site's. The server decides what it can produce.
  const asked = params.get("lang");
  const requested: QuotationLang = String(asked || getLang()).toUpperCase() === "FR" ? "FR" : "EN";
  React.useEffect(() => {
    if (asked) setLang(spoken(requested));
  }, [asked, requested]);

  const [state, setState] = React.useState<
    { kind: "loading" } | { kind: "found"; q: PublicQuotation } | { kind: "gone" } | { kind: "error"; message: string }
  >({ kind: "loading" });
  const [nonce, setNonce] = React.useState(0);
  /** The quotation changed: show what is known now, and read it again. */
  const changed = React.useCallback((now?: (q: PublicQuotation) => PublicQuotation) => {
    if (now) setState((s) => (s.kind === "found" ? { kind: "found", q: now(s.q) } : s));
    setNonce((n) => n + 1);
  }, []);

  React.useEffect(() => {
    let alive = true;
    getQuotation(token, requested)
      .then((data) => {
        if (!alive) return;
        setState(data && data.quotation ? { kind: "found", q: data } : { kind: "gone" });
      })
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof PublicApiError && e.isNotFound) setState({ kind: "gone" });
        else setState({ kind: "error", message: messageFor(e, tStatic("errors.loadFailed")) });
      });
    return () => {
      alive = false;
    };
  }, [token, requested, nonce]);

  const q = state.kind === "found" ? state.q : null;
  const lang = spoken(q ? q.language : requested);
  useSpeaks(q && lang);
  const languages = q ? q.languages.map(spoken) : [];
  useDocumentMeta({
    title: q ? [q.quotation.title, q.quotation.doc_number].filter(Boolean).join(" · ") || t("site.quotation.title") : t("site.quotation.title"),
  });

  return (
    <PaperPage
      languages={languages}
      lang={lang}
      pdf={q && quotationPdfUrl(token, q.language)}
      loading={state.kind === "loading"}
      error={state.kind === "error" ? state.message : null}
      missing={{ title: t("site.quotation.unavailable"), hint: t("site.quotation.unavailableHint") }}
    >
      {q ? <QuotationView q={q} token={token} onChanged={changed} /> : null}
    </PaperPage>
  );
}

const TONE: Record<string, Tone> = { SENT: "blue", ACCEPTED: "ok", CONVERTED: "ok", REJECTED: "mute", EXPIRED: "mute" };

function QuotationView({
  q,
  token,
  onChanged,
}: {
  q: PublicQuotation;
  token: string;
  onChanged: (now?: (q: PublicQuotation) => PublicQuotation) => void;
}) {
  const { t } = useTranslation();
  const words = useDocumentPagesWords();
  const d = q.quotation;
  const side = React.useRef<HTMLElement>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  /** The client accepted on this visit: the shipment questions come next (E2E-37). */
  const [starting, setStarting] = React.useState(false);
  const total = d.totals && Number.isFinite(d.totals.ttc) ? d.totals : null;
  const asked = starting || q.asks_origin ? "ship.title" : q.open ? "goToAnswer" : null;

  const answered = (status: PublicQuotation["quotation"]["status"], signature: QuotationSignature | null, say: string) => {
    setSaid(say);
    onChanged((was) => ({ ...was, open: false, signature: signature || was.signature, quotation: { ...was.quotation, status } }));
  };

  return (
    <article className="quotation">
      <header className="grid gap-2">
        {d.doc_number ? <p className="eyebrow">{d.doc_number}</p> : null}
        <h1 className="text-balance font-display text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">
          {d.title || d.doc_number || t("site.quotation.title")}
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
          <Pill tone={TONE[d.status] || "mute"}>
            <>{t(`site.quotation.status.${d.status in TONE ? d.status : "SENT"}`)}</>
          </Pill>
          {d.status === "SENT" && d.valid_until ? (
            <span className="text-sm text-muted-foreground">{t("site.quotation.validUntil", { date: dateFmt(d.valid_until) })}</span>
          ) : null}
          {d.version > 1 ? <span className="text-sm text-muted-foreground">{t("site.quotation.version", { n: d.version })}</span> : null}
        </div>
        {total ? (
          <p className="mt-2">
            <span className="block text-sm text-muted-foreground">{t("site.quotation.total")}</span>
            <span className="block font-display text-2xl font-semibold tabular-nums tracking-tight">{money(total.ttc, d.currency)}</span>
          </p>
        ) : null}
        {/* On a phone the paper comes first and may be long: one tap to what is asked. */}
        {asked ? (
          <div className="mt-1 lg:hidden">
            <Button size="sm" onClick={() => side.current?.scrollIntoView({ block: "start" })}>
              {t(`site.quotation.${asked}`)}
            </Button>
          </div>
        ) : null}
      </header>

      <DocumentPages
        load={() => getQuotationPages(token, q.language)}
        stamp={`${q.language}:${d.status}:${d.version}:${q.signature?.verify_code || ""}`}
        words={words}
        downloadHref={quotationPdfUrl(token, q.language)}
      />

      <aside ref={side} className="quotation-side grid gap-4">
        {/* Good news is green whatever the company's colours: a tint of a red or an orange brand reads as an error. */}
        {said ? (
          <p role="status" className={`rounded-[var(--radius)] px-4 py-3 text-sm font-medium ${d.status === "REJECTED" ? "bg-muted" : "st-ok"}`}>
            {said}
          </p>
        ) : null}
        {q.signature ? (
          <Card padded>
            <SignedBy name={q.signature.signer_name} role={q.signature.signer_role} at={q.signature.signed_at} code={q.signature.verify_code} />
          </Card>
        ) : null}
        {d.status === "REJECTED" && d.decline_reason ? <p className="text-sm text-muted-foreground">{d.decline_reason}</p> : null}
        {/* Asked on a later visit too, for as long as nobody knows where the goods leave from. */}
        {starting || q.asks_origin ? (
          <Card padded>
            <ShipmentStep
              token={token}
              lang={q.language}
              origin={q.asks_origin || null}
              onDone={(sent) => {
                setStarting(false);
                if (!sent) return;
                setSaid(t("site.quotation.ship.sent"));
                onChanged((was) => ({ ...was, asks_origin: null }));
              }}
            />
          </Card>
        ) : q.open ? (
          <Answer
            q={q}
            token={token}
            onAccepted={(signature) => {
              setStarting(true);
              answered("ACCEPTED", signature, t("site.quotation.accepted"));
            }}
            onDeclined={() => answered("REJECTED", null, t("site.quotation.declined"))}
            onStale={() => onChanged()}
          />
        ) : null}
        {d.contact ? <ContactCard contact={d.contact} /> : null}
      </aside>
    </article>
  );
}

/** Who to ask before answering: the person the document names, one tap away. */
function ContactCard({ contact }: { contact: NonNullable<PublicQuotation["quotation"]["contact"]> }) {
  const { t } = useTranslation();
  const link = "block break-words text-sm font-medium text-primary-ink underline-offset-2 hover:underline";
  return (
    <Card padded>
      <p className="text-sm text-muted-foreground">{t("site.quotation.contact")}</p>
      {contact.name ? <p className="font-semibold">{contact.name}</p> : null}
      <div className="mt-1 grid gap-1">
        {contact.phone ? <a className={link} href={`tel:${contact.phone.replace(/[^+\d]/g, "")}`}>{contact.phone}</a> : null}
        {contact.email ? <a className={link} href={`mailto:${contact.email}`}>{contact.email}</a> : null}
      </div>
    </Card>
  );
}

/** After these the offer is no longer open: read it again. */
const MOVED_ON = /^(QUOTATION_|NOT_FOUND)/;
/** Refusals the page words itself, by the key of `site` that says it. */
const OWN_WORDS: Record<string, string> = {
  NOT_AUTHORISED_SIGNATORY: "signing.notListed",
  SIGNING_UNAVAILABLE: "quotation.signingUnavailable",
  QUOTATION_ANSWERED: "quotation.answeredAlready",
  QUOTATION_EXPIRED: "quotation.expired",
  NOT_FOUND: "quotation.expired",
};
const ownWords = (why: string) => OWN_WORDS[why];
/** A failed answer, in the page's words: a code problem, an answer that came first, or the generic one. */
const useAnswerError = () => useRefusal(ownWords, MOVED_ON);

function Answer({
  q,
  token,
  onAccepted,
  onDeclined,
  onStale,
}: {
  q: PublicQuotation;
  token: string;
  onAccepted: (signature: QuotationSignature | null) => void;
  onDeclined: () => void;
  onStale: () => void;
}) {
  const { t } = useTranslation();
  const explain = useAnswerError();
  const [mode, setMode] = React.useState<"accept" | "decline" | null>(null);
  return (
    <Card padded className="grid gap-4">
      <h2 className="text-title font-semibold tracking-tight">{t("site.quotation.answer")}</h2>
      {/* E2E-04: the tenant signs online but this server cannot right now. Said
          plainly, with what to do instead, and no button that would fail. */}
      {q.signing.unavailable ? (
        <p role="status" className="st-warn rounded-[var(--radius)] px-4 py-3 text-sm">
          {t("site.quotation.signingUnavailable")}
        </p>
      ) : mode === null ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setMode("accept")}>
            <CheckIcon size={18} />
            {t("site.quotation.accept")}
          </Button>
          <Button variant="outline" onClick={() => setMode("decline")}>
            {t("site.signing.decline")}
          </Button>
        </div>
      ) : mode === "accept" ? (
        <AcceptFlow q={q} token={token} onCancel={() => setMode(null)} onDone={onAccepted} onStale={onStale} />
      ) : (
        <DeclineFlow
          reasons={q.decline_reasons}
          send={t("site.quotation.declineSend")}
          ask={q.signing.available ? async (name) => (await startDecline(token, q.language, name)).sent_to : undefined}
          decline={(answer) => declineQuotation(token, q.language, answer)}
          explain={explain}
          onDone={onDeclined}
          onStale={onStale}
          onCancel={() => setMode(null)}
        />
      )}
    </Card>
  );
}

/**
 * Accept. Who first (a name, a role); then, where the tenant offers an
 * e-signature, the emailed code and the mark; otherwise the named confirm.
 */
function AcceptFlow({
  q,
  token,
  onCancel,
  onDone,
  onStale,
}: {
  q: PublicQuotation;
  token: string;
  onCancel: () => void;
  onDone: (signature: QuotationSignature | null) => void;
  onStale: () => void;
}) {
  const { t } = useTranslation();
  const explain = useAnswerError();
  const lang = q.language;
  const signs = q.signing.available;
  const [step, setStep] = React.useState<"who" | "code" | "mark">("who");
  const [name, setName] = React.useState("");
  const [role, setRole] = React.useState("");
  const [start, setStart] = React.useState<SigningStart | null>(null);
  const [code, setCode] = React.useState("");
  const offer: SignCard[] = start && start.cards.length ? start.cards : q.signing.cards;
  const [card, setCard] = React.useState<SignCard["preset_code"]>(offer[0]?.preset_code || "STAMP");
  const [mark, setMark] = React.useState<string | null>(null);

  const who = { full_name: name.trim(), role: role.trim() || null };
  const nameFirst = useNameFirst(name);

  const { busy, run, setNote, says } = useStep(explain, onStale, () => {
    setCode("");
    setStep("code");
  });

  const begin = () =>
    run(async () => {
      if (!signs) {
        await confirmAccept(token, lang, who);
        onDone(null);
        return;
      }
      const s = await startAccept(token, lang, who);
      setStart(s);
      const first = (s.cards.length ? s.cards : q.signing.cards)[0];
      if (first) setCard(first.preset_code);
      setStep("code");
    });

  const resend = () =>
    run(async () => {
      await resendCode(token, lang, who.full_name);
      setNote(t("site.signing.resent"));
    });

  const sign = () =>
    run(async () => {
      const done = await completeAccept(token, lang, {
        code,
        preset_code: card,
        ...who,
        ...(card === "DRAWN" && mark ? { mark_image_b64: mark } : {}),
      });
      onDone(done.signature);
    });

  return (
    <div className="grid gap-4">
      {step === "who" ? (
        <>
          {/* Beside the paper the column is narrow: a whole name needs its full width. */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
            <NameBox field={nameFirst.field} value={name} onChange={setName} />
            <RoleBox value={role} onChange={setRole} />
          </div>
          {!signs ? <p className="text-sm text-muted-foreground">{t("site.quotation.confirmBody")}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => nameFirst.then(begin)} loading={busy}>
              {signs ? t("site.signing.sendCode") : t("site.quotation.confirm")}
            </Button>
            <Button variant="ghost" onClick={onCancel} disabled={busy}>
              {t("site.signing.cancel")}
            </Button>
          </div>
        </>
      ) : step === "code" ? (
        <>
          <SigningCode
            sentTo={start?.signer.email_masked || ""}
            value={code}
            onChange={setCode}
            disabled={busy}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setStep("mark")} disabled={code.length !== 6 || busy}>
              {t("site.signing.next")}
            </Button>
            <Button variant="ghost" onClick={() => void resend()} disabled={busy}>
              {t("site.signing.resend")}
            </Button>
            <Button variant="ghost" onClick={onCancel} disabled={busy}>
              {t("site.signing.cancel")}
            </Button>
          </div>
        </>
      ) : (
        <>
          {offer.length > 1 ? (
            <div role="group" aria-label={t("site.signing.how")} className="flex flex-wrap gap-2">
              {offer.map((c) => (
                <Button key={c.preset_code} variant={card === c.preset_code ? "default" : "outline"} size="sm" aria-pressed={card === c.preset_code} onClick={() => setCard(c.preset_code)}>
                  {t(`site.quotation.card.${c.preset_code}`)}
                </Button>
              ))}
            </div>
          ) : null}
          {card === "DRAWN" ? (
            <div>
              <p className="field-label">{t("site.signing.draw")}</p>
              <SignaturePad
                onChange={setMark}
                label={t("site.signing.draw")}
                clearLabel={t("site.signing.clear")}
                padClassName="relative max-w-lg overflow-hidden rounded-[var(--radius)] border border-dashed border-border bg-white"
                lineClassName="pointer-events-none absolute inset-x-[18px] bottom-[34px] h-px bg-border"
                clearClassName="mt-1 text-sm font-semibold text-primary-ink underline-offset-2 hover:underline"
              />
            </div>
          ) : (
            <StampPreview name={who.full_name} role={role.trim()} />
          )}
          <p className="text-sm text-muted-foreground">{t("site.quotation.agree")}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void sign()} disabled={busy || (card === "DRAWN" && !mark)} loading={busy}>
              <CheckIcon size={18} />
              {t("site.quotation.sign")}
            </Button>
            <Button variant="ghost" onClick={() => setStep("code")} disabled={busy}>
              {t("common.back")}
            </Button>
          </div>
        </>
      )}
      {says}
    </div>
  );
}

/**
 * After accepting: three optional questions that start the operations file
 * (E2E-37, owner answer 12). When the cargo is ready, and a name and a phone
 * at pickup and at delivery. The acceptance stands whatever happens here: a
 * failed send says so and lets them try again.
 *
 * With `origin`, one more question comes first and wants an answer: where the
 * goods leave from (OPS-13). "I do not know it yet" is one, so there is no Skip.
 */
function ShipmentStep({
  token,
  lang,
  origin,
  onDone,
}: {
  token: string;
  lang: PublicQuotation["language"];
  origin: OriginAsked | null;
  onDone: (sent: boolean) => void;
}) {
  const { t } = useTranslation();
  const [from, setFrom] = React.useState(NO_ORIGIN);
  const [missing, setMissing] = React.useState(false);
  const [v, setV] = React.useState({
    cargo_ready_date: "",
    pickup_contact_name: "",
    pickup_contact_phone: "",
    delivery_contact_name: "",
    delivery_contact_phone: "",
  });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: keyof ShipmentAnswers) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const leaves = origin ? originAnswer(from) : null;
  const given: ShipmentAnswers = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x !== "")), ...leaves };
  const any = Object.keys(given).length > 0;

  async function send() {
    if (origin && !leaves) {
      setMissing(true);
      document.getElementById("ship-origin")?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await sendShipmentAnswers(token, lang, given);
      onDone(true);
    } catch (e) {
      setError(messageFor(e, t("site.signing.failed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div>
        <h3 className="font-semibold tracking-tight">{t("site.quotation.ship.title")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">{origin ? t("site.quotation.ship.bodyAsked") : t("site.quotation.ship.body")}</p>
      </div>
      {origin ? <OriginQuestion id="ship-origin" asked={origin} value={from} onChange={setFrom} missing={missing} /> : null}
      <div className="grid gap-1.5 sm:max-w-xs">
        <label htmlFor="ship-ready" className="field-label">{t("site.quotation.ship.ready")}</label>
        <DateField
          id="ship-ready"
          value={v.cargo_ready_date}
          onChange={(iso) => setV((s) => ({ ...s, cargo_ready_date: iso }))}
          placeholder={t("site.quotation.ship.datePlaceholder")}
          calendarLabel={t("site.quotation.ship.calendar")}
          inputClassName="field"
        />
      </div>
      {(["pickup", "delivery"] as const).map((end) => (
        <fieldset key={end} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <legend className="field-label mb-1">{t(`site.quotation.ship.${end}`)}</legend>
          <Input label={t("site.quotation.ship.name")} value={v[`${end}_contact_name`]} onChange={set(`${end}_contact_name`)} maxLength={120} autoComplete="off" />
          <Input label={t("site.quotation.ship.phone")} type="tel" value={v[`${end}_contact_phone`]} onChange={set(`${end}_contact_phone`)} maxLength={40} autoComplete="off" />
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void send()} disabled={(!any && !origin) || busy} loading={busy}>
          {t("site.quotation.ship.send")}
        </Button>
        {origin ? null : (
          <Button variant="ghost" onClick={() => onDone(false)} disabled={busy}>
            {t("site.quotation.ship.skip")}
          </Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
