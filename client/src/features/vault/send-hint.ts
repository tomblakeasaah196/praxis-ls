import { tr } from "@/lib/i18n";
import { docTypeLabel } from "./signature-vocab";

/**
 * The message box's hint, naming the document being sent (EMP-01). It used to
 * read "Please sign the attached transit order" on a contract, a delivery note
 * and every other document.
 */
export function sendHint(docType: string, fr: boolean): string {
  const words = tr(docTypeLabel(docType)).toLowerCase();
  if (!words) return fr ? "Merci de signer le document ci-joint." : "Please sign the attached document.";
  return fr ? `Merci de signer ce document : ${words}.` : `Please sign the attached ${words}.`;
}
