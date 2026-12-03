/**
 * Quick PIN (platform migration 0132): four digits that sign the person in to
 * the console from any device, instead of the password. The owner's decisions
 * (3 Dec 2026): it works on every device, and it is four digits, exactly like
 * the tenant app's Quick PIN.
 *
 * Kept out of lib/api.ts for the same reason lib/profile.ts is: that file is
 * the sign-in client, and this is a feature that only needs to call it.
 */
import { api } from "./api";
import type { LoginResult } from "./types";

export const PIN_LENGTH = 4;

const PIN_PATTERN = /^\d{4}$/;
const COMMON = new Set(["1004", "2000", "2001", "1998", "1999", "2468", "1357", "4321", "1122"]);

/**
 * Why a PIN is refused, in words a person can act on, or null when it is fine.
 *
 * A COPY of packages/shared/rules/quick-pin.js weakPinReason, the rule the API
 * applies. The console does not build against @praxis/shared (no alias, no
 * Zod), so the copy is held to the original for all 10,000 PINs by
 * quick-pin.test.ts: a screen that accepted 1122 while the server answered 422
 * after the button was pressed is exactly what the shared rule exists to stop.
 */
export function weakPinReason(pin: string | null | undefined): string | null {
  const p = pin === null || pin === undefined ? "" : String(pin);
  if (!PIN_PATTERN.test(p)) return `Your PIN must be exactly ${PIN_LENGTH} digits.`;

  const d = p.split("").map(Number);
  if (d.every((x) => x === d[0])) return "A PIN can't be one digit repeated. Pick something less guessable.";

  const up = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const down = d.every((x, i) => i === 0 || x === d[i - 1] - 1);
  if (up || down) return "A PIN can't be a straight run like 1234 or 9876. Pick something less guessable.";

  if (d[0] === d[2] && d[1] === d[3]) return "A PIN can't be a repeated pair like 1212. Pick something less guessable.";
  if (d[0] === d[1] && d[2] === d[3]) return "A PIN can't be two doubles like 1122. Pick something less guessable.";

  if (COMMON.has(p)) return "That PIN is one of the most commonly used. Pick something less guessable.";
  return null;
}

/** Only digits, at most four: what a PIN box keeps of whatever was typed or pasted. */
export const pinDigits = (v: string) => v.replace(/\D/g, "").slice(0, PIN_LENGTH);

export type QuickPinStatus = {
  enabled: boolean;
  created_at: string | null;
  updated_at: string | null;
  last_used_at: string | null;
};

export const getQuickPin = () => api<QuickPinStatus>("/me/pin");

/** Set or change the PIN. The current password is asked for every time. */
export const setQuickPin = (pin: string, currentPassword: string) =>
  api<QuickPinStatus>("/me/pin", { method: "PUT", body: { pin, current_password: currentPassword } });

export const removeQuickPin = () => api<QuickPinStatus>("/me/pin", { method: "DELETE" });

/** Sign in with the email and the PIN; answers what password sign-in answers. */
export const pinLogin = (email: string, pin: string) =>
  api<LoginResult>("/auth/pin/login", { method: "POST", body: { email, pin } });

/* ── Which way this device signs in ──────────────────────────────────────── */

/**
 * The sign-in screen opens on whichever way was used last on this browser. A
 * convenience only: it holds no secret, and an empty or blocked storage just
 * means the password tab comes first.
 */
const METHOD_KEY = "praxis_pc_signin_method";
export type SignInMethod = "password" | "pin";

export function lastSignInMethod(): SignInMethod {
  try {
    return localStorage.getItem(METHOD_KEY) === "pin" ? "pin" : "password";
  } catch {
    /* @silent:storage: no storage means the password tab comes first */
    return "password";
  }
}

export function rememberSignInMethod(m: SignInMethod) {
  try {
    localStorage.setItem(METHOD_KEY, m);
  } catch {
    /* @silent:storage: the next visit opens on the password tab, nothing else */
  }
}
