/**
 * Message History: what a message said before it was edited or deleted
 * (owner decision, 24/12/2026: originals are kept, prints show only the mark).
 *
 * Offered on edited and deleted messages to people who hold Approve on Chat,
 * inside a conversation they are in. Every opening is written to the audit log.
 */
import { tr } from "@/lib/i18n";
import { dateTimeFmt } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { messageHistory } from "@/lib/certificate-api";
import { Dialog } from "@/components/ui/dialog";
import { Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";

/** What each line of the history is, in the reader's language. */
function stepLabel(kind: string): string {
  if (kind === "BASELINE") return tr("As it stood when the history began");
  if (kind === "SENT") return tr("Sent");
  if (kind === "EDITED") return tr("Edited");
  if (kind === "DELETED") return tr("Deleted");
  return tr("Changed");
}

export function MessageHistoryDialog({ messageId, onClose }: { messageId: string; onClose: () => void }) {
  const history = useResource(() => messageHistory(messageId), [messageId], { fresh: true });
  const entries = history.data?.entries;
  return (
    <Dialog open onClose={onClose} title={tr("Message History")} size="md">
      {history.error ? (
        <ErrorState message={history.error} />
      ) : !entries ? (
        <LoadingRow />
      ) : (
        <ol className="divide-y divide-border rounded-lg border border-border">
          {entries.map((e, i) => (
            <li key={i} className="space-y-1 px-3 py-2.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium">{stepLabel(e.kind)}</span>
                <span className="num shrink-0 text-xs text-muted-foreground">{dateTimeFmt(e.at)}</span>
              </div>
              {e.kind === "DELETED" ? null : (
                <p className="whitespace-pre-wrap break-words text-muted-foreground">
                  {e.body || tr("Message without text")}
                </p>
              )}
              {e.intact ? null : <Pill tone="bad">{tr("Record altered")}</Pill>}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
