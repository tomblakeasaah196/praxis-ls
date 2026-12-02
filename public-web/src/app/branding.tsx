/**
 * The branding provider — how a tenant's identity gets onto a stranger's screen.
 *
 * One fetch (`GET /branding`, public, Host-resolved), one paint
 * (`lib/theme.ts` → the CSS custom properties every component in this app reads),
 * one cache (so the next visit is branded before it is online). That is the
 * whole job; the staff app's provider does the same thing plus PWA chrome and a
 * per-user appearance override, neither of which exists for an anonymous visitor.
 *
 * ── WHY THE SITE IS NOT HARD-BRANDED ──────────────────────────────────────
 *
 * This is a white-label product: the `/public` pages belong to the logistics
 * operator, not to Praxis. Painting Praxis's logo on a tenant's front door would
 * be the one bug that makes the whole surface wrong for every tenant at once,
 * which is also why the fallback is Praxis-neutral copy rather than a sample
 * company (see `DEFAULT_BRANDING`).
 *
 * A failure to fetch is NOT an error state here. A marketing page that shows a
 * red banner because the branding call timed out is worse than the same page in
 * default dress, so the catch is silent on purpose and the cache/default stands.
 */
import * as React from "react";
import {
  DEFAULT_BRANDING,
  fetchBranding,
  fetchLoginConfig,
  readCachedBranding,
  writeCachedBranding,
  type Branding,
  type LoginConfig,
} from "@/lib/branding";
import { applyBrand } from "@/lib/theme";
import {
  applySiteTheme,
  getSiteTheme,
  readCachedSiteTheme,
  writeCachedSiteTheme,
  type SiteThemePayload,
} from "@/lib/site-theme";
import { initThemeMode, setTenantDefaultMode } from "@/lib/theme-mode";
import { setSiteSwitches } from "@/lib/site-switches";
import i18n from "@/lib/i18n";
import { setLabelCase } from "@/lib/label-case";

type Ctx = {
  branding: Branding;
  /** null until `GET /branding/login` resolves (or fails — it is optional). */
  login: LoginConfig | null;
  /** The tenant has configured nothing yet: render generic copy, not blanks. */
  isDefault: boolean;
};

const BrandingContext = React.createContext<Ctx>({
  branding: DEFAULT_BRANDING,
  login: null,
  isDefault: true,
});

export const DEFAULT_PRIMARY = "#ff5a00";

/** Is this a portal URL? The portal keeps its own light/dark choice
 *  (features/portal/lib/theme.ts) and the site's mode must not repaint it. */
const onPortal = () => {
  try {
    const path = window.location.pathname;
    return path === "/portal" || path.startsWith("/portal/") || path.startsWith("/client-portal");
  } catch {
    return false;
  }
};

/**
 * The website theme read carries the tenant's default mode and the switches
 * (website v2). Both are applied the moment it lands: the switches decide the
 * header's rail, its language control and the visitor's theme switch, and the
 * mode decides the ground. The ERP's Appearance `theme` is NOT consulted any
 * more: the website's own default mode (Settings › Website › Theme) is the
 * answer on the surface it owns.
 */
function applySiteChoices(t: SiteThemePayload): void {
  setSiteSwitches(t.switches);
  setTenantDefaultMode(t.defaultMode);
  if (!onPortal()) initThemeMode();
}

function paintDocumentIdentity(b: Branding): void {
  applyBrand({ ...b, primary: b.primary || DEFAULT_PRIMARY });

  // Only over the shell's placeholder. The server now writes every page's own
  // title into the head ("Contact Us | Smart Logistics and Services") and
  // `useShareMeta` keeps it; painting the brand's REGISTERED name over it once
  // branding arrived turned every tab into "Smart Logistics & Services Ltd"
  // (owner's review, 26 Nov 2026). og:site_name is the server's too.
  if (b.name && (!document.title || document.title === "Praxis")) {
    document.title = b.name;
  }

  // Only where the server wrote no icon. Its links (src/shared/http/public-icons.js)
  // are square sizes drawn from this same favicon and are what a search engine
  // reads; repointing one at the raw upload left a `sizes` that lied about it.
  // No `type`: a tenant's favicon is as often a PNG as an .ico.
  if (b.faviconUrl && !document.querySelector('link[rel~="icon"]')) {
    const link = document.createElement("link");
    link.rel = "icon";
    link.href = b.faviconUrl;
    document.head.appendChild(link);
  }
}

export function BrandingProvider({ children }: { children: React.ReactNode }) {
  const [branding, setState] = React.useState<Branding>(
    () => readCachedBranding() ?? DEFAULT_BRANDING,
  );
  const [login, setLogin] = React.useState<LoginConfig | null>(null);

  React.useEffect(() => {
    // Paint the cached identity synchronously on this effect (before the first
    // fetch can land) so a repeat visit never shows the default dress.
    paintDocumentIdentity(branding);

    // The WEBSITE's own palette, from the cache, painted after the branding
    // above so it wins on colour for the surface it owns. `GET /branding` is the
    // ERP's appearance row — the logo, the name, and the colours the tenant's
    // staff see all day; this is the row for the site strangers judge them by,
    // and the two are deliberately separate records.
    const cachedTheme = readCachedSiteTheme();
    if (cachedTheme) {
      applySiteTheme(cachedTheme);
      // The tenant's label capitalisation rides the same row (D5) — see
      // lib/label-case.ts. Words, not paint, but from the same record.
      setLabelCase(cachedTheme.labelCase, i18n);
      applySiteChoices(cachedTheme);
    }

    let alive = true;
    // allSettled, not all: a tenant with no login config (the common case) must
    // not stop their colours from being applied, and a website theme that 404s
    // (the `website` package off) must not stop their branding.
    void Promise.allSettled([
      fetchBranding(),
      fetchLoginConfig(),
      getSiteTheme(),
    ]).then(([b, l, t]) => {
      if (!alive) return;
      if (b.status === "fulfilled" && b.value) {
        setState(b.value);
        paintDocumentIdentity(b.value);
        writeCachedBranding(b.value);
      }
      if (l.status === "fulfilled" && l.value) setLogin(l.value);
      if (t.status === "fulfilled" && t.value) {
        // Applied LAST, for the reason above: on this surface the website's
        // theme is the answer and the ERP's appearance is the floor beneath it.
        applySiteTheme(t.value);
        setLabelCase(t.value.labelCase, i18n);
        writeCachedSiteTheme(t.value);
        applySiteChoices(t.value);
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDefault = !branding.name;

  return (
    <BrandingContext.Provider value={{ branding, login, isDefault }}>
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding(): Ctx {
  return React.useContext(BrandingContext);
}
