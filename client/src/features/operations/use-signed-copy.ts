/**
 * One scan, picked in the dialog that records it.
 *
 * The copy a client signed by hand is filed only when the step is taken: a name is
 * typed beside it, and a dialog somebody closes leaves nothing behind in the vault.
 * The document a milestone asks for is sent the moment it is chosen (`atOnce`,
 * MIL-1): it belongs to the file whether the milestone is completed now or not.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
// The vault upload lives in masterdata-api because the vault is master data,
// not an operations concern: the signed scan is stored like every other scan.
import { uploadVaultFile } from "@/lib/masterdata-api";
import { useUpload } from "@/lib/use-upload";
import { scanFileProblem } from "@/lib/vault-file";

export function useSignedCopy({
  docType,
  docTypeRefId,
  entityRef,
  dossierId,
  sendTo,
  atOnce = false,
  onSent,
}: {
  /** What it is filed as: the signed order, the proof of delivery. */
  docType: string;
  /** The same, when it is one of the company's own document types. */
  docTypeRefId?: string | null;
  entityRef: string;
  dossierId?: string | null;
  /** Where it goes, for a record that files its own proof. The vault, unless said. */
  sendTo?: (file: File, ctx: { onProgress?: (percent: number) => void; signal?: AbortSignal }) => Promise<{ doc_id: string }>;
  /** Sent as soon as it is chosen, not when the step is taken. */
  atOnce?: boolean;
  /** `atOnce`: it is in the vault, under this id. */
  onSent?: (docId: string) => void;
}) {
  const [problem, setProblem] = React.useState<string | null>(null);
  // `document`: resized and re-encoded, never tonally corrected.
  const scan = useUpload<{ doc_id: string }>({
    profile: "document",
    autoStart: atOnce,
    onAllComplete: ([sent]) => sent && onSent?.(sent.doc_id),
    send: (file, ctx) =>
      sendTo
        ? sendTo(file, ctx)
        : uploadVaultFile(
            file,
            {
              doc_type: docType,
              ...(docTypeRefId ? { doc_type_ref_id: docTypeRefId } : {}),
              entity_ref: entityRef,
              ...(dossierId ? { dossier_id: dossierId } : {}),
              original_name: file.name,
            },
            ctx,
          ),
  });
  const item = scan.items[0] ?? null;

  return {
    items: scan.items,
    remove: scan.remove,
    // `start` answers `onSent` when it gets through; a plain retry does not.
    retry: (id: string) => (atOnce ? void scan.start() : scan.retry(id)),
    problem,
    picked: Boolean(item),
    ready: atOnce ? item?.state === "success" : Boolean(item) && item?.state !== "error",
    /** The vault's id for it, once it is there. */
    sentId: item?.result?.doc_id ?? null,
    /** Whether it was taken: a file the vault would refuse leaves the first one there. */
    pick(files: FileList | null): boolean {
      const file = files?.[0] || null;
      // Refused against the vault's own limits before anything is sent: 25 MB
      // is a long wait for a rejection.
      const found = file ? scanFileProblem(file) : null;
      setProblem(found ? tr(found) : null);
      if (found || !file) return false;
      void scan.pick([file]);
      return true;
    },
    /** Files it, and answers its id. Null when it could not be sent: the file's
     *  own card already says why. */
    async send(): Promise<string | null> {
      // Filed already, and the step after it was refused: it is not sent twice.
      if (item?.state === "success" && item.result) return item.result.doc_id;
      const { ok, results } = await scan.start();
      return (ok && results[0]?.doc_id) || null;
    },
  };
}
