/**
 * DRAFTS AND THE OUTBOX — the two lists of mail that has not gone anywhere.
 *
 * ── BOTH WERE BUILT AND NEITHER HAD A SCREEN ────────────────────────────────
 *
 * `GET /mail/drafts`, `GET /mail/drafts/:id`, `DELETE /mail/drafts/:id`,
 * `GET /mail/outbox` and `POST /mail/send/:id/cancel` have all worked since
 * PR-1B. `tests/security/mail-client-api-wiring.test.js` even grandfathered
 * three of them by name — "no draft-list screen: the composer autosaves and
 * never re-opens by id" — which recorded the gap accurately and left it open.
 *
 * What that meant in practice, for the person at the keyboard:
 *
 *   DRAFTS   The composer autosaves every 1.5 seconds. Close it — deliberately,
 *            or by navigating away, or because a tab crashed — and the draft is
 *            still on the server, with its attachments, and there was no way
 *            back to it. Not a hidden way; none.
 *
 *            Since 29/12/2026 the list also holds the drafts of the mailbox
 *            itself, written in Outlook or on a phone (`server-drafts.tsx`):
 *            one folder called Drafts, with every draft in it.
 *
 *   OUTBOX   Worse, because the product promises it. Schedule a message for
 *            Tuesday and the composer says, in as many words, "You can cancel
 *            it from the outbox until then." There was no outbox. The undo
 *            toast is the only handle on a queued send and it lives inside the
 *            composer, so closing the composer was the last chance to stop it.
 *
 *            And FAILED rows sat there unseen. A send the queue gave up on —
 *            a rejected sender address, three attempts, permanent — leaves the
 *            row with `last_error` set and tells nobody. The operator saw the
 *            message accepted, saw the undo toast count down, and believed the
 *            invoice went out. That is the failure mode this screen exists for.
 *
 * ── WHY ONE FILE FOR TWO LISTS ──────────────────────────────────────────────
 *
 * They answer the same question — "where is the mail I wrote?" — and a person
 * who cannot find something they typed will look in both. Splitting them across
 * two modules would put the answer in two places for no gain; they share the
 * row chrome and nothing else.
 *
 * ── WHAT THESE LISTS ARE NOT ────────────────────────────────────────────────
 *
 * Not conversations. `ThreadList` renders `email_thread` rows with per-user
 * read state, stars, labels, bulk moves and a folder — none of which a draft or
 * a queued send has. Reusing it would mean teaching it two shapes it has no
 * business knowing, so these are their own lists with their own two verbs each:
 * open/discard, and cancel.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Pill, type Tone } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useResource } from "@/lib/use-resource";
import { reportActionError } from "@/lib/action-error";
import { useDraftsChanged } from "@/lib/drafts-changed";
import { dateTimeFmt, fmtRelative } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { InfoHint } from "@/components/ui/info-hint";
import { useCan } from "@/lib/route-access";
import { SmtpErrorGuide } from "@/components/mail/smtp-guide";
import { useConfirm } from "@/components/ui/use-confirm";
import * as api from "@/lib/mail-api";
import { PendingRow } from "./pending-row";
import { stays, writtenIn } from "./begun-outside";
import { ServerDraftRow } from "./server-drafts";
import { useContinueDraft, type OpenDraft } from "./use-continue-draft";

/* ── Drafts ───────────────────────────────────────────────────────────────── */

/**
 * `onOpen` hands the whole draft back rather than an id, so the composer opens
 * with the SAME `email_draft_id` and its next autosave updates the row it came
 * from. Passing an id and re-fetching would work too; passing the row means the
 * composer cannot open on a draft that has since been discarded in another tab.
 *
 * Two kinds in one list, newest first: the reader's own Praxis drafts, and the
 * drafts of the mailbox that were written outside Praxis. One of those already
 * being finished here is the Praxis draft, and is not listed twice.
 */
export function DraftList({
  onOpen,
  connectionId,
}: {
  onOpen: OpenDraft;
  /** The mailbox on screen: each has its own Drafts row. The server says what is in it, as it does for the row's number. */
  connectionId?: string;
}) {
  // Discarding is DELETE /mail/drafts/:id, MOD-72 `edit`.
  const can = useCan("MOD-72");
  // `fresh`: the row's number is counted each time, so the list is read each time.
  const drafts = useResource(() => api.listDrafts(connectionId), [connectionId], { fresh: true });
  const outside = useResource(() => api.listServerDrafts({ status: "LIVE", connectionId }), [connectionId], { fresh: true });
  const continuing = useContinueDraft(onOpen, outside.reload);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  useDraftsChanged(() => {
    drafts.reload();
    outside.reload();
  });

  /* One begun in Outlook comes back with the pictures in its text, and says
     whether Outlook saved it again since. */
  const open = (d: api.Draft) => (d.continues ? continuing.go(d.continues.email_server_draft_id) : onOpen(d));

  async function discard(d: api.Draft) {
    const to = (d.to_address || []).join(", ");
    // The draft is NAMED, because a list of drafts all say "Discard this
    // draft?" and the row under the dialog is the only thing that told you
    // which. In a modal that is a line of type rather than a \n\n in a string.
    const ok = await confirm({
      title: tr("Discard this draft?"),
      body: (
        <div className="space-y-3">
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2">
            <div className="truncate text-sm font-medium">{d.subject || tr("(no subject)")}</div>
            {to && <div className="num mt-0.5 truncate text-xs text-muted-foreground">{to}</div>}
          </div>
          <p className="text-sm text-muted-foreground">
            {tr("It is deleted, along with anything attached to it. This cannot be undone.")}
            {d.continues ? ` ${stays(d.continues)}` : null}
          </p>
        </div>
      ),
      confirmLabel: tr("Discard Draft"),
      // Asked from the Drafts list, where nothing is being edited (audit M14).
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(d.email_draft_id);
    try {
      await api.discardDraft(d.email_draft_id);
    } catch (err) {
      reportActionError(err);
    } finally {
      setBusy(null);
    }
  }

  if (drafts.error) return <ErrorState message={drafts.error} />;
  const rows = [
    ...(drafts.data || []).map((own) => ({ at: own.updated_at || "", own, theirs: null })),
    ...(outside.data || []).map((theirs) => ({ at: theirs.saved_at || "", own: null, theirs })),
  ].sort((a, b) => Date.parse(b.at || "0") - Date.parse(a.at || "0"));
  const loading = drafts.loading || outside.loading;

  return (
    <div className="flex min-h-0 flex-col">
      {confirmDialog}
      {continuing.dialog}
      <div className="border-b border-border px-3 py-2">
        <span className="num text-xs text-muted-foreground">
          {tn(rows.length, "{{n}} draft", "{{n}} drafts")}
        </span>
      </div>
      {continuing.note && (
        <p role="status" className="border-b border-border bg-muted px-3 py-2 text-xs">{continuing.note}</p>
      )}
      {/* The reader's own drafts are still listed under it. */}
      {outside.error && <ErrorState message={outside.error} />}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {loading && <LoadingRow label={tr("Loading drafts…")} />}
        {!loading && rows.length === 0 && (
          <li className="p-4">
            <EmptyState
              title={tr("No drafts")}
              hint={tr("What you start and close is kept here, with the drafts written in Outlook.")}
            />
          </li>
        )}
        {rows.map(({ own: d, theirs }) => (theirs ? (
          <ServerDraftRow
            key={theirs.email_server_draft_id}
            draft={theirs}
            busy={continuing.busy === theirs.email_server_draft_id}
            onContinue={continuing.go}
          />
        ) : (
          <PendingRow
            key={d.email_draft_id}
            title={d.subject || tr("(no subject)")}
            who={(d.to_address || []).join(", ") || tr("No recipient yet")}
            when={d.updated_at ? tv("Edited {{when}}", { when: fmtRelative(d.updated_at) }) : ""}
            tone={
              <>
                {d.kind !== "NEW" && <Pill tone="mute">{d.kind === "FORWARD" ? trc("Forward", "draft") : trc("Reply", "draft")}</Pill>}
                {d.continues && <Pill tone="blue">{writtenIn(d.continues.written_in)}</Pill>}
              </>
            }
            onOpen={() => open(d)}
            actions={
              <>
                <Button size="sm" variant="outline" disabled={Boolean(d.continues) && continuing.busy !== null} onClick={() => open(d)}>
                  {tr("Open")}
                </Button>
                {can("edit") && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy === d.email_draft_id}
                    onClick={() => discard(d)}
                  >
                    {trc("Discard", "email")}
                  </Button>
                )}
              </>
            }
          />
        )))}
      </ul>
    </div>
  );
}

/* ── Outbox ───────────────────────────────────────────────────────────────── */

const STATUS: Record<api.OutboxEntry["status"], { tone: Tone; label: string; why: string }> = {
  HELD: {
    tone: "warn",
    label: "Waiting",
    why: "Not sent yet. Cancel it and it never goes.",
  },
  QUEUED: {
    tone: "blue",
    label: "Going Out",
    why: "Released to the mail server: too late to stop.",
  },
  SENDING: {
    tone: "blue",
    label: "Sending",
    why: "On its way to the mail server right now.",
  },
  FAILED: {
    tone: "bad",
    label: "Did Not Send",
    // The queue has stopped on its own — that part has not changed, and saying
    // so is what stops somebody waiting for a delivery that is never coming.
    // What changed is that the sentence now ends somewhere: fix what the server
    // named, press Send again, and the message goes with the words it was
    // written with rather than retyped from memory.
    why: "The mail server refused it and the queue has stopped trying. Fix what it says below, then send it again.",
  },
  SENT: { tone: "ok", label: "Sent", why: "" },
  CANCELLED: { tone: "mute", label: "Cancelled", why: "" },
};

/**
 * What is in the queue, and — for the rows that failed — why.
 *
 * The list refreshes on a timer because nothing pushes: a HELD row becomes
 * QUEUED when its release time passes, and a QUEUED one becomes SENT or FAILED
 * when the flusher gets to it, and neither event reaches this tab. Fifteen
 * seconds is slow enough to be free and fast enough that a person watching a
 * scheduled message go out sees it go.
 *
 * The server only ever returns HELD / QUEUED / SENDING / FAILED — a SENT row
 * has become a message in the thread list and does not belong in two places.
 */
export function OutboxList({ connectionId }: { connectionId?: string } = {}) {
  /* The open mailbox's own unsent mail, not every mailbox's (MBX-06). */
  const outbox = useResource(() => api.listOutbox(connectionId), [connectionId]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  // MOD-72: sending again is `create` (POST /mail/send/:id/retry), cancelling
  // a held send is `edit` (POST /mail/send/:id/cancel).
  const can = useCan("MOD-72");
  const [confirm, confirmDialog] = useConfirm();

  const reload = outbox.reload;
  React.useEffect(() => {
    const t = setInterval(() => reload(), 15_000);
    return () => clearInterval(t);
  }, [reload]);

  /**
   * Send it again.
   *
   * No confirmation step, unlike Discard: this message was already written,
   * read and approved once, and the row still holds exactly what was approved.
   * Asking "are you sure" about repeating an action somebody already authorised
   * — and whose failure they are looking at — is friction without a decision in
   * it. The undo window is not offered either: it belongs to composing, and by
   * now the sender is at the outbox precisely because they want it to go.
   */
  async function retry(e: api.OutboxEntry) {
    setBusy(e.email_send_queue_id);
    setNote(null);
    try {
      try {
        await api.retrySend(e.email_send_queue_id);
      } catch (err) {
        // It finishes a draft from the mailbox that a colleague has sent since.
        const { code, message } = err as { code?: string; message?: string };
        if (code !== "SERVER_DRAFT_SENT") throw err;
        const ok = await confirm({
          title: tr("Send this email anyway?"),
          body: `${serverWords(message)} ${tr("If you send it too, the email goes out twice.")}`,
          confirmLabel: tr("Send Anyway"),
          cancelLabel: tr("Leave It"),
        });
        if (!ok) return;
        await api.retrySend(e.email_send_queue_id, { send_anyway: true });
      }
      setNote(tr("Queued again: it goes out on the next pass."));
      outbox.reload();
    } catch (err) {
      // 409: another tab pressed it first, or the flusher already has the row.
      // Both mean the message is moving, which is what the button asked for.
      const msg = (err as { message?: string })?.message;
      if ((err as { status?: number })?.status === 409) {
        setNote(msg || tr("That message is already on its way."));
        outbox.reload();
      } else {
        reportActionError(err);
      }
    } finally {
      setBusy(null);
    }
  }

  async function cancel(e: api.OutboxEntry) {
    setBusy(e.email_send_queue_id);
    setNote(null);
    try {
      await api.cancelSend(e.email_send_queue_id);
      setNote(tr("Cancelled: it will not be sent."));
      outbox.reload();
    } catch (err) {
      // A 409 is the honest answer, not an apology: the flusher won the race
      // between the click and the request. Say so and refresh, so the row's
      // status shows what actually happened.
      const msg = (err as { message?: string })?.message;
      if ((err as { status?: number })?.status === 409) {
        setNote(msg || tr("Too late: that message has already left."));
        outbox.reload();
      } else {
        reportActionError(err);
      }
    } finally {
      setBusy(null);
    }
  }

  if (outbox.error) return <ErrorState message={outbox.error} />;
  const rows = outbox.data || [];
  const failed = rows.filter((r) => r.status === "FAILED").length;

  return (
    <div className="flex min-h-0 flex-col">
      {confirmDialog}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="num text-xs text-muted-foreground">
          {tn(rows.length, "{{n}} message waiting", "{{n}} messages waiting")}
        </span>
        {/* Counted in the header as well as flagged per row: this is the number
            somebody needs to see without reading the list. */}
        {failed > 0 && (
          <Pill tone="bad">
            {tn(failed, "1 did not send", "{{n}} did not send")}
          </Pill>
        )}
      </div>
      {note && (
        <p role="status" className="border-b border-border bg-muted px-3 py-2 text-xs">
          {note}
        </p>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {outbox.loading && !outbox.data && <LoadingRow label={tr("Loading the outbox…")} />}
        {!outbox.loading && rows.length === 0 && (
          <li className="p-4">
            <EmptyState
              title={tr("Nothing waiting")}
              hint={tr("Messages you schedule, and any the mail server has not accepted yet, wait here.")}
            />
          </li>
        )}
        {rows.map((e) => {
          const s = STATUS[e.status] || STATUS.QUEUED;
          return (
            <PendingRow
              key={e.email_send_queue_id}
              title={e.payload?.subject || tr("(no subject)")}
              who={(e.payload?.to || []).join(", ") || "—"}
              when={
                e.status === "HELD"
                  ? tv("Goes out {{when}}", { when: dateTimeFmt(e.release_at) })
                  : tv("Queued {{when}}", { when: fmtRelative(e.created_at) })
              }
              tone={
                /* What the status means, behind the ⓘ beside it, rather than
                   the same sentence printed under every row (audit M16). */
                <span className="inline-flex items-center gap-1">
                  <Pill tone={s.tone}>{tr(s.label)}</Pill>
                  {s.why && <InfoHint label={tr("About this status")}>{tr(s.why)}</InfoHint>}
                </span>
              }
              meta={
                <>
                  {/* The server's own words. A failure paraphrased into
                      "something went wrong" is a failure nobody can fix — this
                      is where "550 sender not authorised" has to reach the
                      person who can change the From address. */}
                  {e.last_error && (
                    <p className="mt-1 text-xs text-[rgb(var(--danger))]">{serverWords(e.last_error)}</p>
                  )}
                  {/* …and the steps that fix it, keyed on the code.
                      `error_code` only became worth reading here once the send
                      path stopped flattening the classifier's five verdicts
                      into two: a queue row used to say MAIL_SEND_FAILED for
                      both a greylisting and a message over the size limit, and
                      no guide can be written for that. */}
                  {e.status === "FAILED" && (
                    <SmtpErrorGuide code={e.error_code} message={e.last_error} />
                  )}
                  {e.attempts > 1 && (
                    <p className="num mt-0.5 text-xs text-muted-foreground">
                      {tn(e.attempts, "{{n}} attempt", "{{n}} attempts")}
                    </p>
                  )}
                </>
              }
              actions={
                <>
                  {/* Only a HELD row can be cancelled — the server's UPDATE says
                      `WHERE status = 'HELD'`, and offering the button on a row
                      it will always refuse teaches people the button does not
                      work. */}
                  {e.status === "HELD" && can("edit") && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === e.email_send_queue_id}
                      onClick={() => cancel(e)}
                    >
                      {tr("Cancel")}
                    </Button>
                  )}
                  {/* …and only a FAILED one can be sent again, by the same
                      rule: the server's UPDATE says `WHERE status = 'FAILED'`.
                      Offered even when the refusal was permanent — that is
                      exactly the case a person has just fixed, and the button
                      is the only way to act on the fix. */}
                  {e.status === "FAILED" && can("create") && (
                    <Button
                      size="sm"
                      disabled={busy === e.email_send_queue_id}
                      onClick={() => retry(e)}
                    >
                      {tr("Send Again")}
                    </Button>
                  )}
                </>
              }
            />
          );
        })}
      </ul>
    </div>
  );
}
