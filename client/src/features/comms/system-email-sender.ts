/**
 * The System Email form's sender fields, read from the saved config.
 *
 * Its own file so `setup.tsx` exports only components (fast refresh), and so
 * the rule is testable without rendering the form. The address rules are
 * `@praxis/shared` systemEmail, the same ones the API applies.
 */
import { systemEmail } from "@shared";
import type * as scapi from "@/lib/smartcomm-api";

/**
 * The saved From split into the two fields: `"Acme" <billing@acme.example>`
 * becomes the address and the name, unless a From Name is saved separately.
 * A blank From is pre-filled with the SMTP user when that is an address, since
 * the signed-in account is the one sender its server is sure to accept.
 */
export function senderFieldsFrom(em: scapi.CommsConfig["email"] | undefined) {
  const saved = (em?.from || "").trim();
  const address = systemEmail.addressOf(saved);
  const lt = saved.lastIndexOf("<");
  const nameInFrom =
    address && lt > 0 ? saved.slice(0, lt).trim().replace(/^"|"$/g, "").trim() : "";
  const user = (em?.smtp_user || "").trim();
  return {
    from: saved ? (address ?? saved) : systemEmail.isEmailAddress(user) ? user : "",
    from_name: (em?.from_name || "").trim() || nameInFrom,
    reply_to: em?.reply_to || "",
    /** True while the From is the pre-filled SMTP user, so it follows the user field. */
    fromFollowsUser: !saved,
  };
}
