/**
 * Transact › Treasury: where the company's money is, and how it moves
 * (Transact restructure §3.1, §7, D15). Master Data creates the accounts and
 * holds each one's 360; Treasury operates them and never creates one.
 * Transfers (MOD-82) and Reconciliation (MOD-83) join in PR 4.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { tr } from "@/lib/i18n";
import { hubTabs } from "@/app/layout/areas";
import { TreasuryAccountsBoard } from "./treasury-accounts-board";
import { DebtPage } from "./debt";

export function TreasuryHub() {
  return (
    <TabbedHub
      eyebrow={tr("Treasury")}
      basePath="/treasury"
      tabs={hubTabs("/treasury", {
        accounts: TreasuryAccountsBoard,
        financing: DebtPage,
      })}
    />
  );
}
