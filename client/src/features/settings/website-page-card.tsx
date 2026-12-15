/**
 * One public page's card (D8): everything that page shows, and nothing else.
 *
 * ── WHAT A CARD HOLDS ─────────────────────────────────────────────────────
 *
 * Its photographs with their descriptions, the bands the page reads from its
 * `site_page` row (the home hero, figures, steps and closing call; the
 * Partners lists; the Trust hero; the Careers list), the switches next to the
 * band they govern, and ONE search title and sentence (D10). The page row is
 * created under its fixed key the first time the card saves.
 *
 * ── ONE SEARCH SET, WRITTEN TO BOTH READERS ───────────────────────────────
 *
 * The search head reads the row's meta; the share card's headline and the
 * browser tab read the Link Previews wording. The card writes the same words
 * to both: the meta on the row, and the two Link Previews lines as a
 * `copy_overrides` block on the SAME row, so Publish puts the pair live
 * together and Unpublish takes both down. Any copy of those two lines left in
 * the Wording store is cleared, because it is read last and would win.
 *
 * ── ONE SAVE, AT THE FOOT (D13) ───────────────────────────────────────────
 *
 * The bands are controlled drafts (`website-card-parts.tsx`). Save writes what
 * changed; Publish saves first, then publishes, so a page cannot go live
 * without the words on screen.
 */
import * as React from "react";
import { Navigate, useParams } from "react-router-dom";
import { PageHeader } from "@/components/data-list";
import { HubCrumb } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Pill } from "@/components/ui/pill";
import { SettingsCard } from "@/components/settings/controls";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { fetchBranding } from "@/lib/branding";
import * as api from "@/lib/site-content-api";
import * as settings from "@/lib/site-settings-api";
import { requiredMessage, useRequiredSiteLanguage, type SiteLang } from "@/lib/site-languages";
import {
  Band,
  ClosingBand,
  FiguresBand,
  HeroBand,
  ListBand,
  SeoBand,
  closingFrom,
  closingProblem,
  closingTo,
  figuresFrom,
  figuresProblem,
  figuresTo,
  hasBi,
  heroFrom,
  heroProblem,
  heroTo,
  listFrom,
  listProblem,
  listTo,
  type Bi,
  type ClosingDraft,
  type FigureDraft,
  type HeroDraft,
  type ListDraft,
  type SeoDraft,
} from "./website-card-parts";
import { EMPTY_COPY, effective, loadCopy, writeCopy, type CopyState } from "./website-copy-store";
import { PhotoSlots, altDraftsOf, changedAlts, saveChangedAlts, useSiteImageSlots, type AltDrafts } from "./website-images";
import { LanguagesField, SWITCH_DEFAULTS, SwitchToggles } from "./website-options";
import { CAREERS_DEFAULTS, CareersBand, careersTo } from "./website-careers";
import { WebsiteFormsCard } from "./website-messages";
import { SeoAiCard } from "./website-ai-profile";
import { WebsiteFrame, WebsiteNav } from "./website-nav";
import {
  HOME_STEP_SLOTS,
  SITE_CARDS,
  SITE_SLOTS,
  SITE_SWITCHES,
  STORED_TITLES,
  isCardKey,
  pageDef,
  storesPage,
  type SwitchKey,
  type WebsiteBand,
  type WebsitePageDef,
} from "./website-registry";

/* ── the frame every card sits in ─────────────────────────────────────────── */

function CardShell({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <WebsiteFrame>
      <PageHeader
        eyebrow={<HubCrumb area="Website Pages" to="/settings/website" />}
        title={title}
        action={action}
      />
      <WebsiteNav />
      {children}
    </WebsiteFrame>
  );
}

/** Save and Discard, at the foot of the card and pinned there while it scrolls. */
function SaveFoot({
  busy,
  dirty,
  onSave,
  onDiscard,
  extra,
}: {
  busy: boolean;
  dirty: boolean;
  onSave: () => void;
  onDiscard: () => void;
  extra?: React.ReactNode;
}) {
  return (
    <div className="sticky bottom-0 z-10 -mx-1 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-background px-1 py-3">
      {extra}
      <Button variant="outline" onClick={onDiscard} disabled={busy || !dirty}>
        {tr("Discard Changes")}
      </Button>
      <Button onClick={onSave} disabled={busy || !dirty}>
        {busy ? tr("Saving…") : tr("Save")}
      </Button>
    </div>
  );
}

/* ── where each band is stored ────────────────────────────────────────────── */

const BAND_TYPE: Record<WebsiteBand, api.CardBlockType> = {
  hero: "hero",
  figures: "stat_counters",
  how: "feature_list",
  closing: "cta_band",
  handle: "feature_list",
  nominate: "feature_list",
  lookingFor: "feature_list",
};

const BAND_ORDER: Record<WebsiteBand, number> = {
  hero: 0,
  figures: 10,
  how: 20,
  handle: 20,
  nominate: 30,
  lookingFor: 20,
  closing: 40,
};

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

/* ── the page card ─────────────────────────────────────────────────────────── */

type Drafts = {
  hero: HeroDraft;
  figures: FigureDraft[];
  how: ListDraft;
  closing: ClosingDraft;
  handle: ListDraft;
  nominate: ListDraft;
  lookingFor: ListDraft;
  seo: SeoDraft;
  switches: settings.SiteSwitches;
  careers: settings.SiteCareers;
};

type Loaded = {
  row: api.SitePage | null;
  blocks: api.SiteBlock[];
  metrics: { key: string; unit: string | null }[];
  copy: CopyState;
  switches: settings.SiteSwitches;
  careers: settings.SiteCareers;
  heroFallback: string | null;
};

const shareKeys = (key: string) => ({ title: `site.share.${key}Title`, description: `site.share.${key}Description` });

const biFrom = (fr: string | null | undefined, en: string | null | undefined): Bi => ({ fr: fr ?? "", en: en ?? "" });

/** The search set: the row's meta, else the Link Previews lines the card (or,
 *  before it, the Wording screen) wrote, so a first save carries them over. */
function seoFrom(def: WebsitePageDef, row: api.SitePage | null, blocks: api.SiteBlock[], copy: CopyState): SeoDraft {
  const keys = shareKeys(def.key);
  const own = blocks.find((b) => b.type === api.COPY_BLOCK_TYPE);
  const ownItems = (Array.isArray(own?.content?.items) ? own!.content.items : []) as api.CopyOverrideItem[];
  const written = (key: string): Bi => {
    const item = ownItems.find((i) => i.key === key) ?? copy.items.find((i) => i.key === key);
    return biFrom(item?.value?.fr, item?.value?.en);
  };
  const title = biFrom(row?.meta_title_fr, row?.meta_title_en);
  const description = biFrom(row?.meta_description_fr, row?.meta_description_en);
  return {
    title: hasBi(title) ? title : written(keys.title),
    description: hasBi(description) ? description : written(keys.description),
  };
}

function draftsFrom(def: WebsitePageDef, l: Loaded): Drafts {
  const b = bandBlocks(l.blocks);
  return {
    hero: heroFrom(b.hero?.content),
    figures: figuresFrom(b.figures?.content),
    how: listFrom(b.how?.content),
    closing: closingFrom(b.closing?.content),
    handle: listFrom(b.handle?.content),
    nominate: listFrom(b.nominate?.content),
    lookingFor: listFrom(b.lookingFor?.content),
    seo: seoFrom(def, l.row, l.blocks, l.copy),
    switches: l.switches,
    careers: l.careers,
  };
}

/** What a band would store, or null to remove its block. */
function bandContent(band: WebsiteBand, d: Drafts, previous: api.SiteBlock | undefined): Record<string, unknown> | null {
  switch (band) {
    case "hero":
      return heroTo(d.hero);
    case "figures":
      return d.figures.length ? figuresTo(d.figures) : null;
    case "closing":
      return closingTo(d.closing);
    default:
      return listTo(d[band], previous?.content);
  }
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

const META_FIELDS = ["meta_title_fr", "meta_title_en", "meta_description_fr", "meta_description_en"] as const;

function metaOf(seo: SeoDraft): api.PagePatch {
  return {
    meta_title_fr: seo.title.fr.trim() || null,
    meta_title_en: seo.title.en.trim() || null,
    meta_description_fr: seo.description.fr.trim() || null,
    meta_description_en: seo.description.en.trim() || null,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function loadPage(def: WebsitePageDef): Promise<Loaded> {
  const pages = await api.listSitePages();
  const row = pages.find((p) => p.key === def.key) || null;
  // The helpers around the page row: a refusal of one leaves its band on its
  // defaults (no metrics, switches off, the shipped wording) rather than
  // blanking the card.
  const optional = <T,>(p: Promise<T>, fallback: T): Promise<T> =>
    p.catch(() => {
      /* @silent:parse PRESENTATION: the band keeps its defaults. doc/ERROR_HANDLING.md */
      return fallback;
    });
  const none = Promise.resolve(null);
  const [tab, meta, sw, careers, copy, branding] = await Promise.all([
    row ? api.fetchSitePage(row.page_id) : none,
    def.bands.includes("figures") ? optional(api.fetchSiteMeta(), null) : none,
    def.switches.length ? optional<settings.SiteSwitches | null>(settings.getSwitches(), null) : none,
    def.key === "careers" ? optional<settings.SiteCareers | null>(settings.getCareers(), null) : none,
    optional(loadCopy(pages), EMPTY_COPY),
    def.key === "home" ? optional<{ siteHeroUrl?: string | null } | null>(fetchBranding(), null) : none,
  ]);
  return {
    row: tab?.page ?? row,
    blocks: Array.isArray(tab?.blocks) ? tab.blocks : [],
    metrics: meta?.metrics ?? [],
    copy,
    switches: { ...SWITCH_DEFAULTS, ...(sw || {}) },
    careers: { ...CAREERS_DEFAULTS, ...(careers || {}) },
    heroFallback: branding?.siteHeroUrl ?? null,
  };
}

function PageCard({ def }: { def: WebsitePageDef }) {
  const can = useCan("MOD-80");
  const editable = can("edit");
  // The Forms card is Settings configuration (MOD-70), not website content:
  // offered to a reader who can open Settings, whose module guards its reads.
  const canOpen = useCanOpenRoute();
  const lang = useRequiredSiteLanguage();
  const [confirm, confirmElement] = useConfirm();
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [drafts, setDrafts] = React.useState<Drafts | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const images = useSiteImageSlots();
  const [alts, setAlts] = React.useState<AltDrafts>({});
  const slotKeys = React.useMemo(
    () => [...def.slots, ...(def.bands.includes("how") ? HOME_STEP_SLOTS : [])],
    [def],
  );

  const load = React.useCallback(async () => {
    setLoadError(null);
    try {
      const l = await loadPage(def);
      setLoaded(l);
      setDrafts(draftsFrom(def, l));
    } catch (e) {
      setLoadError(errMsg(e));
    }
  }, [def]);

  React.useEffect(() => {
    void load();
  }, [load]);
  React.useEffect(() => {
    setAlts(altDraftsOf(images.slots));
  }, [images.slots]);

  const set = <K extends keyof Drafts>(k: K) => (v: Drafts[K]) => {
    setSaved(false);
    setDrafts((d) => (d ? { ...d, [k]: v } : d));
  };

  const initial = React.useMemo(() => (loaded ? draftsFrom(def, loaded) : null), [def, loaded]);
  const altsDirty = changedAlts(images.slots, alts, slotKeys).length > 0;
  const dirty = Boolean(drafts && initial && !same(drafts, initial)) || altsDirty;
  const problem = drafts ? cardProblem(def, drafts, lang) : null;

  /** Writes what changed. Returns the page row, or null when it failed. */
  async function save(): Promise<api.SitePage | null> {
    if (!loaded || !drafts || !initial) return null;
    if (problem) {
      setSaveError(problem);
      return null;
    }
    setBusy(true);
    setSaveError(null);
    try {
      let row = loaded.row;
      if (storesPage(def)) {
        const meta = def.seo ? metaOf(drafts.seo) : {};
        if (!row) {
          row = await api.createSitePage({
            key: def.key,
            title_en: STORED_TITLES[def.key].en,
            title_fr: STORED_TITLES[def.key].fr,
            ...meta,
          });
        } else if (def.seo && META_FIELDS.some((f) => (row as api.SitePage)[f] !== (meta as api.PagePatch)[f])) {
          row = await api.updateSitePage(row.page_id, meta);
        }
        const pageId = row.page_id;

        // The bands.
        const stored = bandBlocks(loaded.blocks);
        for (const band of def.bands) {
          const previous = stored[band];
          const content = bandContent(band, drafts, previous);
          if (!content && previous) await api.deleteSiteBlock(previous.block_id);
          else if (content && previous && !same(content, previous.content)) {
            await api.updateSiteBlock(previous.block_id, { content });
          } else if (content && !previous) {
            await api.createSiteBlock(pageId, { type: BAND_TYPE[band], content, sort_order: BAND_ORDER[band] });
          }
        }

        // The Link Previews pair, on this page's own row (see the header).
        if (def.seo) {
          const keys = shareKeys(def.key);
          const items: api.CopyOverrideItem[] = [];
          const add = (key: string, v: Bi) => {
            if (hasBi(v)) items.push({ key, value: { fr: v.fr.trim() || null, en: v.en.trim() || null } });
          };
          add(keys.title, drafts.seo.title);
          add(keys.description, drafts.seo.description);
          const own = loaded.blocks.find((b) => b.type === api.COPY_BLOCK_TYPE);
          if (own && !items.length) await api.deleteSiteBlock(own.block_id);
          else if (own && !same(own.content?.items, items)) await api.updateSiteBlock(own.block_id, { content: { items } });
          else if (!own && items.length) {
            await api.createSiteBlock(pageId, { type: api.COPY_BLOCK_TYPE, content: { items }, sort_order: 90 });
          }
          await writeCopy(loaded.copy, { [keys.title]: null, [keys.description]: null });
        }
      }

      // The switches beside their bands, and the careers settings.
      const changedSwitches = def.switches.filter((k: SwitchKey) => drafts.switches[k] !== initial.switches[k]);
      if (changedSwitches.length) {
        await settings.saveSwitches(Object.fromEntries(changedSwitches.map((k) => [k, drafts.switches[k]])));
      }
      if (def.key === "careers" && !same(drafts.careers, initial.careers)) {
        await settings.saveCareers(careersTo(drafts.careers));
      }

      await saveChangedAlts(images.slots, alts, slotKeys);
      await images.reload();
      await load();
      setSaved(true);
      return row;
    } catch (e) {
      setSaveError(errMsg(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function publish(next: boolean) {
    const french = (await api.loadSiteMeta())?.languages?.includes("fr");
    const ok = await confirm(
      next
        ? {
            title: tr("Put this page live?"),
            body: french
              ? tr("Visitors will read the words on this card, in English and in French, and search engines its search title.")
              : tr("Visitors will read the words on this card, and search engines its search title."),
            confirmLabel: tr("Publish Page"),
          }
        : {
            title: tr("Take this page's words down?"),
            body: tr("The page stays on your site with the standard wording. Your words are kept for when you publish again."),
            confirmLabel: tr("Unpublish Page"),
            destructive: true,
          },
    );
    if (!ok) return;
    const row = dirty || !loaded?.row ? await save() : loaded.row;
    if (!row) return;
    setBusy(true);
    try {
      await api.publishSitePage(row.page_id, next);
      await load();
    } catch (e) {
      setSaveError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const live = Boolean(loaded?.row?.is_published);
  const copy = loaded?.copy ?? EMPTY_COPY;
  const ph = (...keys: string[]): Partial<Bi> => ({
    fr: keys.map((k) => effective(copy, k, "fr")).filter(Boolean).join(" "),
    en: keys.map((k) => effective(copy, k, "en")).filter(Boolean).join(" "),
  });
  const keys = shareKeys(def.key);

  const photos = (list: string[]) => (
    <PhotoSlots
      keys={list}
      slots={images.slots}
      drafts={alts}
      onDrafts={(next) => {
        setSaved(false);
        setAlts(next);
      }}
      onChanged={() => void images.reload()}
      confirm={confirm}
      fallbackUrls={{ "home-hero": loaded?.heroFallback }}
    />
  );

  return (
    <CardShell
      title={def.label()}
      action={
        storesPage(def) && loaded ? (
          <div className="flex items-center gap-2">
            <Pill tone={live ? "ok" : "mute"}>{live ? tr("Published") : tr("Draft")}</Pill>
            {editable && (
              <Button variant="outline" onClick={() => void publish(!live)} disabled={busy}>
                {live ? tr("Unpublish") : tr("Publish")}
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {loadError ? (
        <ErrorState message={loadError} action={<Button onClick={() => void load()}>{tr("Try again")}</Button>} />
      ) : !drafts ? (
        <LoadingRow />
      ) : (
        <>
          <SettingsCard title={tr("What This Page Shows")}>
            <div className="flex flex-col gap-5">
              {(images.slots ?? []).some((x) => def.slots.includes(x.key)) && (
                <Band title={tr("Photographs")}>{photos(def.slots)}</Band>
              )}
              {def.bands.includes("hero") && (
                <Band title={tr("Hero")}>
                  <HeroBand
                    value={drafts.hero}
                    onChange={set("hero")}
                    withButton={def.key === "home"}
                    placeholder={
                      def.key === "home"
                        ? {
                            kicker: ph("site.hero.eyebrow"),
                            title: ph("site.hero.titleMain", "site.hero.titleAccent"),
                            lead: ph("site.hero.sub"),
                            ctaLabel: ph("site.hero.cta"),
                          }
                        : def.key === "partners"
                          ? {
                              kicker: ph("site.partnersPage.eyebrow"),
                              title: ph("site.partnersPage.title"),
                              lead: ph("site.partnersPage.sub"),
                            }
                          : { kicker: ph("site.trust.eyebrow"), title: ph("site.trust.title"), lead: ph("site.trust.sub") }
                    }
                  />
                </Band>
              )}
              {def.bands.includes("figures") && (
                <Band title={tr("Figures")}>
                  <FiguresBand value={drafts.figures} onChange={set("figures")} metrics={loaded?.metrics ?? []} />
                </Band>
              )}
              {def.bands.includes("how") && (
                <Band title={tr("How It Works")}>
                  <ListBand
                    value={drafts.how}
                    onChange={set("how")}
                    headingPlaceholder={ph("site.how.title")}
                    itemPlaceholders={[0, 1, 2].map((n) => ({
                      title: ph(`site.how.steps.${n}.t`),
                      text: ph(`site.how.steps.${n}.d`),
                    }))}
                    itemLabel={tr("Step")}
                    addLabel={tr("Add a Step")}
                    itemExtra={(i) => (HOME_STEP_SLOTS[i] ? photos([HOME_STEP_SLOTS[i]]) : null)}
                  />
                  {drafts.how.items.length === 0 && photos(HOME_STEP_SLOTS)}
                </Band>
              )}
              {def.bands.includes("handle") && (
                <Band title={tr("What We Handle")}>
                  <ListBand value={drafts.handle} onChange={set("handle")} itemLabel={tr("Item")} addLabel={tr("Add an Item")} />
                </Band>
              )}
              {def.bands.includes("nominate") && (
                <Band title={tr("How to Nominate")}>
                  <ListBand value={drafts.nominate} onChange={set("nominate")} itemLabel={tr("Step")} addLabel={tr("Add a Step")} />
                </Band>
              )}
              {def.bands.includes("lookingFor") && (
                <Band title={tr("Who We Are Looking For")}>
                  <ListBand
                    value={drafts.lookingFor}
                    onChange={set("lookingFor")}
                    headingPlaceholder={ph("site.careers.lookingFor")}
                    itemLabel={tr("Item")}
                    addLabel={tr("Add an Item")}
                  />
                </Band>
              )}
              {def.key === "careers" && (
                <Band
                  title={tr("Applications")}
                  aside={
                    <AccessLink to="/hr/recruitment" className="text-sm font-medium text-primary-ink hover:underline">
                      {tr("Open Recruitment")}
                    </AccessLink>
                  }
                >
                  <CareersBand value={drafts.careers} onChange={set("careers")} />
                </Band>
              )}
              {def.bands.includes("closing") && (
                <Band title={tr("Closing Call")}>
                  <ClosingBand
                    value={drafts.closing}
                    onChange={set("closing")}
                    placeholder={{
                      title: ph("site.quote.title"),
                      text: ph("site.quote.sub"),
                      ctaLabel: ph("site.quote.bandCta"),
                    }}
                  />
                </Band>
              )}
              {def.switches.length > 0 && (
                <Band title={tr("Sections")}>
                  <SwitchToggles keys={def.switches} value={drafts.switches} onChange={set("switches")} />
                </Band>
              )}
              <ElsewhereLinks def={def} />
              {def.seo && (
                <Band title={tr("Search and Sharing")}>
                  <SeoBand
                    value={drafts.seo}
                    onChange={set("seo")}
                    placeholder={{ title: ph(keys.title), description: ph(keys.description) }}
                  />
                </Band>
              )}
            </div>
          </SettingsCard>

          {saveError && (
            <div className="mt-4">
              <Callout tone="bad" title={tr("Not saved")}>
                {saveError}
              </Callout>
            </div>
          )}
          {saved && !saveError && (
            <div className="mt-4">
              <Callout tone="ok" title={tr("Saved")}>
                {live || !storesPage(def)
                  ? tr("Your site picks this up within a few minutes.")
                  : tr("Publish the page to put its words in front of visitors.")}
              </Callout>
            </div>
          )}

          {editable && <SaveFoot busy={busy} dirty={dirty} onSave={() => void save()} onDiscard={() => void load()} />}

          {def.key === "contact" && canOpen("/settings/appearance") && (
            <div className="mt-8">
              <WebsiteFormsCard />
            </div>
          )}
        </>
      )}
      {confirmElement}
    </CardShell>
  );
}

/** What a page shows that another screen edits, one link each. */
function ElsewhereLinks({ def }: { def: WebsitePageDef }) {
  const links: { to: string; label: string }[] =
    def.key === "about"
      ? [{ to: "/settings/website/about", label: tr("Open About") }]
      : def.key === "insights"
        ? [{ to: "/settings/website/articles", label: tr("Open Insights") }]
        : def.key === "trust"
          ? [
              { to: "/settings/website/documents", label: tr("Open Documents") },
              { to: "/settings/website/partners", label: tr("Open Proof") },
            ]
          : def.key === "services"
            ? [{ to: "/master/service-types", label: tr("Open Service Types") }]
            : def.key === "portfolio"
              ? [{ to: "/sales/success-stories", label: tr("Open Success Stories") }]
              : def.key === "legal"
                ? [{ to: "/settings/website/documents", label: tr("Open Documents") }]
                : [];
  if (!links.length) return null;
  return (
    <div className="flex flex-wrap gap-4">
      {links.map((l) => (
        <AccessLink key={l.to} to={l.to} className="text-sm font-medium text-primary-ink hover:underline">
          {l.label}
        </AccessLink>
      ))}
    </div>
  );
}

/* ── the two whole-site cards ─────────────────────────────────────────────── */

function SiteOptionsCard() {
  const can = useCan("MOD-80");
  const editable = can("edit");
  const [confirm, confirmElement] = useConfirm();
  const [loaded, setLoaded] = React.useState<settings.SiteSwitches | null>(null);
  const [draft, setDraft] = React.useState<settings.SiteSwitches | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const images = useSiteImageSlots();
  const [alts, setAlts] = React.useState<AltDrafts>({});

  const load = React.useCallback(async () => {
    setError(null);
    try {
      const sw = { ...SWITCH_DEFAULTS, ...(await settings.getSwitches()) };
      setLoaded(sw);
      setDraft(sw);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);
  React.useEffect(() => {
    void load();
  }, [load]);
  React.useEffect(() => setAlts(altDraftsOf(images.slots)), [images.slots]);

  const dirty = Boolean(draft && loaded && !same(draft, loaded)) || changedAlts(images.slots, alts, SITE_SLOTS).length > 0;

  async function save() {
    if (!draft || !loaded) return;
    setBusy(true);
    setError(null);
    try {
      const patch: Partial<settings.SiteSwitches> = {};
      if (!same(draft.languages, loaded.languages)) patch.languages = draft.languages;
      for (const k of SITE_SWITCHES) if (draft[k] !== loaded[k]) patch[k] = draft[k];
      if (Object.keys(patch).length) await settings.saveSwitches(patch);
      await saveChangedAlts(images.slots, alts, SITE_SLOTS);
      await images.reload();
      await load();
      setSaved(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const change = (next: settings.SiteSwitches) => {
    setSaved(false);
    setDraft(next);
  };

  return (
    <CardShell title={SITE_CARDS[0].label()}>
      {!draft ? (
        error ? <ErrorState message={error} /> : <LoadingRow />
      ) : (
        <>
          <SettingsCard title={tr("Site Options")}>
            <div className="flex flex-col gap-5">
              <Band title={tr("Languages")}>
                <LanguagesField value={draft} onChange={change} />
              </Band>
              <Band title={tr("Header")}>
                <SwitchToggles keys={SITE_SWITCHES} value={draft} onChange={change} />
              </Band>
              <Band title={tr("Page Not Found")}>
                <PhotoSlots
                  keys={SITE_SLOTS}
                  slots={images.slots}
                  drafts={alts}
                  onDrafts={(next) => {
                    setSaved(false);
                    setAlts(next);
                  }}
                  onChanged={() => void images.reload()}
                  confirm={confirm}
                />
              </Band>
            </div>
          </SettingsCard>
          {error && (
            <div className="mt-4">
              <Callout tone="bad" title={tr("Not saved")}>
                {error}
              </Callout>
            </div>
          )}
          {saved && !error && (
            <div className="mt-4">
              <Callout tone="ok" title={tr("Saved")}>
                {tr("Your site picks this up within a few minutes.")}
              </Callout>
            </div>
          )}
          {editable && <SaveFoot busy={busy} dirty={dirty} onSave={() => void save()} onDiscard={() => void load()} />}
        </>
      )}
      {confirmElement}
    </CardShell>
  );
}

/* ── the route ─────────────────────────────────────────────────────────────── */

export function WebsitePageCardPage() {
  const { pageKey = "" } = useParams();
  if (!isCardKey(pageKey)) return <Navigate to="/settings/website" replace />;
  if (pageKey === "seo-ai") {
    return (
      <CardShell title={SITE_CARDS[1].label()}>
        <SeoAiCard />
      </CardShell>
    );
  }
  if (pageKey === "site") return <SiteOptionsCard />;
  const def = pageDef(pageKey) as WebsitePageDef;
  return <PageCard key={def.key} def={def} />;
}

/**
 * The old page editor's address, `/settings/website/:pageId`. A card key lands
 * on its card; a page id (the old rows had no fixed key) lands on the list.
 */
export function WebsiteOldPageRedirect() {
  const { pageId = "" } = useParams();
  return <Navigate replace to={isCardKey(pageId) ? `/settings/website/pages/${pageId}` : "/settings/website"} />;
}

export default WebsitePageCardPage;
