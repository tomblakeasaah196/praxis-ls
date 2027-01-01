/**
 * Treasury › Transfers (MOD-82, Transact restructure §7.2, TRX-62 to TRX-65).
 *
 * The company's own money moving between two of its accounts: bank to cash
 * vault, bank to bank, a cash box banked, a Mobile Money sweep. It never
 * leaves the company, so it is not a payment request; it goes through 585
 * (money in transit) in two steps, each a ledger entry:
 *
 *   Send      Dr 585 / Cr the source
 *   Receive   Dr the target / Cr 585, and any exchange difference on 676 or 776
 *
 * This is the LIST (APP-51): a row opens the transfer on its own page
 * (`transfer-360.tsx`), where every step of it is taken; one just drafted opens
 * there too. The totals count each stage, and press to show only it.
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
import { dateFmt, money, num } from "@/lib/format";
import { menuName, tr } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import * as api from "@/lib/treasury-transfers-api";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { useResource } from "@/lib/use-resource";
import { Transfer360Modal } from "./transfer-360";
import { TransferForm } from "./transfer-forms";
import { transferPill, transferRoute, TRANSFERS_PATH, transferTitle } from "./transfer-words";

/** The stages, each a total that shows only its own. The screen registry names them for ⌘K. */
const VIEW_TABS = ["drafts", "to-approve", "to-send", "in-transit"] as const satisfies readonly api.TransferView[];
type Stage = (typeof VIEW_TABS)[number];
const STAGE: Record<Stage, { label: string; figure: string }> = {
  drafts: { label: "Drafts", figure: "draft" },
  "to-approve": { label: "To Approve", figure: "submitted" },
  "to-send": { label: "To Send", figure: "approved" },
  "in-transit": { label: "In Transit", figure: "in_transit" },
};

/** What the other side gets, when that is another currency. */
const arrives = (t: api.TreasuryTransfer) => (t.target_currency !== t.currency ? money(t.target_amount, t.target_currency) : null);

const COLUMNS = (): Column<api.TreasuryTransfer>[] => [
  {
    key: "doc_number",
    label: tr("Number"),
    render: (r) => (r.doc_number ? <span className="num font-medium text-foreground">{r.doc_number}</span> : <span className="text-muted-foreground">{tr("No number yet")}</span>),
  },
  { key: "route", label: tr("From and To"), render: (r) => transferRoute(r) },
  {
    key: "amount",
    label: tr("Amount"),
    className: "num text-right",
    render: (r) => (
      <span>
        {money(r.amount, r.currency)}
        {arrives(r) && <span className="micro block">{`${tr("Arrives")} ${arrives(r)}`}</span>}
      </span>
    ),
  },
  {
    key: "when",
    label: tr("Date"),
    sort: "date",
    render: (r) => dateFmt(r.received_on || r.sent_on || r.planned_on || r.created_at),
  },
  {
    key: "status",
    label: tr("Status"),
    render: (r) => {
      const { tone, word } = transferPill(r.status);
      return <Pill tone={tone}>{word}</Pill>;
    },
  },
];

export function TreasuryTransfersPage() {
  const can = useCan("MOD-82");
  const find = useListFilters(["view"]);
  // `?focus=` is the transfer open over the list, so it stays where it is in it.
  const transfers = useRegister<api.TreasuryTransfer>("/treasury-transfers", find.asked, { opensBy: "-date", bringForward: false, pageInAddress: true, pageSize: 25 });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(TRANSFERS_PATH, transfers.rows, (t) => t.treasury_transfer_id);
  useTrailTitle(sheetRecord ? transferTitle(sheetRecord) : null);
  const tiles = useResource(() => api.transferTiles(), []);
  const [creating, setCreating] = React.useState(false);
  const accounts = useResource(() => (creating ? api.transferAccounts() : Promise.resolve([])), [creating]);
  const changed = () => {
    transfers.reload();
    tiles.reload();
  };
  const newTransfer = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Transfer")}</Button> : undefined;

  return (
    <ListPage<api.TreasuryTransfer>
      eyebrow={<HubCrumb area="Treasury" to="/treasury" />}
      title={menuName("Transfers")}
      description={tr("The company's own money moving between its accounts, through money in transit (585).")}
      action={newTransfer}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.view === "all" ? "" : find.asked.view}
          onPick={(view) => find.set("view", view)}
          tiles={[
            { value: "", label: tr("All Transfers"), count: transfers.figure("all") },
            ...VIEW_TABS.map((stage) => ({
              value: stage,
              label: tr(STAGE[stage].label),
              count: transfers.figure(STAGE[stage].figure),
              // What is on its way, in the company's own money.
              hint: stage === "in-transit" && Number(tiles.data?.in_transit_value) ? money(tiles.data?.in_transit_value) : undefined,
            })),
          ]}
        >
          <KpiTile label={tr("Received This Month")} value={num(tiles.data?.received_this_month ?? 0)} />
        </StateTiles>
      }
      toolbar={<SearchField {...find.search} label={tr("Search transfers")} placeholder={tr("Search by number, purpose or account…")} className="sm:max-w-sm" />}
      {...transfers.table}
      columns={COLUMNS()}
      rowKey={(t) => t.treasury_transfer_id}
      onRowClick={openRecord}
      empty={{ title: tr("No transfers yet"), hint: tr("Money moved between two of the company's own accounts."), action: newTransfer }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Transfers"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating && accounts.data ? (
        <TransferForm
          row={null}
          accounts={accounts.data}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setCreating(false);
            changed();
            openRecord(saved);
          }}
        />
      ) : null}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <Transfer360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={changed} /> : null}
    </ListPage>
  );
}
