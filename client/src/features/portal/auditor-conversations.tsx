/**
 * Every conversation one auditor has had with staff, read only (SET-19).
 *
 * The owner's answer: the CEO and the people who manage Portal Access read all
 * of them, so nothing said to an auditor is hidden from the company. It opens
 * from the auditor's line on Control > Portal Access, for a role with Portal
 * Access `edit` (the CEO passes every check). Nobody writes here: the person
 * the auditor asked answers in their own Smart Comms chat.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { download, tenant } from "@/lib/api-client";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { errMsg } from "@/lib/use-resource";
import { dateFmt, dateTimeFmt } from "@/lib/format";

type Conversation = {
  group_id: string;
  staff: { user_id: string; name: string | null };
  auditor_name: string;
  messages: number;
  last_at: string | null;
};
type Attachment = {
  attachment_id: string;
  kind: "FILE" | "IMAGE" | "VOICE";
  file_name: string | null;
  byte_size: number | null;
  duration_ms: number | null;
};
type Message = {
  message_id: string;
  body: string | null;
  created_at: string;
  from_auditor: boolean;
  sender_name: string | null;
  attachments: Attachment[];
};

const ATTACHMENT_LABEL: Record<Attachment["kind"], string> = {
  FILE: "Document",
  IMAGE: "Photo",
  VOICE: "Voice Note",
};

export function AuditorConversations({
  open,
  onClose,
  grantId,
  who,
}: {
  open: boolean;
  onClose: () => void;
  grantId: string;
  who: string;
}) {
  const [list, setList] = React.useState<Conversation[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<Conversation | null>(null);
  const [messages, setMessages] = React.useState<Message[] | null>(null);
  const [threadError, setThreadError] = React.useState<string | null>(null);

  const base = `/portals/access/${encodeURIComponent(grantId)}/conversations`;

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setList(null);
    setError(null);
    setPicked(null);
    tenant<Conversation[]>(base)
      .then((rows) => live && setList(rows))
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [open, base]);

  React.useEffect(() => {
    if (!picked) return;
    let live = true;
    setMessages(null);
    setThreadError(null);
    tenant<{ messages: Message[] }>(`${base}/${encodeURIComponent(picked.group_id)}/messages`)
      .then((r) => live && setMessages(r.messages))
      .catch((e) => live && setThreadError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [picked, base]);

  const fileOf = (a: Attachment) =>
    download(
      `/tenant${base}/${encodeURIComponent(picked!.group_id)}/files/${encodeURIComponent(a.attachment_id)}`,
      a.file_name || "file",
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={picked ? tv("{{auditor}} and {{person}}", { auditor: picked.auditor_name, person: picked.staff.name || tr("Former Staff") }) : tv("Conversations of {{who}}", { who })}
      description={tr("What this auditor asked your staff in Smart Comms, and what they were sent. Read only: the person asked answers in their own chat.")}
      footer={
        <div className="flex w-full justify-between gap-2">
          {picked ? (
            <Button variant="outline" onClick={() => setPicked(null)}>
              {tr("All Conversations")}
            </Button>
          ) : (
            <span />
          )}
          <Button variant="outline" onClick={onClose}>
            {tr("Close")}
          </Button>
        </div>
      }
    >
      {!picked ? (
        error ? (
          <ErrorState message={error} />
        ) : !list ? (
          <SkeletonTable rows={3} />
        ) : !list.length ? (
          <EmptyState title={tr("This auditor has not asked anyone yet")} />
        ) : (
          <ul className="grid gap-2">
            {list.map((c) => (
              <li key={c.group_id}>
                <button
                  type="button"
                  onClick={() => setPicked(c)}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{c.staff.name || tr("Former Staff")}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.messages === 1 ? tr("1 message") : tv("{{n}} messages", { n: c.messages })}
                    </span>
                  </span>
                  {c.last_at && <span className="shrink-0 text-xs text-muted-foreground">{dateFmt(c.last_at)}</span>}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : threadError ? (
        <ErrorState message={threadError} />
      ) : !messages ? (
        <SkeletonTable rows={4} />
      ) : !messages.length ? (
        <EmptyState title={tr("Nothing has been written yet")} />
      ) : (
        <ol className="grid gap-3">
          {messages.map((m) => (
            <li key={m.message_id} className={m.from_auditor ? "rounded-lg bg-muted px-3 py-2" : "rounded-lg border border-border px-3 py-2"}>
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {m.from_auditor ? picked.auditor_name : m.sender_name || tr("Former Staff")}
                </span>
                <span>{dateTimeFmt(m.created_at)}</span>
              </div>
              {m.body && <p className="mt-1 whitespace-pre-wrap text-sm">{m.body}</p>}
              {m.attachments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.attachments.map((a) => (
                    <Button key={a.attachment_id} size="sm" variant="outline" onClick={() => void fileOf(a)}>
                      <Pill tone="blue">{tr(ATTACHMENT_LABEL[a.kind])}</Pill>
                      <span className="max-w-[14rem] truncate">{a.file_name || tr(ATTACHMENT_LABEL[a.kind])}</span>
                    </Button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
