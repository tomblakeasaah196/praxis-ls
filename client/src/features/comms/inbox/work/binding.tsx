/**
 * THE BINDING CHIP (§7.1, §7.2).
 *
 * The single most consequential control in the mailbox, and the one with the
 * least screen area: what this thread is ABOUT. Everything downstream — the
 * dossier drawer, the action cards, the AI's grounding facts, the Client 360
 * timeline — reads `email_thread.entity_ref`, and nothing can read it until
 * somebody says what it is.
 *
 * ── SUGGESTIONS ARE SUGGESTIONS ─────────────────────────────────────────────
 *
 * The server proposes bindings from signals in the message — a reference in the
 * subject, a sender on a known domain, an attachment named after a file. It
 * never applies one. §7.2's rule is that binding is an act with a name on it,
 * because a wrong binding is invisible: the thread simply shows the wrong
 * client's invoices to whoever opens it next, and looks entirely normal doing
 * so.
 *
 * So: each suggestion shows its SIGNAL and its CONFIDENCE, and both are
 * rendered rather than collapsed into a percentage. "The subject contains
 * SLAS-2026-0042" and "the sender is on a domain we have seen before" are
 * different kinds of evidence, and an operator deciding between two candidates
 * needs to know which one they are looking at.
 *
 * ── UNBINDING IS OFFERED, NOT HIDDEN ────────────────────────────────────────
 *
 * A binding someone made in error must be undoable from the same place it was
 * made. Hiding the control behind a menu is how a wrong binding survives: the
 * person who notices it is usually not the person who made it, and they will
 * not go looking for a way to correct someone else's work.
 */
import * as React from "react";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { SearchSelect } from "@/components/ui/search-select";
import { Field } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Pill, type Tone } from "@/components/ui/pill";
import { Input } from "@/components/ui/input";
import { LoadingRow } from "@/components/ui/states";
import { useResource } from "@/lib/use-resource";
import { reportActionError } from "@/lib/action-error";
import { recordKind } from "../arrange";
import { tr } from "@/lib/i18n";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import * as api from "@/lib/mail-api";

/**
 * Confidence, as a word.
 *
 * A raw 0.72 asks the reader to hold a scale in their head that nothing on
 * screen defines. Three bands map onto the three decisions available — accept
 * it, look at it, ignore it — which is the only granularity the control
 * actually offers.
 */
function confidenceBand(c: number): { label: string; tone: Tone } {
  if (c >= 0.85) return { label: tr("Strong Match"), tone: "ok" };
  if (c >= 0.6) return { label: tr("Likely"), tone: "warn" };
  return { label: tr("Weak"), tone: "mute" };
}

/** The signal keys the server emits, in words an operator can act on. */
const SIGNAL_TEXT: Record<string, string> = {
  REFERENCE: "a reference in the subject or body",
  SUBJECT_REF: "a reference in the subject",
  BODY_REF: "a reference in the message body",
  SENDER_DOMAIN: "the sender's domain",
  SENDER_ADDRESS: "this exact address, used before",
  ATTACHMENT: "an attachment filename",
  PARTICIPANT: "someone on this thread",
  THREAD_HISTORY: "an earlier message in this thread",
};
const signalText = (s: string) =>
  (SIGNAL_TEXT[s] ? tr(SIGNAL_TEXT[s]) : s.toLowerCase().replace(/_/g, " "));

export function BindingChip({
  threadId,
  entityRef,
  entityLabel,
  onChanged,
  startOpen = false,
}: {
  threadId: string;
  entityRef: string | null;
  /** Display name for the bound record, when the server resolved one. */
  entityLabel?: string | null;
  onChanged: () => void;
  /** Open on the picker rather than on the button that reveals it. */
  startOpen?: boolean;
}) {
  const suggestions = useResource(() => api.listSuggestions(threadId), [threadId]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [manual, setManual] = React.useState("");
  const [showManual, setShowManual] = React.useState(startOpen);
  // Linking, unlinking, and accepting or refusing a suggested link are all
  // MOD-72 `edit` (`/mail/threads/:id/bind`, `/suggestions/:sid/…`). Which
  // record a thread is about stays readable for everyone.
  const can = useCan("MOD-72");
  const mayEdit = can("edit");
  // The client search reads GET /clients, which asks for Clients (MOD-03)
  // `view`: the grant that opens the Clients screen. Without it the search is
  // not drawn rather than drawn and refused.
  const canOpen = useCanOpenRoute();
  const mayFindClient = canOpen("/master/clients");

  /** Link to a record and put the pickers away. */
  const link = (ref: string) =>
    run("manual", () => api.bindThread(threadId, ref)).then(() => {
      setManual("");
      setShowManual(false);
    });

  const open = (suggestions.data || []).filter((s) => s.status === "SUGGESTED");

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
      suggestions.reload();
      onChanged();
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-2" aria-label={tr("What this thread is about")}>
      {entityRef ? (
        <div className="flex flex-wrap items-center gap-2">
          <span
            title={entityRef}
            className="rounded-md border border-border bg-card px-2 py-1 text-xs font-medium"
          >
            {entityLabel || tr(recordKind(entityRef))}
          </span>
          {mayEdit && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy === "unbind"}
              onClick={() => run("unbind", () => api.unbindThread(threadId))}
            >
              {tr("Unlink")}
            </Button>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {tr("This conversation is not linked to a record yet.")}
        </p>
      )}

      {suggestions.loading && mayEdit && <LoadingRow label={tr("Looking for a match…")} />}

      {open.length > 0 && mayEdit && (
        <ul className="space-y-1.5">
          {open.map((s) => {
            const band = confidenceBand(Number(s.confidence || 0));
            return (
              <li
                key={s.email_binding_suggestion_id}
                className="rounded-lg border border-border bg-card/40 px-2.5 py-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">
                    {s.entity_label || tr(recordKind(s.entity_ref))}
                  </span>
                  <Pill tone={band.tone}>{band.label}</Pill>
                </div>
                {/* The evidence, in a sentence. A percentage on its own tells
                    the operator how sure the machine is, not why — and "why"
                    is the only thing that lets them disagree with it. */}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {tr("Matched on")} {signalText(s.signal)}
                  {s.matched_text ? (
                    <>
                      {": "}
                      <span className="num">{s.matched_text}</span>
                    </>
                  ) : null}
                </p>
                <div className="mt-1.5 flex gap-2">
                  <Button
                    size="sm"
                    disabled={busy === s.email_binding_suggestion_id}
                    onClick={() =>
                      run(s.email_binding_suggestion_id, () =>
                        api.acceptSuggestion(threadId, s.email_binding_suggestion_id))
                    }
                  >
                    {tr("Link It")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === s.email_binding_suggestion_id}
                    onClick={() =>
                      run(s.email_binding_suggestion_id, () =>
                        api.rejectSuggestion(threadId, s.email_binding_suggestion_id))
                    }
                  >
                    {tr("Not a Match")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {mayEdit && (showManual ? (
        <div className="space-y-2">
          {/*
            THE FILE, PICKED RATHER THAN TYPED (13930).
            An operations file is the thing threads are bound to most often,
            and `dossier:<uuid>` is not something a person can type — they
            would have to find the file on another screen and copy its id.
            The picker searches by reference, client, B/L or AWB and binds the
            id itself.

            THE CLIENT, PICKED BY NAME TOO (Smart Comms audit M6). A client
            could only be linked by typing `client:<id>`, which nobody can.
            The free-text box stays for any other record the ref vocabulary
            covers, which no picker here expresses.
          */}
          <OperationsFilePicker
            label={tr("Operations file")}
            placeholder={tr("Search by reference, client, B/L or AWB…")}
            disabled={busy === "manual"}
            onSelect={(file) => void link(`dossier:${file.dossier_id}`)}
          />
          {mayFindClient && (
            <Field label={tr("Client")}>
              <SearchSelect
                path="/clients"
                label={tr("Client")}
                placeholder={tr("Search clients by name…")}
                disabled={busy === "manual"}
                getLabel={(r) => String(r.name ?? r.client_id)}
                getKey={(r) => String(r.client_id)}
                onSelect={(r) => void link(`client:${String(r.client_id)}`)}
              />
            </Field>
          )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const ref = manual.trim();
            if (!ref) return;
            void link(ref);
          }}
        >
          <Field label={tr("Other Record")} className="min-w-0 flex-1">
            <Input
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="client:… or dossier:…"
              className="h-8 text-xs"
            />
          </Field>
          <Button size="sm" type="submit" disabled={busy === "manual" || !manual.trim()}>
            {tr("Link")}
          </Button>
          <Button size="sm" variant="ghost" type="button" onClick={() => setShowManual(false)}>
            {tr("Cancel")}
          </Button>
        </form>
        </div>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setShowManual(true)}>
          {entityRef ? tr("Link to Something Else") : tr("Link It Myself")}
        </Button>
      ))}
    </section>
  );
}
