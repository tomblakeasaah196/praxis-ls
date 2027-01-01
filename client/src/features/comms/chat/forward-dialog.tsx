/**
 * Forwarding a message to another channel.
 *
 * ── IT RE-POSTS, IT DOES NOT RE-UPLOAD ────────────────────────────────────
 *
 * The new message points at the SAME `comms_media` row and the same vault
 * document. Copying the bytes would double the storage for every forward and,
 * worse, give the copy a different `content_hash` — so a vault document
 * forwarded into a second channel would no longer verify against the signature
 * taken over the original. `document_verification` compares those two, and the
 * one thing this must not do is create a second artefact that looks like the
 * first and hashes differently.
 *
 * ── AN ERP REFERENCE FORWARDS AS A REFERENCE ──────────────────────────────
 *
 * Which is the whole reason it is a reference. The recipient in the new channel
 * resolves it against THEIR permissions: forwarding an invoice card into a
 * channel of people who cannot see invoices shows them the number and no
 * figures, rather than leaking what the sender could see.
 *
 * ── AND IT IS MARKED AS FORWARDED ─────────────────────────────────────────
 *
 * A prefix on the body, not a schema column. The alternative is a message that
 * reads as though the forwarder wrote it — which for an instruction ("ship it
 * tomorrow") is how somebody ends up acting on the authority of a person who
 * never said it to them.
 */
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { tn, tr, tv } from "@/lib/i18n";
import { forwardedText } from "./message-words";
import { LoadMore } from "@/components/ui/load-more";
import { cn } from "@/lib/cn";
import { useList } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { pageUrl, useMorePages } from "@/lib/use-more-pages";
import * as api from "@/lib/smartcomm-api";
import { channelTitle } from "../channel-title";
import type { Channel, CommMessage } from "@/lib/smartcomm-api";
import { forwardableAttachments } from "./forward-attachments";


/**
 * Focus this element once, on mount.
 *
 * Not the `autoFocus` attribute: that is banned by `jsx-a11y/no-autofocus`
 * because on a PAGE it yanks focus from wherever the reader was. Inside a panel
 * the reader has just opened by pressing a button, moving focus in is the
 * correct behaviour — and doing it in an effect makes that distinction explicit
 * rather than hiding it behind an attribute that means both things.
 */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = React.useRef<T>(null);
  React.useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

export function ForwardDialog({
  message,
  currentChannelId,
  onClose,
  onForwarded,
}: {
  message: CommMessage | null;
  currentChannelId: string;
  onClose: () => void;
  onForwarded: () => void;
}) {
  const toast = useToast();
  const [term, setTerm] = React.useState("");
  /** The conversations themselves, not their ids: a failure names one a later search no longer shows. */
  const [selected, setSelected] = React.useState<Channel[]>([]);
  const [busy, setBusy] = React.useState(false);
  const searchRef = useFocusOnMount<HTMLInputElement>();
  /* The latest fifty conversations, fifty more on each press, and any other by
     its name: the search goes to the server, across every conversation the
     reader is in (audit K7). */
  const typed = term.trim();
  const q = useDebounced(typed, 300);
  const url = message ? pageUrl("/smartcomm/channels", { q }) : null;
  const first = useList<Channel>(url);
  const pages = useMorePages(url, first.rows, { keyOf: (c) => c.group_id, keep: (c) => c.group_id !== currentChannelId });

  React.useEffect(() => {
    if (message) { setTerm(""); setSelected([]); }
  }, [message]);

  if (!message) return null;

  const options = pages.rows;
  const searching = first.loading || pages.loading || q !== typed;

  const attachments = forwardableAttachments(message);
  // A task's card is not carried along: whoever receives the forward was not
  // given the task. Its title is, so the words still say what they are about.
  const tasks = (message.attachments || [])
    .filter((a) => a.attachment_kind === "TASK")
    .map((a) => a.task_card?.title || a.erp_label)
    .filter(Boolean);
  const body = message.body
    ? [forwardedText(message.body), ...tasks].join("\n")
    : attachments.length
      ? forwardedText()
      : "";

  async function forward() {
    if (!selected.length || busy) return;
    setBusy(true);
    // Each target gets its own post. A partial failure leaves the ones that
    // worked in place and names the ones that did not — silently rolling all of
    // them back would be a worse answer for somebody forwarding to six channels.
    const failures: string[] = [];
    for (const to of selected) {
      try {
        // Sequential on purpose: a burst of parallel posts to one tenant is
        // rate-limited, and six forwards arriving as one 429 is worse than six
        // that take a moment.
        await api.postMessage(to.group_id, body, { attachments });
      } catch {
        /* @silent:network — collected and reported together below */
        failures.push(channelTitle(to));
      }
    }
    setBusy(false);
    // Whole sentences through tv(), so French keeps its own word order (K14).
    if (failures.length) {
      toast.error(tv("Couldn't forward to {{names}}.", { names: failures.join(", ") }));
    } else {
      toast.success(
        selected.length > 1
          ? tv("Forwarded to {{n}} conversations.", { n: selected.length })
          : tr("Forwarded"),
      );
    }
    if (failures.length < selected.length) onForwarded();
    onClose();
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Forward to")}
      // Behind the ⓘ (audit K9): wanted by one reader in ten, at most.
      description={tr("Attachments are forwarded as references: the file itself is not copied, and a record card still checks the reader's own access.")}
      size="md"
      footer={
        <>
          <Button variant="ghost" icon={null} onClick={onClose}>{tr("Cancel")}</Button>
          <Button onClick={forward} loading={busy} disabled={!selected.length} icon={null}>
            {selected.length > 1 ? tn(selected.length, "Forward to 1 conversation", "Forward to {{n}} conversations") : tr("Forward")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input
          type="search"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search conversations…")}
          aria-label={tr("Search conversations")}
          ref={searchRef}
        />
        <div className="max-h-[300px] overflow-y-auto rounded-lg border border-border">
          {options.length === 0 ? (
            <p role="status" className="p-4 text-center text-sm text-muted-foreground">
              {first.error
                ? first.error
                : searching
                  ? tr("Searching…")
                  : typed
                    ? tr("No conversations match.")
                    : tr("No other conversations to forward to.")}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {options.map((c) => {
                const on = selected.some((s) => s.group_id === c.group_id);
                return (
                  <li key={c.group_id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setSelected((s) => (on ? s.filter((x) => x.group_id !== c.group_id) : [...s, c]))
                      }
                      className={cn(
                        "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors",
                        on ? "bg-primary/10 text-primary-ink" : "hover:bg-accent/60",
                      )}
                    >
                      <span aria-hidden className="w-4 shrink-0">{on ? "✓" : ""}</span>
                      <span className="min-w-0 flex-1 truncate">{channelTitle(c)}</span>
                      {/* Words, not the stored kind (audit K8): "department"
                          was a database value. */}
                      {c.kind && (
                        <span className="shrink-0 text-micro text-muted-foreground">
                          {c.kind === "DIRECT" ? tr("Direct") : tr("Group")}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {options.length > 0 && <LoadMore pages={pages} />}
        </div>
      </div>
    </Dialog>
  );
}
