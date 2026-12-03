/**
 * Which language a salary advance agreement opens in (B-09, 3 Dec 2026).
 *
 * A module of its own so the viewer file exports only components (fast
 * refresh), and so the dialog that signs and the viewer that reads agree.
 *
 * "The employee's own language" is the language they read the app in: the
 * top-bar choice `lib/i18n` keeps per account. It is the one they are reading
 * the undertaking in on the signing screen, so it is also the language they
 * sign in. Their contract's language was the old default, and it is a choice
 * HR makes once for the contract, not one the employee makes: it is how an
 * English-speaking employee was handed French in the demo.
 */
import { currentLocale } from "@/lib/i18n";
import type { AdvanceRequest } from "@/lib/hr-api";

/** The language this person reads the app in. */
export const screenLanguage = (): "en" | "fr" => (currentLocale().startsWith("fr") ? "fr" : "en");

/** What a viewer opens on: the signed language once there is one (that is the
 *  copy with legal force), the reader's own until then. */
export const openingLanguage = (r: Pick<AdvanceRequest, "signed_language">): "en" | "fr" =>
  r.signed_language === "en" || r.signed_language === "fr" ? r.signed_language : screenLanguage();
