/**
 * What went wrong with a call, in words a person can act on, and whether the
 * server has decided anything. Shared by the call of two (call-session.ts) and
 * the group (group-session.ts), so both say the same thing about the same fault.
 */
import { ApiError } from "@/lib/api-client";
import { tr } from "@/lib/i18n";

/** The server's error text, translated for the cases it can be. */
export function errText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "CALLER_BUSY") return tr("You are already on a call");
    if (err.code === "CALLEE_BUSY") return tr("That person is on another call");
    if (err.message) return err.message;
  }
  return tr("Could not connect the call");
}

/** Why the microphone could not be opened, in words a person can act on. */
export function micErrText(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return tr("Microphone blocked. Allow it for this site to make and take calls");
  }
  if (name === "NotFoundError" || (err instanceof Error && err.message === "no-media-device")) {
    return tr("No microphone found on this device");
  }
  return tr("The microphone could not be opened");
}

/** Why a call cannot start or be answered right now, when it is this device. */
export const notConnectedText = () => tr("Praxis is not connected. Check your connection and try again.");

/** The server did not decide this: the network, a gateway, a fault, "not now", or
 *  the call server it had to ask is away (424, smartcomm.room.service.js). */
export function undecided(err: unknown): boolean {
  const status = err instanceof ApiError ? err.status : 0;
  return status === 0 || status === 401 || status === 408 || status === 424 || status === 429 || status >= 500;
}

export const codeOf = (err: unknown): string | undefined => (err instanceof ApiError ? err.code : undefined);

/** "NotReadableError: Could not start audio source", for the call's record. */
export function failureReason(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`.slice(0, 120);
  return String(err ?? "unknown").slice(0, 120);
}
