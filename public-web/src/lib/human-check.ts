/**
 * The Cloudflare Turnstile token each protected form is holding, by form.
 *
 * Kept tiny and free of the widget on purpose: `api.ts` imports this so a POST
 * can carry the token in `X-Turnstile-Token`, and `api.ts` is in every visitor's
 * first download. The widget itself (`components/site/human-check.tsx`) loads
 * only on a page with a protected form, and only for a tenant with keys.
 *
 * A token is single use. `take` hands it to one request and forgets it, and
 * tells the widget, which fetches a fresh one for a second attempt. Without
 * that a visitor who mistyped their email would be refused on the retry for a
 * reason they cannot see.
 */

export type HumanAction = "message" | "contact" | "quote" | "careers" | "account-opening";

const tokens = new Map<HumanAction, string>();
const listeners = new Map<HumanAction, Set<() => void>>();

/** The widget reports a fresh token (or null when it expired). */
export function setHumanToken(action: HumanAction, token: string | null): void {
  if (token) tokens.set(action, token);
  else tokens.delete(action);
}

export function hasHumanToken(action: HumanAction): boolean {
  return tokens.has(action);
}

/** Hand the token to one request, and ask the widget for the next one. */
export function takeHumanToken(action: HumanAction): string | null {
  const token = tokens.get(action) || null;
  tokens.delete(action);
  if (token) listeners.get(action)?.forEach((fn) => fn());
  return token;
}

/** The widget's "your token was used" subscription. */
export function onHumanTokenTaken(action: HumanAction, fn: () => void): () => void {
  if (!listeners.has(action)) listeners.set(action, new Set());
  listeners.get(action)!.add(fn);
  return () => {
    listeners.get(action)?.delete(fn);
  };
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Wait until the form holds a token, or the check turns out to be off.
 *
 * The check runs by itself and takes a few seconds, twenty or more on a slow
 * line, and a token expires after five minutes on the page. A form that sends
 * without looking is refused with HUMAN_CHECK_REQUIRED for a reason its reader
 * cannot see (account opening, 23/12/2026), so one press waits here instead.
 * False when no token came in time.
 */
export async function whenHumanReady(
  action: HumanAction,
  isOff: () => boolean,
  { timeoutMs = 45_000, everyMs = 250 }: { timeoutMs?: number; everyMs?: number } = {},
): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (isOff() || hasHumanToken(action)) return true;
    if (Date.now() >= until) return false;
    await pause(everyMs);
  }
}

export const HUMAN_HEADER = "X-Turnstile-Token";

/** Whether a failed request was refused by the bot check, so the form can say so. */
export const isHumanCheckCode = (code: string | undefined | null): boolean =>
  code === "HUMAN_CHECK_REQUIRED" || code === "HUMAN_CHECK_FAILED";
