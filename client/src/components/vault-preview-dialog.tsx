/** In-app preview for a document already stored in the tenant vault. */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { fetchVaultPreview, downloadVaultDoc } from "@/lib/vault-file";
import { errMsg } from "@/lib/use-resource";
import { tr } from "@/lib/i18n";

export type VaultPreviewDocument = {
  doc_id: string;
  title: string;
  filename?: string | null;
  /** Read the file from here instead of the vault (see `vaultBase` in vault-file). */
  base?: string;
};

const browserPreviewable = (type: string) =>
  type === "application/pdf" || type.startsWith("image/") || type.startsWith("text/");

/**
 * The light preview's page. It renders in a sandboxed frame, a separate
 * document that cannot read the app's tokens, so it is a plain white sheet
 * like the PDF beside it rather than themed chrome.
 */
const FRAME_CSS = `
  body { font: 14px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2328;
         background: #fff; margin: 0; padding: 24px 28px; word-wrap: break-word; }
  h1, h2, h3, h4 { line-height: 1.25; margin: 1.1em 0 .4em; }
  p { margin: .45em 0; }
  table { border-collapse: collapse; margin: .6em 0; font-size: 13px; }
  td, th { border: 1px solid #d0d7de; padding: 3px 8px; vertical-align: top; white-space: pre-wrap; }
  img { max-width: 100%; height: auto; }
  ul, ol { padding-left: 1.4em; }
`;

type Shown =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "file"; url: string; type: string }
  | { phase: "html"; html: string; truncated: boolean }
  | { phase: "download"; reason: string };

/** Why there is nothing to show, in one sentence that names the way out. */
function downloadMessage(reason: string): string {
  if (reason === "too_large") return tr("This file is too large to preview. Use Download to open it.");
  if (reason === "busy") return tr("The preview is busy. Try again in a minute, or use Download.");
  return tr("This file type can't be shown here. Use Download to open it.");
}

/**
 * The stored file, shown in the page (DOC-05). The server decides how
 * (document_vault.preview.js): a PDF, an image or text as itself; a Word,
 * Excel, CSV or PowerPoint file converted to PDF on our own server; where the
 * server cannot convert, a light HTML rendering of a Word file or a sheet in a
 * sandboxed frame; and otherwise a sentence pointing at Download. Used by the
 * preview dialog and by the Documents library's side panel, both of which
 * carry the Download button.
 */
export function VaultPreviewBody({
  docId,
  title,
  base,
  className = "h-[70vh]",
}: {
  docId: string;
  title: string;
  /** Read the file from here instead of the vault. */
  base?: string;
  /** Height of the shown file. */
  className?: string;
}) {
  const [shown, setShown] = React.useState<Shown>({ phase: "loading" });

  React.useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    setShown({ phase: "loading" });
    fetchVaultPreview(docId, base)
      .then((p) => {
        if (disposed) return;
        if (p.kind === "html") return setShown({ phase: "html", html: p.html, truncated: p.truncated });
        if (p.kind === "download") return setShown({ phase: "download", reason: p.reason });
        const type = p.blob.type.toLowerCase();
        if (!browserPreviewable(type)) return setShown({ phase: "download", reason: "type" });
        objectUrl = URL.createObjectURL(p.blob);
        setShown({ phase: "file", url: objectUrl, type });
      })
      .catch((e) => {
        if (!disposed) setShown({ phase: "error", message: errMsg(e) });
      });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [docId, base]);

  return (
    <>
      {shown.phase === "loading" && <LoadingRow label={tr("Preparing the preview…")} />}
      {shown.phase === "error" && <ErrorState message={shown.message} />}
      {shown.phase === "file" && shown.type.startsWith("image/") && (
        <div className={`flex justify-center overflow-auto rounded-lg border border-border bg-muted/30 p-3 ${className}`}>
          <img src={shown.url} alt={title} className="max-h-full max-w-full object-contain" />
        </div>
      )}
      {shown.phase === "file" && !shown.type.startsWith("image/") && (
        <iframe src={shown.url} title={title} className={`w-full rounded-lg border border-border bg-white ${className}`} />
      )}
      {shown.phase === "html" && (
        <div className="space-y-1">
          <iframe
            title={title}
            // Empty sandbox: no scripts, no same-origin access, no forms, no
            // top navigation. The HTML is already sanitised on the server; this
            // is the second wall, not the only one.
            sandbox=""
            srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>${FRAME_CSS}</style></head><body>${shown.html}</body></html>`}
            className={`w-full rounded-lg border border-border bg-white ${className}`}
          />
          <p className="micro normal-case text-muted-foreground">
            {shown.truncated
              ? tr("Only the start of this sheet is shown, and the layout is approximate. Download for the original.")
              : tr("Layout is approximate here. Download for the original.")}
          </p>
        </div>
      )}
      {shown.phase === "download" && (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-8 text-center">
          <p className="text-sm font-medium text-foreground">{downloadMessage(shown.reason)}</p>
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
        <VaultPreviewBody docId={document.doc_id} title={document.title} base={document.base} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>{tr("Close")}</Button>
          <Button type="button" onClick={() => void downloadVaultDoc(document.doc_id, filename, document.base)}>
            {tr("Download")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
