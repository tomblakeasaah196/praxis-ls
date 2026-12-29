/** Which signature boxes each paper prints (SIG-08): Settings, Numbering & Signatures. */
import type { paperBoxes } from "@praxis/shared";
import { tenant } from "@/lib/api-client";

export type PaperBoxesRow = {
  doc_type: string;
  /** null: the paper has no such box. */
  ours: boolean | null;
  theirs: boolean | null;
  /** Its boxes always print. */
  locked: boolean;
  /** Companies whose papers leave the boxes out since an earlier setting. */
  off_for: string[];
};

export const listSignatureBoxes = () => tenant<PaperBoxesRow[]>("/signature-boxes");

export const setSignatureBox = (docType: string, side: paperBoxes.Side, on: boolean) =>
  tenant<PaperBoxesRow>(`/signature-boxes/${encodeURIComponent(docType)}`, { method: "PUT", body: { [side]: on } });
