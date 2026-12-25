/**
 * The sign-in panel — every way in, in the owner's order, used by BOTH doors:
 *
 *   · the landing page's sign-in modal (`mode="signin"`, login-modal.tsx), and
 *   · the lock screen (`mode="unlock"`, lock-screen.tsx), which appears over the
 *     blurred app when the session ends.
 *
 * One panel, so the two can never disagree about which credential leads, what
 * an error means, or when a passkey is offered.
 *
 * ── WHICH CREDENTIAL LEADS ──────────────────────────────────────────────────
 *
 * The device remembers whose it is (`lastSessionStore`) and which passkeys it
 * holds for them. The screen greets that person and leads with the best route
 * they have HERE:
 *
 *     1. a passkey that lives here   → the fingerprint orb, and the ceremony
 *                                      starts by itself when the window has
 *                                      focus (a browser that insists on a tap
 *                                      first just leaves the orb waiting)
 *     2. their Quick PIN             → the four PIN boxes. The PIN belongs to
 *                                      the PERSON (14230): set once, it works
 *                                      on every device
 *     3. neither                     → the password
 *
 * The others stay one tap away underneath ("Use Face ID", "Use PIN", "Use
 * password"), because a credential can be revoked from another session and
 * the person at the machine must always have a way in. "Use Face ID" is there
 * on ANY device with its own authenticator, even when this browser has no
 * record of a passkey: the record can be erased (by the browser, not by us)
 * while the passkey itself is still in the OS keychain.
 *
 * ── THE DEVICE DOES NOT FORGET ──────────────────────────────────────────────
 *
 * Nothing on this screen erases the device's memory of its person. "Not you?"
 * opens a blank sign-in for someone else and offers "Continue as …" back; the
 * greeting changes only when a different person actually signs in. On mount the
 * panel also asks the server what it remembers about this device
 * (device-memory.ts), so a browser that erased its own storage still greets its
 * person and still leads with their passkey.
 *
 * A passkey leads because it is the one credential that is two factors at once
 * (the device, and the fingerprint/face that unlocks it), cannot be phished,
 * and costs a single touch.
 *
 * ── THE PASSKEY OFFER ───────────────────────────────────────────────────────
 *
 * After a PIN or password sign-in on a device that could hold a passkey but
 * does not, the panel offers one on the spot — the only moment the person is
 * both freshly authenticated (enrolment requires it) and thinking about
 * signing in. "Not now" snoozes it for a week on this device.
 */
import * as React from "react";
import { useImageFallback } from "@/lib/use-image-fallback";
import { tr, tv, trx } from "@/lib/i18n";
import { useAuth } from "@/app/auth/auth-context";
import { useBranding } from "@/app/branding/branding-context";
import { ApiError, NETWORK_DOWN, tenant } from "@/lib/api-client";
import { OtpInput } from "@/components/ui/otp-input";
import { PIN_LENGTH, PinInput, PinKeypad } from "@/components/ui/pin-input";
import { lastSessionStore } from "@/lib/last-session";
import { passkeyDeviceStore } from "@/lib/passkey-devices";
import { passkeyOfferStore } from "@/lib/passkey-offer";
import { recallDevice } from "@/lib/device-memory";
import {
  biometricName,
  readerHasNoName,
  deviceLabel,
  isPasskeyCancel,
  isPasskeySupported,
  platformAuthenticatorAvailable,
  registerPasskey,
} from "@/lib/webauthn";
import { cn } from "@/lib/cn";
import { PASSKEY_SETTING_PATH } from "@/features/security/passkey-nudge";
import {
  MailIcon,
  LockIcon,
  EyeIcon,
  EyeOffIcon,
  ArrowRightIcon,
  ArrowLeftIcon,
  KeyIcon,
  HashIcon,
  CheckIcon,
} from "@/components/ui/icons";
import { serverWords } from "@/lib/server-words";

export type SignInMode = "signin" | "unlock";
type Stage = "credentials" | "twofa" | "forgot" | "forgot-sent" | "offer-passkey";
type Route = "passkey" | "pin" | "password";
/**
 * The remembered person's picture, or their initial when there is none OR it
 * fails to load. Before 7 Dec 2026 a picture that failed drew the browser's
 * broken-image frame on the sign-in and lock screens, which is what an owner
 * saw on every device after changing their avatar (the R2 switch, see
 * src/shared/http/media-delivery.js). A failed picture now falls back the same
 * way a missing one does, and a NEW url is tried afresh.
 */
function IdentityAvatar({ url, name }: { url: string | null; name: string }) {
  const pic = useImageFallback(url);
  if (url && !pic.failed) {
    return <img ref={pic.ref} src={url} alt="" className="login-identity-avatar" />;
  }
  return (
    <span className="login-identity-initial" aria-hidden>
      {(name || "?").charAt(0).toUpperCase()}
    </span>
  );
}

type Identity = { email: string; display_name?: string | null; avatar_url?: string | null; has_quick_pin?: boolean };

export function FingerprintIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      width={16}
      height={16}
      {...props}
    >
      <path d="M5.1 9.2A7.6 7.6 0 0 1 18.9 9" />
      <path d="M4.4 13.6c.3-.8.5-1.7.5-2.6" />
      <path d="M19.4 12.4c0 2.5-.4 4.8-1.2 6.8" />
      <path d="M7.4 18.6c.8-1.6 1.2-3.4 1.2-5.3v-1.6a3.4 3.4 0 0 1 6.8 0v1.1" />
      <path d="M15.3 16.1c-.2 1.9-.8 3.7-1.7 5.3" />
      <path d="M11.9 11.7v1.8c0 2.9-.8 5.6-2.2 7.9" />
      <path d="M5.6 16.9c-.3.7-.6 1.3-1 1.9" />
      <path d="M17.1 6.3A7.9 7.9 0 0 0 12 4.4c-1.7 0-3.3.6-4.6 1.5" />
    </svg>
  );
}

/**
 * Fault 12e339a0 (10/12/2026): someone typed something that is not an email
 * address three times, the forms are `noValidate`, so it went to the server,
 * and the answer on screen was "Invalid input". The shape is checked here
 * first, and said under the field.
 */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_HELP = "Enter your full email address, like you@company.com.";
const looksLikeEmail = (value: string) => EMAIL_SHAPE.test(value.trim());

function friendly(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "VALIDATION_ERROR" && err.fields && "email" in err.fields) return tr(EMAIL_HELP);
    switch (err.code) {
      case "INVALID_CREDENTIALS":
        return tr("That email or password doesn't match. Try again.");
      case "USER_INACTIVE":
        return tr("This account is suspended. Contact your administrator.");
      case "INVALID_2FA_CODE":
        return tr("That code isn't right. Check your authenticator and retry.");
      case NETWORK_DOWN:
      case "ERROR":
        return tr("Can't reach the server. Check your connection and try again.");
      case "RATE_LIMITED":
        return tr("Too many attempts from this network. Wait a few minutes, then try again.");
      case "PIN_LOGIN_UNAVAILABLE":
        return tr("There's no Quick PIN on this account. Sign in with your password, then set one up in My security. It works on every device.");
      case "WEBAUTHN_NOT_SUPPORTED":
        return tr("Passkeys aren't supported on this browser yet.");
      default:
        return err.message || tr("Something went wrong. Please try again.");
    }
  }
  const e = err as { code?: string; message?: string } | null;
  if (e?.code === "WEBAUTHN_NOT_SUPPORTED") return tr("Passkeys aren't supported on this browser yet.");
  if (e?.code === "PASSKEY_INSECURE_CONTEXT") return serverWords(e.message) || tr("Passkeys need a secure connection.");
  if (e?.message) return serverWords(e.message);
  return tr("Something went wrong. Please try again.");
}

export function SignInPanel({
  mode,
  identity,
  onDone,
  onSwitchAccount,
  reason,
  titleId,
  autoPrompt = true,
}: {
  mode: SignInMode;
  /** unlock: whose screen this is. signin: omitted — the device's remembered identity. */
  identity?: Identity | null;
  /** Signed in (or unlocked), including any passkey offer that followed. */
  onDone: () => void;
  /** unlock: "Not you?" — the host drops everything and reloads. */
  onSwitchAccount?: () => void;
  /** unlock: one line on why the screen locked. */
  reason?: string | null;
  /** id for the heading, so the host dialog can be labelled by it. */
  titleId?: string;
  /** Start the passkey ceremony by itself when the window has focus. */
  autoPrompt?: boolean;
}) {
  const { login, verify2fa, pinLogin, passkeyLogin } = useAuth();
  const { branding } = useBranding();
  const brandName = branding.name || "Praxis LS";

  // "Not you?" opened this tab for someone else: start blank, WITHOUT the
  // device forgetting its person (`deviceOwner` keeps them for "Continue as").
  const [remembered, setRemembered] = React.useState<Identity | null>(() =>
    identity ?? (mode === "signin" && lastSessionStore.someoneElse.active() ? null : lastSessionStore.get()),
  );
  const [deviceOwner, setDeviceOwner] = React.useState<Identity | null>(() => lastSessionStore.get());
  const rememberedEmail = remembered?.email?.trim().toLowerCase() ?? "";
  const [stage, setStage] = React.useState<Stage>("credentials");
  const [email, setEmail] = React.useState(rememberedEmail);
  /** Tabs exist only for the device that knows nobody. */
  const [tab, setTab] = React.useState<"password" | "pin">("password");

  /**
   * Store reads are not reactive. The events that change them here — a PIN
   * locked out, a passkey the server no longer knows — bump this to re-read in
   * the same commit, so the screen stops offering a route the user just
   * watched fail.
   */
  const [registryVersion, bumpRegistry] = React.useReducer((n: number) => n + 1, 0);
  /** The account's Quick PIN — one per person, so it is offered on ANY device. */
  const pinHere = !!remembered?.has_quick_pin;
  const passkeyHere = React.useMemo(
    () => isPasskeySupported() && !!rememberedEmail && passkeyDeviceStore.get(rememberedEmail),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registryVersion invalidates a localStorage read React cannot track.
    [rememberedEmail, registryVersion],
  );
  const [password, setPassword] = React.useState("");
  const [showPw, setShowPw] = React.useState(false);
  const [code, setCode] = React.useState("");
  /* The recovery path (14401). Same route, same verify call, same rate limiter
     — a different field, because a recovery code is ten characters and the
     6-digit OtpInput cannot hold one. Off by default: it is the exception, and
     a screen that offers both at once makes the common case read as a choice. */
  const [recovery, setRecovery] = React.useState("");
  const [useRecovery, setUseRecovery] = React.useState(false);
  /* Which first factor opened the challenge. Two jobs: the code screen says so
     out loud, and afterSignIn needs it — handing it "password" after a passkey
     would offer to set up a passkey to somebody who just used one. */
  const [twofaVia, setTwofaVia] = React.useState<"password" | "pin" | "passkey">("password");
  const [pin, setPin] = React.useState("");
  const [showKeypad, setShowKeypad] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Said under the email field itself, not with the form's other errors.
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = React.useState(false);
  const [signedInEmail, setSignedInEmail] = React.useState<string>("");
  const [offerBusy, setOfferBusy] = React.useState(false);
  const [offerMsg, setOfferMsg] = React.useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [discoverable, setDiscoverable] = React.useState<boolean>(() => isPasskeySupported());

  // The passkey LEADS where this device knows it holds one, and is always one
  // tap away where the device has an authenticator of its own — the record of
  // it can be lost while the passkey is still in the keychain.
  const defaultRoute: Route = passkeyHere ? "passkey" : pinHere ? "pin" : "password";
  const [routeChoice, setRouteChoice] = React.useState<Route | null>(null);
  const routeAvailable = (r: Route) =>
    r === "password" || (r === "pin" && pinHere) || (r === "passkey" && (passkeyHere || (discoverable && !!rememberedEmail)));

  const route: Route = routeChoice && routeAvailable(routeChoice) ? routeChoice : defaultRoute;

  const emailRef = React.useRef<HTMLInputElement>(null);
  const pinEmailRef = React.useRef<HTMLInputElement>(null);
  const passwordRef = React.useRef<HTMLInputElement>(null);
  const orbRef = React.useRef<HTMLButtonElement>(null);

  // A passkey button on a device with no authenticator of its own would only
  // ever offer a phone's QR code; show it where it can complete here.
  React.useEffect(() => {
    let alive = true;
    void platformAuthenticatorAvailable().then((ok) => alive && setDiscoverable(ok));
    return () => {
      alive = false;
    };
  }, []);

  /**
   * What the SERVER remembers about this device (device-memory.ts) — merged
   * into the local records, never subtracted from them. After a browser erased
   * its own storage this brings back the greeting and the passkey; otherwise it
   * quietly refreshes the Quick PIN flag and the passkey ids.
   */
  const emailTyped = React.useRef("");
  emailTyped.current = email;
  // Someone already typing a PIN or password keeps the route they are on: the
  // answer arriving must not swap the boxes out from under their fingers.
  const typing = React.useRef({ route: route as Route, busy: false });
  typing.current = { route, busy: pin.length > 0 || password.length > 0 };
  React.useEffect(() => {
    let alive = true;
    void recallDevice().then((a) => {
      if (!alive || !a) return;
      const owner = lastSessionStore.get();
      setDeviceOwner(owner);
      setRemembered((r) => {
        if (r) return r.email === a.email ? { ...r, has_quick_pin: !!a.has_quick_pin } : r;
        // A blank screen becomes the greeting — unless someone else asked for
        // the blank form, or has already started typing into it.
        if (mode !== "signin" || lastSessionStore.someoneElse.active() || emailTyped.current) return r;
        return owner;
      });
      if (typing.current.busy) setRouteChoice((c) => c ?? typing.current.route);
      bumpRegistry();
    });
    return () => {
      alive = false;
    };
  }, [mode]);

  // Focus: the field the current route needs. The PIN boxes focus themselves.
  React.useEffect(() => {
    if (stage !== "credentials") return;
    if (!remembered) {
      if (tab === "password") emailRef.current?.focus();
      else pinEmailRef.current?.focus();
      return;
    }
    if (route === "password") passwordRef.current?.focus();
    else if (route === "passkey") orbRef.current?.focus();
  }, [tab, stage, remembered, route]);

  function clearErrors() {
    setError(null);
    setEmailError(null);
  }

  /** False, with the reason said, when `target` is not an email address. */
  function emailReady(target: string): boolean {
    if (looksLikeEmail(target)) return true;
    // A remembered account has no email field on screen: say it with the rest.
    if (remembered) setError(tr(EMAIL_HELP));
    else setEmailError(tr(EMAIL_HELP));
    return false;
  }

  function chooseRoute(r: Route) {
    clearErrors();
    setPin("");
    setRouteChoice(r);
  }

  // ── After any successful sign-in ─────────────────────────────────────────
  async function afterSignIn(who: string, method: "passkey" | "pin" | "password") {
    const signed = (lastSessionStore.get()?.email || who).trim().toLowerCase();
    setSignedInEmail(signed);
    if (method !== "passkey" && signed && !passkeyDeviceStore.get(signed) && !passkeyOfferStore.declined(signed)) {
      const can = await platformAuthenticatorAvailable();
      if (can) {
        setStage("offer-passkey");
        return;
      }
    }
    onDone();
  }

  // ── Password ─────────────────────────────────────────────────────────────
  async function onCredentials(e: React.FormEvent) {
    e.preventDefault();
    const target = (remembered ? rememberedEmail : email).trim();
    if (!target || !password) return;
    clearErrors();
    if (!emailReady(target)) return;
    setBusy(true);
    try {
      const { pending2fa } = await login(target, password);
      if (pending2fa) {
        setTwofaVia("password");
        setStage("twofa");
      }
      else {
        setRemembered(lastSessionStore.get() ?? remembered);
        await afterSignIn(target, "password");
      }
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(value: string) {
    setBusy(true);
    clearErrors();
    try {
      await verify2fa(value.trim());
      await afterSignIn(rememberedEmail || email.trim(), twofaVia);
    } catch (err) {
      setError(friendly(err));
      // Only the 6-digit field is cleared on a miss: a mistyped recovery code
      // is ten characters a user just read off a printout, and wiping it makes
      // them find their place again.
      if (!useRecovery) setCode("");
    } finally {
      setBusy(false);
    }
  }

  async function onForgot(e: React.FormEvent) {
    e.preventDefault();
    clearErrors();
    if (!emailReady((email || rememberedEmail).trim())) return;
    setBusy(true);
    try {
      await tenant("/auth/forgot-password", {
        method: "POST",
        body: { email: (email || rememberedEmail).trim() },
        auth: false,
        retry: false,
      });
      setStage("forgot-sent");
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  }

  /**
   * "Not you? Switch account". On the lock screen the host drops everything
   * and reloads — the previous person's work is in memory behind the blur. On
   * the landing modal it hands over an empty, focused email field for SOMEONE
   * ELSE — and forgets nothing: the device's person, their greeting and their
   * passkey all stay, and "Continue as …" brings them straight back. Only a
   * different person signing in changes whom the device greets.
   */
  function onSwitch() {
    if (mode === "unlock") {
      onSwitchAccount?.();
      return;
    }
    lastSessionStore.someoneElse.start();
    setRemembered(null);
    setEmail("");
    setPassword("");
    setPin("");
    setRouteChoice(null);
    clearErrors();
    setTab("password");
  }

  /** "Continue as Ama" — back from "Not you?" to the device's own person. */
  function onContinueAsOwner() {
    const owner = lastSessionStore.get();
    if (!owner) return;
    lastSessionStore.someoneElse.end();
    setRemembered(owner);
    setEmail(owner.email);
    setPassword("");
    setPin("");
    setRouteChoice(null);
    clearErrors();
  }

  // ── Quick PIN ────────────────────────────────────────────────────────────
  async function onPin(e?: React.FormEvent) {
    e?.preventDefault();
    return submitPin(pin);
  }

  /**
   * Takes the digits as an ARGUMENT: `PinInput` fires onChange and onComplete in
   * the same tick, so state still holds the previous render's three digits when
   * completion fires. Reading state here is how the fourth-digit auto-submit
   * once answered "PIN must be 4 digits." with four digits on screen.
   */
  async function submitPin(entered: string) {
    const target = (remembered ? rememberedEmail : email).trim();
    if (!target) {
      setError(tr("Enter your email first."));
      return;
    }
    if (entered.length !== PIN_LENGTH) {
      setError(tv("PIN must be {{n}} digits.", { n: PIN_LENGTH }));
      return;
    }
    if (!emailReady(target)) return;
    setBusy(true);
    clearErrors();
    try {
      const { pending2fa } = await pinLogin(target, entered);
      // An account with an authenticator app: the code follows the PIN, as it
      // follows the password.
      if (pending2fa) {
        setTwofaVia("pin");
        setStage("twofa");
      }
      else {
        setRemembered(lastSessionStore.get() ?? remembered);
        await afterSignIn(target, "pin");
      }
    } catch (err) {
      setPin("");
      if (err instanceof ApiError && (err.code === "PIN_LOCKED" || err.code === "PIN_LOGIN_UNAVAILABLE")) {
        // The account has no PIN any more, on any device: move to the password
        // instead of offering dead boxes.
        setRemembered((r) => (r ? { ...r, has_quick_pin: false } : r));
        setRouteChoice("password");
      }
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  }

  // ── Passkey ──────────────────────────────────────────────────────────────
  async function onPasskey(auto = false) {
    if (passkeyBusy || busy) return;
    setPasskeyBusy(true);
    if (!auto) clearErrors();
    try {
      // Scoped to the person this screen is for: their credentials on this
      // device, and a ceremony nobody else's passkey can answer.
      // `?.` deliberately: this returned void until the authenticator became a
      // second step, and a sign-in screen is the worst place in the product to
      // throw a TypeError over a shape change.
      const passkeyResult = await passkeyLogin(rememberedEmail || undefined);
      setRemembered(lastSessionStore.get() ?? remembered);
      if (passkeyResult?.pending2fa) {
        setTwofaVia("passkey");
        setStage("twofa");
        return;
      }
      await afterSignIn(rememberedEmail, "passkey");
    } catch (err) {
      if (isPasskeyCancel(err)) {
        // Dismissed, timed out, or the browser wanted a tap first. Not a fact
        // about the credential: the orb stays, quietly.
        return;
      }
      if (err instanceof ApiError && err.code === "PASSKEY_REVOKED") bumpRegistry();
      setError(friendly(err));
    } finally {
      setPasskeyBusy(false);
    }
  }

  /**
   * The passkey starts by itself — "the primary means of connection" — when the
   * window has focus, once per visit to the tab. Leaving the tab and coming
   * back asks again, which is exactly the moment someone returns to a locked
   * screen. A browser that insists on a tap first (Safari) refuses quietly and
   * the orb waits for one.
   */
  const onPasskeyRef = React.useRef(onPasskey);
  onPasskeyRef.current = onPasskey;
  const passkeyBusyRef = React.useRef(passkeyBusy);
  passkeyBusyRef.current = passkeyBusy;
  React.useEffect(() => {
    if (!autoPrompt || stage !== "credentials" || route !== "passkey") return;
    let tried = false;
    const attempt = () => {
      if (tried || document.visibilityState !== "visible" || !document.hasFocus()) return;
      tried = true;
      void onPasskeyRef.current(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") tried = false;
      else attempt();
    };
    // The OS sheet takes focus while the ceremony runs; only a blur while NOT
    // busy is the person leaving.
    const onBlur = () => {
      if (!passkeyBusyRef.current) tried = false;
    };
    const t = window.setTimeout(attempt, 300);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", attempt);
    window.addEventListener("blur", onBlur);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", attempt);
      window.removeEventListener("blur", onBlur);
    };
  }, [autoPrompt, stage, route]);

  // ── The passkey offer ────────────────────────────────────────────────────
  async function onAddPasskeyNow() {
    setOfferBusy(true);
    setOfferMsg(null);
    try {
      await registerPasskey({ email: signedInEmail, label: deviceLabel() }); // @french:keep stored in English: passkeyLabel() says it in the reader's language
      setOfferMsg({ kind: "ok", text: tv("Done. Next time, {{bio}} is all it takes.", { bio: biometricName() }) });
      window.setTimeout(onDone, 900);
    } catch (err) {
      const e = err as { code?: string } | null;
      if (e?.code === "PASSKEY_ALREADY_ON_DEVICE") {
        setOfferMsg({ kind: "ok", text: tr("This device already has a passkey for your account. You're all set.") });
        window.setTimeout(onDone, 1200);
      } else if (isPasskeyCancel(err)) {
        setOfferMsg({ kind: "err", text: tv("Setup was cancelled. You can add one any time under {{place}}.", { place: tr(PASSKEY_SETTING_PATH) }) });
      } else {
        setOfferMsg({ kind: "err", text: friendly(err) });
      }
    } finally {
      setOfferBusy(false);
    }
  }

  function onSkipPasskey() {
    if (signedInEmail) passkeyOfferStore.decline(signedInEmail);
    onDone();
  }

  // ── Render ───────────────────────────────────────────────────────────────
  const avatarUrl = remembered?.avatar_url || null;
  /** The greeting names the account it is about to unlock — never "there". */
  const fullName = remembered?.display_name || rememberedEmail.split("@")[0] || "";
  const firstName = fullName.trim().split(/\s+/)[0] || fullName;
  const bio = biometricName();

  const title =
    stage === "offer-passkey"
      ? tr("One touch next time")
      : stage === "twofa"
        ? tr("Two-step verification")
        : stage === "forgot" || stage === "forgot-sent"
          ? tr("Reset your password")
          : remembered
            ? tv("Welcome back, {{firstName}}", { firstName })
            : tr("Welcome back");

  const sub =
    stage === "twofa"
      ? useRecovery
        ? tr("Enter one of your recovery codes.")
        : // The heading plus six boxes say this already, and the screen now
          // carries the account and the step that passed. §3.17: delete first.
          ""
      : stage === "forgot"
        ? tr("We'll email you a link to choose a new password.")
        : stage === "forgot-sent"
          ? tr("Check your inbox.")
          : stage === "offer-passkey"
            ? tv("You're in. Make {{bio}} your key to {{brandName}} on this device.", { bio, brandName })
            : mode === "unlock"
              ? reason || tr("Your session is locked. Sign in to pick up where you left off.")
              : remembered
                ? tr("This device is set up for you.")
                : tr("Sign in to your command center.");

  const alternatives: { key: Route; label: string; icon: React.ReactNode }[] = [];
  if (routeAvailable("passkey") && route !== "passkey")
    alternatives.push({
      key: "passkey",
      label: readerHasNoName() ? tr("Use Passkey") : tv("Use {{bio}}", { bio }),
      icon: <FingerprintIcon width={14} height={14} />,
    });
  if (pinHere && route !== "pin")
    alternatives.push({ key: "pin", label: tr("Use PIN"), icon: <HashIcon width={14} height={14} /> });
  if (route !== "password")
    alternatives.push({ key: "password", label: tr("Use Password"), icon: <KeyIcon width={14} height={14} /> });

  function passwordFields(withEmail: boolean) {
    return (
      <>
        {withEmail && (
          <div className="flex flex-col gap-1.5">
            <label className="login-label" htmlFor={`lm-email-${mode}`}>
              {tr("Email")}
            </label>
            <div className="login-field">
              <MailIcon width={17} height={17} />
              <input
                ref={emailRef}
                id={`lm-email-${mode}`}
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setEmailError(null);
                }}
                placeholder={tr("you@company.com")}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? `lm-email-${mode}-error` : undefined}
              />
            </div>
            {emailError && (
              <p id={`lm-email-${mode}-error`} className="login-error" role="alert">
                {emailError}
              </p>
            )}
          </div>
        )}
        {!withEmail && (
          // Gives password managers the account to fill against — there is no
          // visible email field on a device that already knows the account.
          <input type="hidden" name="username" autoComplete="username" value={rememberedEmail} readOnly />
        )}

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="login-label" htmlFor={`lm-pw-${mode}`}>
              {tr("Password")}
            </label>
            <button
              type="button"
              className="login-link text-[0.74rem]"
              onClick={() => {
                clearErrors();
                setStage("forgot");
              }}
            >
              {tr("Forgot password?")}
            </button>
          </div>
          <div className="login-field">
            <LockIcon width={17} height={17} />
            <input
              ref={passwordRef}
              id={`lm-pw-${mode}`}
              type={showPw ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
            <button
              type="button"
              onClick={() => setShowPw((s) => !s)}
              aria-label={showPw ? tr("Hide password") : tr("Show password")}
            >
              {showPw ? <EyeOffIcon width={17} height={17} /> : <EyeIcon width={17} height={17} />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          className="login-submit"
          disabled={busy || !(withEmail ? email.trim() : rememberedEmail) || !password}
        >
          {busy ? tr("Signing in…") : mode === "unlock" ? tr("Unlock") : tr("Sign in")}
          {!busy && <ArrowRightIcon width={16} height={16} />}
        </button>
      </>
    );
  }

  function pinBlock(autoFocus: boolean) {
    return (
      <form onSubmit={onPin} className="flex flex-col gap-3" noValidate>
        <div className="flex items-center justify-between">
          <span className="login-label">{tr("Quick PIN")}</span>
          <span className="login-hint">{tv("Works on any device · {{n}} digits", { n: PIN_LENGTH })}</span>
        </div>
        <PinInput
          value={pin}
          onChange={setPin}
          onComplete={submitPin}
          disabled={busy}
          // The PIN takes focus when it is the route offered: it is what the
          // person came here to type.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus={autoFocus}
        />
        <div className="flex items-center justify-center">
          <button type="button" className="login-keypad-toggle" onClick={() => setShowKeypad((s) => !s)}>
            {showKeypad ? tr("Hide keypad") : tr("Show keypad")}
          </button>
        </div>
        {showKeypad && (
          <PinKeypad
            disabled={busy}
            onDigit={(d) => setPin((p) => (p + d).replace(/\D/g, "").slice(0, PIN_LENGTH))}
            onBackspace={() => setPin((p) => p.slice(0, -1))}
          />
        )}
        <button type="submit" className="login-submit" disabled={busy || pin.length !== PIN_LENGTH}>
          {busy ? tr("Signing in…") : mode === "unlock" ? tr("Unlock with PIN") : tr("Sign in with PIN")}
          {!busy && <ArrowRightIcon width={16} height={16} />}
        </button>
      </form>
    );
  }

  return (
    <div className="login-panel" data-mode={mode}>
      {/* The lock screen carries the brand above the card already. */}
      {mode === "signin" && <p className="login-card-kicker">{brandName}</p>}
      <h2 id={titleId} className="login-card-title">
        {title}
      </h2>
      {sub && <p className="login-card-sub">{sub}</p>}

      {/* ── IDENTITY-FIRST: the device knows whose it is ─────────────────── */}
      {stage === "credentials" && remembered && (
        <div className="mt-5 flex flex-col gap-4">
          <div className="login-identity">
            <div className="login-identity-row">
              <IdentityAvatar url={avatarUrl} name={fullName || rememberedEmail} />
              <div className="min-w-0 flex-1">
                <p className="login-identity-name">{fullName}</p>
                <p className="login-identity-email">{rememberedEmail}</p>
              </div>
              <button type="button" className="login-switch" onClick={onSwitch} aria-label={tr("Not you? Switch account")}>
                {tr("Not you?")}
              </button>
            </div>
          </div>

          {route === "passkey" && (
            <div className="passkey-orb-wrap">
              <button
                ref={orbRef}
                type="button"
                className="passkey-orb"
                data-busy={passkeyBusy || undefined}
                onClick={() => void onPasskey(false)}
                disabled={busy}
                aria-label={(mode === "unlock" ? tv("Unlock with your passkey: {{bio}}", { bio }) : tv("Sign in with your passkey: {{bio}}", { bio }))}
              >
                <span className="login-orb-ring" data-active={passkeyBusy || undefined} aria-hidden />
                <FingerprintIcon width={46} height={46} />
              </button>
              <p className="passkey-orb-title">
                {passkeyBusy ? tr("Waiting for your device…") : (mode === "unlock" ? tv("Unlock with {{bio}}", { bio }) : tv("Sign in with {{bio}}", { bio }))}
              </p>
              <p className="passkey-orb-hint">
                {passkeyBusy
                  ? tv("Confirm with {{bio}} to continue.", { bio })
                  : tr("Tap the fingerprint. It never leaves this device.")}
              </p>
            </div>
          )}

          {route === "pin" && pinBlock(true)}

          {route === "password" && (
            <form onSubmit={onCredentials} className="flex flex-col gap-4" noValidate>
              {passwordFields(false)}
            </form>
          )}

          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}

          {alternatives.length > 0 && (
            <div className="login-alt" role="group" aria-label={tr("Other ways to sign in")}>
              <span className="login-alt-rule" aria-hidden>
                <span>{tr("or")}</span>
              </span>
              <div className="login-alt-row">
                {alternatives.map((a) => (
                  <button key={a.key} type="button" className="login-alt-btn" onClick={() => chooseRoute(a.key)} disabled={busy || passkeyBusy}>
                    {a.icon}
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── A device that knows nobody: tabs, and a discoverable passkey ─── */}
      {stage === "credentials" && !remembered && (
        <>
          <div className="seg mt-5">
            <button
              type="button"
              className="seg-tab"
              data-active={tab === "password"}
              onClick={() => {
                setTab("password");
                clearErrors();
              }}
            >
              <KeyIcon width={15} height={15} /> {tr("Password")}
            </button>
            <button
              type="button"
              className="seg-tab"
              data-active={tab === "pin"}
              onClick={() => {
                setTab("pin");
                clearErrors();
              }}
            >
              <HashIcon width={15} height={15} /> {tr("Quick PIN")}
            </button>
          </div>

          {tab === "password" && (
            <form onSubmit={onCredentials} className="mt-5 flex flex-col gap-4" noValidate>
              {passwordFields(true)}
            </form>
          )}

          {tab === "pin" && (
            <div className="mt-5 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="login-label" htmlFor={`lm-pin-email-${mode}`}>
                  {tr("Email")}
                </label>
                <div className="login-field">
                  <MailIcon width={17} height={17} />
                  <input
                    ref={pinEmailRef}
                    id={`lm-pin-email-${mode}`}
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setEmailError(null);
                    }}
                    placeholder={tr("you@company.com")}
                    aria-invalid={emailError ? true : undefined}
                    aria-describedby={emailError ? `lm-pin-email-${mode}-error` : undefined}
                  />
                </div>
                {emailError && (
                  <p id={`lm-pin-email-${mode}-error`} className="login-error" role="alert">
                    {emailError}
                  </p>
                )}
              </div>
              {pinBlock(false)}
              <p className="login-note">{tr("Your Quick PIN works on every device. No PIN yet? Sign in with your password, then set one up in My security.")}</p>
            </div>
          )}

          {error && (
            <p className="login-error mt-4" role="alert">
              {error}
            </p>
          )}

          {discoverable && (
            <div className="login-alt mt-5">
              <span className="login-alt-rule" aria-hidden>
                <span>{tr("or")}</span>
              </span>
              <button
                type="button"
                onClick={() => void onPasskey(false)}
                disabled={passkeyBusy || busy}
                className="login-fallback"
              >
                <FingerprintIcon width={16} height={16} />
                {passkeyBusy ? tr("Waiting for your device…") : tr("Sign in with a passkey")}
              </button>
            </div>
          )}

          {/* Back from "Not you?" — the device never stopped knowing them. */}
          {mode === "signin" && deviceOwner && (
            <button type="button" className="login-back mt-4 justify-center" onClick={onContinueAsOwner}>
              <ArrowLeftIcon width={14} height={14} /> {tv("Continue as {{name}}", { name: (deviceOwner.display_name || deviceOwner.email.split("@")[0]).trim().split(/\s+/)[0] })}
            </button>
          )}
        </>
      )}

      {/* ── Forgot password ─────────────────────────────────────────────── */}
      {stage === "forgot" && (
        <form onSubmit={onForgot} className="mt-5 flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <label className="login-label" htmlFor={`lm-forgot-email-${mode}`}>
              {tr("Email")}
            </label>
            <div className="login-field">
              <MailIcon width={17} height={17} />
              <input
                id={`lm-forgot-email-${mode}`}
                type="email"
                autoComplete="username"
                required
                // The stage replaced the field the user was typing in, so this
                // is focus RECOVERY, not an unsolicited grab.
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                value={email || rememberedEmail}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setEmailError(null);
                }}
                placeholder={tr("you@company.com")}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? `lm-forgot-email-${mode}-error` : undefined}
              />
            </div>
            {emailError && (
              <p id={`lm-forgot-email-${mode}-error`} className="login-error" role="alert">
                {emailError}
              </p>
            )}
          </div>
          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="login-submit" disabled={busy || !(email || rememberedEmail).trim()}>
            {busy ? tr("Sending…") : tr("Send reset link")}
            {!busy && <ArrowRightIcon width={16} height={16} />}
          </button>
          <button
            type="button"
            className="login-back"
            onClick={() => {
              setStage("credentials");
              clearErrors();
            }}
          >
            <ArrowLeftIcon width={14} height={14} /> {tr("Back")}
          </button>
        </form>
      )}

      {stage === "forgot-sent" && (
        <div className="mt-6 flex flex-col gap-5">
          <p className="login-note">
            {trx("If an account exists for {{email}}, a reset link is on its way. It expires in 30 minutes. Check your spam folder too.", {
              email: <strong>{(email || rememberedEmail).trim()}</strong>,
            })}
          </p>
          <button
            type="button"
            className="login-submit"
            onClick={() => {
              setStage("credentials");
              clearErrors();
            }}
          >
            {tr("Back to sign in")}
          </button>
        </div>
      )}

      {/* ── The passkey offer ───────────────────────────────────────────── */}
      {stage === "offer-passkey" && (
        <div className="mt-6 flex flex-col gap-5">
          <div className="login-offer">
            <span className="login-offer-glyph" aria-hidden>
              <FingerprintIcon width={30} height={30} />
            </span>
            <ul className="login-offer-points">
              <li>
                <CheckIcon width={14} height={14} /> {mode === "unlock"
                  ? tr("Unlock with one touch, no password, no PIN")
                  : tr("Sign in with one touch, no password, no PIN")}
              </li>
              <li>
                <CheckIcon width={14} height={14} /> {tr("Belongs to this device only; your fingerprint never leaves it")}
              </li>
              <li>
                <CheckIcon width={14} height={14} /> {tr("Can't be phished, guessed or reused")}
              </li>
            </ul>
          </div>

          {offerMsg && (
            <p className={cn(offerMsg.kind === "ok" ? "login-success" : "login-error", "text-center")} role="status">
              {offerMsg.text}
            </p>
          )}

          <button type="button" className="login-submit" onClick={onAddPasskeyNow} disabled={offerBusy || offerMsg?.kind === "ok"}>
            <FingerprintIcon width={16} height={16} />
            {offerBusy ? tr("Waiting for your device…") : tv("Set up {{bio}}", { bio })}
          </button>
          <button type="button" onClick={onSkipPasskey} disabled={offerBusy} className="login-back justify-center">
            {tr("Not now")}
          </button>
        </div>
      )}

      {/* ── 2FA ─────────────────────────────────────────────────────────── */}
      {stage === "twofa" && (
        <form onSubmit={(e) => e.preventDefault()} className="mt-6 flex flex-col gap-5" noValidate>
          {/* Whose account, and which step is already behind them — so the two
              screens read as one sequence rather than a failed first attempt.
              No "Not you?" here: the way out of a half-finished sign-in is
              Back, and switching account mid-challenge would strand the
              pending token. */}
          {remembered && (
            <div className="login-identity">
              <div className="login-identity-row">
                <IdentityAvatar url={avatarUrl} name={fullName || rememberedEmail} />
                <div className="min-w-0 flex-1">
                  <p className="login-identity-name">{fullName}</p>
                  <p className="login-identity-email">{rememberedEmail}</p>
                </div>
              </div>
            </div>
          )}
          <p className="login-verified">
            <CheckIcon width={13} height={13} />
            {twofaVia === "passkey"
              ? tr("Passkey verified")
              : twofaVia === "pin"
                ? tr("PIN verified")
                : tr("Password verified")}
          </p>
          {useRecovery ? (
            <div className="login-field">
              <input
                type="text"
                // Not `one-time-code`: that is the SMS/TOTP autofill hint, and
                // offering a password manager's 6-digit suggestion in the field
                // that wants a ten-character printout code is worse than no hint.
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-label={tr("Recovery code")}
                placeholder="XXXXX-XXXXX"
                value={recovery}
                onChange={(e) => setRecovery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && recovery.trim().length >= 10) void submitCode(recovery);
                }}
                disabled={busy}
                // Focus RECOVERY: the field the user was typing in is gone.
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
              />
            </div>
          ) : (
            <OtpInput
              value={code}
              onChange={setCode}
              onComplete={submitCode}
              // Focus RECOVERY: the field the user was typing in is gone.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              disabled={busy}
            />
          )}
          {error && (
            <p className="login-error text-center" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="login-submit"
            onClick={() => submitCode(useRecovery ? recovery : code)}
            disabled={busy || (useRecovery ? recovery.trim().length < 10 : code.length < 6)}
          >
            {busy ? tr("Verifying…") : tr("Verify")}
          </button>
          <button
            type="button"
            className="login-alt-link"
            onClick={() => {
              setUseRecovery((v) => !v);
              clearErrors();
              setCode("");
              setRecovery("");
            }}
          >
            {useRecovery ? tr("Use a code from the app") : tr("Lost your phone?")}
          </button>
          <button
            type="button"
            className="login-back"
            onClick={() => {
              setStage("credentials");
              clearErrors();
              setCode("");
              setRecovery("");
              setUseRecovery(false);
            }}
          >
            <ArrowLeftIcon width={14} height={14} /> {tr("Back")}
          </button>
        </form>
      )}
    </div>
  );
}
