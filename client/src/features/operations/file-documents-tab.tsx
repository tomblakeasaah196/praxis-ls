/**
 * Everything written about a file, in one list: its own papers first, then what
 * other modules made for it, then what is attached. The proofs of its costs have
 * a tab of their own (file-supporting-documents.tsx).
 */
import * as React from "react";
import { DocButton } from "@/components/doc-button";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { statusLabel as cashStatusLabel, statusTone as cashStatusTone } from "@/features/costing/cash-request-model";
import { statusLabel as costingStatusLabel } from "@/features/costing/costing-model";
import { invoiceStatus } from "@/features/finance/shared";
import { docTypeLabel } from "@/features/vault/signature-vocab";
import { dateFmt, money } from "@/lib/format";
import { localName, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { useCan, useHoldsModule } from "@/lib/route-access";
import { DELIVERY_NOTES_PATH } from "./delivery-note-360";
import { DeliveryForm } from "./delivery-note-form";
import { DeliverySummaryCard } from "./delivery-summary";
import { DocGroup, DocRow } from "./components";
import { PaperPills } from "./paper-approval";
import { directionLabel, paperTitle, regimeCodes } from "./paper-words";
import { tone } from "./shared";
import { TRANSIT_ORDERS_PATH } from "./transit-order-360";
import { TransitForm } from "./transit-order-form";
import { useDeliverySummary } from "./use-delivery-progress";
import { useFileMoneyAccess } from "./use-file-money-access";

const LINK = "num text-sm font-medium text-primary-ink underline underline-offset-2";

/** What the document is, in the reader's language. */
const typeName = (d: { doc_type?: string | null; doc_type_name_en?: string | null; doc_type_name_fr?: string | null }) =>
  localName(d.doc_type_name_en, d.doc_type_name_fr) || (d.doc_type ? tr(docTypeLabel(d.doc_type)) : tr("Document"));

export function FileDocumentsTab({ d, onChanged }: { d: api.DossierOverview; onChanged: () => void }) {
  const docs = d.document_rows;
  const attached = api.byAccess(docs?.vault);
  const unpriced = d.procurement.unconverted;
  const held = useFileMoneyAccess();
  const canOrder = useCan("MOD-30");
  const canDeliver = useCan("MOD-32");
  const holds = useHoldsModule();
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [starting, setStarting] = React.useState<"order" | "note" | null>(null);
  const fileId = d.dossier.dossier_id;
  // A file that is over has no goods left to declare or to deliver.
  const live = d.dossier.status === "OPEN" || d.dossier.status === "IN_PROGRESS";
  // A file has one transit order; a cancelled one no longer counts.
  const ordered = (docs?.transit || []).some((r) => r.status !== "CANCELLED");

  // Every container signed for: the signed notes fold inside one summary (DEL-10).
  const summary = useDeliverySummary(d.documents.delivery_notes && holds("MOD-32") ? fileId : "").data;

  const see = (doc: { doc_id: string; original_name?: string | null }, title: string) => (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      onClick={() => setPreview({ doc_id: doc.doc_id, title, filename: doc.original_name })}
    >
      {tr("Preview")}
    </Button>
  );

  return (
    <div className="space-y-6">
      <DocGroup
        title={tr("Transit Orders")}
        count={d.documents.transit_orders}
        action={
          live && !ordered && canOrder("create") ? (
            <Button size="sm" variant="outline" onClick={() => setStarting("order")}>
              {tr("New Order")}
            </Button>
          ) : null
        }
        rows={docs?.transit || []}
        empty={tr("No transit order on this file yet.")}
        keyOf={(r) => r.transit_order_id}
        render={(r) => {
          const title = paperTitle("TRANSIT_ORDER", { ...r, dossier_ref: d.dossier.ref, client_name: d.dossier.client_name });
          return (
            <DocRow
              label={
                <AccessLink whenDenied="text" className={LINK} to={`${TRANSIT_ORDERS_PATH}/${r.transit_order_id}`}>
                  {title}
                </AccessLink>
              }
            >
              <span className="micro">
                {[regimeCodes(r), directionLabel(r.service_direction)].filter(Boolean).join(" · ")}
              </span>
              {r.declared_value != null && (
                <span className="num micro">{money(r.declared_value, r.declared_currency || undefined)}</span>
              )}
              <PaperPills kind="TRANSIT_ORDER" paper={r} />
              <DocButton docType="TRANSIT_ORDER" id={r.transit_order_id} title={title} label={tr("View")} />
            </DocRow>
          );
        }}
      />

      <DocGroup
        title={tr("Delivery Notes")}
        count={d.documents.delivery_notes}
        action={
          live && canDeliver("create") ? (
            <Button size="sm" variant="outline" onClick={() => setStarting("note")}>
              {tr("New Note")}
            </Button>
          ) : null
        }
        lead={summary && <DeliverySummaryCard fileId={fileId} summary={summary} />}
        rows={(docs?.delivery || []).filter((r) => !summary || r.status !== "DELIVERED")}
        empty={tr("No delivery note on this file yet.")}
        keyOf={(r) => r.delivery_note_id}
        render={(r) => {
          const title = paperTitle("DELIVERY_NOTE", { ...r, dossier_ref: d.dossier.ref, client_name: d.dossier.client_name });
          return (
            <DocRow
              label={
                <AccessLink whenDenied="text" className={LINK} to={`${DELIVERY_NOTES_PATH}/${r.delivery_note_id}`}>
                  {title}
                </AccessLink>
              }
            >
              <span className="micro">
                {[
                  r.consignee,
                  r.city_zone,
                  r.received_at
                    ? [tv("Delivered on {{date}}", { date: dateFmt(r.received_at) }), r.received_by_name && tv("Received by {{name}}", { name: r.received_by_name })].filter(Boolean).join(" · ")
                    : r.delivery_date && tv("Planned for {{date}}", { date: dateFmt(r.delivery_date) }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <PaperPills kind="DELIVERY_NOTE" paper={r} />
              <DocButton docType="DELIVERY_NOTE" id={r.delivery_note_id} title={title} label={tr("View")} />
            </DocRow>
          );
        }}
      />

      {held.costing && (
        <DocGroup
          title={tr("Costings")}
          rows={docs?.costings || []}
          empty={tr("No costing on this file yet.")}
          keyOf={(r) => r.costing_id}
          render={(r) => (
            <DocRow
              label={
                <AccessLink whenDenied="text" className={LINK} to={`/costing/costing/${r.costing_id}`}>
                  {r.ref || tr("Draft Costing")}
                </AccessLink>
              }
            >
              <span className="num micro">{money(r.total_ttc, r.currency || undefined)}</span>
              {r.status && <Pill tone={tone(r.status)}>{costingStatusLabel(r.status)}</Pill>}
              <DocButton docType="COSTING" id={r.costing_id} title={r.ref || tr("Draft Costing")} label={tr("View")} />
            </DocRow>
          )}
        />
      )}

      {held.cash && (
        <DocGroup
          title={tr("Cash Requests")}
          rows={docs?.cashRequests || []}
          empty={tr("No cash request on this file yet.")}
          keyOf={(r) => r.cash_request_id}
          render={(r) => (
            <DocRow
              label={
                <AccessLink whenDenied="text" className={LINK} to={`/payments/requests/${r.cash_request_id}`}>
                  {r.ref || tr("Draft Cash Request")}
                </AccessLink>
              }
            >
              <span className="num micro">
                {tv("{{paid}} of {{asked}}", {
                  paid: money(r.disbursed_amount, r.currency || undefined),
                  asked: money(r.amount, r.currency || undefined),
                })}
              </span>
              {r.status && <Pill tone={cashStatusTone(r.status)}>{cashStatusLabel(r.status)}</Pill>}
              <DocButton
                docType="CASH_REQUEST"
                id={r.cash_request_id}
                title={r.ref || tr("Draft Cash Request")}
                label={tr("View")}
              />
            </DocRow>
          )}
        />
      )}

      {held.purchases && d.procurement.po_count > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-foreground">
            {tr("Purchase Orders")}
            <span className="num ml-1.5 font-normal text-muted-foreground">{d.procurement.po_count}</span>
          </h2>
          <DocRow label={<span className="text-sm text-muted-foreground">{tr("Total")}</span>}>
            <span className="num text-sm text-foreground">{money(d.procurement.po_total)}</span>
          </DocRow>
          {unpriced && unpriced.count > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              {tv("{{n}} document(s) in {{currencies}} have no exchange rate to {{base}} for their date.", {
                n: unpriced.count,
                currencies: unpriced.currencies.join(", "),
                base: "XAF",
              })}
            </p>
          )}
        </section>
      )}

      {held.invoices && (
        <DocGroup
          title={tr("Invoices")}
          count={d.documents.invoices}
          rows={docs?.invoices || []}
          empty={tr("No invoice on this file yet.")}
          keyOf={(r) => r.invoice_id}
          render={(r) => {
            const title = r.ref || (r.type === "CREDIT_NOTE" ? tr("Draft Credit Note") : tr("Draft Invoice"));
            return (
              <DocRow label={<span className="num text-sm text-foreground">{title}</span>}>
                <span className="num micro">{money(r.total_ttc)}</span>
                {r.status && <Pill tone={tone(r.status)}>{invoiceStatus(r.status)}</Pill>}
                <DocButton
                  docType={r.type === "CREDIT_NOTE" ? "CREDIT_NOTE" : "FINAL_INVOICE"}
                  id={r.invoice_id}
                  title={title}
                  label={tr("View")}
                />
              </DocRow>
            );
          }}
        />
      )}

      <DocGroup
        title={tr("Attached Documents")}
        count={d.documents.vault}
        rows={attached.open}
        closed={attached.closed}
        empty={tr("Nothing is attached to this file yet.")}
        keyOf={(r) => r.doc_id}
        render={(r) => {
          const name = typeName(r);
          return (
            <DocRow
              label={
                <span className="min-w-0 text-sm text-foreground">
                  {name}
                  {r.original_name && <span className="micro ml-2 break-all text-muted-foreground">{r.original_name}</span>}
                </span>
              }
            >
              <span className="micro">{dateFmt(r.created_at)}</span>
              {see(r, r.original_name || name)}
            </DocRow>
          );
        }}
      />

      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
      {starting === "order" && (
        <TransitForm row={null} dossierId={fileId} onClose={() => setStarting(null)} onSaved={onChanged} />
      )}
      {starting === "note" && <DeliveryForm dossierId={fileId} onClose={() => setStarting(null)} onSaved={onChanged} />}
    </div>
  );
}
