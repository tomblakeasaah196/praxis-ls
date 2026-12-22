/**
 * The Help Center's page around its two tabs (doc/HELP_CENTER.md §3, decision 38,
 * JBS Praxis 22/12/2026): the title, the search, then Articles and Videos, each
 * with its own folders. The tabs are two addresses, `/help` and `/help/videos`,
 * so they are links: Back works, and either can be shared or opened in a new tab.
 *
 * The frame never waits. It is drawn at its full width before anything has
 * loaded, with the folders' places under it: until 22/12/2026 the page was a
 * title and a spinner in the middle of the screen, which then jumped to the full
 * width, and that is what JBS Praxis asked about ("Why does the help center open
 * like this?").
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/data-list";
import { Button } from "@/components/ui/button";
import { ScrollStrip, TAB_TRIGGER } from "@/components/ui/scroll-strip";
import { openRaiseTicket } from "@/features/support/raise-ticket-bus";
import { tr } from "@/lib/i18n";

export type HelpTab = "articles" | "videos";

const TABS: { key: HelpTab; label: string; to: string }[] = [
  { key: "articles", label: "Articles", to: "/help" },
  { key: "videos", label: "Videos", to: "/help/videos" },
];

export function HelpFrame({
  tab,
  description,
  search,
  children,
}: {
  tab: HelpTab;
  description: string;
  search: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <PageContainer width="wide" className="pb-16">
      <PageHeader
        title={tr("Help Center")}
        description={description}
        action={
          // @access:open reporting a problem to Praxis needs a session and no grant (support.routes.js is ungated).
          <Button variant="outline" onClick={() => openRaiseTicket()}>
            {tr("Report a Problem")}
          </Button>
        }
      />
      <div className="space-y-5">
        {search}
        <ScrollStrip as="nav" label={tr("Help Center")} activeKey={tab}>
          {TABS.map((t) => (
            <Link
              key={t.key}
              to={t.to}
              aria-current={t.key === tab ? "page" : undefined}
              data-strip-active={t.key === tab ? "true" : undefined}
              className={TAB_TRIGGER}
            >
              {tr(t.label)}
            </Link>
          ))}
        </ScrollStrip>
        {children}
      </div>
    </PageContainer>
  );
}
