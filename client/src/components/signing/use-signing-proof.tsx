/**
 * useSigningProof — the signer's fingerprint or face, the way a bank approves a
 * transfer (owner decision, 28 Sep 2026).
 *
 * ── THE ONE CALL ────────────────────────────────────────────────────────────
 *
 *   const [confirmSign, signUi] = useSigningProof();
 *   const proof = await confirmSign({ entityRef: `costing:${id}`, docType: "COSTING" });
 *   if (!proof) return;                       // they backed out
 *   await api.setCostingStatus(id, "APPROVE", { proof });
 *   …
 *   {signUi}
 *
 * ── WHAT THE PERSON SEES ────────────────────────────────────────────────────
 *
 *   Window open    → nothing at all. One confirmation covers the same
 *                    person's further signatures on this session for 5
 *                    minutes (meeting 6, F6) — the shell shows "Signing
 *                    unlocked · 4:12 · End now" (SigningWindowBadge).
 *   Has a passkey  → the OS prompt, straight away. No dialog of ours at all:
 *                    the fingerprint IS the confirmation. On a computer with
 *                    no fingerprint or face the ceremony runs ANYWAY, so the
 *                    browser offers "Use a phone or tablet" (QR, then the
 *                    phone's fingerprint) — the phone first (F6).
 *   No passkey yet → one sheet: "Sign with Face ID" · [Set up Face ID]; on a
 *                    computer without one, "Sign with your phone" · [Use my
 *                    phone], which sets the passkey up ON the phone by QR.
 *   Cancelled      → "Not Signed Yet": Try Again, or the password. Closing it
 *                    is the no.
 *   Can't do it    → their login password (14800), and from there the
 *                    six-digit code, emailed, as the last resort.
 *
 * `{ fresh: true }` skips the 5-minute window: a change to My Signature always
 * asks afresh, and the server refuses the window for it anyway.
 *
 * Short on purpose: the first tenant's complaint was reading paragraphs to do
 * routine work. One title, one line, one button that names the action.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { OtpInput } from "@/components/ui/otp-input";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { usePrompt } from "@/components/ui/use-prompt";
import { useAuth } from "@/app/auth/auth-context";
import { ApiError } from "@/lib/api-client";
import { tr, tv } from "@/lib/i18n";
import {
  biometricName,
  isPasskeyCancel,
  isPasskeySupported,
  passkeySigningAssertion,
  platformAuthenticatorAvailable,
  registerPasskey,
  deviceLabel,
} from "@/lib/webauthn";
import {
  proofOptions,
  sendSigningCode,
  type SigningProof,
  type SigningTarget,
} from "@/lib/signing-proof";
import * as signingWindow from "@/lib/signing-window";

type Step = "setup" | "again" | "password" | "code" | null;

export type SigningProofOptions = {
  /** Skip the 5-minute window and ask for a proof now (My Signature changes). */
  fresh?: boolean;
};

export function useSigningProof(): [
  (target: SigningTarget, opts?: SigningProofOptions) => Promise<SigningProof | null>,
  React.ReactElement,
] {
  const { user } = useAuth();
  const [prompt, promptUi] = usePrompt();
  const [step, setStep] = React.useState<Step>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [canPasskey, setCanPasskey] = React.useState(true);
  // No fingerprint or face on THIS computer: the phone is the passkey (F6).
  const [onPhone, setOnPhone] = React.useState(false);
  const phone = React.useRef(false);
  const target = React.useRef<SigningTarget | null>(null);
  const settle = React.useRef<((p: SigningProof | null) => void) | null>(null);
  const bio = biometricName();

  const finish = React.useCallback((p: SigningProof | null) => {
    setStep(null);
    setBusy(false);
    setError(null);
    setCode("");
    setPassword("");
    const done = settle.current;
    settle.current = null;
    // A fresh proof opens this session's 5-minute window when its signature
    // is written; the badge picks it up from the server.
    if (p && ("passkey" in p || "otp_code" in p || "password" in p)) signingWindow.watchForOpen();
    done?.(p);
  }, []);

  /** Run the ceremony against fresh options. null = no passkey on the account. */
  const ceremony = React.useCallback(
    async (t: SigningTarget): Promise<SigningProof | null | "none"> => {
      const o = await proofOptions(t);
      if (!o.has_passkey || !o.options) return "none";
      const passkey = await passkeySigningAssertion(o.options, { preferPhone: phone.current });
      return { passkey };
    },
    [],
  );

  const startCode = React.useCallback(async () => {
    if (!target.current) return;
    setStep("code");
    setError(null);
    setBusy(true);
    try {
      const r = await sendSigningCode(target.current);
      setSentTo(r.sent_to || null);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : tr("The code could not be sent."),
      );
    } finally {
      setBusy(false);
    }
  }, []);

  const startPassword = React.useCallback(() => {
    setError(null);
    setPassword("");
    setStep("password");
  }, []);

  const confirmSign = React.useCallback(
    async (t: SigningTarget, opts: SigningProofOptions = {}): Promise<SigningProof | null> => {
      target.current = t;
      // F6: inside this session's 5-minute window, no proof is asked. The
      // server is asked when the app has no window on record (a reload).
      if (!opts.fresh && (signingWindow.usable() || ((await signingWindow.refresh()) && signingWindow.usable()))) {
        return { window: true };
      }
      const webauthn = isPasskeySupported();
      const platform =
        webauthn && (await platformAuthenticatorAvailable().catch(() => false));
      phone.current = webauthn && !platform;
      setCanPasskey(webauthn);
      setOnPhone(phone.current);
      return new Promise<SigningProof | null>((resolve) => {
        settle.current = resolve;
        void (async () => {
          // No WebAuthn at all: the password, then the code as a last resort.
          if (!webauthn) {
            startPassword();
            return;
          }
          try {
            const r = await ceremony(t);
            if (r === "none") setStep("setup");
            else finish(r);
          } catch (e) {
            if (isPasskeyCancel(e)) {
              // The browser says the same thing for a person who changed their
              // mind, a finger not read, and a passkey that is on another
              // computer. So nothing is signed and the next way is one press
              // away. Without a fingerprint here, it is the phone declined or
              // out of reach: the password comes next, the emailed code after.
              if (phone.current) startPassword();
              else setStep("again");
            } else {
              setError(e instanceof Error ? e.message : String(e));
              setStep("setup");
            }
          }
        })();
      });
    },
    [ceremony, finish, startPassword],
  );

  /** The same prompt once more, after a cancel. */
  async function again() {
    if (!target.current) return;
    setBusy(true);
    setError(null);
    try {
      const r = await ceremony(target.current);
      if (r === "none") setStep("setup");
      else finish(r);
    } catch (e) {
      if (!isPasskeyCancel(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function setUp() {
    if (!target.current) return;
    setBusy(true);
    setError(null);
    try {
      const run = (pw: string | null) =>
        registerPasskey({
          email: user?.email,
          label: phone.current ? "Phone" : deviceLabel(), // @french:keep stored in English: passkeyLabel() says it in the reader's language
          currentPassword: pw,
          // No fingerprint here: the passkey is made ON the phone, by QR (F6).
          fromPhone: phone.current,
        });
      try {
        await run(null);
      } catch (e) {
        if (!(e instanceof ApiError && e.code === "REAUTH_REQUIRED")) throw e;
        const pw = await prompt({
          title: tr("Confirm it's you"),
          label: tr("Password"),
          type: "password",
          confirmLabel: tr("Confirm"),
          trim: false,
          validate: (v) => (v ? null : tr("Enter your password.")),
        });
        if (pw === null) {
          setBusy(false);
          return;
        }
        await run(pw);
      }
      // Set up — now the one touch that signs.
      const r = await ceremony(target.current);
      if (r === "none")
        throw new Error(tr("The passkey was not saved. Try again."));
      finish(r);
    } catch (e) {
      if (isPasskeyCancel(e)) setBusy(false);
      else {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      }
    }
  }

  const ui = (
    <>
      <Dialog
        open={step === "setup"}
        onClose={() => finish(null)}
        title={onPhone ? tr("Sign with your phone") : tv("Sign with {{bio}}", { bio })}
        description={
          onPhone
            ? tr("This computer has no fingerprint or face. Scan a QR code with your phone and confirm there. Set it up once.")
            : tr("Set it up once. After that, signing is one touch.")
        }
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={null}
              onClick={startPassword}
              disabled={busy}
            >
              {tr("Use My Password")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void setUp()}
              loading={busy}
              disabled={!canPasskey}
            >
              {onPhone ? tr("Use my phone") : tv("Set up {{bio}}", { bio })}
            </Button>
          </>
        }
      >
        {error ? (
          <p className="text-sm text-bad">{error}</p>
        ) : (
          <span className="sr-only">{tr("Passkey setup")}</span>
        )}
      </Dialog>
      <Dialog
        open={step === "again"}
        onClose={() => finish(null)}
        title={tr("Not Signed Yet")}
        description={tv("{{bio}} did not confirm it's you. Try again, or use your password.", { bio })}
        footer={
          <>
            <Button type="button" variant="ghost" size="sm" icon={null} onClick={startPassword} disabled={busy}>
              {tr("Use My Password")}
            </Button>
            <Button type="button" size="sm" onClick={() => void again()} loading={busy}>
              {tr("Try Again")}
            </Button>
          </>
        }
      >
        {error ? <p className="text-sm text-bad">{error}</p> : <span className="sr-only">{tr("Not Signed Yet")}</span>}
      </Dialog>
      <Dialog
        open={step === "password"}
        onClose={() => finish(null)}
        title={tr("Confirm With Your Password")}
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={null}
              onClick={() => void startCode()}
              disabled={busy}
            >
              {tr("Email me a code")}
            </Button>
            <Button
              type="submit"
              form="signing-password"
              size="sm"
              disabled={!password}
            >
              {tr("Confirm")}
            </Button>
          </>
        }
      >
        <form
          id="signing-password"
          className="py-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (password) finish({ password });
          }}
        >
          <Field label={tr("Password")}>
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </form>
      </Dialog>
      <Dialog
        open={step === "code"}
        onClose={() => finish(null)}
        title={tr("Enter the code")}
        description={
          sentTo
            ? tv("Sent to {{email}}", { email: sentTo })
            : tr("We emailed you a 6-digit code.")
        }
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={null}
              onClick={() => void startCode()}
              disabled={busy}
            >
              {tr("Resend")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={code.length !== 6}
              onClick={() => finish({ otp_code: code })}
            >
              {tr("Sign")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col items-center gap-3 py-2">
          <OtpInput
            value={code}
            onChange={setCode}
            onComplete={(v) => finish({ otp_code: v })}
          />
          {error && <p className="text-sm text-bad">{error}</p>}
        </div>
      </Dialog>
      {promptUi}
    </>
  );

  return [confirmSign, ui];
}
