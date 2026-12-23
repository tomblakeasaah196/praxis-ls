/**
 * The contract as it will print, beside the editor, updating as you type.
 *
 * It is the PDF itself (`DocumentPreview`): the same template, letterhead,
 * seals and verify block, with only the editor's unsaved state laid over the
 * saved contract and the blanks shown as the field they wait for. What is
 * checked here is what is sent, page breaks included.
 *
 * Every merged value and every blank is printed as a link in the preview
 * (`previewLinks` in packages/shared). Clicking one asks the editor to open
 * that field, which is the quickest route from "this is wrong" to the input
 * that fixes it; the one being edited is outlined and brought into view.
 */
import { previewLinks } from "@shared";
import { DocumentPreview } from "@/components/document-preview";
import { tr } from "@/lib/i18n";

export function ContractPreview({
  load,
  stamp,
  settleMs,
  focusField = null,
  onFieldClick,
  className,
}: {
  load: ((signal: AbortSignal) => Promise<Blob>) | null;
  /** Changes with every edit; the pages follow once the typing settles. */
  stamp: string | number;
  settleMs?: number;
  focusField?: string | null;
  onFieldClick?: (key: string) => void;
  className?: string;
}) {
  return (
    <DocumentPreview
      title={tr("Contract Preview")}
      load={load}
      stamp={stamp}
      settleMs={settleMs}
      className={className}
      links={onFieldClick && { prefix: previewLinks.FIELD_LINK, label: tr("Edit This Value"), onOpen: onFieldClick, active: focusField }}
    />
  );
}
