/** The deferred upload behind <LeaveEvidenceField> (tracker APR-03). */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { useUpload } from "@/lib/use-upload";
import * as api from "@/lib/hr-api";

const LEAVE_EVIDENCE_MAX_BYTES = 15 * 1024 * 1024;

/**
 * `employeeId` null files on the caller's own record (My HR); a value files on
 * that employee, which needs the Leave `create` grant (HR recording leave).
 */
export function useLeaveEvidence(employeeId: string | null) {
  const who = React.useRef<string | null>(employeeId);
  who.current = employeeId;
  const upload = useUpload<api.LeaveEvidence>({
    profile: "document",
    autoStart: false,
    maxBytes: LEAVE_EVIDENCE_MAX_BYTES,
    send: (file, ctx) => api.uploadLeaveEvidence(file, who.current, ctx),
  });
  const picked = upload.items.length > 0;
  /** Send the picked document, if any. Resolves to its id, or null for none. */
  const send = React.useCallback(async (): Promise<string | null> => {
    if (!upload.items.length) return null;
    const out = await upload.start();
    if (!out.ok) throw new Error(tr("The document did not upload. Try it again."));
    const done = upload.items.find((i) => i.result)?.result || out.results[0];
    return done ? done.doc_id : null;
  }, [upload]);
  return { upload, picked, send };
}

