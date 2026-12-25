/**
 * Test and Sync Now for a connected mailbox.
 *
 * A hook in a file of its own, apart from `mailboxes.tsx` which renders its
 * result, because a file that exports both a hook and components loses fast
 * refresh. Both setup tabs use it: My Mailbox on the caller's own address,
 * Company Mail on the shared ones.
 */
import * as React from "react";
import { reportActionError } from "@/lib/action-error";
import { screenLang, tn, tr } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import * as api from "@/lib/mail-api";

/**
 * Test and sync, with the outcome as a line the caller draws beside the
 * mailbox. `failure` carries a classified SMTP code when the test produced
 * one, so the caller can render `<SmtpErrorGuide>` under it.
 *
 * Sync Now joins a line every organisation shares (one mailbox at a time,
 * owner's decision of 17/12/2026). While it waits or runs, the mailbox's
 * controls stay disabled for the person who pressed, `syncLabel` names the
 * step for the button ("Waiting…", "Syncing…") and the note says it in a
 * sentence; then the note gives the count.
 */
export function useMailboxOps(onChanged: () => void) {
  const [busyId, setBusyId] = React.useState("");
  const [note, setNote] = React.useState<{ id: string; ok: boolean; text: string; pending?: boolean } | null>(null);
  const [failure, setFailure] = React.useState<{ code?: string; message?: string } | null>(null);
  const [step, setStep] = React.useState<{ id: string; state: api.SyncState["state"] } | null>(null);
  const following = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => following.current?.abort(), []);

  async function test(id: string) {
    setBusyId(id);
    setNote(null);
    setFailure(null);
    try {
      const r = await api.testConnection(id);
      setNote({ id, ok: r.ok, text: r.ok ? tr("Connection OK") : serverWords(r.error) || tr("The test failed.") });
      if (!r.ok) setFailure({ code: r.code, message: r.error });
      onChanged();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusyId("");
    }
  }

  async function sync(id: string) {
    setBusyId(id);
    setNote(null);
    setFailure(null);
    following.current?.abort();
    const ctrl = new AbortController();
    following.current = ctrl;
    try {
      const r = await api.syncAndWait(id, (s) => {
        setStep({ id, state: s.state });
        setNote({
          id,
          ok: true,
          pending: true,
          text: s.state === "waiting"
            ? tr("Waiting: other mailboxes are being synced first.")
            : tr("Your mail is being synced."),
        });
      }, { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setNote({
        id,
        ok: !r.error,
        text: r.error ? serverWords(r.error) : tn(r.inserted ?? 0, "Synced: {{n}} new", "Synced: {{n}} new", "messages"),
      });
      onChanged();
    } catch (e) {
      reportActionError(e);
      setNote(null);
    } finally {
      setStep(null);
      setBusyId("");
    }
  }

  /** The Sync Now button's words while this person's sync waits or runs. */
  function syncLabel(id: string): string | null {
    if (!step || step.id !== id) return null;
    return step.state === "waiting" ? tr("Waiting…") : tr("Syncing…");
  }

  return { busyId, note, failure, test, sync, syncLabel };
}

/** The team address a mailbox stands for, in the reader's language. */
export function catalogueName(m: api.Mailbox): string {
  return m.catalogue_label ? localLabel({ label_en: m.catalogue_label, label_fr: m.catalogue_label_fr }) : "";
}

/** What a catalogue slot is for, in the reader's language. */
export function localDescription(entry?: { description_en?: string | null; description_fr?: string | null } | null): string {
  return (screenLang() === "fr" && entry?.description_fr) || entry?.description_en || "";
}

/**
 * A catalogue slot's or a section's name in the reader's language. The
 * catalogue carries both (`label_en`, `label_fr`) and the screens printed the
 * English one in the French build too (audit S14).
 */
export function localLabel(entry: { label_en: string; label_fr?: string | null }): string {
  return (screenLang() === "fr" && entry.label_fr) || entry.label_en;
}
