import * as React from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import { reportActionError } from "@/lib/action-error";
import { tr } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import * as api from "@/lib/mail-api";

/** A draft handed to the composer, with the pictures in its text and the files that could not come along. */
export type OpenDraft = (draft: api.Draft, from?: api.ContinuedDraft) => void;

const refusal = (err: unknown) => err as { status?: number; code?: string; message?: string };

/**
 * Open a draft of the mailbox in the composer.
 *
 * A colleague who has it open, or has sent it, is said first, by name: two
 * people finishing one draft is how a client receives the same email twice.
 */
export function useContinueDraft(onOpen: OpenDraft, onGone: () => void) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [confirm, dialog] = useConfirm();

  async function go(id: string) {
    setBusy(id);
    setNote(null);
    try {
      const open = (anyway?: boolean) => api.continueServerDraft(id, anyway ? { anyway } : {});
      let got: api.ContinuedDraft;
      try {
        got = await open();
      } catch (err) {
        const { code, message } = refusal(err);
        if (code !== "SERVER_DRAFT_TAKEN" && code !== "SERVER_DRAFT_SENT") throw err;
        const ok = await confirm({
          title: tr("Open this draft anyway?"),
          body: `${serverWords(message)} ${tr("If you both send it, the email goes out twice.")}`,
          confirmLabel: tr("Open Anyway"),
          cancelLabel: tr("Leave It"),
        });
        if (!ok) return;
        got = await open(true);
      }
      onOpen(got.draft, got);
    } catch (err) {
      const { status, message } = refusal(err);
      // Sent, changed or deleted in Outlook since the list was drawn.
      if (status === 404 || status === 409) {
        setNote(serverWords(message) || tr("This draft is no longer here."));
        onGone();
      } else {
        reportActionError(err);
      }
    } finally {
      setBusy(null);
    }
  }

  return { go, busy, note, dialog };
}
