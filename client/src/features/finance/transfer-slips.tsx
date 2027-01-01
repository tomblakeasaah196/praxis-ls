/** The bank's advice or the deposit slip of a transfer, on its own page (MOD-82). */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Panel } from "@/components/ui/panel";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { tr } from "@/lib/i18n";
import { uploadVaultFile } from "@/lib/masterdata-api";
import * as api from "@/lib/treasury-transfers-api";
import { useUpload } from "@/lib/use-upload";

const SLIP_ACCEPT = "application/pdf,image/*";

export function TransferSlips({ t, canAttach, onChanged }: { t: api.TreasuryTransfer; canAttach: boolean; onChanged: () => void }) {
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const upload = useUpload<api.TreasuryTransfer>({
    profile: "document",
    send: (file, ctx) =>
      uploadVaultFile(
        file,
        { doc_type: "TREASURY_TRANSFER_SLIP", entity_ref: `treasury_transfer:${t.treasury_transfer_id}`, original_name: file.name },
        ctx,
      ).then((doc) => api.attachSlip(t.treasury_transfer_id, doc.doc_id)),
    onAllComplete: onChanged,
  });
  const ids = t.slip_vault_ids || [];
  return (
    <Panel title={tr("Bank or Deposit Slips")} bodyClassName="space-y-2">
      {ids.length ? (
        <ul className="flex flex-wrap gap-2">
          {ids.map((id, i) => (
            <li key={id}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPreview({ doc_id: id, title: `${tr("Slip")} ${i + 1}` })}
              >
                {`${tr("Slip")} ${i + 1}`}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="micro">{tr("No slip attached yet.")}</p>
      )}
      {canAttach && t.status !== "CANCELLED" && (
        <>
          <FilePicker
            accept={SLIP_ACCEPT}
            onPick={(files) => void upload.pick(files)}
            label={tr("Attach the Slip")}
            hint={tr("The bank's transfer advice or the deposit slip, as a PDF or a photo.")}
          />
          <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
        </>
      )}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </Panel>
  );
}
