/**
 * Transact › Treasury: where the company's money is, and how it moves
 * (Transact restructure §3.1, §7, D15). Master Data creates the accounts and
 * holds each one's 360; Treasury operates them and never creates one.
 * Transfers (MOD-82) move money between two accounts; Reconciliation (MOD-83)
 * is the reconciliation engine across every account.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { tr } from "@/lib/i18n";
import { hubTabs } from "@/app/layout/areas";
import { TreasuryAccountsBoard } from "./treasury-accounts-board";
import { TreasuryTransfersPage } from "./treasury-transfers";
import { TreasuryReconciliationPage } from "./treasury-reconciliation";
import { LoansPage } from "./financing/loans";

export function TreasuryHub() {
  return (
    <TabbedHub
      eyebrow={tr("Treasury")}
      basePath="/treasury"
      tabs={hubTabs("/treasury", {
        accounts: TreasuryAccountsBoard,
        transfers: TreasuryTransfersPage,
        reconciliation: TreasuryReconciliationPage,
        financing: LoansPage,
      })}
    />
  );
}
