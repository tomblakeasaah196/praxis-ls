/** What the left column of Mail knows about each mailbox (MLB-03). */
import * as React from "react";
import { reportActionError } from "@/lib/action-error";
import * as api from "@/lib/mail-api";
import { saveMailFolds } from "@/lib/preferences";
import { useResource } from "@/lib/use-resource";

/** Outbox rows that have not gone yet: held, queued, going, or refused. */
const PENDING_OUT = new Set<string>(["HELD", "QUEUED", "SENDING", "FAILED"]);

/**
 * The folders of ONE mailbox and what waits in its Outbox. Asked for when the
 * mailbox is opened, and again whenever `turn` moves on (new mail, a read, a
 * move, a send); what is on screen stays there meanwhile.
 */
export function useMailboxRail(connectionId: string | undefined, turn: number) {
  const folders = useResource(
    () => (connectionId ? api.listFolders(connectionId) : Promise.resolve(null)),
    [connectionId],
  );
  const outbox = useResource(
    () => (connectionId ? api.listOutbox(connectionId) : Promise.resolve([])),
    [connectionId],
  );
  const again = React.useRef(() => {});
  again.current = () => {
    folders.reload();
    outbox.reload();
  };
  const answered = React.useRef(turn);
  React.useEffect(() => {
    if (answered.current === turn) return;
    answered.current = turn;
    again.current();
  }, [turn]);
  return {
    folders: folders.data?.folders || [],
    known: Boolean(folders.data),
    error: folders.error,
    streams: folders.data?.streams || { HUMAN: 0, SYSTEM: 0 },
    drafts: folders.data?.drafts ?? 0,
    outboxWaiting: (outbox.data || []).filter((o) => PENDING_OUT.has(o.status)).length,
  };
}

/**
 * Which mailboxes are folded. A person's own mailbox is open and the others are
 * folded, until they fold or open one: that is remembered for them, on every
 * computer they use. While what they chose is still being read everything is
 * folded, so nothing opens and shuts again in front of them.
 */
export function useFolds(saved: Record<string, boolean> | null | undefined, ready: boolean, own: string | undefined) {
  const [now, setNow] = React.useState<Record<string, boolean>>({});
  const isFolded = (id: string) => now[id] ?? (ready ? (saved?.[id] ?? id !== own) : true);
  const fold = (id: string, folded: boolean) => {
    setNow((cur) => ({ ...cur, [id]: folded }));
    saveMailFolds({ [id]: folded }).catch(reportActionError);
  };
  /** Open one because something in it was opened for them. They did not choose it, so it is not remembered. */
  const show = (id: string) => setNow((cur) => ({ ...cur, [id]: false }));
  return { isFolded, fold, show };
}
