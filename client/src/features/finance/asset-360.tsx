/**
 * One fixed asset, on its own page (APP-51): what it cost and what it is still
 * worth, then its depreciation month by month and the payment asked for it. A page
 * on a desktop (`/accounting/assets/:assetId`), a sheet over the register on a phone.
 *
 * What can be DONE is `asset-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { AccessLink } from "@/components/ui/access-link";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import * as fin from "@/lib/finance-api";
import { dateFmt, money, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { monthYear } from "@/lib/months";
import { useCanOpenRoute } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import { AssetActions } from "./asset-actions";
import { assetPill, ASSETS_PATH, depreciationMethod, isActive, openMonths } from "./asset-words";

function standing(asset: fin.AssetDetail): string {
  if (!isActive(asset)) return asset.disposed_on ? tv("It left the register on {{date}}, and is depreciated no more.", { date: dateFmt(asset.disposed_on) }) : tr("It has left the register, and is depreciated no more.");
  const [next] = openMonths(asset);
  return next ? tv("In use. The next month to post is {{month}}.", { month: monthYear(next.period_code) }) : tr("In use, and every month of its depreciation is posted.");
}

/** A table on every screen: as cards, four years of months is a long way down a phone. */
function Schedule({ months }: { months: fin.AssetScheduleRow[] }) {
  if (!months.length) return <EmptyState title={tr("No schedule")} hint={tr("This asset has no depreciation to post.")} />;
  return (
    <Table>
      <THead>
        <TR>
          <TH>{tr("Month")}</TH>
          <TH className="text-right">{tr("Amount")}</TH>
          <TH>{tr("Status")}</TH>
        </TR>
      </THead>
      <TBody>
        {months.map((m) => {
          const url = m.entry_id ? entityRoute.urlFor(`journal_entry:${m.entry_id}`) : null;
          return (
            <TR key={m.depreciation_id}>
              <TD>
                {monthYear(m.period_code)}
                {url ? (
                  <AccessLink to={url} whenDenied="hide" className="block text-xs text-primary-ink underline-offset-2 hover:underline">
                    {tr("Open the Entry")}
                  </AccessLink>
                ) : null}
              </TD>
              <TD className="num whitespace-nowrap text-right">{money(m.amount)}</TD>
              <TD>{m.posted ? <Pill tone="ok">{trc("Posted", "asset")}</Pill> : <Pill tone="mute">{trc("To Post", "asset")}</Pill>}</TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}

function Related({ asset }: { asset: fin.AssetDetail }) {
  const canOpen = useCanOpenRoute();
  const requests = asset.payment_requests ?? [];
  if (!requests.length) return null;
  return (
    <Record360Rail>
      {requests.map((r) => {
        const url = entityRoute.urlFor(`cash_request:${r.cash_request_id}`);
        return <Record360Card key={r.cash_request_id} label={tr("Payment Request")} value={r.doc_number || tr("Open the Request")} hint={statusWords(r.status, "CASH_REQUEST")} to={url && canOpen(url) ? url : undefined} />;
      })}
    </Record360Rail>
  );
}

export function Asset360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The register behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (asset: fin.AssetDetail) => void;
}) {
  const { data: asset, loading, error, reload } = useResource(() => fin.getAsset(id), [id]);
  const refresh = useRecordRefresh([reload], onChanged);
  useTrailTitle(variant === "page" && asset ? asset.label : null);
  React.useEffect(() => {
    if (asset) onRead?.(asset);
  }, [asset, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!asset) return <EmptyState title={tr("Not found")} hint={tr("This asset could not be loaded.")} />;

  const { tone, word } = assetPill(asset.status);
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={asset.label}
        pills={<Pill tone={tone}>{word}</Pill>}
        meta={[asset.tag, asset.company_name, asset.acquired_on && tv("Acquired on {{date}}", { date: dateFmt(asset.acquired_on) })]}
        actions={<AssetActions asset={asset} onChanged={refresh} />}
      />
      <p className="rounded-xl border bg-card p-4 text-sm text-foreground">{standing(asset)}</p>
      <KpiRow stack>
        <KpiTile label={tr("Acquisition Cost")} value={money(asset.acquisition_cost)} />
        <KpiTile label={tr("Depreciation Posted")} value={money(asset.accumulated_depreciation ?? 0)} />
        <KpiTile label={tr("Net Book Value")} value={money(asset.net_book_value ?? 0)} />
      </KpiRow>
      <Panel title={tr("Asset Details")}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Fact label={tr("Depreciation Method")} value={depreciationMethod(asset.method)} />
          <Fact label={tr("Useful Life (Months)")} value={asset.useful_life_months ? num(asset.useful_life_months) : null} />
          <Fact label={tr("Residual Value")} value={money(asset.residual_value ?? 0)} />
          <Fact label={tr("Asset Account")} value={asset.coa_asset_code} />
        </dl>
      </Panel>
      <Panel title={tr("Depreciation Schedule")}>
        <Schedule months={asset.schedule ?? []} />
      </Panel>
      <Related asset={asset} />
      <RecordDetails kind="asset" id={id} readWith={asset} />
    </div>
  );
}

/** The phone shell, opened over the register from `?focus=<id>`. */
export function Asset360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The register's row when it holds it, so the sheet has its name at once. */
  row?: fin.Asset | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<fin.AssetDetail>();
  const asset = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={asset?.label || tr("Asset")} description={asset?.tag || undefined}>
      <Asset360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/accounting/assets/:assetId`: the desktop shell. */
export function Asset360Page() {
  const { assetId = "" } = useParams();
  return (
    <Record360Page basePath={ASSETS_PATH} backLabel={tr("Assets")} id={assetId}>
      <Asset360 id={assetId} />
    </Record360Page>
  );
}
