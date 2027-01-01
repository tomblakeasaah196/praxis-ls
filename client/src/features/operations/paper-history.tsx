/**
 * What happened to a paper of the file, in the reader's words, newest first:
 * who did what, when, and why. Behind the three dots, because it is read when
 * something is in doubt and not while doing the work (TRO-01).
 *
 * The server says which act it was (`what`); its words are here.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { dateTimeFmt } from "@/lib/format";
import { tr } from "@/lib/i18n";
import type { PaperEvent } from "@/lib/operations-api";
import { testSendsNoEmail } from "@/lib/test-mail";
import { useResource } from "@/lib/use-resource";

const WORDS: Record<PaperEvent["what"], string> = {
  CREATED: "Draft made",
  CHANGED: "Changed",
  ASKED_APPROVAL: "Sent for approval",
  WITHDRAWN: "Withdrawn from approval",
  APPROVED: "Approved",
  NOT_APPROVED: "Not approved",
  NUMBERED: "Given its number",
  SIGNED_BY_US: "Signed for the company",
  UNLOCKED: "Unlocked to be corrected",
  LET_THROUGH: "Let through before the steps of its file were done",
  NEW_VERSION: "Opened to be corrected, as a new version",
  SENT: "Sent to the client",
  NOT_SENT: "The email did not leave",
  CLIENT_REFUSED: "The client refused to sign",
  CLIENT_SIGNED: "Signed by the client",
  DELIVERED_NOT_SIGNED: "Delivered, not signed",
  DECLARED: "Declaration recorded",
  CANCELLED: "Cancelled",
};

/** In TEST a paper is sent without an email, and its history says so. */
const wordsOf = (what: PaperEvent["what"]) => (what === "SENT" && testSendsNoEmail() ? "Test mode: no email was sent" : WORDS[what]);

export function PaperHistoryDialog({
  title,
  load,
  onClose,
  children,
}: {
  title: string;
  load: () => Promise<PaperEvent[]>;
  onClose: () => void;
  /** What else belongs to its story: who was asked to sign, and each signature. */
  children?: React.ReactNode;
}) {
  const { data, error, loading } = useResource(load, [title]);
  return (
    <Dialog open onClose={onClose} size="lg" title={title}>
      <div className="space-y-5">
        {loading ? <SkeletonTable rows={4} cols={2} /> : null}
        {error ? <ErrorState message={error} /> : null}
        {data && !data.length ? <EmptyState title={tr("Nothing yet")} /> : null}
        {data?.length ? (
          <ol className="divide-y divide-line">
            {data.map((h, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium text-foreground">{tr(wordsOf(h.what))}</span>
                  {h.note ? <span className="block text-muted-foreground">{h.note}</span> : null}
                </span>
                <span className="micro">{[h.by, dateTimeFmt(h.at)].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {children}
      </div>
    </Dialog>
  );
}
