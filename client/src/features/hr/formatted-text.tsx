/**
 * A formatted-text box over a text stored as markdown: adverts and procedures.
 *
 * The same editor the contract text uses, which is the one from email with only
 * the buttons these texts can keep. What is typed is what the careers page and
 * the PDF print; the `##` signs stay in the database, where they belong.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { spacedMd } from "@/lib/plain-md";
import { ContractTextEditor } from "./contract-text-editor";
import { useContractEditor } from "./use-contract-editor";

export function FormattedText({
  initialMd,
  onChange,
  ariaLabel,
  placeholder,
  readOnly,
  className,
}: {
  /** Read once, when it mounts: key the component to open another text. */
  initialMd: string | null | undefined;
  onChange: (md: string) => void;
  ariaLabel: string;
  placeholder?: string;
  readOnly?: boolean;
  className?: string;
}) {
  const editor = useContractEditor({
    initialMd: React.useMemo(() => spacedMd(initialMd), [initialMd]),
    editable: !readOnly,
    onChange,
    ariaLabel,
    placeholder,
  });
  return (
    <ContractTextEditor
      editor={editor}
      readOnly={readOnly}
      headingLabel={tr("Heading")}
      className={className}
    />
  );
}
