/**
 * Sending a website quote request WITH its documents (tenant review, meeting 6,
 * PR 2) — the one intake call that needs upload progress.
 *
 * ── WHY THIS IS NOT IN `api.ts` OR `intake-api.ts` ────────────────────────
 *
 * Both are shared: every intake form imports `intake-api.ts`, and everything
 * imports `api.ts`. What only the quote wizard calls would be downloaded by
 * every visitor to every page — the cost `check-bundle.mjs` exists to refuse.
 * Only the quote wizard imports this file, so it travels in the quote chunk.
 */
import { buildUrl } from "./api";
import { getLang } from "./i18n";
import { postWithProgress } from "./post-with-progress";
import { HUMAN_HEADER, takeHumanToken } from "./human-check";
import { cleanIntake, quoteRequests, type IntakeReceipt, type QuoteRequest } from "./intake-api";

/**
 * Send a quote request. With documents, `onProgress` reports the upload —
 * the body is then megabytes of base64 on a phone connection; without, it is
 * the same call `quoteRequests.send` makes.
 */
export function sendQuoteRequest(
  body: QuoteRequest,
  startedAt: number | undefined,
  onProgress?: (pct: number) => void,
): Promise<IntakeReceipt> {
  if (!onProgress || !body.documents || !body.documents.length) return quoteRequests.send(body, startedAt);
  // The bot check (website v2, PR 2), as `publicApi` sends it.
  const human = takeHumanToken("quote");
  // The visitor's language travels as `?lang=` (E2E-16), as `submit` sends it.
  return postWithProgress<IntakeReceipt>(
    buildUrl(quoteRequests.path, { lang: getLang() }),
    cleanIntake(body, startedAt),
    onProgress,
    human ? { [HUMAN_HEADER]: human } : {},
  );
}
