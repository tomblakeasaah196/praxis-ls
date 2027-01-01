/**
 * Inbound / GRN: the goods that came into the warehouse. The row opens the
 * receipt on its own page (`inbound-360.tsx`), where it is checked and put away
 * (APP-51, owner 31/12/2026).
 */
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { Modal, Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { StockItemSelect } from "@/components/record-select";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import type { Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { RecordSheet } from "@/components/record-sheet";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordOpener } from "@/lib/record-360";
import { dateFmt } from "@/lib/format";
import * as api from "@/lib/wms-api";
import { useCan } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { Inbound360 } from "./inbound-360";
import { INBOUND_LIST, QA_TONE, qaState, receiptRef, receiptTitle } from "./inbound-words";

type TypedLine = {
  item: Picked;
  ordered: string;
  received: string;
  condition: string;
};
const blankLine = (): TypedLine => ({
  item: null,
  ordered: "",
  received: "",
  condition: "",
});

function NewGrnForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (receipt: api.GrnInbound) => void;
}) {
  const [dossierId, setDossierId] = React.useState("");
  const [lines, setLines] = React.useState<TypedLine[]>([blankLine()]);
  const setLine = (i: number, patch: Partial<TypedLine>) =>
    setLines((s) => s.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const rows = lines.flatMap(({ item, ...l }) =>
        item
          ? [{
              inventory_item_id: item.id,
              item: item.name,
              ordered: Number(l.ordered) || 0,
              received: Number(l.received) || 0,
              condition: l.condition || undefined,
            }]
          : [],
      );
      onCreated(
        await api.createInbound({
          dossier_id: dossierId || undefined,
          lines: rows.length ? rows : undefined,
        }),
      );
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={trc("New Receipt", "goods")}
      description={tr("The goods wait for their quality check until somebody passes them.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Operations File")}
          hint={tr("The file this delivery belongs to, if there is one.")}
        >
          <OperationsFilePicker
            label={tr("Operations file")}
            value={dossierId || null}
            onSelect={(picked) => setDossierId(picked.dossier_id)}
            onClear={() => setDossierId("")}
          />
        </Field>
        <div className="space-y-2">
          <div className="micro">{tr("Received Items")}</div>
          {lines.map((l, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2 sm:grid-cols-[1fr_90px_90px_110px_auto]"
            >
              {/* On a phone the item has a row of its own, over its figures. */}
              <div className="col-span-full sm:col-span-1">
                <StockItemSelect value={l.item} onChange={(item) => setLine(i, { item })} />
              </div>
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.ordered}
                onChange={(e) => setLine(i, { ordered: e.target.value })}
                placeholder={trc("Ordered", "goods")}
                aria-label={tv("Ordered, line {{n}}", { n: i + 1 })}
              />
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.received}
                onChange={(e) => setLine(i, { received: e.target.value })}
                placeholder={trc("Received", "goods")}
                aria-label={tv("Received, line {{n}}", { n: i + 1 })}
              />
              <Input
                value={l.condition}
                onChange={(e) => setLine(i, { condition: e.target.value })}
                placeholder={trc("Condition", "goods")}
                aria-label={tv("Condition, line {{n}}", { n: i + 1 })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={tv("Remove line {{n}}", { n: i + 1 })}
                // The only line is emptied: there is always one to fill in.
                onClick={() =>
                  setLines((s) =>
                    s.length > 1 ? s.filter((_, idx) => idx !== i) : [blankLine()],
                  )
                }
              >
                ✕
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLines((s) => [...s, blankLine()])}
          >
            {tr("Add Item")}
          </Button>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {trc("Open the Receipt", "goods")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function InboundPage() {
  const can = useCan("MOD-33");
  const find = useListFilters(["qa_status"]);
  const receipts = useRegister<api.GrnInbound>(api.INBOUND_PATH, find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(INBOUND_LIST, receipts.rows, (g) => g.grn_inbound_id);
  const [creating, setCreating] = React.useState(false);

  const cols: Column<api.GrnInbound>[] = [
    { key: "id", label: tr("Number"), render: (g) => <span className="num font-medium text-foreground">{receiptRef(g)}</span> },
    { key: "client", label: tr("Client"), render: (g) => g.client_name || "" },
    { key: "file", label: tr("File"), render: (g) => <span className="num text-muted-foreground">{g.dossier_ref || ""}</span> },
    { key: "qa", label: tr("Quality Check"), render: (g) => <Pill tone={QA_TONE[g.qa_status] || "mute"}>{qaState(g.qa_status)}</Pill> },
    { key: "putaway", label: tr("Put Away At"), render: (g) => <span className="text-muted-foreground">{api.slotLabel(g)}</span> },
    {
      key: "created",
      label: trc("Received", "goods"),
      sort: "created_at",
      render: (g) => <span className="num text-muted-foreground">{dateFmt(g.created_at)}</span>,
    },
  ];

  return (
    <ListPage<api.GrnInbound>
      eyebrow={<HubCrumb area="Warehouse" to="/wms" />}
      title={tr("Inbound / GRN")}
      description={tr("Receive goods and check them before they are put away.")}
      action={can("create") && <Button onClick={() => setCreating(true)}>{trc("New Receipt", "goods")}</Button>}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.qa_status}
          onPick={(state) => find.set("qa_status", state)}
          tiles={[
            { value: "", label: trc("Receipts", "goods"), count: receipts.figure("all") },
            { value: "HOLD", label: qaState("HOLD"), count: receipts.figure("hold"), tone: "warn" },
            { value: "PASSED", label: qaState("PASSED"), count: receipts.figure("passed"), tone: "ok" },
            { value: "REJECTED", label: qaState("REJECTED"), count: receipts.figure("rejected"), tone: "bad" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search goods receipts")} placeholder={tr("Search by number, client, file or goods…")} className="sm:max-w-sm" />}
      {...receipts.table}
      columns={cols}
      rowKey={(g) => g.grn_inbound_id}
      onRowClick={openRecord}
      empty={{ title: tr("Nothing received"), hint: trc("Open a receipt when goods arrive.", "goods") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Receipts"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {creating && (
        <NewGrnForm
          onClose={() => setCreating(false)}
          onCreated={(receipt) => {
            setCreating(false);
            receipts.reload();
            openRecord(receipt);
          }}
        />
      )}
      {sheetId ? (
        <RecordSheet title={sheetRecord ? receiptTitle(sheetRecord) : trc("Receipt", "goods")} onClose={closeSheet}>
          {(named) => <Inbound360 id={sheetId} variant="modal" onNamed={named} onChanged={receipts.reload} />}
        </RecordSheet>
      ) : null}
    </ListPage>
  );
}

export default InboundPage;
