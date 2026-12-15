/**
 * The tenant's public website: pages, blocks and the site wording.
 * `GET/POST/PATCH /site/*`, gated server-side by the website module
 * (site_content.routes.js) and always the one LIVE website (D9).
 *
 * ── FIXED PAGES, NOT A PAGE BUILDER (D8) ──────────────────────────────────
 *
 * The public site reads blocks from four page keys and SEO meta from twelve,
 * so the editor is one fixed card per page (`website-registry.ts`). It never
 * creates a page under a key of its own, never deletes one, and writes only
 * the block types those pages draw (`CardBlockType`). A row is created under
 * its fixed key on the first save.
 *
 * ── WHY `content` IS TYPED HERE AND VALIDATED THERE ───────────────────────
 *
 * The server holds the only definition of a block's shape
 * (`site_content.schema.js`, a Zod schema per type) and answers 422 with field
 * errors. These types are the client's reading of that contract for the types
 * it edits, never authority. `errMsg` turns the 422 into the field list.
 */
import * as React from "react";
import { tenant } from "./api-client";

/** Bilingual text, as the block schema stores it. FR is required upstream; EN
 *  is optional, and the public page falls back FR↔EN rather than blanking. */
/** Both halves may be blank on the wire: which one is REQUIRED is the
 *  tenant's (website v2), so a type cannot say. `useRequiredSiteLanguage`
 *  answers it for a form. */
export type Bilingual = { fr: string; en?: string | null };

export type StatCounterItem = {
  label: Bilingual;
  sublabel?: Bilingual | null;
  unit?: string | null;
  /** The literal. Always present — it is the fallback when a bound metric is
   *  unknown, absent or fails, and the only value for a stat the ERP cannot
   *  compute. */
  value: number;
  /** Optional binding to the metric registry. Refused at save time if it names
   *  a metric that does not exist, so a typo is a 422 rather than a number that
   *  silently never updates. */
  metric_key?: string | null;
};

export type StatChipItem = { label: Bilingual; value: Bilingual };

/** A link as the block schema stores it: a label plus an internal path or a
 *  mailto/tel/https URL. The renderer only follows rooted paths — see the note
 *  in `public-web/src/lib/site-api.ts` on why an absolute URL through `p()`
 *  produces `/public/https://…`. */
export type BlockLink = { label: Bilingual; href: string } | null;

export type HeroContent = {
  kicker?: Bilingual | null;
  title: Bilingual;
  lead?: Bilingual | null;
  cta?: BlockLink;
};

export type FeatureListItem = { title: Bilingual; text?: Bilingual | null };
export type FeatureListContent = {
  title?: Bilingual | null;
  items: FeatureListItem[];
};

export type CtaBandContent = {
  title: Bilingual;
  text?: Bilingual | null;
  cta?: BlockLink;
};

/** The block types the page cards write: each one a band some page draws.
 *  `card_grid` is read on Partners and edited there when a page has one. */
export type CardBlockType =
  | "hero"
  | "stat_counters"
  | "feature_list"
  | "card_grid"
  | "cta_band";

export type SiteBlock = {
  block_id: string;
  page_id?: string;
  type: string;
  sort_order: number;
  is_visible: boolean;
  content: Record<string, unknown>;
};

export type SitePage = {
  page_id: string;
  key: string;
  title_fr: string;
  title_en: string | null;
  slug_fr: string | null;
  slug_en: string | null;
  meta_title_fr: string | null;
  meta_title_en: string | null;
  meta_description_fr: string | null;
  meta_description_en: string | null;
  is_published: boolean;
  published_at: string | null;
  sort_order: number;
};

export type PageTab = { page: SitePage; blocks: SiteBlock[] };

/** What the editor needs before it can draw its own controls. */
export type SiteMeta = {
  /** The commercial switch. Informational: this module is not gated on it, so
   *  a site can be prepared before the package is bought. */
  website_enabled: boolean;
  /** Every key a `stat_counters` item may bind to, with the registry's unit. */
  metrics: { key: string; unit: string | null }[];
  /** The languages the website offers, and the one every bilingual field
   *  needs (website v2): English on an English-only site, French where French
   *  is offered. Optional so an older API still loads the editor. */
  languages?: ("en" | "fr")[];
  required_language?: "en" | "fr";
};

export type PagePatch = Partial<
  Pick<
    SitePage,
    | "title_fr"
    | "title_en"
    | "meta_title_fr"
    | "meta_title_en"
    | "meta_description_fr"
    | "meta_description_en"
    | "sort_order"
  >
>;

/* ── the copy catalogue ────────────────────────────────────────────────────
 *
 * Every `site.*` string the public site ships, with the English and French this
 * build puts on the page for each. FETCHED, never bundled: 465 strings in two
 * languages is ~60 kB of defaults that one screen in the whole ERP has any use
 * for, and everybody downloads the shell.
 *
 * `default_en` / `default_fr` are what a tenant sees as the placeholder in the
 * field — the sentence they are replacing, in front of them while they replace
 * it, rather than a blank box and a guess about what it currently says.
 */
export type CopyCatalogueEntry = {
  /** The dictionary path, e.g. `site.portfolioPage.titleMain`. The identity of
   *  the override — never shown as a label, but shown on request, because it is
   *  what support asks for. */
  key: string;
  section: string;
  label: string;
  default_en: string;
  default_fr: string;
  /** An optional supporting line (subtitle, lead, eyebrow, hint) that may be
   *  hidden rather than rewritten. Absent on an older API: not hideable. */
  hideable?: boolean;
};

export type CopyCatalogueSection = {
  key: string;
  label: string;
  /** Where this section is read, computed from the import graph by
   *  `scripts/gen/gen-site-copy-catalogue.js`. A tenant looking for a heading
   *  navigates by page, not by dictionary section. */
  pages: string[];
};

export type CopyCatalogue = {
  sections: CopyCatalogueSection[];
  entries: CopyCatalogueEntry[];
};

/** One override: the tenant's words, or `hidden` for an optional line the
 *  tenant wants gone (website v2). Never both. */
export type CopyOverrideItem = {
  key: string;
  value?: { fr?: string | null; en?: string | null };
  hidden?: true;
};

/** The block type that carries them. Not a band on a page: it is the whole
 *  site's wording, and it has a screen of its own. */
export const COPY_BLOCK_TYPE = "copy_overrides";

/**
 * The page the copy block lives on.
 *
 * ── WHY A PAGE OF ITS OWN AND NOT `home` ──────────────────────────────────
 *
 * The overrides are global — the footer's legal line, the 404 heading and the
 * careers intro have no page between them — so hanging them off `home` would
 * mean a tenant's entire site wording going dark the day they unpublish their
 * homepage to redo it. A row of its own keeps one publish switch for one thing.
 *
 * It is not on the Pages list because it is not a page a visitor can reach.
 * The Wording screen is its editor; a page card writes its own search title
 * and sentence into it too (`website-copy-store.ts`).
 */
export const COPY_PAGE_KEY = "site-copy";

/**
 * The page fields' length limits, as the API enforces them
 * (src/modules/site/site_content/site_content.validator.js). The editor had no
 * cap on the search title or description, so a long one typed in full and was
 * refused on Save (VALIDATION_ERROR: meta_description_en, 25 Nov 2026).
 */
export const SITE_PAGE_LIMITS = {
  TITLE_MAX: 160,
  META_TITLE_MAX: 70,
  META_DESCRIPTION_MAX: 200,
} as const;

export const fetchCopyCatalogue = () =>
  tenant<CopyCatalogue>("/site/copy/catalogue");

export const fetchSiteMeta = () => tenant<SiteMeta>("/site/meta");

export const listSitePages = () => tenant<SitePage[]>("/site/pages");

export const fetchSitePage = (pageId: string) =>
  tenant<PageTab>(`/site/pages/${encodeURIComponent(pageId)}`);

/** Only ever called with a fixed key: a page card's own, or the wording row. */
export const createSitePage = (body: PagePatch & { key: string }) =>
  tenant<SitePage>("/site/pages", { method: "POST", body });

export const updateSitePage = (pageId: string, body: PagePatch) =>
  tenant<SitePage>(`/site/pages/${encodeURIComponent(pageId)}`, {
    method: "PATCH",
    body,
  });

/** Its own endpoint, not a field: publishing stamps who and when, so an
 *  ordinary update must not be able to flip it. */
export const publishSitePage = (pageId: string, published: boolean) =>
  tenant<SitePage>(`/site/pages/${encodeURIComponent(pageId)}/publish`, {
    method: "POST",
    body: { published },
  });

export const createSiteBlock = (
  pageId: string,
  body: {
    // `COPY_BLOCK_TYPE` as well as the band types: the wording is created
    // through the same endpoint.
    type: CardBlockType | typeof COPY_BLOCK_TYPE;
    content?: unknown;
    sort_order?: number;
  },
) =>
  tenant<SiteBlock>(`/site/pages/${encodeURIComponent(pageId)}/blocks`, {
    method: "POST",
    body,
  });

/** `type` is absent on purpose — a block's type is fixed at creation, because
 *  changing it would leave content shaped for the old one. */
export const updateSiteBlock = (
  blockId: string,
  body: { content?: unknown; is_visible?: boolean; sort_order?: number },
) =>
  tenant<SiteBlock>(`/site/blocks/${encodeURIComponent(blockId)}`, {
    method: "PATCH",
    body,
  });

/** Used when a band is cleared: the page then shows the standard wording. */
export const deleteSiteBlock = (blockId: string) =>
  tenant(`/site/blocks/${encodeURIComponent(blockId)}`, { method: "DELETE" });

/* ── the one thing the Settings hub needs ─────────────────────────────────── */

/**
 * Is the public website package on for this tenant?
 *
 * `null` means UNKNOWN — not "no". The hub hides the Website card only on an
 * explicit `false`, which is the same rule `route-access.ts` states for an
 * unresolved permissions read: over-offering for one frame is recoverable, a
 * card that vanishes after the grid has painted is not.
 *
 * Cached in module scope rather than fetched per mount. The hub renders on
 * every visit to /settings and the answer changes when somebody buys a package,
 * not between two clicks.
 */
let metaPromise: Promise<SiteMeta | null> | null = null;

export function loadSiteMeta(): Promise<SiteMeta | null> {
  if (!metaPromise) {
    metaPromise = fetchSiteMeta().catch(() => {
      // A 403 here is the ordinary answer for anyone without MOD-80, and a
      // network failure must not take the Settings grid down with it. Drop the
      // cache so a later mount can ask again.
      metaPromise = null;
      return null;
    });
  }
  return metaPromise;
}

/** Reset for tests. Not called in the app. */
export function __resetSiteMeta(): void {
  metaPromise = null;
}

/**
 * `true` / `false` / `null` — where `null` is UNKNOWN and never "no".
 *
 * `enabled` gates the request itself: the Settings hub renders for everyone, and
 * asking an endpoint that answers 403 to most of them once per visit is a
 * request nobody needed. Callers pass whether this user can open the screen at
 * all.
 */
export function useWebsiteEnabled(enabled: boolean): boolean | null {
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    void loadSiteMeta().then((m) => {
      if (alive) setOn(m ? m.website_enabled : null);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return on;
}
