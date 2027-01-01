/**
 * The public signing page — what a counterparty sees when they open the link.
 *
 * Since SIG-04 (26/12/2026) the link opens on the company's website, and the
 * page people use is `public-web/src/features/sign/sign-page.tsx`. This one
 * answers only where that app is not being served.
 *
 * doc/SIGNATURE_ENGINEERING_GUIDE.md §6.6.
 *
 * ── Who this is for ────────────────────────────────────────────────────────
 * A procurement manager on a phone at a loading bay, with no account and no
 * training, being asked to put their name on something. Mobile-first is not a
 * preference here — it is where this is actually used.
 *
 * ── Four rules it keeps ────────────────────────────────────────────────────
 * 1. THE EMAIL IS READ-ONLY AND MASKED. Q7 = C is forbidden (§6.3): there is
 *    no field on this page that writes an address, and the API rejects a body
 *    carrying one rather than ignoring it. The signer can SEE it is theirs —
 *    `j••••@acme.cm` — without being able to change it. If it is wrong, the
 *    sender reissues, which is the audit behaviour worth having.
 * 2. THE NAME IS THEIRS TO STATE. That is `identity_source = 'DECLARED'`, and
 *    the page says so in those terms: the name is CLAIMED, the email is
 *    PROVED (§1.3(d)). Presenting a typed name as though the system had
 *    verified it is the thing this wording exists to avoid.
 * 3. THE CARDS ARE THE VAULT'S CARDS. `SignatureCardGrid` is imported from
 *    `features/vault/signature-cards` — the same component the sender
 *    renders. Only the ways that are available are on the page (SIG-06).
 * 4. NOTHING SIGNS WITHOUT THE CODE. Every completion path passes through the
 *    OTP (Q1, §1.5(b)): the button waits for it, the code goes with the
 *    signature (SIG-35), and the server refuses regardless of what the button
 *    does. It is kept in this page's memory: opened again, it asks for another.
 *
 * Three ways to sign (SET-02, 10/12/2026): the stamp, the DRAWN card, which
 * takes a drawing OR an uploaded picture of a signature (the same mark by two
 * routes, through the upload engine and `mark-picture.ts`), and print and sign.
 *
 * Language (§3.14), resolved by the API: the reader's own choice (`?lang=`),
 * else the language held for this signer, else the document's own. An English
 * contract opened a French page until 22/12/2026, because this page always
 * asked for French. The switch at the top is that choice.
 */

import * as React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { holdLang } from "@/lib/i18n";
import { ApiError, tenant, tenantBlob } from "@/lib/api-client";
import { useBranding } from "@/app/branding/branding-context";
import { DocumentPreview } from "@/components/document-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Callout } from "@/components/ui/callout";
import { OtpInput } from "@/components/ui/otp-input";
import { Spinner } from "@/components/ui/states";
import { FilePicker } from "@/components/ui/image-upload";
import { Select } from "@/components/ui/select";
import { SignatureCardGrid, type SignatureMenu } from "@/features/vault/signature-cards";
import { cn } from "@/lib/cn";
import { errMsg } from "@/lib/use-resource";
import { dateDmy, timeFmt } from "@/lib/format";
import { useUpload } from "@/lib/use-upload";
import { SignaturePad } from "./signature-pad";
import { PublicPage } from "./public-page";
import { markFromPicture } from "./mark-picture";

type Lang = "fr" | "en";

type Payload = {
  language: Lang;
  /** The paper goes out in one language here, so the page offers no other. */
  language_fixed?: boolean;
  /** The company on the document, which is who is asking. */
  company?: string | null;
  status: string;
  /** Where the link stands: open, or what became of it. */
  state?: "OPEN" | "SIGNED" | "DECLINED" | "AMENDED" | "CLOSED";
  request: {
    doc_type: string;
    /* In words, resolved server-side — never the raw enum on a page a
       counterparty reads (§3.12). */
    doc_type_label: string;
    message: string | null;
    expires_at: string | null;
    sequence_no: number;
    party_count: number;
  };
  signer: {
    full_name: string;
    party_role: string | null;
    email_masked: string;
    party_kind: string;
    /** Only somebody their company named signs: the code goes to that person's own address (SIG-23). */
    listed_only?: boolean;
  };
  as_requested: {
    title: string;
    fields: { key: string; label: string; value: string }[];
    detail: { label: string; value: string } | null;
  } | null;
  menu: SignatureMenu;
  /* Served WITH the page: /signatures/reasons is MOD-64 view behind auth, and
     the counterparty has no account. */
  decline_reasons: { reason_code: string; label: string }[];
  otp: {
    sent_to: string;
    expires_at: string;
    attempts_remaining: number;
    resends_remaining: number;
    cooldown_until: string | null;
  } | null;
};

const COPY = {
  fr: {
    title: "Signature de document",
    of: "sur",
    signatory: "Signataire",
    email: "Code envoyé à",
    emailNote:
      "Cette adresse a été fournie par l'expéditeur et ne peut pas être modifiée ici. Si elle est incorrecte, demandez à l'expéditeur de réémettre la demande.",
    nameLabel: "Votre nom, tel qu'il figurera sur le document",
    nameFirst: "Saisissez d'abord votre nom complet.",
    roleLabel: "Votre fonction",
    nameNote:
      "Vous déclarez votre nom ; c'est le contrôle de cette adresse e-mail qui est prouvé.",
    document: "Ce que vous signez",
    sendCode: "Recevoir mon code",
    resend: "Renvoyer le code",
    codeLabel: "Code à six chiffres",
    codeSent: "Nous avons envoyé un code à",
    verify: "Valider le code",
    verified: "Code validé",
    method: "Comment souhaitez-vous signer ?",
    reason: "Motif",
    sign: "Signer le document",
    decline: "Refuser de signer",
    declineTitle: "Refuser de signer",
    declineReason: "Motif du refus",
    declineNote: "Précision (facultatif)",
    declineConfirm: "Confirmer le refus",
    declineCheck: "Pour refuser, nous vérifions que c'est bien vous, comme pour une signature.",
    cancel: "Annuler",
    done: "Signé. Merci.",
    doneNote:
      "Une copie et un certificat de signature sont envoyés à l'expéditeur. Vous pouvez fermer cette page.",
    declined: "Refus enregistré.",
    declinedNote: "L'expéditeur en a été informé avec le motif que vous avez indiqué.",
    signingDown: "La signature en ligne n'est pas disponible pour le moment",
    signingDownNote:
      "Votre lien est conservé. Réessayez plus tard, ou répondez à l'e-mail qui vous l'a envoyé et l'expéditeur vous aidera.",
    unavailable: "Ce lien de signature n'est pas valide",
    unavailableNote:
      "Il a peut-être expiré, ou le document a déjà été signé. Contactez directement l'expéditeur.",
    drawNote: "Signez dans le cadre ci-dessous.",
    clear: "Effacer",
    uploadPicture: "Importer une image de ma signature",
    uploadAnother: "Importer une autre image",
    drawInstead: "Dessiner à la place",
    pictureAlt: "Votre signature",
    preparing: "Préparation de l'image",
    pictureReady: "Image prête. Elle est envoyée quand vous signez.",
    pictureFailed: "Cette image ne peut pas être utilisée. Essayez une autre image, ou dessinez votre signature.",
    attemptsLeft: "Essais restants :",
    working: "Un instant…",
    readDocument: "Lire le document complet (PDF)",
    chooseReason: "Choisissez un motif",
    resendFrom: "Vous pourrez demander un nouveau code à partir de",
    expires: "À signer avant le",
    langSwitch: "English",
  },
  en: {
    title: "Document signature",
    of: "of",
    signatory: "Signatory",
    email: "Code sent to",
    emailNote:
      "This address was provided by the sender and cannot be changed here. If it is wrong, ask the sender to reissue the request.",
    nameLabel: "Your name, as it will appear on the document",
    nameFirst: "Enter your full name first.",
    roleLabel: "Your role",
    nameNote: "You state your name; what is proved is your control of this email address.",
    document: "What you are signing",
    sendCode: "Send me a code",
    resend: "Send another code",
    codeLabel: "Six-digit code",
    codeSent: "We sent a code to",
    verify: "Check the code",
    verified: "Code confirmed",
    method: "How would you like to sign?",
    reason: "Reason",
    sign: "Sign the document",
    decline: "Decline to sign",
    declineTitle: "Decline to sign",
    declineReason: "Reason",
    declineNote: "Anything to add (optional)",
    declineConfirm: "Confirm decline",
    declineCheck: "To refuse, we check it is you, as for a signature.",
    cancel: "Cancel",
    done: "Signed. Thank you.",
    doneNote:
      "A copy and a certificate of completion go to the sender. You can close this page.",
    declined: "Decline recorded.",
    declinedNote: "The sender has been told, with the reason you gave.",
    signingDown: "Online signing is not available right now",
    signingDownNote:
      "Your link is kept. Try again later, or reply to the email it came with and the sender will help you.",
    unavailable: "This signing link is not valid",
    unavailableNote:
      "It may have expired, or the document may already be signed. Please contact the sender directly.",
    drawNote: "Sign inside the box below.",
    clear: "Clear",
    uploadPicture: "Upload a picture of my signature",
    uploadAnother: "Upload another picture",
    drawInstead: "Draw instead",
    pictureAlt: "Your signature",
    preparing: "Preparing the picture",
    pictureReady: "Picture ready. It is sent when you sign.",
    pictureFailed: "This picture cannot be used. Try another picture, or draw your signature.",
    attemptsLeft: "Attempts left:",
    working: "One moment…",
    readDocument: "Read the full document (PDF)",
    chooseReason: "Choose a reason",
    resendFrom: "You can ask for a new code from",
    expires: "Please sign before",
    langSwitch: "Français",
  },
} as const;

function Field({ label, hint, error = null, children }: { label: string; hint?: string; error?: string | null; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <div className="mt-1">{children}</div>
      {error ? (
        <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </label>
  );
}

export function SignPage() {
  const { token = "" } = useParams();
  const [query, setQuery] = useSearchParams();
  const [data, setData] = React.useState<Payload | null>(null);
  const [gone, setGone] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [outcome, setOutcome] = React.useState<"SIGNED" | "DECLINED" | null>(null);

  const [name, setName] = React.useState("");
  const nameBox = React.useRef<HTMLInputElement>(null);
  const [nameAsked, setNameAsked] = React.useState(false);
  const named = name.trim().length > 1;
  const [role, setRole] = React.useState("");
  const [code, setCode] = React.useState("");
  /** `code` was accepted on this page, which signs with it. */
  const [verified, setVerified] = React.useState(false);
  const [preset, setPreset] = React.useState<string | null>(null);
  const [mark, setMark] = React.useState<string | null>(null);
  /*
   * The picture route to the DRAWN card's mark. The engine gives it the
   * preview, the compression and the progress; `send` turns the compressed
   * file into the mark locally, because the bytes leave with the signature
   * itself, not before it. Profile `brand`: a signature is never tonally
   * corrected.
   */
  const picture = useUpload<string>({
    profile: "brand",
    send: async (file, ctx) => {
      const out = await markFromPicture(file, ctx.onProgress);
      setMark(out);
      return out;
    },
  });
  const pictureItem = picture.items[0] ?? null;
  const [declining, setDeclining] = React.useState(false);
  const [declineReason, setDeclineReason] = React.useState("");
  const [declineNote, setDeclineNote] = React.useState("");
  /** Where the code that refuses went (SIG-30), and that code: never the one that signs. */
  const [declineSentTo, setDeclineSentTo] = React.useState("");
  const [declineCode, setDeclineCode] = React.useState("");

  const brand = useBranding();
  // Only what the reader chose. With no choice the API answers in the signer's
  // or the document's language; until it does, the browser's own is the best guess.
  const chosenLang: Lang | null = query.get("lang") === "en" ? "en" : query.get("lang") === "fr" ? "fr" : null;
  const guess: Lang = String(navigator.language || "").toLowerCase().startsWith("en") ? "en" : "fr";
  const lang: Lang = data ? data.language : (chosenLang ?? guess);
  const c = COPY[lang];
  const documentPath = `/public/sign/${encodeURIComponent(token)}/document`;
  // The parts shared with the app (the page viewer, the uploader) take their
  // words from the app's language, which is this page's while it is open.
  React.useEffect(() => holdLang(lang), [lang]);
  const toggleLang = data?.language_fixed ? undefined : () => {
    const next = new URLSearchParams(query);
    next.set("lang", lang === "fr" ? "en" : "fr");
    setQuery(next, { replace: true });
  };

  const load = React.useCallback(async () => {
    try {
      const r = await tenant<Payload>(
        `/public/sign/${encodeURIComponent(token)}${chosenLang ? `?lang=${chosenLang}` : ""}`,
        { auth: false },
      );
      setData(r);
      setName((prev) => prev || r.signer.full_name);
      setRole((prev) => prev || r.signer.party_role || "");
      setPreset((prev) => prev ?? r.menu.default ?? null);
      // A link opened again says where it stands, not a form that would be refused.
      if (r.state === "SIGNED" || r.state === "DECLINED") setOutcome(r.state);
      setGone(r.state === "CLOSED" || r.state === "AMENDED" ? r.state : null);
    } catch (e) {
      // E2E-04: a server that cannot sign says so; the link itself is fine.
      const code = e && typeof e === "object" && "code" in e ? String((e as { code?: unknown }).code || "") : "";
      setGone(code === "SIGNING_UNAVAILABLE" ? "SIGNING_UNAVAILABLE" : errMsg(e));
    }
  }, [token, chosenLang]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const act = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errMsg(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** A code is somebody's: with no name, the page asks for one and sends nothing. */
  const askCode = () => {
    setNameAsked(true);
    if (named) return void sendCode();
    nameBox.current?.focus();
  };

  const sendCode = () =>
    act(async () => {
      await tenant(`/public/sign/${encodeURIComponent(token)}/otp`, {
        // Who it is for: only somebody their company named may sign (SIG-23).
        method: "POST", body: { lang, full_name: name.trim() }, auth: false,
      });
      setCode("");
      await load();
    });

  // The box hands over the whole code as its last digit lands, which is before
  // `code` holds it: read from `code`, every typed code went one digit short.
  const checkCode = (typed: string = code) =>
    act(async () => {
      await tenant(`/public/sign/${encodeURIComponent(token)}/verify`, {
        method: "POST", body: { code: typed }, auth: false,
      });
      setCode(typed);
      setVerified(true);
    });

  const sign = () =>
    act(async () => {
      await tenant(
        `/public/sign/${encodeURIComponent(token)}/complete`,
        {
          method: "POST",
          // No `email` anywhere in this body. See rule 1 in the header — the API
          // rejects one rather than ignoring it, and there is no control here
          // that could produce it.
          body: {
            code,
            preset_code: preset,
            full_name: name.trim(),
            party_role: role.trim(),
            ...(mark ? { mark_image_b64: mark } : {}),
            // A picture goes through the server's clean-up engine; a drawing
            // is already ink on nothing.
            ...(mark && pictureItem ? { mark_source: "UPLOADED" } : {}),
            lang,
          },
          auth: false,
        },
      ).catch((e: unknown) => {
        // It ran out, or is somebody else's: another one is asked for.
        if (e instanceof ApiError && e.code.startsWith("OTP_")) {
          setVerified(false);
          setCode("");
          void load();
        }
        throw e;
      });
      setOutcome("SIGNED");
    });

  const sendDeclineCode = () =>
    act(async () => {
      const out = await tenant<{ sent_to: string }>(`/public/sign/${encodeURIComponent(token)}/otp`, {
        method: "POST", body: { lang, full_name: name.trim(), purpose: "decline" }, auth: false,
      });
      setDeclineCode("");
      setDeclineSentTo(out.sent_to);
    });

  const decline = () =>
    act(async () => {
      await tenant(`/public/sign/${encodeURIComponent(token)}/decline`, {
        method: "POST",
        body: { reason_code: declineReason, note: declineNote || undefined, full_name: name.trim(), code: declineCode, lang },
        auth: false,
      });
      setOutcome("DECLINED");
    });

  const chosen = data?.menu.cards.find((k) => k.preset_code === preset) || null;
  const needsMark = chosen?.visual_mark === "DRAWN";
  const pictureBusy = picture.busy;
  const canSign = Boolean(
    preset && name.trim() && verified && (!needsMark || mark) && !busy && !pictureBusy,
  );

  /** Back to the pad: the picture and the mark it made both go. */
  const drawInstead = () => {
    picture.reset();
    setMark(null);
  };

  const asker = { name: data?.company || brand.branding.name, logoUrl: brand.branding.logoUrl };

  if (gone) {
    return (
      <Frame brand={asker} lang={lang} onLang={toggleLang} langLabel={c.langSwitch} title={c.title}>
        {gone === "SIGNING_UNAVAILABLE" ? (
          <Callout tone="warn" title={c.signingDown}>{c.signingDownNote}</Callout>
        ) : (
          <Callout tone="warn" title={c.unavailable}>{c.unavailableNote}</Callout>
        )}
      </Frame>
    );
  }
  if (!data) {
    return (
      <Frame brand={asker} lang={lang} onLang={toggleLang} langLabel={c.langSwitch} title={c.title}>
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Spinner /> {c.working}
        </div>
      </Frame>
    );
  }
  if (outcome) {
    const title = outcome === "SIGNED" ? c.done : c.declined;
    const note = outcome === "SIGNED" ? c.doneNote : c.declinedNote;
    return (
      <Frame brand={asker} lang={lang} onLang={toggleLang} langLabel={c.langSwitch} title={c.title}>
        <Callout tone={outcome === "DECLINED" ? "warn" : "ok"} title={title}>
          {note}
        </Callout>
      </Frame>
    );
  }

  return (
    <Frame brand={asker} lang={lang} onLang={toggleLang} langLabel={c.langSwitch} title={c.title} wide>
      <p className="text-sm text-muted-foreground">
        {data.request.doc_type_label}
        {data.request.party_count > 1 ? ` · ${data.request.sequence_no} ${c.of} ${data.request.party_count}` : ""}
        {data.request.expires_at ? ` · ${c.expires} ${dateDmy(data.request.expires_at)}` : ""}
      </p>
      {data.request.message ? (
        <p className="mt-3 rounded-lg border border-border p-3 text-sm">{data.request.message}</p>
      ) : null}

      {data.as_requested ? (
        <section className="mt-6">
          <h2 className="text-title font-semibold">{c.document}</h2>
          <dl className="mt-2">
            {data.as_requested.fields.map((f) => (
              <div key={f.key} className="flex justify-between gap-4 border-b border-border/60 py-2 last:border-0">
                <dt className="text-sm text-muted-foreground">{f.label}</dt>
                <dd className="text-sm font-medium">{f.value}</dd>
              </div>
            ))}
          </dl>
          <DocumentPreview
            load={(signal) => tenantBlob(documentPath, signal)}
            stamp={documentPath}
            title={data.request.doc_type_label}
            className="mt-4 h-[65dvh]"
          />
          <a
            className="mt-2 inline-block text-sm underline underline-offset-2"
            href={`/api/tenant${documentPath}`}
            target="_blank"
            rel="noreferrer"
          >
            {c.readDocument}
          </a>
        </section>
      ) : null}

      <section className="mt-6 space-y-4">
        <h2 className="text-title font-semibold">{c.signatory}</h2>
        {/* Rule 1 — read-only, masked, and there is no input that writes it. */}
        {data.signer.listed_only ? null : (
          <div className="rounded-lg border border-border p-3">
            <div className="text-micro uppercase tracking-wide text-muted-foreground">{c.email}</div>
            <div className="mt-1 font-mono text-sm">{data.signer.email_masked}</div>
            <p className="mt-1 text-xs text-muted-foreground">{c.emailNote}</p>
          </div>
        )}
        {/* Rule 2 — the name is theirs to state, and the page says what that means. */}
        <Field label={c.nameLabel} hint={c.nameNote} error={nameAsked && !named ? c.nameFirst : null}>
          <Input ref={nameBox} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        </Field>
        <Field label={c.roleLabel}>
          <Input value={role} onChange={(e) => setRole(e.target.value)} maxLength={120} />
        </Field>
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-title font-semibold">{c.method}</h2>
        {/* Rule 3 — the vault's own grid. */}
        <SignatureCardGrid menu={plainMenu(data.menu)} value={preset} onChange={setPreset} />
        {needsMark ? (
          <div className="space-y-2">
            {pictureItem ? (
              <>
                {pictureItem.previewUrl ? (
                  <img
                    src={pictureItem.previewUrl}
                    alt={c.pictureAlt}
                    className="h-28 max-w-full rounded-lg border border-border bg-background object-contain p-2"
                  />
                ) : null}
                <p
                  className={
                    pictureItem.state === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"
                  }
                  aria-live="polite"
                >
                  {pictureItem.state === "error"
                    ? c.pictureFailed
                    : pictureItem.state === "success"
                      ? c.pictureReady
                      : `${c.preparing} ${Math.round(pictureItem.percent)}%`}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">{c.drawNote}</p>
                <SignaturePad onChange={setMark} clearLabel={c.clear} />
              </>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <FilePicker
                variant="inline"
                accept="image/png,image/jpeg"
                disabled={busy || pictureBusy}
                trigger={pictureItem ? c.uploadAnother : c.uploadPicture}
                onPick={(files) => {
                  picture.reset();
                  setMark(null);
                  void picture.pick(files);
                }}
              />
              {pictureItem ? (
                <Button variant="ghost" size="sm" onClick={drawInstead} disabled={pictureBusy}>
                  {c.drawInstead}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {/* Rule 4 — nothing digital signs without the code. */}
      <section className="mt-6 space-y-3">
        {!verified ? (
          <>
            {data.otp ? (
              <p className="text-sm">
                {c.codeSent} <span className="font-mono">{data.otp.sent_to}</span>
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant={data.otp ? "outline" : "default"} onClick={askCode} loading={busy}>
                {data.otp ? c.resend : c.sendCode}
              </Button>
              {data.otp && data.otp.resends_remaining === 0 && data.otp.cooldown_until ? (
                <span className="text-xs text-muted-foreground">
                  {c.resendFrom} {timeFmt(data.otp.cooldown_until)}
                </span>
              ) : null}
            </div>
            {data.otp ? (
              <Field label={c.codeLabel}>
                <OtpInput value={code} onChange={setCode} onComplete={checkCode} />
                <div className="mt-2 flex items-center gap-3">
                  <Button onClick={() => void checkCode()} loading={busy} disabled={code.length !== 6}>
                    {c.verify}
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {c.attemptsLeft} {data.otp.attempts_remaining}
                  </span>
                </div>
              </Field>
            ) : null}
          </>
        ) : (
          <Callout tone="ok" title={c.verified}>{data.otp?.sent_to || data.signer.email_masked}</Callout>
        )}
      </section>

      {error ? <Callout tone="bad" className="mt-4">{error}</Callout> : null}

      <div className="mt-6 flex flex-wrap gap-3">
        <Button onClick={sign} loading={busy} disabled={!canSign}>{c.sign}</Button>
        <Button variant="ghost" onClick={() => setDeclining(true)} disabled={busy}>{c.decline}</Button>
      </div>

      {declining ? (
        <section className="mt-6 space-y-3 rounded-lg border border-border p-4">
          <h2 className="text-title font-semibold">{c.declineTitle}</h2>
          <Field label={c.declineReason}>
            <Select
              value={declineReason}
              onChange={(e) => setDeclineReason(e.target.value)}
            >
              <option value="">{c.chooseReason}</option>
              {data.decline_reasons.map((r) => (
                <option key={r.reason_code} value={r.reason_code}>{r.label}</option>
              ))}
            </Select>
          </Field>
          <Field label={c.declineNote}>
            <Input value={declineNote} onChange={(e) => setDeclineNote(e.target.value)} maxLength={400} />
          </Field>
          {/* The link is in every mailbox in copy too: refusing is proved as signing is (SIG-30). */}
          <Field label={c.nameLabel} hint={c.declineCheck}>
            <Input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setDeclineSentTo("");
              }}
              maxLength={200}
            />
          </Field>
          {declineSentTo ? (
            <>
              <p className="text-sm">
                {c.codeSent} <span className="font-mono">{declineSentTo}</span>
              </p>
              <Field label={c.codeLabel}>
                <OtpInput value={declineCode} onChange={setDeclineCode} />
              </Field>
            </>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {declineSentTo ? (
              <Button variant="destructive" onClick={decline} loading={busy} disabled={!declineReason || declineCode.length !== 6 || busy}>
                {c.declineConfirm}
              </Button>
            ) : null}
            <Button variant={declineSentTo ? "outline" : "default"} onClick={sendDeclineCode} loading={busy} disabled={!declineReason || name.trim().length < 2 || busy}>
              {declineSentTo ? c.resend : c.sendCode}
            </Button>
            <Button variant="ghost" onClick={() => setDeclining(false)}>{c.cancel}</Button>
          </div>
        </section>
      ) : null}
    </Frame>
  );
}

/** The cards without their "Tier 1 / Tier 2" mark, which only means something to the sender. */
const plainMenu = (menu: SignatureMenu): SignatureMenu => ({
  ...menu,
  cards: menu.cards.map((k) => ({ ...k, tier: null })),
});

function Frame({
  brand, title, lang, onLang, langLabel, wide = false, children,
}: {
  brand: { name?: string | null; logoUrl?: string | null };
  title: string;
  lang: Lang;
  /** Absent when the company sends this paper in one language (LAN-02). */
  onLang?: () => void;
  langLabel: string;
  /** The page with the document on it: room to read a sheet. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <PublicPage>
      <main lang={lang} className={cn("mx-auto px-4 py-8 text-foreground", wide ? "max-w-3xl" : "max-w-xl")}>
        <header className="flex items-start justify-between gap-4 border-b border-border pb-4">
          <div className="min-w-0">
            {brand.logoUrl ? (
              <img src={brand.logoUrl} alt="" className="mb-3 h-10 max-w-[12rem] object-contain object-left" />
            ) : null}
            <p className="text-sm font-semibold">{brand.name || ""}</p>
            <h1 className="mt-1 text-heading font-bold">{title}</h1>
          </div>
          {onLang && <Button size="sm" variant="ghost" onClick={onLang}>{langLabel}</Button>}
        </header>
        <div className="pt-6">{children}</div>
      </main>
    </PublicPage>
  );
}
