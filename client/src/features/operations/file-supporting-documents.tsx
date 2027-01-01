/**
 * The Supporting Documents of a file (BIL-04): every proof of a cost, cost line
 * by cost line, and all of them in one download.
 *
 * What is attached to a file in general (its bill of lading, its customs papers)
 * stays on the Documents tab. This one answers a single question: what is there
 * to show for each cost. A document this person may not open is counted, and the
 * server says nothing else about it (INV-45).
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DownloadIcon } from "@/components/ui/icons";
import { InfoHint } from "@/components/ui/info-hint";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { docTypeLabel } from "@/features/vault/signature-vocab";
import { dateFmt } from "@/lib/format";
import { localName, tn, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { errMsg, useResource } from "@/lib/use-resource";
import { DocRow } from "./components";

/** Where the document was put, with the number of the paper it was put on. */
function cameFrom({ source, paper }: api.SupportingDocument) {
  switch (source) {
    case "SHEET":
      return tr("Reconciliation sheet");
    case "REQUEST":
      return paper ? tv("Payment request {{number}}", { number: paper }) : tr("Payment request");
    case "ADVANCE":
      return paper ? tv("Cash advance {{number}}", { number: paper }) : tr("Cash advance");
    case "COST":
      return paper ? tv("Cost {{number}}", { number: paper }) : tr("Cost tracking");
    default:
      return paper ? tv("Invoice {{number}}", { number: paper }) : tr("Draft invoice");
  }
}
const nameOf = (doc: api.SupportingDocument) =>
  doc.name || localName(doc.doc_type_name_en, doc.doc_type_name_fr) || (doc.doc_type ? tr(docTypeLabel(doc.doc_type)) : tr("Document"));

export function FileSupportingDocuments({ file }: { file: { dossier_id: string; ref: string } }) {
  // Fresh on every visit: receipts are added on five other screens.
  const { data, loading, error } = useResource(() => api.getSupportingDocuments(file.dossier_id), [file.dossier_id], { fresh: true });
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const [making, setMaking] = React.useState(false);
  const toast = useToast();

  if (loading) return <SkeletonTable rows={4} cols={3} />;
  if (error) return <ErrorState message={error} />;
  if (!data?.count) {
    return (
      <EmptyState
        title={tr("No supporting document on this file yet")}
        hint={tr("Every receipt added to its costs is listed here, under its cost line.")}
      />
    );
  }

  const downloadAll = async () => {
    setMaking(true);
    try {
      await api.downloadSupportingDocuments(file);
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setMaking(false);
    }
  };
  const closed = data.closed_to_reader;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h2 className="text-sm font-semibold text-foreground">
            {tr("Supporting Documents")}
            <span className="num ml-1.5 font-normal text-muted-foreground">{data.count}</span>
          </h2>
          <InfoHint label={tr("About supporting documents")}>
            {tr("Every document that proves a cost of this file: from its reconciliation sheet, its paid payment requests, its cash advances, its costs and its invoices. A document used in several places is listed once.")}
          </InfoHint>
        </div>
        {closed < data.count && (
          <Button size="sm" variant="outline" loading={making} onClick={() => void downloadAll()}>
            <DownloadIcon className="h-4 w-4" />
            {tr("Download All")}
          </Button>
        )}
      </div>

      {closed > 0 && (
        <Callout tone="info">
          {closed < data.count
            ? tn(
                closed,
                "{{n}} document is not open to you, so your download will not hold it.",
                "{{n}} documents are not open to you, so your download will not hold them.",
              )
            : tn(closed, "{{n}} document is not open to you.", "{{n}} documents are not open to you.")}
        </Callout>
      )}

      {data.groups.map((group) => {
        const line = group.label || tr("Not on a budget line");
        return (
          <section key={line} aria-label={line}>
            <h3 className="mb-2 text-sm text-foreground">
              {line}
              <span className="num ml-1.5 text-muted-foreground">{group.documents.length}</span>
            </h3>
            <ul className="space-y-1.5">
              {group.documents.map((doc) => {
                const title = nameOf(doc);
                const about = [
                  // On no line, the charge is the only thing that says what it paid for.
                  !group.label && localName(doc.charge_en, doc.charge_fr),
                  cameFrom(doc),
                  doc.added_by_name,
                  dateFmt(doc.added_at),
                ];
                return (
                  <li key={doc.doc_id}>
                    <DocRow
                      label={
                        <div className="min-w-0 flex-1 basis-48">
                          <span className="block break-words text-sm text-foreground">{title}</span>
                          <span className="micro">{about.filter(Boolean).join(" · ")}</span>
                        </div>
                      }
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={tv("Preview {{name}}", { name: title })}
                        onClick={() => setPreview({ doc_id: doc.doc_id, title, filename: doc.original_name })}
                      >
                        {tr("Preview")}
                      </Button>
                    </DocRow>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}
