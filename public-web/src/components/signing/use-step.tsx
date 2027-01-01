import * as React from "react";
import { useTranslation } from "react-i18next";
import { PublicApiError, messageFor } from "@/lib/api";

/** What a refused step means for the page: what to say, a code to type again, or a paper that moved on. */
export type Refusal = { message: string; code: boolean; stale: boolean };

/**
 * A refused step in the page's own words, on both links. `words` names the key
 * of `site` that says a refusal the page words itself, and `movedOn` the ones
 * after which the paper is no longer what was on screen.
 */
export function useRefusal(words: (why: string) => string | undefined, movedOn: RegExp) {
  const { t } = useTranslation();
  return React.useCallback(
    (e: unknown): Refusal => {
      const api = e instanceof PublicApiError ? e : null;
      const why = api?.isNotFound ? "NOT_FOUND" : api?.code || "";
      const code = /^OTP_/.test(why);
      const own = code ? `signing.otp.${why}` : words(why);
      return {
        message: own ? t([`site.${own}`, "site.signing.otp.OTP_INVALID"]) : messageFor(e, t("site.signing.failed")),
        code,
        stale: movedOn.test(why),
      };
    },
    [t, words, movedOn],
  );
}

/** One step at a time: busy while it runs, then what went wrong, or what to know. `says` shows both. */
export function useStep(explain: (e: unknown) => Refusal, onStale: () => void, onCode: () => void) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [note, setNote] = React.useState("");
  /** What was said about the last press goes with the next step. */
  const clear = () => {
    setError("");
    setNote("");
  };
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    clear();
    try {
      await fn();
    } catch (e) {
      const why = explain(e);
      setError(why.message);
      if (why.code) onCode();
      if (why.stale) onStale();
    } finally {
      setBusy(false);
    }
  }
  const says = (
    <>
      {note ? <p role="status" className="text-sm text-muted-foreground">{note}</p> : null}
      {error ? <p role="alert" className="text-sm font-medium text-[rgb(var(--bad))]">{error}</p> : null}
    </>
  );
  return { busy, run, clear, setNote, says };
}
