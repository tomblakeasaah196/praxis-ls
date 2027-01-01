/**
 * Answering an offer: the sheets behind Accept and Decline, and the card that
 * says who signed. Every offer is a quotation since the lean revamp (§3.8),
 * and quotation.tsx is the one page that uses them; they live apart from it so
 * the page reads as the document and these as the two answers.
 *
 *   · DECLINE, with a reason from a short list (sales reads one vocabulary
 *     wherever a client said no) and a line of their own if they want, and the
 *     same name and code as accepting takes (SIG-30);
 *   · ACCEPT AND SIGN: a code to the email on file, then a stamp with their
 *     name or a signature drawn with a finger. That is an e-signature the
 *     tenant's verification portal can answer for (the signature programme,
 *     doc/SIGNATURE_ENGINEERING_GUIDE.md), not a click that "counts as" one.
 *
 * The public link `/q/<token>` answers the same offer through the same two
 * pieces underneath (ui/code-input.tsx, ui/signature-pad.tsx).
 */
import * as React from "react";
import { useTranslation } from "react-i18next";
import {
  portalQuotationSignStart,
  portalQuotationSignResend,
  portalQuotationSignComplete,
  portalQuotationDeclineStart,
  portalQuotationDecline,
  type OfferSignature,
  type SigningStart,
  type SignCard,
  type DeclineReason,
} from "@/lib/portal-api";
import { getLang } from "@/lib/i18n";
import { dateFmt } from "@/lib/format";
import { cn } from "@/lib/cn";
import { usePortal } from "../lib/portal-context";
import { Sheet, IconDisc, TextField, TextArea, useToast, errorText, Busy, InfoButton, StepDots } from "../ui/kit";
import { CheckIcon, CloseIcon, ShieldIcon, MailIcon, RefreshIcon } from "../ui/icons";
import { CodeInput } from "../ui/code-input";
import { SignaturePad } from "../ui/signature-pad";

/** "Signed by Marie Nguema, Finance · 28/09/2026", and the code that verifies it. */
export function SignedCard({ sig }: { sig: OfferSignature }) {
  const { t } = useTranslation();
  return (
    <div className="mt-5 flex items-start gap-3 rounded-[18px] border border-[var(--pt-line)] p-4">
      <IconDisc tone="ok" size={40}>
        <ShieldIcon size={20} />
      </IconDisc>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-foreground">{t("portal.answer.sign.signedBy", { name: sig.signer_name })}</p>
        <p className="truncate text-sm text-muted-foreground">{[sig.signer_role, dateFmt(sig.signed_at)].filter(Boolean).join(" · ")}</p>
        {sig.verify_code ? (
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
            <span>{t("portal.answer.sign.verify")}</span>
            <span className="pt-mono font-semibold text-foreground">{sig.verify_code}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Where the code went, its six boxes, and another one on a press: to sign, and to decline (SIG-30). */
function CodeStep({ sentTo, code, onCode, busy, onResend }: { sentTo: string; code: string; onCode: (v: string) => void; busy: boolean; onResend: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="mt-4">
      <div className="flex items-start gap-3">
        <IconDisc tone="brand" size={40}>
          <MailIcon size={20} />
        </IconDisc>
        <p className="min-w-0 text-[0.95rem] text-foreground">{t("portal.answer.sign.sentTo", { email: sentTo })}</p>
      </div>
      <CodeInput value={code} onChange={onCode} disabled={busy} label={t("portal.answer.sign.codeLabel")} />
      <button type="button" className="pt-btn pt-btn-ghost pt-btn-sm mt-3" onClick={onResend} disabled={busy}>
        <RefreshIcon size={16} />
        {t("portal.answer.sign.resend")}
      </button>
    </div>
  );
}

/* Both sheets are mounted when they are opened, so each opening starts afresh. */

/** One press at a time, and what went wrong with it. `onFail` is for a step that has to come back. */
function useRun(onFail: (code: string) => void) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
      onFail((e as { code?: string }).code || "");
    } finally {
      setBusy(false);
    }
  };
  const says = error ? (
    <p role="alert" className="mt-4 text-sm font-medium text-[rgb(var(--bad))]">
      {error}
    </p>
  ) : null;
  return { busy, run, says, clear: () => setError("") };
}

/* ── accept and sign ─────────────────────────────────────────────────────── */

/**
 * Three steps. Who is signing, because only somebody the company named may
 * (SIG-23); then the code, sent to that person's own address and shown masked;
 * then the mark: a stamp with their name and role, or a signature drawn with a
 * finger. One request signs and accepts; a wrong code comes back to the code
 * step with the reason.
 */
export function SignSheet({
  id,
  cards,
  title,
  agree,
  onClose,
  onDone,
}: {
  id: string;
  cards: SignCard[];
  title: string;
  /** What signing agrees to, in the document's own words. */
  agree: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const lang = getLang();
  const [step, setStep] = React.useState(0);
  const [start, setStart] = React.useState<SigningStart | null>(null);
  // Whose code it is: another name asks for another code.
  const [startedFor, setStartedFor] = React.useState("");
  const [code, setCode] = React.useState("");
  const [card, setCard] = React.useState<SignCard["preset_code"]>("STAMP");
  const [name, setName] = React.useState(usePortal().me.portal_user.full_name || "");
  const [role, setRole] = React.useState("");
  const [mark, setMark] = React.useState<string | null>(null);
  const { busy, run, says, clear } = useRun((why) => {
    // A code problem is fixed on the code step.
    if (/^OTP_/.test(why)) {
      setCode("");
      setStep(1);
    }
  });

  const who = { full_name: name.trim() };

  async function begin() {
    if (start && startedFor === who.full_name) {
      setStep(1);
      return;
    }
    await run(async () => {
      const s = await portalQuotationSignStart(id, lang, who);
      setStart(s);
      setStartedFor(who.full_name);
      setCode("");
      const first = (s.cards.length ? s.cards : cards)[0];
      if (first) setCard(first.preset_code);
      setStep(1);
    });
  }

  const resend = () =>
    run(async () => {
      const r = await portalQuotationSignResend(id, lang, who);
      setStart((s) => (s ? { ...s, otp: r.otp } : s));
      toast(t("portal.answer.sign.resent"));
    });

  const sign = () =>
    run(async () => {
      await portalQuotationSignComplete(id, lang, {
        code,
        preset_code: card,
        full_name: who.full_name,
        party_role: role.trim() || undefined,
        ...(card === "DRAWN" && mark ? { mark_image_b64: mark } : {}),
      });
      onDone();
    });

  const offer = start?.cards.length ? start.cards : cards;
  const ready = [who.full_name.length >= 2, code.length === 6 && !!start, card !== "DRAWN" || !!mark][step];
  const next = () => {
    if (step === 0) return void begin();
    if (step === 2) return void sign();
    clear();
    setStep(2);
  };

  return (
    <Sheet
      open
      onClose={onClose}
      full
      title={t(["portal.answer.sign.who", "portal.answer.sign.step1", "portal.answer.sign.step2"][step])}
      footer={
        <div className="flex items-center gap-3">
          {step > 0 ? (
            <button type="button" className="pt-btn pt-btn-ghost" onClick={() => setStep(step - 1)} disabled={busy}>
              {t("portal.common.back")}
            </button>
          ) : null}
          <button type="button" className="pt-btn pt-btn-primary flex-1" disabled={!ready || busy} onClick={next}>
            <Busy busy={busy}>{step === 2 ? <CheckIcon size={20} /> : null}</Busy>
            <span>{t(["portal.answer.sign.sendCode", "portal.common.next", "portal.answer.sign.submit"][step])}</span>
          </button>
        </div>
      }
    >
      <StepDots count={3} at={step} label={t("portal.pay.progress", { step: step + 1, total: 3 })} />
      <p className="mt-4 truncate text-sm font-semibold text-muted-foreground">{title}</p>

      {step === 0 ? (
        <div className="mt-4 grid gap-4">
          <TextField label={t("portal.answer.sign.name")} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="name" />
          <TextField label={t("portal.answer.sign.role")} value={role} onChange={(e) => setRole(e.target.value)} maxLength={120} placeholder={t("portal.answer.sign.rolePlaceholder")} autoComplete="organization-title" />
          <p className="text-sm text-muted-foreground">{t("portal.answer.sign.whoHint")}</p>
        </div>
      ) : step === 1 ? (
        start ? <CodeStep sentTo={start.signer.email_masked} code={code} onCode={setCode} busy={busy} onResend={() => void resend()} /> : null
      ) : (
        <div className="mt-4 grid gap-4">
          {offer.length > 1 ? (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label={t("portal.answer.sign.how")}>
              {offer.map((c) => (
                <button key={c.preset_code} type="button" className="pt-chip !h-auto flex-col !gap-1 !py-3" aria-pressed={card === c.preset_code} onClick={() => setCard(c.preset_code)}>
                  <span className="text-sm font-semibold">{t(`portal.answer.sign.card.${c.preset_code}`)}</span>
                </button>
              ))}
            </div>
          ) : null}
          {card === "DRAWN" ? (
            <div>
              <p className="pt-label">{t("portal.answer.sign.draw")}</p>
              <SignaturePad onChange={setMark} label={t("portal.answer.sign.draw")} />
            </div>
          ) : (
            <div className="pt-sign-stamp" aria-hidden="true">
              <span className="block text-[1.05rem] font-bold text-foreground">{who.full_name}</span>
              {role.trim() ? <span className="block text-sm text-muted-foreground">{role.trim()}</span> : null}
              <span className="pt-num mt-1 block text-xs text-muted-foreground">{dateFmt(new Date())}</span>
            </div>
          )}
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <span className="min-w-0 flex-1">{agree}</span>
            <InfoButton title={t("portal.answer.sign.aboutTitle")} label={t("portal.answer.sign.aboutTitle")}>
              <p className="text-[0.95rem] leading-relaxed text-muted-foreground">{t("portal.answer.sign.about")}</p>
            </InfoButton>
          </p>
        </div>
      )}

      {says}
    </Sheet>
  );
}

/* ── decline ─────────────────────────────────────────────────────────────── */

/** Accepting is signing (`coded`), so declining takes the name and the code too (SIG-30). Elsewhere the reason is enough. */
export function DeclineSheet({
  id,
  coded,
  reasons,
  sendLabel,
  onClose,
  onDone,
}: {
  id: string;
  coded: boolean;
  reasons: DeclineReason[];
  /** The button, in the document's own words. */
  sendLabel: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const lang = getLang();
  const [reason, setReason] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const [name, setName] = React.useState(usePortal().me.portal_user.full_name || "");
  const [sentTo, setSentTo] = React.useState("");
  const [code, setCode] = React.useState("");
  const { busy, run, says } = useRun(() => setCode(""));

  const who = { full_name: name.trim() };
  const check = () =>
    run(async () => {
      setSentTo((await portalQuotationDeclineStart(id, lang, who)).sent_to);
      setCode("");
    });
  const send = () =>
    run(async () => {
      await portalQuotationDecline(id, lang, { reason_code: reason || "", note: note.trim() || undefined, ...(coded ? { ...who, code } : {}) });
      onDone();
    });
  const asks = coded && !sentTo;
  const ready = asks ? !!reason && who.full_name.length >= 2 : coded ? code.length === 6 : !!reason;

  return (
    <Sheet
      open
      onClose={onClose}
      title={t(sentTo ? "portal.answer.sign.step1" : "portal.answer.declineTitle")}
      footer={
        <div className="flex items-center gap-3">
          {sentTo ? (
            <button type="button" className="pt-btn pt-btn-ghost" onClick={() => setSentTo("")} disabled={busy}>
              {t("portal.common.back")}
            </button>
          ) : null}
          <button type="button" className={cn("pt-btn flex-1", asks ? "pt-btn-primary" : "pt-btn-danger")} disabled={!ready || busy} onClick={() => void (asks ? check() : send())}>
            <Busy busy={busy}>{asks ? null : <CloseIcon size={20} />}</Busy>
            {asks ? t("portal.answer.sign.sendCode") : sendLabel}
          </button>
        </div>
      }
    >
      {sentTo ? (
        <CodeStep sentTo={sentTo} code={code} onCode={setCode} busy={busy} onResend={() => void check()} />
      ) : (
        <>
          <div className="grid gap-2">
            {reasons.map((r) => (
              <button key={r.reason_code} type="button" className={cn("pt-chip justify-start")} aria-pressed={reason === r.reason_code} onClick={() => setReason(r.reason_code)}>
                {r.label}
              </button>
            ))}
          </div>
          <TextArea className="mt-4" label={t("portal.answer.declineNote")} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={400} />
          {coded ? (
            <div className="mt-4 grid gap-2">
              <TextField label={t("portal.answer.sign.name")} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoComplete="name" />
              <p className="text-sm text-muted-foreground">{t("portal.answer.declineCheck")}</p>
            </div>
          ) : null}
        </>
      )}
      {says}
    </Sheet>
  );
}
