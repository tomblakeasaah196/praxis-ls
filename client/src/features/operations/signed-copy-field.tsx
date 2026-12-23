/** Where the copy a client signed by hand is picked, on the transit order and
 *  on the delivery note. */
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { Field } from "@/components/ui/modal";
import { tr } from "@/lib/i18n";
import { SCAN_ACCEPT } from "@/lib/vault-file";
import type { useSignedCopy } from "./use-signed-copy";

export function SignedCopyField({
  copy,
  required,
  about,
}: {
  copy: ReturnType<typeof useSignedCopy>;
  required?: boolean;
  about: string;
}) {
  return (
    <Field label={tr("Signed Copy")} required={required} error={copy.problem || undefined} about={about}>
      <FilePicker accept={SCAN_ACCEPT} hint={tr("PDF or an image · up to 25 MB")} onPick={copy.pick} />
      <UploadList className="mt-2" items={copy.items} onRemove={copy.remove} onRetry={copy.retry} />
    </Field>
  );
}
