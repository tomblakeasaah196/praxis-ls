/**
 * The document a leave type asks for (tracker APR-03).
 *
 * Maternity leave needs a medical certificate; sick leave does not. Before
 * this, the form said "HR will ask you for it" while the server refused the
 * request without one, so a maternity request could not be sent at all.
 *
 * Deferred, like every upload that belongs to a record not yet saved: the scan
 * is previewed and compressed the moment it is picked and sent on Save, first,
 * and the request then carries the id the server returned. The file is filed
 * on the employee, so it is theirs whatever becomes of the request.
 */
import { tr, tv } from "@/lib/i18n";
import { Field } from "@/components/ui/modal";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import type { useLeaveEvidence } from "./use-leave-evidence";

const LEAVE_EVIDENCE_ACCEPT = "application/pdf,image/png,image/jpeg,image/webp";

export function LeaveEvidenceField({
  upload,
  typeName,
}: {
  upload: ReturnType<typeof useLeaveEvidence>["upload"];
  typeName: string;
}) {
  return (
    <Field
      label={tr("Supporting Document")}
      required
      about={tr(
        "The document this leave type asks for, such as a medical certificate. A PDF or a photograph, up to 15 MB. It is filed on the employee's record and only people with Leave access, and whoever approves the request, can open it.",
      )}
      className="sm:col-span-2"
    >
      <div className="space-y-2">
        <FilePicker
          accept={LEAVE_EVIDENCE_ACCEPT}
          label={tv("Attach the document: {{type}}", { type: typeName })}
          onPick={(files) => void upload.pick(files)}
        />
        <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
      </div>
    </Field>
  );
}
