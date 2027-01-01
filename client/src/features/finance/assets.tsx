/**
 * The fixed-asset register (MOD-54): the LIST (APP-51). A row opens the asset on
 * its own page (`asset-360.tsx`), with its depreciation and everything done to it;
 * one just registered opens there too.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import type { Asset } from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { Asset360Modal } from "./asset-360";
import { AssetCreateForm } from "./asset-forms";
import { assetPill, ASSETS_PATH, depreciationMethod } from "./asset-words";

const COLUMNS = (): Column<Asset>[] => [
  { key: "label", label: tr("Asset"), render: (r) => <span className="font-medium text-foreground">{r.label}</span> },
  { key: "tag", label: tr("Tag"), render: (r) => <span className="num">{r.tag}</span> },
  { key: "acquisition_cost", label: tr("Cost"), className: "num text-right", render: (r) => money(r.acquisition_cost) },
  { key: "method", label: tr("Depreciation Method"), render: (r) => depreciationMethod(r.method) },
  { key: "acquired_on", label: tr("Acquired"), sort: "acquired_on", render: (r) => dateFmt(r.acquired_on ?? null) },
  {
    key: "status",
    label: tr("Status"),
    render: (r) => {
      const { tone, word } = assetPill(r.status);
      return <Pill tone={tone}>{word}</Pill>;
    },
  },
];

export function AssetsPage() {
  const can = useCan("MOD-54");
  const find = useListFilters(["status"]);
  // `?focus=` is the asset open over the list, so it stays where it is in it.
  const assets = useRegister<Asset>("/assets", find.asked, { opensBy: "-acquired_on", bringForward: false, pageInAddress: true, pageSize: 25 });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(ASSETS_PATH, assets.rows, (a) => a.asset_id);
  useTrailTitle(sheetRecord ? sheetRecord.label : null);
  const [creating, setCreating] = React.useState(false);
  const newAsset = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Asset")}</Button> : undefined;

  return (
    <ListPage<Asset>
      eyebrow={<HubCrumb area="Accounting" to="/accounting" />}
      title={tr("Assets")}
      description={tr("What the company owns and keeps, and what it is still worth.")}
      action={newAsset}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: tr("All Assets"), count: assets.figure("all") },
            { value: "ACTIVE", label: trc("In Use", "asset"), count: assets.figure("active") },
            { value: "DISPOSED", label: trc("Disposed", "assets"), count: assets.figure("disposed") },
          ]}
        >
          <KpiTile label={tr("Acquisition Cost")} value={money(assets.figure("cost") ?? 0)} />
        </StateTiles>
      }
      toolbar={<SearchField {...find.search} label={tr("Search assets")} placeholder={tr("Search by name or tag…")} className="sm:max-w-sm" />}
      {...assets.table}
      columns={COLUMNS()}
      rowKey={(a) => a.asset_id}
      onRowClick={openRecord}
      empty={{ title: tr("No assets yet"), hint: tr("Register one to start its depreciation schedule."), action: newAsset }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Assets"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating ? (
        <AssetCreateForm
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            assets.reload();
            openRecord(saved);
          }}
        />
      ) : null}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <Asset360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={assets.reload} /> : null}
    </ListPage>
  );
}
