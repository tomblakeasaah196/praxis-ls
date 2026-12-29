import { partyCommon } from "@shared";
import { tr } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";

export type FirstContact = { name: string; email: string; phone: string };

/**
 * What the server would refuse of the first contact of a new client or supplier,
 * by box (PPL-23). Its refusal names the contact, not the box, and an email or a
 * phone typed without a name was left out without a word.
 */
export function contactErrors(contact: FirstContact): Partial<Record<keyof FirstContact, string>> {
  if (!Object.values(contact).some((v) => v.trim())) return {};
  const read = partyCommon.contactCreate.safeParse(contact);
  if (read.success) return {};
  const said: Partial<Record<keyof FirstContact, string>> = {};
  for (const { path, message } of read.error.issues) said[path[0] as keyof FirstContact] ??= serverWords(message);
  if (said.name) said.name = tr("Enter the contact's name, or empty the email and the phone.");
  return said;
}
