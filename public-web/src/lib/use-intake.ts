import * as React from "react";
import { buildUrl, PublicApiError } from "./api";
import { getLang, tStatic } from "./i18n";
import { cleanIntake, fieldErrorsOf, HUMAN_ACTION_FOR, type IntakeReceipt, type Trap } from "./intake-api";
import { HUMAN_HEADER, isHumanCheckCode, takeHumanToken } from "./human-check";
import { postWithProgress } from "./post-with-progress";

/**
 * Send one of the site's forms, with its documents when it carries some: that
 * body is megabytes of base64 on a phone, so `onProgress` says how far it is.
 * Without documents it is the form's own `send`. The bot check and the language
 * the visitor reads in travel the same way in both.
 */
export function sendIntake<B extends { documents?: unknown[] }>(
  form: { path: keyof typeof HUMAN_ACTION_FOR; send: (body: B, startedAt?: number) => Promise<IntakeReceipt> },
  body: B,
  startedAt: number | undefined,
  onProgress: (pct: number) => void,
): Promise<IntakeReceipt> {
  if (!body.documents?.length) return form.send(body, startedAt);
  const human = takeHumanToken(HUMAN_ACTION_FOR[form.path]);
  return postWithProgress<IntakeReceipt>(
    buildUrl(form.path, { lang: getLang() }),
    cleanIntake(body, startedAt),
    onProgress,
    human ? { [HUMAN_HEADER]: human } : {},
  );
}

/**
 * The state every intake form shares: a busy flag, one error line, per-field
 * errors from the server's 422, a honeypot, and the timestamp that makes the
 * honeypot's partner work.
 *
 * ── WHY THE TIMESTAMP IS IN THE HOOK AND NOT IN EACH FORM ─────────────────
 *
 * `public_intake.validator.js` refuses any submission that arrives under
 * 1500 ms after `form_started_at` (`SPAM_REJECTED`). A form that omits the field
 * is not spared — it just stops being a form a bot can win at, which pushes the
 * spam onto the 5-per-hour rate limit, which is per-connection, which means the
 * first scraper of the day uses up the whole office's quota. Stamping mount time
 * is one line here and cannot be forgotten in four places.
 *
 * The same argument for `website_url`. It is kept in STATE rather than being a
 * discarded input, because what matters is that a bot which fills every field
 * it finds has its value TRAVEL: `z.string().max(0)` then fails it. A person
 * leaves it empty, and `intake-api`'s payload cleaner drops empty strings, so
 * the key never leaves the browser — which passes, exactly as an empty one
 * would, because the schema marks it `.optional()`. Omitted and empty are the
 * same outcome; filled is the one that is not, and that is the whole trap.
 *
 * On success the payload the server hands back (`{ received, reference }`) is
 * surfaced, because a quote reference is the one thing that lets a client chase
 * their request by phone instead of by hope.
 */
export type IntakeState<T> = {
  busy: boolean;
  error: string | null;
  fields: Record<string, string>;
  result: T | null;
  honeypot: string;
  setHoneypot: (v: string) => void;
  startedAt: number;
  submit: (body: object) => Promise<T | null>;
  reset: () => void;
};

export function useIntake<T = { received: boolean; reference: string }>(opts: {
  send: (body: object, startedAt: number) => Promise<T>;
  /** A 429 has its own sentence — "try again later" beats "something went wrong"
   *  when the reader is the twelfth person at their desk to try. */
  onRateLimited?: string;
  onFailed?: string;
  /** The caller's own words for a failure, where its requests do not fail as the site's do (the portal's). */
  errorText?: (e: unknown) => string;
}): IntakeState<T> {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fields, setFields] = React.useState<Record<string, string>>({});
  const [result, setResult] = React.useState<T | null>(null);
  const [honeypot, setHoneypot] = React.useState("");
  // The mount time, once. `Date.now()` at submit would always be 0 and the trap
  // would refuse every real submission.
  const startedAt = React.useRef(Date.now()).current;
  const mounted = React.useRef(true);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const sendRef = React.useRef(opts.send);
  sendRef.current = opts.send;

  async function submit(body: object): Promise<T | null> {
    setBusy(true);
    setError(null);
    setFields({});
    const trap: Trap = {
      website_url: (honeypot || "") as "",
      form_started_at: startedAt,
    };
    try {
      const r = await sendRef.current({ ...body, ...trap }, startedAt);
      if (mounted.current) setResult(r);
      return r;
    } catch (e) {
      if (mounted.current) {
        setFields(fieldErrorsOf(e));
        setError(
          opts.errorText
            ? opts.errorText(e)
            : e instanceof PublicApiError && e.isRateLimited
            ? opts.onRateLimited || tStatic("errors.intakeRateLimited")
            : e instanceof PublicApiError && isHumanCheckCode(e.code)
              ? tStatic("errors.humanCheck")
              : opts.onFailed || tStatic("errors.generic"),
        );
      }
      return null;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function reset() {
    setResult(null);
    setError(null);
    setFields({});
  }

  return {
    busy,
    error,
    fields,
    result,
    honeypot,
    setHoneypot,
    startedAt,
    submit,
    reset,
  };
}
