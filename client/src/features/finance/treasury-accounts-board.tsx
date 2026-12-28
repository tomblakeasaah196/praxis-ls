/**
 * Transact › Treasury › Accounts: the position board (Transact restructure
 * §7.1, TRX-61).
 *
 * A BOARD, NOT A FORM. Master Data creates every account and holds its 360;
 * Treasury operates them (D15). So there is no "New account" here, and each
 * card's only way on is "Open 360". An empty board points at Master Data.
 *
 * Every figure comes from `GET /treasury-accounts/positions`, which sums the
 * ledger exactly as each account's 360 does: the board, the 360 and the trial
 * balance cannot disagree, because none of them stores a balance.
 *
 * Per account: its balance, the float limit of a cash box, and when it was
 * last reconciled with the gap left at that date. Above them, the company's
 * position: what is available, what is between two accounts (585), what is
 * held by people as cash advances (581), and how many accounts have gone more
 * than 30 days without a reconciliation. Each card also shows what is on its
 * way out of the account and into it (Transfers, MOD-82).
 */
import { tr } from "@/lib/i18n";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { AccessLink } from "@/components/ui/access-link";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { pageShell } from "@/lib/layout";
import { dateFmt, money, num } from "@/lib/format";
import { accountCategoryName } from "@/lib/names";
import { useResource, errMsg } from "@/lib/use-resource";
import { useBaseCurrency } from "@/lib/use-base-currency";
import * as api from "@/lib/treasury-api";
import { boardTotals, positionsOf, isStale } from "./treasury-board-model";

/** The board's groups, in the order a treasurer reads them. */
const GROUPS: { kind: string; label: string }[] = [
  { kind: "BANK", label: "Bank" },
  { kind: "CASH", label: "Cash" },
  { kind: "MOMO", label: "Mobile Money" },
];

function AccountCard({ a }: { a: api.AccountPosition }) {
  const stale = isStale(a);
  // A cash box holding more than its float limit is flagged, as at a count.
  const overFloat = a.kind === "CASH" && a.float_limit !== null && a.balance > a.float_limit;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium text-foreground">{a.label}</p>
          <p className="micro truncate">
            {[accountCategoryName(a.category_label), a.bank_name || a.momo_network, a.coa_code].filter(Boolean).join(" · ")}
          </p>
        </div>
        {a.is_primary && <Pill tone="blue">{tr("Primary")}</Pill>}
      </div>
      <p className="num font-display text-2xl text-foreground">{money(a.balance, a.currency)}</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{tr("Last Reconciled")}</dt>
        <dd className="text-right">
          {a.last_reconciled_on ? (
            <span className={stale ? "text-[rgb(var(--warn))]" : undefined}>{dateFmt(a.last_reconciled_on)}</span>
          ) : (
            <span className="text-[rgb(var(--warn))]">{tr("Never")}</span>
          )}
        </dd>
        {Number(a.overdraft_limit || 0) > 0 && (
          <>
            <dt className="text-muted-foreground">{tr("Overdraft Agreed")}</dt>
            <dd className="num text-right">{money(a.overdraft_limit || 0, a.currency)}</dd>
          </>
        )}
        {a.reconciled_gap !== null && (
          <>
            <dt className="text-muted-foreground">{tr("Gap at That Date")}</dt>
            <dd className="num text-right">{money(a.reconciled_gap, a.currency)}</dd>
          </>
        )}
        {Number(a.in_transit_out || 0) > 0 && (
          <>
            <dt className="text-muted-foreground">{tr("In Transit Out")}</dt>
            <dd className="num text-right">{money(a.in_transit_out, a.currency)}</dd>
          </>
        )}
        {Number(a.in_transit_in || 0) > 0 && (
          <>
            <dt className="text-muted-foreground">{tr("In Transit In")}</dt>
            <dd className="num text-right">{money(a.in_transit_in, a.currency)}</dd>
          </>
        )}
        {a.kind === "CASH" && a.float_limit !== null && (
          <>
            <dt className="text-muted-foreground">{tr("Float Limit")}</dt>
            <dd className="num text-right">
              <span className={overFloat ? "text-[rgb(var(--warn))]" : undefined}>{money(a.float_limit, a.currency)}</span>
            </dd>
          </>
        )}
      </dl>
      <div className="mt-auto">
        <AccessLink
          to={`/master/treasury-accounts/${a.treasury_account_id}`}
          className="text-sm font-medium text-primary-ink hover:underline"
        >
          {tr("Open 360")}
        </AccessLink>
      </div>
    </li>
  );
}

export function TreasuryAccountsBoard() {
  const ccy = useBaseCurrency();
  const res = useResource(() => api.accountPositions(), []);
  const data = res.data ? positionsOf(res.data) : null;
  const totals = data ? boardTotals(data, ccy) : null;

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Treasury" to="/treasury" />}
        title={tr("Accounts")}
        description={tr(
          "Where the company's money is, account by account, read from the ledger. Accounts are added and changed in Master Data.",
        )}
      />
      <HubTabs />
      {res.error ? (
        <ErrorState message={errMsg(res.error)} />
      ) : !data ? (
        <LoadingRow />
      ) : data.accounts.length === 0 ? (
        <EmptyState
          title={tr("No treasury accounts yet")}
          hint={tr("Bank, cash and Mobile Money accounts are added in Master Data.")}
          action={
            <AccessLink to="/master/treasury-accounts" className="text-sm font-medium text-primary-ink hover:underline">
              {tr("Open Master Data")}
            </AccessLink>
          }
        />
      ) : (
        <>
          <KpiRow>
            <KpiTile label={tr("Total Available")} value={money(totals!.available, ccy)} />
            <KpiTile label={tr("In Transit")} value={money(totals!.inTransit, ccy)} />
            <KpiTile label={tr("Held in Cash Advances")} value={money(totals!.heldInAdvances, ccy)} />
            <KpiTile
              label={tr("Not Reconciled in 30 Days")}
              value={num(totals!.stale)}
              tone={totals!.stale > 0 ? "warn" : "ok"}
            />
          </KpiRow>
          {GROUPS.map((g) => {
            const rows = data.accounts.filter((a) => a.kind === g.kind);
            if (!rows.length) return null;
            return (
              <section key={g.kind} className="mt-6" aria-labelledby={`treasury-board-${g.kind}`}>
                <h2 id={`treasury-board-${g.kind}`} className="mb-3 text-sm font-semibold text-foreground">
                  {tr(g.label)}
                </h2>
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {rows.map((a) => (
                    <AccountCard key={a.treasury_account_id} a={a} />
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </section>
  );
}
