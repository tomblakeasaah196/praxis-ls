/** Where the copy a client signed by hand is picked, on the transit order, on
 *  the delivery note and on the quotation, which also takes their order. */
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Field } from "@/components/ui/modal";
import { tr } from "@/lib/i18n";
import { SCAN_ACCEPT } from "@/lib/vault-file";
import type { useSignedCopy } from "./use-signed-copy";

export function SignedCopyField({
  copy,
  required,
  error,
  about,
  label = tr("Signed Copy"),
}: {
  copy: ReturnType<typeof useSignedCopy>;
  required?: boolean;
  /** What is missing, said by the form around it. */
  error?: string;
  about: string;
  label?: string;
}) {
  return (
    <Field label={label} required={required} error={copy.problem || (copy.picked ? undefined : error)} about={about}>
      <FilePicker accept={SCAN_ACCEPT} hint={tr("PDF or an image · up to 25 MB")} onPick={(files) => void copy.pick(files)} />
      <UploadList className="mt-2" items={copy.items} onRemove={copy.remove} onRetry={copy.retry} />
    </Field>
  );
}
