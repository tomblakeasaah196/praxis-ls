/**
 * The one language the admin console allows this company's website, or null when
 * it allows both (LAN-03). The page a printed code opens is part of the website:
 * public-web's copy of it reads the same switch.
 *
 * `known` is false until the answer is in, so a page in English only never shows
 * French for a moment first. A read that fails, or takes too long, leaves both
 * languages: somebody checking a paper is never kept waiting for this.
 */
import * as React from "react";
import { tenant } from "@/lib/api-client";

type Language = "en" | "fr";
const LONGEST_WAIT_MS = 3000;

export function useOnlyLanguage(): { only: Language | null; known: boolean } {
  const [state, setState] = React.useState<{ only: Language | null; known: boolean }>({ only: null, known: false });
  React.useEffect(() => {
    let live = true;
    const answer = (only: Language | null) => live && setState({ only, known: true });
    const timer = window.setTimeout(() => answer(null), LONGEST_WAIT_MS);
    tenant<{ switches?: { languages_allowed?: Language[] } }>("/public/site/theme", { auth: false })
      .then((t) => {
        const allowed = t?.switches?.languages_allowed ?? [];
        answer(allowed.length === 1 ? allowed[0] : null);
      })
      .catch(() => answer(null))
      .finally(() => window.clearTimeout(timer));
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, []);
  return state;
}
