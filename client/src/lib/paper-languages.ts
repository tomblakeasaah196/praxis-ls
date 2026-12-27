/**
 * Which languages a kind of paper may be in (LAN-01).
 *
 * The admin console allows a company English, French or both for each family of
 * papers. A screen that offers a language asks here first: with one allowed
 * there is nothing to choose, so it shows no choice and uses `only`.
 *
 *   const { only } = usePaperLanguage("PAYSLIP");
 *   {!only && <Segmented … />}
 *
 * While the answer is on its way, and if it cannot be read, a screen is as it
 * was before there was a rule: both are offered. The server prints by the rule
 * whatever it is sent, so a choice made in that moment cannot break it.
 */
import { useQuery } from "@tanstack/react-query";
import { paperLanguages } from "@praxis/shared";
import { tenant } from "@/lib/api-client";
import { tenantKey } from "@/lib/query-client";

export type PaperLang = paperLanguages.Lang;
type Allowed = { types: Record<string, PaperLang[]>; families: Record<paperLanguages.Family, PaperLang[]> };

const PATH = "/document-templates/languages";
/** Set once for a company and hardly ever again: asked at most every ten minutes. */
const FRESH_FOR = 10 * 60_000;

function useAllowed(): Allowed | undefined {
  return useQuery({ queryKey: tenantKey(PATH), queryFn: () => tenant<Allowed>(PATH), staleTime: FRESH_FOR }).data;
}

const answer = (allowed: PaperLang[] | undefined) => ({
  languages: paperLanguages.allowedLanguages(allowed),
  /** The one language when there is no choice, else null. */
  only: paperLanguages.onlyLanguage(allowed),
});

/** For one kind of paper, by its document type ("QUOTATION"). */
export const usePaperLanguage = (docType: string) => answer(useAllowed()?.types?.[docType]);

/** For a message that carries no paper but goes to the same readers. */
export const useFamilyLanguage = (family: paperLanguages.Family) => answer(useAllowed()?.families?.[family]);
