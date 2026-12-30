/**
 * Q tickets — client queries raised against a milestone, answered in-system.
 *
 * THE POINT, from the kickoff (§11.7): a client watching their chain sees
 * something wrong and raises the query HERE rather than sending an email. An
 * email lives in one person's inbox, is invisible to everyone else on the file,
 * and disappears when they go on leave. A ticket is attached to the milestone it
 * is about, so the next person to open the file sees the question and the answer
 * beside the stage they concern.
 *
 * SO AN ANSWERED ONE STAYS ON ITS FILE. The queue across every file lists what
 * still needs us; a file lists all of its queries, the answered ones last.
 *
 * WHAT A CLIENT ASKS ABOUT A STAGE FROM THE PORTAL IS IN THE SAME LIST (meeting of
 * 26/12/2026). It is a message of the shipment's conversation, so its row has no
 * ticket of its own: it opens that stage's messages, and our answer goes where the
 * client asked. A stage taken off the file keeps its questions.
 *
 * INTERNAL NOTES ARE IN THE SAME THREAD, marked. The alternative — somewhere
 * else to write "broker says red channel, don't tell the client yet" — is how
 * half a conversation goes missing. The portal filters them out server-side; the
 * client never receives them.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Bubble, type Message } from "@/features/portal/client-chat-panel";
import { SendByEmailDialog } from "@/features/portal/client-message-email";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { NoteBox, NoteText } from "@/components/note-box";
import { SortControl, UpdatedOn } from "@/components/list-order";
import { Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { RecordDetails } from "@/components/record-details";
import { tenant } from "@/lib/api-client";
import { cn } from "@/lib/cn";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { emitRefresh, useRefreshEvent } from "@/lib/open-in-app";
import { useCan } from "@/lib/route-access";
import { stageLabel } from "@/lib/stage-name";
import { useCloseGuard } from "@/lib/use-close-guard";
import { useListOrder } from "@/lib/list-order";
import { errMsg, useList, useResource } from "@/lib/use-resource";

export type QTicket = {
  /** Null for what a client asked about a stage from the portal. */
  q_ticket_id: string | null;
  dossier_id: string;
  milestone_instance_id?: string | null;
  /** The stage was taken off the file since. */
  stage_off?: boolean;
  dossier_ref?: string | null;
  milestone_label?: string | null;
  milestone_label_en?: string | null;
  milestone_code?: string | null;
  subject: string;
  body?: string | null;
  status: string;
  raised_by?: string | null;
  created_at: string;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
type QReply = {
  q_ticket_reply_id: string;
  body: string;
  is_from_client: boolean;
  is_internal: boolean;
  author_label?: string | null;
  /** The colleague who wrote it. */
  author_name?: string | null;
  created_at: string;
};

const ticketsPath = (dossierId?: string) =>
  dossierId ? `/q-tickets?dossier_id=${encodeURIComponent(dossierId)}&include_resolved=true` : "/q-tickets";
const getTicket = (id: string) => tenant<{ ticket: QTicket; replies: QReply[] }>(`/q-tickets/${id}`);
const postReply = (id: string, body: string, internal: boolean) =>
  tenant(`/q-tickets/${id}/replies`, { method: "POST", body: { body, internal } });
const resolveTicket = (id: string) => tenant(`/q-tickets/${id}/resolve`, { method: "POST", body: {} });

/** One stage's messages: what the client asked from the portal, and our answers. */
type StageThread = QTicket & { messages: Message[]; answered_elsewhere: boolean };
const stagePath = (t: QTicket) => `/q-tickets/stages/${t.dossier_id}/${t.milestone_instance_id}`;

const TONE: Record<string, "ok" | "warn" | "blue" | "mute"> = {
  OPEN: "warn",
  IN_PROGRESS: "blue",
  RESOLVED: "ok",
  ANSWERED: "ok",
};
const STATUS_LABEL: Record<string, string> = {
  OPEN: "Waiting on Us",
  IN_PROGRESS: "In Progress",
  RESOLVED: "Resolved",
  ANSWERED: "Answered",
};

const StatusPill = ({ status }: { status: string }) => (
  <Pill tone={TONE[status] || "mute"}>{tr(STATUS_LABEL[status] || status)}</Pill>
);

/** The file, the stage and the person a query is about, as one line. */
const about = (t: QTicket) =>
  [t.dossier_ref, stageLabel(t.milestone_label, t.milestone_label_en), t.raised_by].filter(Boolean).join(" · ");

function TicketThread({
  ticketId,
  onChanged,
  onClose,
}: {
  ticketId: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  // Replying and resolving are MOD-31 `edit` (/q-tickets/:id/replies, /resolve).
  const mayEdit = useCan("MOD-31")("edit");
  const data = useResource(() => getTicket(ticketId), [ticketId]);
  const [body, setBody] = React.useState("");
  const [internal, setInternal] = React.useState(false);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState<"reply" | "resolve" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const [close, closeDialog] = useCloseGuard(!!body.trim(), onClose);

  async function run(step: "reply" | "resolve", act: () => Promise<unknown>) {
    setBusy(step);
    setError(null);
    try {
      await act();
      if (step === "reply") {
        setBody("");
        setTried(false);
      }
      data.reload();
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    void run("reply", () => postReply(ticketId, body.trim(), internal));
  }

  const t = data.data?.ticket;

  return (
    <Dialog
      open
      onClose={close}
      size="lg"
      title={t?.subject || tr("Client Query")}
      headerRight={t ? <StatusPill status={t.status} /> : null}
    >
      {data.error ? (
        <ErrorState message={data.error} />
      ) : !data.data || !t ? (
        <SkeletonTable rows={3} cols={1} />
      ) : (
        <form ref={formRef} className="space-y-3" onSubmit={send} noValidate>
          <p className="micro">
            {about(t)
              ? tv("{{about}} · raised {{date}}", { about: about(t), date: dateTimeFmt(t.created_at) })
              : tv("Raised {{date}}", { date: dateTimeFmt(t.created_at) })}
          </p>
          {t.body && (
            <div className="rounded-lg border border-border p-3">
              <p className="micro mb-1">{tr("Client")}</p>
              <p className="whitespace-pre-line text-sm text-foreground">{t.body}</p>
            </div>
          )}
          {data.data.replies.map((r) => (
            <div key={r.q_ticket_reply_id} className={cn("rounded-lg border border-border p-3", r.is_internal && "border-dashed")}>
              <p className="micro mb-1 flex flex-wrap items-center gap-2">
                {r.is_from_client ? tr("Client") : r.author_name || r.author_label || tr("Our team")}
                {r.is_internal && <Pill tone="mute">{tr("Not shown to the client")}</Pill>}
                <span className="ml-auto">{dateTimeFmt(r.created_at)}</span>
              </p>
              <p className="whitespace-pre-line text-sm text-foreground">{r.is_internal ? <NoteText on="q_ticket" text={r.body} /> : r.body}</p>
            </div>
          ))}

          {mayEdit && (
            <>
              <Field
                label={internal ? tr("Internal Note") : tr("Reply")}
                error={tried && !body.trim() ? tr("Write your answer first.") : undefined}
              >
                {/* A reply goes to the client, who has no use for a colleague's name. */}
                <NoteBox
                  on={internal ? "q_ticket" : null}
                  multiline
                  rows={3}
                  value={body}
                  maxLength={4000}
                  onValueChange={setBody}
                  placeholder={internal ? undefined : tr("Chasing the inspector now: expect release tomorrow.")}
                />
              </Field>
              <Checkbox
                checked={internal}
                onCheckedChange={setInternal}
                label={tr("Internal note, not shown to the client")}
              />
            </>
          )}
          {error && <ErrorState message={error} />}
          {mayEdit && (
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {t.status !== "RESOLVED" && (
                <Button
                  type="button"
                  variant="outline"
                  loading={busy === "resolve"}
                  disabled={!!busy}
                  onClick={() => void run("resolve", () => resolveTicket(ticketId))}
                >
                  {tr("Mark Resolved")}
                </Button>
              )}
              <Button type="submit" loading={busy === "reply"} disabled={!!busy}>
                {internal ? tr("Add Note") : tr("Send Reply")}
              </Button>
            </div>
          )}
        </form>
      )}
      {t && <RecordDetails kind="q_ticket" id={ticketId} readWith={data.data} className="mt-4" />}
      {closeDialog}
    </Dialog>
  );
}

const stageOf = (t: QTicket) => stageLabel(t.milestone_label, t.milestone_label_en) || tr("Stage");

/** What a client asked about one stage from the portal, and the answer that goes back there. */
function StageQuestion({ row, onChanged, onClose }: { row: QTicket; onChanged: () => void; onClose: () => void }) {
  const tickets = useCan("MOD-31");
  const inbox = useCan("MOD-64C");
  const mayAnswer = tickets("edit") || inbox("edit");
  const path = stagePath(row);
  const data = useResource(() => tenant<StageThread>(path), [path]);
  const [body, setBody] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [emailing, setEmailing] = React.useState<Message | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const [close, closeDialog] = useCloseGuard(!!body.trim(), onClose);

  // Opening the questions is reading them: the client sees "seen".
  const loaded = !!data.data;
  React.useEffect(() => {
    if (!loaded) return;
    tenant(`${path}/read`, { method: "POST", body: {} }).catch(() => {
      /* @silent:teardown, the questions are on screen: a mark that failed is made at the next opening. */
    });
  }, [loaded, path]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await tenant(`${path}/replies`, { method: "POST", body: { body: body.trim() } });
      setBody("");
      setTried(false);
      data.reload();
      onChanged();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const t = data.data;
  return (
    <Dialog
      open
      onClose={close}
      size="lg"
      title={stageOf(row)}
      headerRight={<StatusPill status={(t || row).status} />}
    >
      {data.error ? (
        <ErrorState message={data.error} />
      ) : !t ? (
        <SkeletonTable rows={3} cols={1} />
      ) : (
        <form ref={formRef} className="space-y-3" onSubmit={send} noValidate>
          <p className="micro">
            {[t.dossier_ref, tr("Asked from the client portal"), t.stage_off && tr("This stage was taken off the file")].filter(Boolean).join(" · ")}
          </p>
          <ul className="grid gap-2" aria-label={tv("Client questions on {{stage}}", { stage: stageOf(row) })}>
            {t.messages.map((m) => (
              <Bubble key={m.message_id} m={m} onEmail={inbox("edit") ? setEmailing : undefined} />
            ))}
          </ul>
          {t.answered_elsewhere && <p className="micro">{tr("Answered in this shipment's conversation, without naming the stage.")}</p>}
          {mayAnswer && (
            <Field
              label={tr("Reply")}
              about={tr("The client reads your answer in this shipment's conversation in their portal.")}
              error={tried && !body.trim() ? tr("Write your answer first.") : undefined}
            >
              <Textarea rows={3} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
            </Field>
          )}
          {error && <ErrorState message={error} />}
          {mayAnswer && (
            <div className="flex justify-end pt-2">
              <Button type="submit" loading={busy}>
                {tr("Send Reply")}
              </Button>
            </div>
          )}
        </form>
      )}
      <SendByEmailDialog message={emailing} onClose={() => setEmailing(null)} onSent={data.reload} />
      {closeDialog}
    </Dialog>
  );
}

/** Raise a ticket from our side — a query that arrives by phone still belongs on the file. */
function LogQueryDialog({
  dossierId,
  onClose,
  onDone,
}: {
  dossierId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [subject, setSubject] = React.useState("");
  const [body, setBody] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const [close, closeDialog] = useCloseGuard(!!subject || !!body || !!from, onClose);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim()) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await tenant("/q-tickets", {
        method: "POST",
        body: {
          dossier_id: dossierId,
          subject: subject.trim(),
          body: body.trim() || undefined,
          raised_by: from.trim() || undefined,
        },
      });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={close}
      title={tr("Log a Client Query")}
      description={tr("For a question that came by phone or email: on the file, the next person to open it sees the question and its answer.")}
    >
      <form ref={formRef} className="space-y-4" onSubmit={submit} noValidate>
        <Field
          label={tr("Subject")}
          required
          error={tried && !subject.trim() ? tr("Write what the client asked.") : undefined}
        >
          <Input
            autoComplete="off"
            maxLength={200}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder={tr("Why is customs still pending?")}
          />
        </Field>
        <Field label={tr("Asked By")}>
          <Input autoComplete="off" maxLength={160} value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={tr("Details")}>
          <Textarea value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} rows={3} />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={close} saveLabel={tr("Log Query")} />
      </form>
      {closeDialog}
    </Dialog>
  );
}

export function QTickets({ dossierId }: { dossierId?: string }) {
  // Raising a query is POST /q-tickets, MOD-31 `create`.
  const can = useCan("MOD-31");
  const { sort, ...order } = useListOrder("/q-tickets", "", {
    opensAs: tr("Open First"),
    also: [{ by: "created_at", label: tr("Received") }],
  });
  const list = useList<QTicket>(ticketsPath(dossierId), { sort });
  const [open, setOpen] = React.useState<QTicket | null>(null);
  const [logging, setLogging] = React.useState(false);

  const rows = list.rows || [];
  const keyOf = (t: QTicket) => t.q_ticket_id || `${t.dossier_id}:${t.milestone_instance_id}`;
  // A question that arrives, or one answered beside its stage, shows here at once.
  useRefreshEvent(() => list.reload());

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="font-semibold">{tr("Client Queries")}</h3>
          <InfoHint label={tr("About client queries")}>
            {tr("Questions a client asks about a stage. Answered here, the question, the answer and the file stay in one place.")}
          </InfoHint>
        </div>
        {dossierId && can("create") && (
          <Button size="sm" variant="outline" onClick={() => setLogging(true)}>
            {tr("Log a Query")}
          </Button>
        )}
      </div>

      {list.loading ? (
        <SkeletonTable rows={3} cols={3} />
      ) : list.error ? (
        <ErrorState message={list.error} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={dossierId ? tr("No queries on this file") : tr("No open queries")}
          hint={tr("What a client asks from the portal comes here.")}
        />
      ) : (
        <>
          {rows.length > 1 && <SortControl order={order} className="justify-end" />}
          <ul className="space-y-1.5">
            {rows.map((t) => (
              <li key={keyOf(t)}>
                <button
                  type="button"
                  onClick={() => setOpen(t)}
                  className="flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0">
                    <span className={cn("block text-sm text-foreground", !t.q_ticket_id && "line-clamp-2")}>{t.subject || tr("A file, without a text")}</span>
                    <span className="micro block">{about(t) || dateTimeFmt(t.created_at)}</span>
                    <UpdatedOn at={t.changed_at} />
                  </span>
                  <StatusPill status={t.status} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {open?.q_ticket_id && <TicketThread ticketId={open.q_ticket_id} onChanged={list.reload} onClose={() => setOpen(null)} />}
      {open && !open.q_ticket_id && (
        <StageQuestion
          row={open}
          // The count beside the stage, and this list with it.
          onChanged={() => emitRefresh({ scope: "screen" })}
          onClose={() => setOpen(null)}
        />
      )}
      {logging && dossierId && (
        <LogQueryDialog dossierId={dossierId} onClose={() => setLogging(false)} onDone={list.reload} />
      )}
    </div>
  );
}
