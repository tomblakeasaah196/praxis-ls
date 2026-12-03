/**
 * The paper route for a contract: the signed scan, uploaded through the
 * upload engine and tied to the contract (14830 moved it out of the list page
 * so the editor can offer it without loading the list).
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { FilePicker } from "@/components/ui/image-upload";
import { useUpload } from "@/lib/use-upload";
import { fileToDataUrl } from "@/lib/image-compress";
import { reportActionError } from "@/lib/action-error";
import * as api from "@/lib/hr-api";

/** Upload an already-signed contract PDF and tie it to the contract row. */
export function UploadSigned({
  contract,
  onDone,
}: {
  contract: api.Contract;
  onDone: () => void;
}) {
  /**
   * Through the upload engine. A signed contract is a PDF, so the pipeline
   * passes the bytes through untouched — but the engine still supplies the
   * percentage and the retry this control never had.
   */
  const upload = useUpload({
    profile: "document",
    send: async (file, ctx) =>
      api.uploadContractSigned(
        contract.hr_contract_id,
        await fileToDataUrl(file),
        ctx.onProgress,
      ),
    onAllComplete: () => onDone(),
  });

  const item = upload.items[0] ?? null;
  const busy = item?.state === "uploading" || item?.state === "compressing";

  React.useEffect(() => {
    // reportActionError is this codebase's route for a failed action: a toast,
    // plus the taxonomy the error centre reads. (It replaced a window.alert
    // here, which blocked the event loop to report a failed upload.)
    if (item?.state === "error" && item.errorCause) {
      reportActionError(item.errorCause);
    }
  }, [item?.state, item?.errorCause]);

  return (
    <span className="inline-flex items-center gap-2">
      <FilePicker
        variant="inline"
        accept="application/pdf"
        disabled={busy}
        trigger={
          <span className="inline-flex h-8 items-center px-2 text-sm no-underline">
            {busy
              ? tr("Uploading…")
              : contract.pdf_vault_id
                ? tr("Replace Signed Copy")
                : tr("Upload Signed Copy")}
          </span>
        }
        onPick={(files) => void upload.pick(files)}
      />
      {item && (item.state === "uploading" || item.state === "compressing") && (
        <span className="num text-xs text-muted-foreground">
          {item.percent}%
        </span>
      )}
      {item?.state === "success" && (
        <span className="text-xs text-ok" role="status">
          ✓
        </span>
      )}
    </span>
  );
}
