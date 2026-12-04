/** In-app preview for a document already stored in the tenant vault. */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { fetchVaultDoc, downloadVaultDoc } from "@/lib/vault-file";
import { errMsg } from "@/lib/use-resource";
import { tr } from "@/lib/i18n";

export type VaultPreviewDocument = {
  doc_id: string;
  title: string;
  filename?: string | null;
};

const browserPreviewable = (type: string) =>
  type === "application/pdf" || type.startsWith("image/") || type.startsWith("text/");

/**
 * The stored file itself, shown where the browser can: a PDF, an image or
 * plain text. Anything else (Word, Excel) says so and is downloaded instead.
 * Used by the preview dialog and by the Documents library's side panel.
 */
export function VaultPreviewBody({
  docId,
  title,
  className = "h-[70vh]",
}: {
  docId: string;
  title: string;
  /** Height of the shown file. */
  className?: string;
}) {
  const [url, setUrl] = React.useState<string | null>(null);
  const [type, setType] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setType("");
    setError(null);
    fetchVaultDoc(docId)
      .then((blob) => {
        if (disposed) return;
        objectUrl = URL.createObjectURL(blob);
        setType(blob.type.toLowerCase());
        setUrl(objectUrl);
      })
      .catch((e) => {
        if (!disposed) setError(errMsg(e));
      });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [docId]);

  const canPreview = url && browserPreviewable(type);
  return (
    <>
      {!url && !error && <LoadingRow label={tr("Loading document…")} />}
      {error && <ErrorState message={error} />}
      {canPreview && type.startsWith("image/") && (
        <div className={`flex justify-center overflow-auto rounded-lg border border-border bg-muted/30 p-3 ${className}`}>
          <img src={url} alt={title} className="max-h-full max-w-full object-contain" />
        </div>
      )}
      {canPreview && !type.startsWith("image/") && (
        <iframe src={url} title={title} className={`w-full rounded-lg border border-border bg-white ${className}`} />
      )}
      {url && !canPreview && (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-8 text-center">
          <p className="text-sm font-medium text-foreground">
            {tr("This file type cannot be displayed by the browser.")}
          </p>
          <p className="micro mt-1 text-muted-foreground">
            {tr("Download it to open it in Word, Excel, or another installed application.")}
          </p>
        </div>
      )}
    </>
  );
}

export function VaultPreviewDialog({
  document,
  onClose,
}: {
  document: VaultPreviewDocument | null;
  onClose: () => void;
}) {
  if (!document) return null;
  const filename = document.filename || document.title || "document";

  return (
    <Dialog
      open
      onClose={onClose}
      title={document.title}
      description={tr("Preview the stored document without leaving this file.")}
      size="wide"
    >
      <div className="space-y-3">
        <VaultPreviewBody docId={document.doc_id} title={document.title} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>{tr("Close")}</Button>
          <Button type="button" onClick={() => downloadVaultDoc(document.doc_id, filename)}>
            {tr("Download")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
