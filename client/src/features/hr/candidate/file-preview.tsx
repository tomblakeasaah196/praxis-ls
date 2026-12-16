/**
 * A candidate's file, shown in the page: the CV beside the profile, and any
 * extra document when it is opened.
 *
 * Three ways a file can be shown, decided by the server's `preview` answer
 * (candidate.preview.js) because only the server knows what the stored bytes
 * really are:
 *
 *   native    a PDF or an image. The bytes are fetched with the session's token
 *             (an `<img src>` cannot carry one) and drawn: a PDF through pdf.js
 *             onto a canvas, so a phone that would only offer a download still
 *             shows the CV, and an image as an image.
 *   html      a Word .docx, rendered by the server to sanitised HTML and shown
 *             in a SANDBOXED frame: no scripts, no same-origin, no requests.
 *             Its layout is approximate and the page says so.
 *   download  a legacy .doc, or a .docx too large to render: a download link.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { PdfPreview } from "@/components/ui/pdf-preview";
import { LoadingRow, ErrorState } from "@/components/ui/states";
import { DownloadIcon } from "@/components/ui/icons";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/candidate-api";

const FRAME_CSS = `
  body { font: 14px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2328;
         background: #fff; margin: 0; padding: 24px 28px; word-wrap: break-word; }
  h1, h2, h3, h4 { line-height: 1.25; margin: 1.1em 0 .4em; }
  p { margin: .45em 0; }
  table { border-collapse: collapse; width: 100%; margin: .6em 0; }
  td, th { border: 1px solid #d0d7de; padding: 4px 8px; vertical-align: top; }
  img { max-width: 100%; height: auto; }
  ul, ol { padding-left: 1.4em; }
`;

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function FilePreview({
  path,
  loadPreview,
  filename,
  title,
  openLabel,
  className,
}: {
  /** The tenant API path that streams the bytes. */
  path: string;
  /** How the server says the file should be shown. */
  loadPreview: () => Promise<api.Preview>;
  filename: string;
  /** What a screen reader announces for the preview. */
  title: string;
  /** The Open button's words when the PDF preview stalls ("Open the CV"). */
  openLabel?: string;
  className?: string;
}) {
  const [state, setState] = React.useState<
    | { phase: "loading" }
    | { phase: "error"; message: string }
    | { phase: "pdf"; file: File }
    | { phase: "image"; url: string }
    | { phase: "html"; html: string }
    | { phase: "download"; reason?: string }
  >({ phase: "loading" });
  const [downloading, setDownloading] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    let url: string | null = null;
    setState({ phase: "loading" });
    (async () => {
      try {
        const p = await loadPreview();
        if (!live) return;
        if (p.kind === "html") return setState({ phase: "html", html: p.html });
        if (p.kind === "download") return setState({ phase: "download", reason: p.reason });
        const blob = await api.fetchFile(path);
        if (!live) return;
        if (p.content_type === "application/pdf") {
          return setState({ phase: "pdf", file: new File([blob], filename, { type: "application/pdf" }) });
        }
        if (p.content_type.startsWith("image/")) {
          url = URL.createObjectURL(blob);
          return setState({ phase: "image", url });
        }
        setState({ phase: "download" });
      } catch (e) {
        if (live) setState({ phase: "error", message: errMsg(e) });
      }
    })();
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, loadPreview, filename]);

  async function download() {
    setDownloading(true);
    try {
      saveBlob(await api.fetchFile(path), filename);
    } catch (e) {
      setState({ phase: "error", message: errMsg(e) });
    } finally {
      setDownloading(false);
    }
  }

  const srcDoc = state.phase === "html"
    ? `<!doctype html><html><head><meta charset="utf-8"><style>${FRAME_CSS}</style></head><body>${state.html}</body></html>`
    : "";

  return (
    <div className={className}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm text-muted-foreground">{filename}</span>
        <Button size="sm" variant="outline" icon={<DownloadIcon width={16} height={16} />} loading={downloading} onClick={() => void download()}>
          {tr("Download")}
        </Button>
      </div>
      {state.phase === "loading" && <LoadingRow label={tr("Opening the file…")} />}
      {state.phase === "error" && <ErrorState message={state.message} />}
      {state.phase === "pdf" && (
        <div className="rounded-lg border bg-muted/30 p-2">
          <PdfPreview file={state.file} full openLabel={openLabel || tr("Open the File")} />
        </div>
      )}
      {state.phase === "image" && (
        <div className="flex justify-center rounded-lg border bg-muted/30 p-2">
          <img src={state.url} alt={title} className="max-h-[75vh] max-w-full rounded-md object-contain" />
        </div>
      )}
      {state.phase === "html" && (
        <>
          <iframe
            title={title}
            // Empty sandbox: no scripts, no same-origin access, no forms, no
            // top navigation. The HTML is already sanitised server-side; this
            // is the second wall, not the only one.
            sandbox=""
            srcDoc={srcDoc}
            className="h-[75vh] w-full rounded-lg border bg-white"
          />
          <p className="mt-1 micro normal-case">{tr("Word layout is approximate here. Download for the original.")}</p>
        </>
      )}
      {state.phase === "download" && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            {state.reason === "too_large"
              ? tr("This file is too large to show in the page.")
              : tr("This file type can't be shown in the page.")}
          </p>
          <Button size="sm" onClick={() => void download()} loading={downloading}>
            {tr("Download to Open")}
          </Button>
        </div>
      )}
    </div>
  );
}
