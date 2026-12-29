/**
 * Settings & Admin: eight tabs, like Control (SET-01, 10/12/2026).
 *
 *   Appearance           the tenant's white-label look
 *   Login Screen         the signed-out door
 *   App & PWA            home-screen icon, launch screen, install prompts
 *   Website Pages        the public site
 *   Numbering & Signatures   sequences, and the signature boxes each paper prints
 *   Document Templates   how invoices, POs and receipts print
 *   Calls                noise filter and recording retention
 *   Module Catalogue     what the plan switches on
 *
 * It replaced a grid of two dozen cards. Everything that left has a home or
 * was removed on purpose: Notifications, My HR and My Appearance are My
 * Workspace tabs; Currencies, Tax and Bank Accounts are Master Data; IAM,
 * Roles and AI Control are Control; Target Margin is on Quotations and who a
 * new lead is sent to in Task Settings; Deliverability is watched from the Praxis
 * admin console; Scheduled Reports, API Keys and the five hidden or unfinished
 * pages were removed (owner, 10/12/2026). Each old address redirects in app.tsx.
 *
 * Each tab keeps the module that gated its page, so TabbedHub shows a reader
 * only the tabs they may open. Website Pages is MOD-80 Website (D1).
 *
 * Website Pages stays when the website package is off (WS-03, owner's answer):
 * the page says "The public site is off" and a site can still be prepared
 * before it is bought. Dropping the tab instead left /settings/website with
 * no tab of its own, and TabbedHub drew the first tab (Appearance, or Calls
 * for a role without Settings) under the Website Pages address.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { hubTabs } from "@/app/layout/areas";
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

export function SettingsHub() {
  // @french:keep the hub translates its eyebrow when it draws it (navT)
  return <TabbedHub eyebrow="Settings & Admin" basePath="/settings" tabs={TABS} />;
}

export default SettingsHub;
