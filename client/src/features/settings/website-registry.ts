/**
 * The public website's pages, as the editor shows them (D8).
 *
 * ── ONE CARD PER PAGE THE SITE ACTUALLY HAS ───────────────────────────────
 *
 * The routes of `public-web` are fixed, so the editor is too: one card per
 * real page, holding only what that page reads. The site fetches block
 * content for four `site_page` keys (home, careers, partners, trust) and the
 * search head reads the meta of twelve (src/shared/http/public-head-brand.js).
 * Every other field the old free-form editor offered (key, address, title, the
 * block types nothing draws) was stored and never shown, so it is gone.
 *
 * ── ONE HOME PER FACT (D10) ───────────────────────────────────────────────
 *
 * `OWNED_COPY_KEYS` are the Wording keys a card field replaces on the site.
 * The Wording screen does not list them: the card is where that sentence is
 * written, and the standard wording shows as the card field's placeholder.
 */
import { tr, trc } from "@/lib/i18n";
import type { SiteSwitches } from "@/lib/site-settings-api";

export type WebsitePageKey =
  | "home"
  | "about"
  | "services"
  | "partners"
  | "trust"
  | "careers"
  | "insights"
  | "contact"
  | "track"
  | "quote"
  | "portfolio"
  | "verify"
  | "legal";

/** The two cards about the whole site rather than one page. */
export type WebsiteSiteCardKey = "site" | "seo-ai";
export type WebsiteCardKey = WebsitePageKey | WebsiteSiteCardKey;

/** A band a card edits, each one a `site_block` the page reads. */
export type WebsiteBand =
  | "hero"
  | "figures"
  | "how"
  | "closing"
  | "handle"
  | "nominate"
  | "lookingFor";

export type SwitchKey = keyof Omit<SiteSwitches, "languages" | "languages_allowed">;

export type WebsitePageDef = {
  key: WebsitePageKey;
  label: () => string;
  /** Where the page lives on the public site. */
  path: string;
  /** The search head reads this page's meta, so the card has SEO fields and a
   *  Publish (the head reads published rows only). */
  seo: boolean;
  /** Photograph slots on this page, hero first. */
  slots: string[];
  bands: WebsiteBand[];
  switches: SwitchKey[];
};

export const WEBSITE_PAGES: WebsitePageDef[] = [
  {
    key: "home",
    label: () => tr("Home"),
    path: "/",
    seo: true,
    slots: ["home-hero"],
    bands: ["hero", "figures", "how", "closing"],
    switches: ["case_notes", "corridors"],
  },
  { key: "about", label: () => trc("About", "page"), path: "/about", seo: true, slots: ["about-hero"], bands: [], switches: [] },
  { key: "services", label: () => tr("Services"), path: "/services", seo: true, slots: ["services-hero"], bands: [], switches: [] },
  {
    key: "partners",
    label: () => tr("Partners"),
    path: "/partners",
    seo: true,
    slots: ["partners-hero"],
    bands: ["hero", "handle", "nominate"],
    switches: [],
  },
  { key: "trust", label: () => tr("Trust"), path: "/trust", seo: true, slots: ["trust-hero"], bands: ["hero"], switches: [] },
  {
    key: "careers",
    label: () => trc("Careers", "page"),
    path: "/careers",
    seo: true,
    slots: ["careers-hero"],
    bands: ["lookingFor"],
    switches: ["careers_in_header"],
  },
  { key: "insights", label: () => trc("Insights", "site"), path: "/insights", seo: true, slots: ["insights-hero"], bands: [], switches: [] },
  { key: "contact", label: () => tr("Contact"), path: "/contact", seo: true, slots: ["contact-hero"], bands: [], switches: [] },
  { key: "track", label: () => trc("Track", "page"), path: "/track", seo: true, slots: ["track-hero"], bands: [], switches: [] },
  { key: "quote", label: () => trc("Quote", "page"), path: "/quote", seo: true, slots: ["quote-hero"], bands: [], switches: [] },
  {
    key: "portfolio",
    label: () => tr("Our Work"),
    path: "/portfolio",
    seo: true,
    slots: ["portfolio-hero"],
    bands: [],
    switches: ["portfolio"],
  },
  { key: "verify", label: () => trc("Verify", "page"), path: "/verify", seo: true, slots: ["verify-hero"], bands: [], switches: [] },
  // The Impressum and the privacy policy: Master Data and Documents hold the
  // words, and the head has no meta for either, so only the photographs here.
  { key: "legal", label: () => tr("Legal"), path: "/legal", seo: false, slots: ["impressum-hero", "privacy-hero"], bands: [], switches: [] },
];

export const SITE_CARDS: { key: WebsiteSiteCardKey; label: () => string }[] = [
  { key: "site", label: () => tr("Site Options") },
  { key: "seo-ai", label: () => tr("SEO and AI") },
];

/** The title stored on a page's row the first time its card saves. The API
 *  requires one in the site's language; nothing on the site prints it. */
export const STORED_TITLES: Record<WebsitePageKey, { en: string; fr: string }> = {
  home: { en: "Home", fr: "Accueil" },
  about: { en: "About", fr: "À propos" },
  services: { en: "Services", fr: "Services" },
  partners: { en: "Partners", fr: "Partenaires" },
  trust: { en: "Trust", fr: "Confiance et conformité" },
  careers: { en: "Careers", fr: "Carrières" },
  insights: { en: "Insights", fr: "Actualités" },
  contact: { en: "Contact", fr: "Contact" },
  track: { en: "Track", fr: "Suivi" },
  quote: { en: "Quote", fr: "Devis" },
  portfolio: { en: "Our Work", fr: "Nos réalisations" },
  verify: { en: "Verify", fr: "Vérifier" },
  legal: { en: "Legal", fr: "Mentions légales" },
};

export const pageDef = (key: string): WebsitePageDef | null =>
  WEBSITE_PAGES.find((p) => p.key === key) ?? null;

export const isCardKey = (key: string): key is WebsiteCardKey =>
  Boolean(pageDef(key)) || SITE_CARDS.some((c) => c.key === key);

/** The page a card stores under: a page with no bands and no SEO (Legal)
 *  stores nothing and has no Publish. */
export const storesPage = (def: WebsitePageDef) => def.seo || def.bands.length > 0;

/** The three step photographs, shown with the How It Works steps. */
export const HOME_STEP_SLOTS = ["home-step-1", "home-step-2", "home-step-3"];

/** The site-wide switches that sit on no page card. */
export const SITE_SWITCHES: SwitchKey[] = ["top_rail"];

/** The page-not-found photograph: no page card owns it. */
export const SITE_SLOTS = ["notfound-hero"];

/**
 * How many figures the homepage hero takes off the top of the Figures list.
 * Mirrors `HERO_FIGURE_COUNT` in `public-web/src/lib/site-api.ts`; the two
 * apps install their own dependencies, so it is a copy, and it moves in both.
 */
export const HERO_FIGURE_COUNT = 3;

/**
 * What a live figure is called on the page card's **Live Figure** list. The server
 * names its metrics by key (`site_content.metrics.js`); a key is never shown to a
 * person, so an unknown one reads as "Live figure" rather than as code.
 */
// @prose:keep "m³" in Volume Handled is a unit symbol, not a word to capitalise
export const LIVE_FIGURE_LABEL: Record<string, string> = {
  "dossiers.completed_count": "Files Completed",
  "clients.served_count": "Clients Served",
  "dossiers.volume_cbm_total": "Volume Handled (m³)",
  "dossiers.tonnage_total": "Tonnage Handled",
  "operations.avg_clearance_hours": "Average Clearance Time (Hours)",
  "coverage.countries_count": "Countries Covered",
  "company.years_active": "Years in Business",
  "services.published_count": "Services Published",
};

export const liveFigureLabel = (key: string): string => LIVE_FIGURE_LABEL[key] ?? "Live Figure";

/** The pages whose search title and sentence the share card reads. */
const SHARE_STEMS: WebsitePageKey[] = WEBSITE_PAGES.filter((p) => p.seo).map((p) => p.key);

/**
 * The Wording keys a card owns. A key here is read by the site only as the
 * fallback of a card field (or only on the page whose card writes it), so the
 * Wording screen does not offer it a second time. Shared keys (the hero's
 * Request a Quote, the quote band read on four pages) stay in Wording.
 */
export const OWNED_COPY_KEYS: readonly string[] = [
  // Home: the hero headline and lead, and the how-it-works steps.
  "site.hero.titleMain",
  "site.hero.titleAccent",
  "site.hero.sub",
  "site.how.steps.",
  // Partners and Trust heroes.
  "site.partnersPage.eyebrow",
  "site.partnersPage.title",
  "site.partnersPage.sub",
  "site.trust.sub",
  // Careers: the looking-for heading.
  "site.careers.lookingFor",
  // About: the hero and the section titles, written in About.
  "site.about.titleMain",
  "site.about.titleAccent",
  "site.about.sub",
  "site.aboutPage.eyebrow",
  "site.aboutPage.storyTitle",
  "site.aboutPage.principlesTitle",
  "site.aboutPage.messageTitle",
  "site.aboutPage.officesTitle",
  "site.aboutPage.sectorsTitle",
  "site.aboutPage.standardsTitle",
  // Every page's search title and sentence: one set, on its card.
  ...SHARE_STEMS.flatMap((s) => [`site.share.${s}Title`, `site.share.${s}Description`]),
];

/** True when a card owns this Wording key. An entry ending in "." owns every
 *  key below it. */
export function isOwnedCopyKey(key: string): boolean {
  return OWNED_COPY_KEYS.some((k) => (k.endsWith(".") ? key.startsWith(k) : key === k));
}


export const cardPath = (key: string) => `/settings/website/pages/${key}`;


/** The About bands' photographs. Its hero is on the About page card. */
export const ABOUT_SLOTS = [
  "about-story",
  "about-principles",
  "about-office-1",
  "about-office-2",
  "about-office-3",
  "about-sectors",
  "about-standards",
  "about-closing",
];
