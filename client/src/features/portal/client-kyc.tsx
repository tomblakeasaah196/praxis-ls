/**
 * A client's KYC through the portal, on Client 360 › Documents (tenant review
 * of 29 Sep 2026, PR 1, items 1.1 and 1.2; owner decisions D1 and D2).
 *
 *   ClientSentFiles         every file the client sent through the portal that
 *                           is waiting for review or was sent back — who sent
 *                           it and when — with the same Accept / Send back the
 *                           Portal tab has (same endpoints, same MOD-29 grant).
 *                           Accepted files are simply documents on the tab.
 *   AcceptDocumentDialog    what Accept asks before it files a client's upload
 *                           as a VERIFIED document: the expiry and/or the
 *                           issuing authority, ONLY when the type requires
 *                           them (`clientPortal.acceptFieldsFor`, the rule the
 *                           API refuses an accept by). The number is the
 *                           system's, assigned on save, as on "Add document".
 *
 * "Request from Client", beside them, is an email since 31/12/2026: the window
 * of Compliance Flags (vault/compliance-request-dialog.tsx).
 */
import { localName, tr, tv } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import { tenantDownload } from "@/lib/api-client";
import { errMsg, isFeatureDisabled, useList } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import type { StaffRequest } from "./client-portal-staff";
import { useCan } from "@/lib/route-access";
import { useReviewRequest } from "./use-review-request";

export { AcceptDocumentDialog, type AcceptDocument } from "./accept-document-dialog";

/* ── what the client sent, on the 360 ───────────────────────────────── */

const SENT_TONE: Record<string, Tone> = { SUBMITTED: "blue", REJECTED: "bad" };
const SENT_LABEL: Record<string, string> = { SUBMITTED: "To review", REJECTED: "Sent back" };

const sentName = (r: StaffRequest) => r.title || localName(r.doc_type_en, r.doc_type_fr) || documentTypeName(r.files_as?.name) || tr("Document");

/**
 * Every file the client sent that is waiting for review or was sent back.
 * Nothing renders when there is none — the documents below are the list.
 */
export function ClientSentFiles({ clientId, onChanged }: { clientId: string; onChanged?: () => void }) {
  // Accept and Send back are POST /portal/client-requests/:id/review: MOD-29 `edit`.
  const mayEdit = useCan("MOD-29")("edit");
  const { rows, error, errorCode, reload } = useList<StaffRequest>(`/portal/client-requests?client_id=${encodeURIComponent(clientId)}`);
  const toast = useToast();
  const review = useReviewRequest(() => {
    reload();
    onChanged?.();
  });
  const sent = (rows || []).filter((r) => r.answer_doc_id && (r.status === "SUBMITTED" || r.status === "REJECTED"));

  async function open(r: StaffRequest) {
    try {
      await tenantDownload(`/portal/client-requests/${r.client_request_id}/file`, r.answer_doc_name || `${sentName(r)}.pdf`);
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  // A company without the client portal has nothing a client could have sent: the Documents tab then
  // shows its own list only, not "This is switched off for your company." under it.
  if (isFeatureDisabled(errorCode)) return null;
  if (error) return <ErrorState message={error} />;
  if (!sent.length) return review.dialogs;
  return (
    <section className="space-y-2" aria-labelledby={`sent-${clientId}`}>
      <h5 id={`sent-${clientId}`} className="text-sm font-semibold text-foreground">
        {tr("Sent by the client through the portal")}
      </h5>
      <ul className="divide-y rounded-xl border bg-card">
        {sent.map((r) => (
          <li key={r.client_request_id} className="flex flex-wrap items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold text-foreground">{sentName(r)}</p>
                <Pill tone={SENT_TONE[r.status] || "mute"}>{tr(SENT_LABEL[r.status] || r.status)}</Pill>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {[
                  r.dossier_ref,
                  r.answered_at ? tv("Sent {{date}}", { date: dateFmt(r.answered_at) }) : null,
                  r.answered_by_name || r.answered_by_email
                    ? tv("by {{who}}", { who: r.answered_by_name || r.answered_by_email || "" })
                    : null,
                  r.files_as?.name && !r.dossier_id ? tv("Files as {{type}}", { type: documentTypeName(r.files_as.name) }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {r.status === "REJECTED" && r.review_note ? (
                <p className="mt-1 text-xs text-[rgb(var(--bad))]">{r.review_note}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void open(r)}>
                {tr("Open file")}
              </Button>
              {r.status === "SUBMITTED" && mayEdit ? (
                <>
                  <Button size="sm" variant="outline" loading={review.busy === r.client_request_id} onClick={() => void review.sendBack(r)}>
                    {tr("Send back")}
                  </Button>
                  <Button size="sm" loading={review.busy === r.client_request_id} onClick={() => void review.accept(r)}>
                    {tr("Accept")}
                  </Button>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {review.dialogs}
    </section>
  );
}
