/**
 * The site wording, as a page card reads and writes it.
 *
 * A card shows the STANDARD wording (the tenant's Wording override if there is
 * one, else the shipped sentence) as the placeholder of the field that replaces
 * it on the site, so a blank field says what a visitor reads. A card also
 * writes its page's search title and sentence into the Wording store beside
 * the page meta: the search head reads the meta, the browser tab and the share
 * card's headline read the Wording, and one set written to both keeps the two
 * from disagreeing (D10).
 */
import * as api from "@/lib/site-content-api";
import type { SiteLang } from "@/lib/site-languages";

export type CopyState = {
  catalogue: api.CopyCatalogue | null;
  page: api.SitePage | null;
  block: api.SiteBlock | null;
  items: api.CopyOverrideItem[];
};

export const EMPTY_COPY: CopyState = { catalogue: null, page: null, block: null, items: [] };

/** The wording row and its overrides, from a page list already fetched. */
export async function loadCopy(pages: api.SitePage[]): Promise<CopyState> {
  const raw = await api.fetchCopyCatalogue().catch(() => {
    /* @silent:parse — no catalogue reads as none, below */
    return null;
  });
  // Only a catalogue with its list of entries: anything else reads as none.
  const catalogue = raw && Array.isArray(raw.entries) ? raw : null;
  const page = pages.find((p) => p.key === api.COPY_PAGE_KEY) || null;
  if (!page) return { catalogue, page: null, block: null, items: [] };
  const tab = await api.fetchSitePage(page.page_id);
  const block = (Array.isArray(tab?.blocks) ? tab.blocks : []).find((b) => b.type === api.COPY_BLOCK_TYPE) || null;
  const items = Array.isArray(block?.content?.items)
    ? (block.content.items as api.CopyOverrideItem[]).filter((i) => i && i.key)
    : [];
  return { catalogue, page, block, items };
}

/** What the tenant wrote for a key, in one language, or "". */
export function override(state: CopyState, key: string, lang: SiteLang): string {
  const item = state.items.find((i) => i.key === key);
  return (item?.value?.[lang] ?? "").trim();
}

/** What a visitor reads for a key when no card field replaces it. */
export function effective(state: CopyState, key: string, lang: SiteLang): string {
  const own = override(state, key, lang);
  if (own) return own;
  const entry = state.catalogue?.entries.find((e) => e.key === key);
  if (!entry) return "";
  return lang === "fr" ? entry.default_fr || entry.default_en : entry.default_en || entry.default_fr;
}

/**
 * Set (or clear, with null) some overrides and store the whole list. The row
 * and its block are created on the first write, unpublished, exactly as the
 * Wording screen creates them.
 */
export async function writeCopy(
  state: CopyState,
  patch: Record<string, { fr: string | null; en: string | null } | null>,
): Promise<CopyState> {
  const keys = Object.keys(patch);
  const kept = state.items.filter((i) => !keys.includes(i.key));
  const added: api.CopyOverrideItem[] = [];
  for (const key of keys) {
    const v = patch[key];
    if (v && (v.fr || v.en)) added.push({ key, value: { fr: v.fr || null, en: v.en || null } });
  }
  const items = [...kept, ...added];
  const unchanged =
    JSON.stringify([...state.items].sort((a, b) => a.key.localeCompare(b.key))) ===
    JSON.stringify([...items].sort((a, b) => a.key.localeCompare(b.key)));
  if (unchanged) return state;
  let page = state.page;
  if (!page) {
    page = await api.createSitePage({
      key: api.COPY_PAGE_KEY,
      title_fr: "Textes du site",
      title_en: "Site copy",
      sort_order: 999,
    });
  }
  const content = { items };
  const block = state.block
    ? await api.updateSiteBlock(state.block.block_id, { content })
    : await api.createSiteBlock(page.page_id, { type: api.COPY_BLOCK_TYPE, content });
  return { ...state, page, block, items };
}
