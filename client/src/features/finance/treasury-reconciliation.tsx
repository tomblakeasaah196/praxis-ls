/**
 * Treasury › Reconciliation (MOD-83, Transact restructure §7.3, TRX-66 to
 * TRX-68): the reconciliation engine as a workspace across every account.
 *
 * Above, what the accounts wait on: statement lines nothing explains yet, cash
 * counts to attest and to approve, reconciliations waiting for a decision.
 * Below, the account picked (`?account=`), with the same panes the account's
 * 360 used to hold: import a statement, match it against the ledger, sign the
 * reconciliation off, or count a cash box. The 360 keeps them as a history to
 * read and links here.
 *
 * A decision's link names a count (`?count=`): the page opens the account that
 * count is on. The services are unchanged (src/modules/master/reconciliation);
 * only the screen and its gate moved.
 */
import { useSearchParams } from "react-router-dom";
import { tr } from "@/lib/i18n";
import { pageShell } from "@/lib/layout";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { AccessLink } from "@/components/ui/access-link";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import * as recon from "@/lib/reconciliation-api";
import { ReconciliationTab } from "@/features/master/treasury/reconciliation-tab";
import { isStale } from "./treasury-board-model";

const KIND_WORDS: Record<string, string> = { BANK: "Bank", CASH: "Cash", MOMO: "Mobile Money" };

/** What an account waits on, in words, for the queue. */
function Waiting({ a }: { a: recon.WorkspaceAccount }) {
  const items: { n: number; label: string }[] = [
    { n: a.lines_to_match, label: tr("Lines to Match") },
    { n: a.counts_to_attest, label: tr("Counts to Attest") },
    { n: a.counts_to_approve, label: tr("Counts to Approve") },
    { n: a.reconciliations_open, label: tr("Reconciliations Open") },
  ].filter((i) => i.n > 0);
  if (!items.length) return <span className="micro">{tr("Nothing waiting")}</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {items.map((i) => (
        <Pill key={i.label} tone="warn">{`${i.n} ${i.label}`}</Pill>
      ))}
    </span>
  );
}

export function TreasuryReconciliationPage() {
  const [params, setParams] = useSearchParams();
  const count = params.get("count");
  const res = useResource(() => recon.workspace(count), [count]);
  const data = res.data;
  const picked = params.get("account") || data?.count_account_id || null;
  const account = data?.accounts.find((a) => a.treasury_account_id === picked) || null;

  const pick = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("account", id);
    next.delete("count");
    setParams(next, { replace: true });
  };

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Treasury" to="/treasury" />}
        title={tr("Reconciliation")}
        description={tr("Each account against its statement or its count: what waits, and the work itself.")}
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
            <KpiTile label={tr("Lines to Match")} value={String(data.totals.lines_to_match)} tone={data.totals.lines_to_match ? "warn" : "ok"} />
            <KpiTile label={tr("Counts to Attest")} value={String(data.totals.counts_to_attest)} tone={data.totals.counts_to_attest ? "warn" : "ok"} />
            <KpiTile label={tr("Counts to Approve")} value={String(data.totals.counts_to_approve)} tone={data.totals.counts_to_approve ? "warn" : "ok"} />
            <KpiTile label={tr("Reconciliations Open")} value={String(data.totals.reconciliations_open)} tone={data.totals.reconciliations_open ? "warn" : "ok"} />
          </KpiRow>

          <div className="mt-4 overflow-x-auto rounded-lg border border-border">
            <Table>
              <THead>
                <TR>
                  <TH>{tr("Account")}</TH>
                  <TH>{tr("Waiting")}</TH>
                  <TH>{tr("Last Reconciled")}</TH>
                </TR>
              </THead>
              <TBody>
                {data.accounts.map((a) => {
                  const active = a.treasury_account_id === picked;
                  return (
                    <TR
                      key={a.treasury_account_id}
                      onClick={() => pick(a.treasury_account_id)}
                      className={`cursor-pointer hover:bg-muted/30 ${active ? "bg-muted/40" : ""}`}
                      aria-selected={active}
                    >
                      <TD>
                        <span className="font-medium text-foreground">{a.label}</span>
                        <span className="micro ml-2">{`${tr(KIND_WORDS[a.kind] || a.kind)} · ${a.currency}`}</span>
                      </TD>
                      <TD>
                        <Waiting a={a} />
                      </TD>
                      <TD>
                        {a.last_reconciled_on ? (
                          <span className={isStale(a) ? "text-[rgb(var(--warn))]" : undefined}>{dateFmt(a.last_reconciled_on)}</span>
                        ) : (
                          <span className="text-[rgb(var(--warn))]">{tr("Never")}</span>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>

          <div className="mt-6">
            {account ? (
              <section aria-labelledby="recon-account" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 id="recon-account" className="text-base font-semibold text-foreground">
                    {account.label}
                  </h2>
                  <AccessLink
                    to={`/master/treasury-accounts/${account.treasury_account_id}`}
                    className="text-sm font-medium text-primary-ink hover:underline"
                  >
                    {tr("Open 360")}
                  </AccessLink>
                </div>
                <ReconciliationTab
                  key={account.treasury_account_id}
                  accountId={account.treasury_account_id}
                  entityId={account.entity_id}
                  currency={account.currency}
                  categoryCode={account.category_code}
                  requiresCustodian={account.requires_custodian === true}
                  floatLimit={account.float_limit === null || account.float_limit === undefined ? null : Number(account.float_limit)}
                  custodianUserId={account.custodian_user_id}
                />
              </section>
            ) : (
              <EmptyState
                title={tr("Pick an account")}
                hint={tr("Choose an account above to import its statement, match it, or count its cash.")}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}
