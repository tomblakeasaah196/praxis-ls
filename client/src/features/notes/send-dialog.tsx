/**
 * Send a note, or only what was starred in it, to a colleague in chat or to
 * anyone by email. The words are shown first and can be changed: they are
 * private until this moment, so what leaves is what was read and nothing else.
 * The note itself stays as it is.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import * as comms from "@/lib/smartcomm-api";
import type { Channel } from "@/lib/smartcomm-api";
import { useDebounced } from "@/lib/use-debounced";
import { pageUrl, useMorePages } from "@/lib/use-more-pages";
import { errMsg, useList } from "@/lib/use-resource";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ArrowLeftIcon, MailIcon, SendIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { LoadMore } from "@/components/ui/load-more";
import { Field } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { LoadingRow, ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { channelTitle } from "@/features/comms/channel-title";
import { NewMessageDialog } from "@/features/comms/inbox/composer/new-message";
import type { NoteSession } from "./note-sessions";
import { hasStarred, plainText } from "./note-text";
import { useWaysToSend } from "./ways-to-send";

const wordsOf = (s: NoteSession, onlyStarred: boolean) => [s.title.trim(), plainText(s.doc, { onlyStarred })].filter(Boolean).join("\n\n");

/** Who it goes to: one conversation at a time, sent at the press. */
function Conversations({ text, onSent }: { text: string; onSent: () => void }) {
  const toast = useToast();
  const can = useCan("MOD-64T");
  const [term, setTerm] = React.useState("");
  const [sending, setSending] = React.useState<string | null>(null);
  const q = useDebounced(term.trim(), 250);
  const url = pageUrl("/smartcomm/channels", { q });
  const list = useList<Channel>(url);
  const pages = useMorePages(url, list.rows, { keyOf: (c) => c.group_id });

  const send = async (c: Channel) => {
    setSending(c.group_id);
    try {
      await comms.postMessage(c.group_id, text);
      toast.success(tv("Sent to {{name}}.", { name: channelTitle(c) }));
      onSent();
    } catch (e) {
      toast.error(errMsg(e));
      setSending(null);
    }
  };

  return (
    <div className="space-y-3">
      <Input type="search" value={term} onChange={(e) => setTerm(e.target.value)} aria-label={tr("Search conversations")} placeholder={tr("Search conversations…")} autoComplete="off" />
      <div className="max-h-[300px] min-h-[120px] overflow-y-auto rounded-lg border border-border">
        {list.error ? (
          <ErrorState message={list.error} />
        ) : !list.rows ? (
          <LoadingRow />
        ) : !pages.rows.length ? (
          <p role="status" className="p-4 text-center text-sm text-muted-foreground">{q ? tr("No conversations match.") : tr("You have no conversation yet. Start one in Chat.")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {pages.rows.map((c) => (
              <li key={c.group_id} className="flex items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{channelTitle(c)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{c.kind === "DIRECT" ? tr("Direct") : tr("Group")}</span>
                {can("create") && (
                  <Button size="sm" variant="outline" loading={sending === c.group_id} disabled={sending !== null} onClick={() => void send(c)} aria-label={tv("Send to {{name}}", { name: channelTitle(c) })}>
                    {tr("Send")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <LoadMore pages={pages} />
      </div>
    </div>
  );
}

export default function SendDialog({ session, onClose }: { session: NoteSession; onClose: () => void }) {
  const { chat, mail } = useWaysToSend();
  const starred = hasStarred(session.doc);
  const [part, setPart] = React.useState<"whole" | "starred">("whole");
  const [text, setText] = React.useState(() => wordsOf(session, false));
  const [step, setStep] = React.useState<"words" | "chat" | "mail">("words");

  if (step === "mail") {
    return <NewMessageDialog open onClose={onClose} subject={session.title.trim() || null} bodyText={text} />;
  }
  const choose = (p: "whole" | "starred") => {
    setPart(p);
    setText(wordsOf(session, p === "starred"));
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Send Note")}
      footer={
        step === "chat" ? (
          <Button variant="ghost" icon={<ArrowLeftIcon width={16} height={16} />} onClick={() => setStep("words")} className="mr-auto">
            {tr("Back")}
          </Button>
        ) : (
          <>
            {mail && (
              <Button variant="outline" icon={<MailIcon width={16} height={16} />} disabled={!text.trim()} onClick={() => setStep("mail")}>
                {tr("Write an Email")}
              </Button>
            )}
            {chat && (
              <Button icon={<SendIcon width={16} height={16} />} disabled={!text.trim()} onClick={() => setStep("chat")}>
                {tr("Send in Chat")}
              </Button>
            )}
          </>
        )
      }
    >
      {step === "chat" ? (
        <Conversations text={text.trim()} onSent={onClose} />
      ) : (
        <div className="space-y-3">
          {starred && (
            <Segmented
              label={tr("What to Send")}
              value={part}
              onChange={choose}
              options={[
                { value: "whole", label: tr("Whole Note") },
                { value: "starred", label: tr("Only Starred Lines") },
              ]}
            />
          )}
          <Field label={tr("What They Will Read")} about={tr("Change it here as you like. Your note stays as it is.")}>
            <Textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}
