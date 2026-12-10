/**
 * Settings & Admin: eight tabs, like Control (SET-01, 10/12/2026).
 *
 *   Appearance           the tenant's white-label look
 *   Login Screen         the signed-out door
 *   App & PWA            home-screen icon, launch screen, install prompts
 *   Website Pages        the public site
 *   Document Numbering   prefixes, padding and sequences
 *   Document Templates   how invoices, POs and receipts print
 *   Calls                noise filter and recording retention
 *   Module Catalogue     what the plan switches on
 *
 * It replaced a grid of two dozen cards. Everything that left has a home or
 * was removed on purpose: Notifications, My HR and My Appearance are My
 * Workspace tabs; Currencies, Tax and Bank Accounts are Master Data; IAM,
 * Roles and AI Control are Control; Target Margin is on Quotations and the
 * default sales owner on Leads; Deliverability is watched from the Praxis
 * admin console; Scheduled Reports, API Keys and the five hidden or unfinished
 * pages were removed (owner, 10/12/2026). Each old address redirects in app.tsx.
 *
 * Each tab keeps the module that gated its page, so TabbedHub shows a reader
 * only the tabs they may open. Website Pages also needs the website package:
 * the screen stays reachable by its address for whoever is preparing a site
 * before buying it, but the tab goes when the package is known to be off.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
import { useCanOpenRoute } from "@/lib/route-access";
import { useWebsiteEnabled } from "@/lib/site-content-api";
import { AppearancePage } from "./appearance-page";
import { LoginEditor } from "./login-editor";
import { PwaPage } from "./pwa-page";
import { WebsitePagesPage } from "./website-pages";
import { NumberingPage } from "./numbering";
import { TemplateStudioPage } from "./document-templates-page";
import { CallsPage } from "./calls-page";
import { ModuleCataloguePage } from "./catalogue-page";

const TABS = hubTabs("/settings", {
  appearance: AppearancePage,
  login: LoginEditor,
  pwa: PwaPage,
  website: WebsitePagesPage,
  numbering: NumberingPage,
  "document-templates": TemplateStudioPage,
  calls: CallsPage,
  catalogue: ModuleCataloguePage,
});
const WITHOUT_WEBSITE = TABS.filter((t) => t.key !== "website");

export function SettingsHub() {
  const canOpen = useCanOpenRoute();
  // `null` is unknown and keeps the tab: a tab that vanishes after the bar has
  // painted is worse than one frame of over-offering (route-access.ts).
  const websiteOn = useWebsiteEnabled(canOpen("/settings/website"));
  return (
    <TabbedHub
      eyebrow="Settings & Admin"
      basePath="/settings"
      tabs={websiteOn === false ? WITHOUT_WEBSITE : TABS}
    />
  );
}

export default SettingsHub;
