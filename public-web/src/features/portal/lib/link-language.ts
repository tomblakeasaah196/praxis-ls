/**
 * The link in an invitation, or one a colleague shared, is written to one person
 * in their language (`?lang=fr`, POR-19). The page opens in it by itself
 * (lib/i18n.ts); this keeps it, so the portal is still in French the next time
 * they come without the link. They can change it on the sign-in page and in
 * their account.
 */
import * as React from "react";
import { setLang } from "@/lib/i18n";
import { asLanguage } from "@/lib/site-switches";

export function useLinkLanguage(asked: string | null): void {
  React.useEffect(() => {
    const lang = asLanguage(asked);
    if (lang) setLang(lang);
  }, [asked]);
}
