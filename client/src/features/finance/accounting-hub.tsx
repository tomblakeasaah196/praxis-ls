/**
 * Transact › Accounting: the books (Transact restructure §3.1, TRX-20).
 * Journals, Chart of Accounts, Statements, Tax Center, Assets.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { tr } from "@/lib/i18n";
import { hubTabs } from "@/app/layout/areas";
import { JournalsPage } from "./journals";
import { ChartOfAccountsPage } from "./chart-of-accounts";
import { StatementsPage } from "./statements";
import { TaxCenterPage } from "./tax-center";
import { AssetsPage } from "./assets";

export function AccountingHub() {
  return (
    <TabbedHub
      eyebrow={tr("Accounting")}
      basePath="/accounting"
      tabs={hubTabs("/accounting", {
        journals: JournalsPage,
        "chart-of-accounts": ChartOfAccountsPage,
        statements: StatementsPage,
        tax: TaxCenterPage,
        assets: AssetsPage,
      })}
    />
  );
}
