/**
 * What Sales asked Operations to price, drawn on the costing itself while no
 * operations file exists, so nobody goes back to the queue for the weight or
 * the delivery place. Once the file opens, its own details take this place.
 *
 * The queue's sheet draws the same facts (asked-facts.ts), the same day and the
 * same papers.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import {
  costingRequestDocumentBase,
  getCostingRequest,
  isLive,
  type CostingRequest,
  type CostingRequestDocument,
} from "@/lib/costing-request-api";
import { dateTimeFmt } from "@/lib/format";
import { screenLang, tr } from "@/lib/i18n";
import { dueTone } from "@/lib/lead-api";
import { documentKindLabel } from "@/lib/quote-request-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { FactGrid, FactTile } from "@/features/operations/shipment-details";
import { askedShipment } from "./asked-facts";

/** Red when overdue, amber when due today: the next step's colours. */
const DUE_TEXT: Record<"bad" | "warn", string> = {
  bad: "num text-[rgb(var(--bad))]",
  warn: "num text-[rgb(var(--warn))]",
};

/** The day and hour an answer is wanted by. */
export function DueCell({ r }: { r: Pick<CostingRequest, "due_at" | "status"> }) {
  if (!r.due_at) return null;
  const tone = isLive(r) ? dueTone(r.due_at) : null;
  return (
    <time dateTime={r.due_at} className={tone ? DUE_TEXT[tone] : "num"}>
      {dateTimeFmt(r.due_at)}
    </time>
  );
}

/** The papers on the client's request (CST-04), opened on the queue's own right to read it. */
export function RequestDocuments({ requestId, documents }: { requestId: string; documents: CostingRequestDocument[] }) {
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  return (
    <section className="mt-4">
      <h3 className="text-xs text-muted-foreground">{tr("Documents")}</h3>
      {documents.length === 0 ? (
        <p className="text-sm text-foreground">{tr("No document on the client's request.")}</p>
      ) : (
        <ul className="divide-y">
          {documents.map((d) => (
            <li key={d.doc_id} className="flex items-center gap-2 py-2">
              <button
                type="button"
                className="min-w-0 truncate text-left text-sm text-foreground hover:text-primary-ink hover:underline"
                onClick={() =>
                  setPreview({
                    doc_id: d.doc_id,
                    title: d.name || tr("Document"),
                    filename: d.name,
                    base: costingRequestDocumentBase(requestId, d.doc_id),
                  })
                }
              >
                {d.name || tr("Document")}
              </button>
              {d.document_kind ? <Pill tone="mute">{documentKindLabel(d.document_kind)}</Pill> : null}
            </li>
          ))}
        </ul>
      )}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </section>
  );
}

/** The Shipment panel of a costing priced for a request, `id` being Sales' ask. */
export function AskedShipmentPanel({ id }: { id: string }) {
  const lang = screenLang();
  const { data: r, error, reload } = useResource(() => getCostingRequest(id, lang), [id, lang]);
  const asked = r ? askedShipment(r) : null;
  return (
    <Panel
      title={tr("Shipment")}
      about={tr("What Sales asked Operations to price. The operations file's own details take this place once the client accepts.")}
      action={
        r && isLive(r) && r.due_at ? (
          <span className="text-sm text-muted-foreground">
            {tr("Due")} <DueCell r={r} />
          </span>
        ) : undefined
      }
    >
      {error ? (
        <ErrorState
          message={errMsg(error)}
          action={
            <Button size="sm" variant="outline" onClick={reload}>
              {tr("Try Again")}
            </Button>
          }
        />
      ) : !r || !asked ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <>
          {asked.route && <p className="mb-4 text-base font-semibold text-foreground">{asked.route}</p>}
          <FactGrid>
            {asked.facts.map((f) => (
              <FactTile key={f.key} label={f.label} wide={f.value.length > 60}>
                {f.value}
              </FactTile>
            ))}
            {r.requested_by_name && <FactTile label={tr("Requested By")}>{r.requested_by_name}</FactTile>}
          </FactGrid>
          {r.note && (
            <div className="mt-4">
              <h3 className="text-xs text-muted-foreground">{tr("Note From Sales")}</h3>
              <p className="whitespace-pre-wrap break-words text-sm text-foreground">{r.note}</p>
            </div>
          )}
          <RequestDocuments requestId={r.costing_request_id} documents={r.documents} />
        </>
      )}
    </Panel>
  );
}
