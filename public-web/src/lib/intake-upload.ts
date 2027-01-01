/**
 * Sending a website message or contact enquiry WITH files, with upload
 * progress (SmartLS website v2, PR 2).
 *
 * `fetch` still reports no upload progress, and 20 MB of base64 on a phone
 * connection is long enough that a silent button reads as a frozen screen and
 * people send twice. So a request that carries files goes through an
 * XMLHttpRequest here: 0 to 99 % while the bytes go up, 100 only once the
 * SERVER has answered. Same envelope, same errors, and the same bot-check
 * header as `publicApi`. Without files it is `publicApi`'s ordinary call.
 *
 * Its own file, like `quote-intake.ts`, so only the two forms that attach
 * files download it.
 */
import { buildUrl } from "./api";
import { postWithProgress } from "./post-with-progress";
import { HUMAN_HEADER, takeHumanToken } from "./human-check";
import {
  cleanIntake,
  contactEnquiries,
  HUMAN_ACTION_FOR,
  websiteMessages,
  type ContactEnquiry,
  type IntakeReceipt,
  type WebsiteMessage,
} from "./intake-api";

function postIntake<T>(path: keyof typeof HUMAN_ACTION_FOR, body: object, onProgress: (pct: number) => void): Promise<T> {
  const token = takeHumanToken(HUMAN_ACTION_FOR[path]);
  return postWithProgress<T>(buildUrl(path), body, onProgress, token ? { [HUMAN_HEADER]: token } : {});
}

export function sendWebsiteMessage(
  body: WebsiteMessage,
  startedAt: number | undefined,
  onProgress: (pct: number) => void,
): Promise<IntakeReceipt> {
  if (!body.documents?.length) return websiteMessages.send(body, startedAt);
  return postIntake<IntakeReceipt>(websiteMessages.path, cleanIntake(body, startedAt), onProgress);
}

export function sendContactEnquiry(
  body: ContactEnquiry,
  startedAt: number | undefined,
  onProgress: (pct: number) => void,
): Promise<IntakeReceipt> {
  if (!body.documents?.length) return contactEnquiries.send(body, startedAt);
  return postIntake<IntakeReceipt>(contactEnquiries.path, cleanIntake(body, startedAt), onProgress);
}
