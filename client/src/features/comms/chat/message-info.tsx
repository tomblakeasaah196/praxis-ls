/**
 * Message Info: who has a message you sent, and who has read it (owner
 * decision, 8 Dec 2026: "All + Message Info").
 *
 * WhatsApp's shape. The ticks on a group message say the least everybody has
 * done; this says what each person has done, with the moment it happened, so
 * "did Joel see the cut-off change?" has an answer that is not a guess.
 *
 * Three groups, each only when it has someone in it: Read By, Delivered To
 * (has it, has not opened it) and Waiting (their device has not been online
 * since). The time is day-first (`dateTimeFmt`). A receipt from before times
 * were kept has a state and no time, and says only the state.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/states";
import { tr } from "@/lib/i18n";
import { messageWords } from "./message-words";
import { dateTimeFmt } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import * as api from "@/lib/smartcomm-api";
import type { CommMessage, MessageReceipt } from "@/lib/smartcomm-api";

function Group({
  title,
  people,
  when,
}: {
  title: string;
  people: MessageReceipt[];
  when: (r: MessageReceipt) => string | null | undefined;
}) {
  if (!people.length) return null;
  return (
    <section className="space-y-1.5">
      <h3 className="text-[12px] font-semibold text-foreground">{title}</h3>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {people.map((r) => {
          const at = when(r);
          return (
            <li key={r.user_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 truncate">{r.full_name || tr("Someone")}</span>
              {at ? <span className="shrink-0 text-[12px] text-muted-foreground">{dateTimeFmt(at)}</span> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function MessageInfoDialog({
  message,
  onClose,
}: {
  message: CommMessage | null;
  onClose: () => void;
}) {
  const [rows, setRows] = React.useState<MessageReceipt[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const id = message?.message_id || null;

  React.useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    setRows(null);
    setError(null);
    api
      .getMessageInfo(id)
      .then((r) => {
        if (alive) setRows(r.members);
      })
      .catch((e) => {
        if (alive) setError(errMsg(e) || tr("Couldn't load who has this message."));
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const read = (rows || []).filter((r) => r.read);
  const delivered = (rows || []).filter((r) => !r.read && r.delivered);
  const waiting = (rows || []).filter((r) => !r.delivered);

  return (
    <Dialog open={!!message} onClose={onClose} title={tr("Message Info")}>
      <div className="space-y-4" data-message-info>
        {message?.body && (
          <p className="line-clamp-3 rounded-lg bg-accent/40 px-3 py-2 text-sm">{messageWords(message.body)}</p>
        )}
        {error ? (
          <ErrorState message={error} />
        ) : rows === null ? (
          <div className="micro" role="status">{tr("Loading…")}</div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr("Nobody else was in this conversation when you sent it.")}</p>
        ) : (
          <>
            <Group title={tr("Read By")} people={read} when={(r) => r.read_at} />
            <Group title={tr("Delivered To")} people={delivered} when={(r) => r.delivered_at} />
            <Group title={tr("Waiting")} people={waiting} when={() => null} />
          </>
        )}
      </div>
    </Dialog>
  );
}
