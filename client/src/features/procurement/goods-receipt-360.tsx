/**
 * One goods receipt, on its own page (APP-51): where the goods went and where the
 * approval of its paper stands, then what arrived and what it is linked to. A page
 * on a desktop (`/procurement/goods-received/:receiptId`), a sheet over the list on
 * a phone (components/record-360.tsx).
 *
 * What can be DONE is `goods-receipt-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { RefusalCallout } from "@/components/refusal-callout";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import { approvalTurn } from "@/lib/approval-state";
import { dateFmt, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { useCanOpenRoute } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { useResource } from "@/lib/use-resource";
import { GoodsReceiptActions } from "./goods-receipt-actions";
import { GOODS_RECEIVED_PATH, goodsStanding, receiptTitle } from "./receipt-words";

/** Where the goods are, for somebody who has never seen a goods receipt. */
function whereTheGoodsAre(grn: api.GrnRecord): string {
  if (grn.delivery_note) return tr("These goods went straight to the client: their delivery note says they have them.");
  if (grn.wms_inbound_id) return tr("These goods were sent to the warehouse, which checks them and puts them away.");
  return tr("These goods are received. Send them to the warehouse, or add the delivery note if they went straight to the client.");
}

/** What becomes of its paper. The goods count whatever is answered. */
function whereThePaperIs({ paper, approval }: api.GrnRecord): string | null {
  switch (paper?.state) {
    case "WAITING":
      if (approval?.may_decide) return approvalTurn(approval);
      return approval?.waits_for ? tv("Its paper waits for approval: {{who}}.", { who: approval.waits_for }) : tr("Its paper waits for approval.");
    case "APPROVED":
      return paper.by && paper.at ? tv("Its paper was approved by {{name}} on {{date}}.", { name: paper.by, date: dateFmt(paper.at) }) : tr("Its paper is approved.");
    default:
      return null;
  }
}

function Standing({ grn }: { grn: api.GrnRecord }) {
  const paper = whereThePaperIs(grn);
  const refused = grn.paper?.state === "REFUSED" ? grn.paper : null;
  return (
    <div className="space-y-4">
      <div className="space-y-1.5 rounded-xl border bg-card p-4 text-sm text-foreground">
        <p>{whereTheGoodsAre(grn)}</p>
        {paper ? <p>{paper}</p> : null}
      </div>
      <RefusalCallout refusal={refused && { by: refused.by ?? null, at: refused.at ?? null, note: refused.note ?? null }} />
    </div>
  );
}

function Lines({ grn }: { grn: api.GrnRecord }) {
  if (!grn.lines.length) return <EmptyState title={tr("No items")} hint={tr("It was recorded before receipts listed what arrived.")} />;
  return (
    <Panel title={tr("What Arrived")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Item")}</TH>
            <TH className="text-right">{tr("Ordered")}</TH>
            <TH className="text-right">{tr("Received")}</TH>
            <TH className="hidden sm:table-cell">{trc("Condition", "goods")}</TH>
          </TR>
        </THead>
        <TBody>
          {grn.lines.map((l, i) => (
            <TR key={i}>
              {/* On a phone the condition goes under the item, so that what arrived stays in view. */}
              <TD className="sm:min-w-[12rem]">
                {l.label}
                {l.condition ? <div className="micro text-muted-foreground sm:hidden">{l.condition}</div> : null}
              </TD>
              <TD className="num text-right">{num(Number(l.ordered))}</TD>
              <TD className="num text-right font-medium">{num(Number(l.received))}</TD>
              <TD className="hidden text-muted-foreground sm:table-cell">{l.condition}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Panel>
  );
}

function Related({ grn }: { grn: api.GrnRecord }) {
  const canOpen = useCanOpenRoute();
  /** Where a card goes, for a reader who may open it. For anybody else it still says the name. */
  const at = (ref: string) => {
    const url = entityRoute.urlFor(ref);
    return url && canOpen(url) ? url : undefined;
  };
  const note = grn.delivery_note;
  const inbound = grn.wms_inbound;
  return (
    <Record360Rail>
      {grn.po_id ? <Record360Card label={tr("Purchase Order")} value={grn.order_ref || tr("Open the Order")} to={at(`purchase_order:${grn.po_id}`)} /> : null}
      {grn.supplier_name ? <Record360Card label={tr("Supplier")} value={grn.supplier_name} to={grn.supplier_id ? at(`supplier:${grn.supplier_id}`) : undefined} /> : null}
      {note ? (
        <Record360Card
          label={tr("Delivery Note")}
          value={note.ref || tr("Open the Delivery Note")}
          // Opened again to be corrected since: the client signs it once more.
          hint={note.accepted ? undefined : tr("Not Signed")}
          to={at(`delivery_note:${note.delivery_note_id}`)}
        />
      ) : null}
      {inbound ? <Record360Card label={tr("Warehouse Receipt")} value={inbound.doc_number || tr("Open the Receipt")} hint={statusWords(inbound.qa_status, "GRN")} to={at(`grn:${inbound.grn_inbound_id}`)} /> : null}
    </Record360Rail>
  );
}

/* ── The page ──────────────────────────────────────────────────────────────── */

export function GoodsReceipt360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (grn: api.GrnRecord) => void;
}) {
  const { data: grn, loading, error, reload } = useResource(() => api.getGrn(id), [id]);
  const refresh = React.useCallback(() => {
    reload();
    onChanged?.();
  }, [reload, onChanged]);
  useTrailTitle(variant === "page" && grn ? receiptTitle(grn) : null);
  React.useEffect(() => {
    if (grn) onRead?.(grn);
  }, [grn, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!grn) return <EmptyState title={tr("Not found")} hint={tr("This goods receipt could not be loaded.")} />;

  const goods = goodsStanding(grn);
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={receiptTitle(grn)}
        titleClassName={grn.ref ? "num" : undefined}
        pills={<Pill tone={goods.tone}>{goods.label}</Pill>}
        meta={[grn.supplier_name, grn.order_ref, grn.received_on && tv("Received on {{date}}", { date: dateFmt(grn.received_on) })]}
        actions={<GoodsReceiptActions grn={grn} onChanged={refresh} />}
      />
      <Standing grn={grn} />
      <Lines grn={grn} />
      <Panel title={tr("Receipt Details")}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Fact label={tr("Company")} value={grn.company_name} />
          <Fact label={tr("Received On")} value={grn.received_on ? dateFmt(grn.received_on) : null} />
          <Fact label={tr("Received By")} value={grn.received_by_name} />
          <Fact label={tr("Supplier's Invoice")} value={grn.supplier_invoice_ref} />
          <Fact wide label={tr("Note")} value={grn.note} />
        </dl>
      </Panel>
      <Related grn={grn} />
      <RecordDetails kind="goods_received_note" id={id} readWith={grn} />
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function GoodsReceipt360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: api.Grn | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<api.GrnRecord>();
  const grn = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={grn ? receiptTitle(grn) : tr("Goods Received Note")} description={grn?.supplier_name || undefined}>
      <GoodsReceipt360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/procurement/goods-received/:receiptId`: the desktop shell. */
export function GoodsReceipt360Page() {
  const { receiptId = "" } = useParams();
  return (
    <Record360Page basePath={GOODS_RECEIVED_PATH} backLabel={tr("Goods Received")} id={receiptId}>
      <GoodsReceipt360 id={receiptId} />
    </Record360Page>
  );
}
