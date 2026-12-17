/**
 * TEST mode sends no email (PSL-01, review of 16/12/2026).
 *
 * The server withholds every email sent on a TEST connection by design
 * (src/services/email.service.js records it SUPPRESSED, PRD §5.5). The screens
 * did not say so: Send Payslips toasted "Sending the payslips by email", and
 * the CEO thought a payslip had gone missing. Every Send button whose email
 * goes through that path says it plainly, before (a note on the screen or in
 * the confirm) and after (the toast), in TEST only. LIVE is unchanged.
 *
 * ONLY for sends that really are withheld in TEST. Some are not: Smart Comms
 * mail and the portal's sign-in invitations go out from LIVE in both modes, so
 * they must never carry this note.
 *
 * Switching environment reloads the app, so reading the store at render is
 * enough; nothing here needs to subscribe.
 */
import { tr } from "@/lib/i18n";
import { tokenStore } from "@/lib/token-store";

export function testSendsNoEmail(): boolean {
  return tokenStore.getEnv() === "sandbox";
}

/** The note's title, before a send. */
export const testNoEmailTitle = () => tr("Test mode sends no email");

/** The toast after a send in TEST: nothing left the server, and nothing is lost. */
export const testNoEmailDone = () =>
  tr("Test mode: no email was sent. Nothing is lost, and in Live the same button emails it.");
