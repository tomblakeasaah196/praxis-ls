import { tr } from "@/lib/i18n";
import * as api from "@/lib/site-content-api";
import { requiredMessage, type SiteLang } from "@/lib/site-languages";
import { closingProblem, figuresProblem, heroProblem, listProblem, listTo } from "./website-card-model";
import type { WebsiteBand, WebsitePageDef } from "./website-registry";
import type { Drafts } from "./website-page-card";

/** The block each band reads, the way the public page finds it: the first of
 *  its type; on Partners the first and second list (a card grid or a list). */
export function bandBlocks(blocks: api.SiteBlock[]): Partial<Record<WebsiteBand, api.SiteBlock>> {
  const sorted = [...blocks].sort((a, b) => a.sort_order - b.sort_order);
  const first = (type: string) => sorted.find((b) => b.type === type);
  const lists = sorted.filter((b) => b.type === "card_grid" || b.type === "feature_list");
  return {
    hero: first("hero"),
    figures: first("stat_counters"),
    how: first("feature_list"),
    closing: first("cta_band"),
    lookingFor: first("feature_list"),
    handle: lists[0],
    nominate: lists[1],
  };
}

/** The first thing wrong with the card, or null. */
export function cardProblem(def: WebsitePageDef, d: Drafts, lang: SiteLang): string | null {
  for (const band of def.bands) {
    const p =
      band === "hero"
        ? heroProblem(d.hero, lang)
        : band === "closing"
          ? closingProblem(d.closing, lang)
          : band === "figures"
            ? figuresProblem(d.figures, lang)
            : listProblem(d[band], lang);
    if (p) return p;
  }
  if (def.key === "partners" && !listTo(d.handle) && listTo(d.nominate)) {
    return tr("Fill in What We Handle first: the page reads the two lists in that order.");
  }
  if (def.seo) {
    const other: SiteLang = lang === "fr" ? "en" : "fr";
    for (const v of [d.seo.title, d.seo.description]) {
      if (v[other].trim() && !v[lang].trim()) return requiredMessage(lang);
    }
  }
  return null;
}
