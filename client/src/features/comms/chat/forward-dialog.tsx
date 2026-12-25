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
import { cn } from "@/lib/cn";
import { errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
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
  channels,
  currentChannelId,
  onClose,
  onForwarded,
}: {
  message: CommMessage | null;
  channels: Channel[];
  currentChannelId: string;
  onClose: () => void;
  onForwarded: () => void;
}) {
  const toast = useToast();
  const [term, setTerm] = React.useState("");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const searchRef = useFocusOnMount<HTMLInputElement>();
  /* A search goes to the server, across every conversation the reader is in
     (audit K7): the list on screen is a page, and a conversation nobody has
     scrolled to could not be forwarded to. Until it answers, the box filters
     what is already loaded. */
  const typed = term.trim();
  const q = useDebounced(typed, 300);
  const [found, setFound] = React.useState<{ q: string; rows: Channel[] } | null>(null);
  const [searchError, setSearchError] = React.useState<string | null>(null);
  /** Every conversation shown so far, so a failure can still name it. */
  const seen = React.useRef(new Map<string, Channel>());
  React.useEffect(() => {
    if (!message || !q) { setFound(null); setSearchError(null); return undefined; }
    let alive = true;
    api
      .listChannels({ q })
      .then((rows) => { if (alive) { setFound({ q, rows }); setSearchError(null); } })
      .catch((e) => { if (alive) setSearchError(errMsg(e)); });
    return () => { alive = false; };
  }, [q, message]);

  React.useEffect(() => {
    if (message) { setTerm(""); setSelected([]); }
  }, [message]);

  if (!message) return null;

  const matches = (c: Channel) => !typed || channelTitle(c).toLowerCase().includes(typed.toLowerCase());
  const pool = new Map<string, Channel>();
  for (const c of channels) if (matches(c)) pool.set(c.group_id, c);
  if (found && found.q === typed) for (const c of found.rows) pool.set(c.group_id, c);
  for (const c of pool.values()) seen.current.set(c.group_id, c);
  const options = [...pool.values()].filter((c) => c.group_id !== currentChannelId);
  const searching = !!typed && (q !== typed || !found || found.q !== typed) && !searchError;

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
    for (const groupId of selected) {
      try {
        // Sequential on purpose: a burst of parallel posts to one tenant is
        // rate-limited, and six forwards arriving as one 429 is worse than six
        // that take a moment.
        await api.postMessage(groupId, body, { attachments });
      } catch {
        /* @silent:network — collected and reported together below */
        failures.push(channelTitle(seen.current.get(groupId)) || groupId);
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
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search conversations…")}
          aria-label={tr("Search conversations")}
          ref={searchRef}
        />
        <div className="max-h-[300px] overflow-y-auto rounded-lg border border-border">
          {options.length === 0 ? (
            <p role="status" className="p-4 text-center text-sm text-muted-foreground">
              {searchError
                ? searchError
                : searching
                  ? tr("Searching…")
                  : typed
                    ? tr("No conversations match.")
                    : tr("No other conversations to forward to.")}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {options.map((c) => {
                const on = selected.includes(c.group_id);
                return (
                  <li key={c.group_id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setSelected((s) =>
                          s.includes(c.group_id) ? s.filter((x) => x !== c.group_id) : [...s, c.group_id],
                        )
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
        </div>
      </div>
    </Dialog>
  );
}
