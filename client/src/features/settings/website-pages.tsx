/**
 * Settings › Website Pages: the public site's pages, one fixed card each (D8).
 *
 * ── A LIST OF THE PAGES THE SITE HAS ──────────────────────────────────────
 *
 * The public site's routes are fixed, so this is not a page builder: it lists
 * the thirteen pages a visitor can open and says, for each, whether its words
 * are live. A tap opens the page's card (`website-page-card.tsx`), which holds
 * only what that page shows. There is no New page and no Delete: a page nobody
 * routes to was a row nothing read (WP-02).
 *
 * The pill is the page row's publish state. A page whose card has never been
 * saved reads Draft, which is true: the site shows its standard wording.
 * Legal stores nothing of its own (Master Data and Documents hold its words),
 * so it carries no pill.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Callout } from "@/components/ui/callout";
import { Pill } from "@/components/ui/pill";
import { SettingsCard } from "@/components/settings/controls";
import { ErrorState } from "@/components/ui/states";
import { menuName, tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/site-content-api";
import { WebsiteFrame, WebsiteNav } from "./website-nav";
import { SITE_CARDS, WEBSITE_PAGES, storesPage } from "./website-registry";
import { cardPath } from "./website-registry";


function Row({ to, label, pill }: { to: string; label: string; pill?: React.ReactNode }) {
  return (
    <li>
      <Link
        to={to}
        className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm font-medium text-foreground hover:text-primary-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
      >
        <span>{label}</span>
        {pill}
      </Link>
    </li>
  );
}

export function WebsitePagesPage() {
  const [pages, setPages] = React.useState<api.SitePage[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [meta, setMeta] = React.useState<api.SiteMeta | null>(null);

  React.useEffect(() => {
    let alive = true;
    api
      .listSitePages()
      .then((rows) => alive && setPages(rows))
      .catch((e) => alive && setError(errMsg(e)));
    // The uncached read, not `loadSiteMeta`: a screen ABOUT the website should
    // notice the package being switched on without a reload.
    api
      .fetchSiteMeta()
      .then((m) => alive && setMeta(m))
      .catch(() => {
        // silent-catch: PRESENTATION. This read only decides whether to draw
        // the notice about the package; a refusal draws nothing.
        // doc/ERROR_HANDLING.md
        if (alive) setMeta(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  const published = (key: string) => Boolean(pages?.find((p) => p.key === key)?.is_published);

  return (
    <WebsiteFrame>
      <PageHeader
        eyebrow={<HubCrumb area={tr("Settings & Admin")} to="/settings" />}
        title={menuName("Website Pages")}
        description={tr(
          "Each page of your public site, with the words, photographs and switches that page shows. Open one to edit it.",
        )}
      />
      <HubTabs />
      <WebsiteNav />

      {meta && !meta.website_enabled ? (
        <div className="mb-5">
          <Callout tone="warn" title={tr("The public site is off")}>
            {tr(
              "Pages can be written and published here, but nothing serves them until Praxis switches the website package on for your company.",
            )}
          </Callout>
        </div>
      ) : null}
      {error ? <ErrorState message={error} /> : null}

      <div className="flex flex-col gap-5">
        <SettingsCard title={tr("Pages")}>
          <ul className="divide-y divide-[var(--border)]" aria-busy={!pages && !error ? true : undefined}>
            {WEBSITE_PAGES.map((def) => (
              <Row
                key={def.key}
                to={cardPath(def.key)}
                label={def.label()}
                pill={
                  // What a visitor sees: a page nobody published is online all
                  // the same, with the standard wording (POR-10).
                  storesPage(def) && pages ? (
                    <Pill tone={published(def.key) ? "ok" : "mute"}>
                      {published(def.key) ? tr("Published") : tr("Standard Page")}
                    </Pill>
                  ) : null
                }
              />
            ))}
          </ul>
        </SettingsCard>
        <SettingsCard title={tr("Whole Site")}>
          <ul className="divide-y divide-[var(--border)]">
            {SITE_CARDS.map((c) => (
              <Row key={c.key} to={cardPath(c.key)} label={c.label()} />
            ))}
          </ul>
        </SettingsCard>
      </div>
    </WebsiteFrame>
  );
}
