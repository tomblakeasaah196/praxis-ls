/**
 * Writing to a candidate, and everything already written.
 *
 * ── THE COMPOSER IS THE MAIL MODULE'S ───────────────────────────────────────
 *
 * Nothing here sends mail. "Write Email" asks two questions (which template,
 * which language), the server fills the template in for this candidate, and
 * the ordinary rich composer opens on the result: the mailbox picker, the
 * signature, the AI's Brief and Write It for Me, Translate, the guardrails and
 * the undo window are all the inbox's own. The message is filed against the
 * candidate (`entityRef applicant:<id>`).
 *
 * ── THE TRAIL IS WHAT YOU COULD ALREADY READ ────────────────────────────────
 *
 * Every conversation with the candidate's address, from the inbox's own list
 * endpoint with a `participant` filter. That endpoint only ever returns
 * threads in mailboxes the reader may open (the owner's choice: "all mail with
 * them, your access"), so the trail can never show someone a mailbox they had
 * no access to.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { AccessLink } from "@/components/ui/access-link";
import { MailIcon } from "@/components/ui/icons";
import { useResource, errMsg } from "@/lib/use-resource";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { dateTimeFmt } from "@/lib/format";
import { useFamilyLanguage } from "@/lib/paper-languages";
import * as api from "@/lib/candidate-api";
import * as mail from "@/lib/mail-api";

/** Which template, which language. Then the composer. */
export function EmailStarter({
  candidate,
  initialKey = "blank",
  interviewId = null,
  onClose,
  onReady,
}: {
  candidate: api.Candidate;
  initialKey?: string;
  interviewId?: string | null;
  onClose: () => void;
  onReady: (email: api.FilledEmail) => void;
}) {
  const templates = useResource(() => api.listTemplates(), []);
  const [key, setKey] = React.useState(initialKey);
  const { only } = useFamilyLanguage("STAFF");
  const [picked, setLanguage] = React.useState<"en" | "fr">(candidate.applied_language === "fr" ? "fr" : "en");
  const language = only ?? picked;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The request template needs a fresh link, which only "Request Documents"
  // mints; offering it here would send a list with no way to upload.
  const options = (templates.data?.templates || []).filter((t) => t.key !== "document_request");

  async function go() {
    setBusy(true);
    setError(null);
    try {
      onReady(await api.fillEmail(candidate.applicant_id, { key, language, interview_id: interviewId }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr("Write Email")}
      description={tr("Start from a template filled in for this candidate. You can edit it, ask the AI to rewrite or translate it, and choose the mailbox before it sends.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button loading={busy} disabled={!candidate.email || templates.loading} onClick={() => void go()}>
            {tr("Open Composer")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!candidate.email && (
          <Callout tone="warn" title={tr("No email address on file")}>
            {tr("Add the candidate's email before writing to them.")}
          </Callout>
        )}
        {templates.error && <ErrorState message={templates.error} />}
        <Field label={tr("Start From")} htmlFor="cand-email-template">
          <Select id="cand-email-template" value={key} onChange={(e) => setKey(e.target.value)}>
            {options.map((t) => (
              <option key={t.key} value={t.key}>
                {language === "fr" ? t.label.fr : tr(t.label.en)}
              </option>
            ))}
          </Select>
        </Field>
        {!only && (
          <Field label={tr("Language")}>
            <Segmented
              label={tr("Language")}
              value={language}
              onChange={setLanguage}
              options={[
                { value: "en", label: "English" },
                { value: "fr", label: "Français" },
              ]}
            />
          </Field>
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}

/** One conversation in the trail, opened in place. */
function ThreadRow({ thread }: { thread: mail.Thread }) {
  const [open, setOpen] = React.useState(false);
  const detail = useResource(
    () => (open ? mail.getThread(thread.email_thread_id) : Promise.resolve(null)),
    [open, thread.email_thread_id],
  );
  return (
    <li className="rounded-lg border bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">
            {thread.subject || tr("(no subject)")}
          </span>
          <span className="block truncate micro normal-case">
            {thread.preview || ""}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block micro normal-case">{dateTimeFmt(thread.last_message_at)}</span>
          <span className="mt-0.5 flex justify-end gap-1">
            {thread.message_count > 1 && <Pill tone="mute">{thread.message_count}</Pill>}
            {thread.unread_count > 0 && <Pill tone="blue">{tr("Unread")}</Pill>}
          </span>
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t px-3 py-2.5">
          {detail.loading && <LoadingRow />}
          {detail.error && <ErrorState message={detail.error} />}
          {(detail.data?.messages || []).map((m) => (
            <div key={m.email_message_id} className="rounded-md bg-muted/40 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">
                  {m.direction === "OUT" ? tr("Sent") : m.from_name || m.from_address}
                </span>
                <span className="micro normal-case">{dateTimeFmt(m.received_at)}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                {m.body_text ? m.body_text.slice(0, 1200) : m.body_preview || ""}
              </p>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2">
            <span className="micro normal-case">{thread.mailbox_address}</span>
            <AccessLink
              to={`/comms/mail?thread=${encodeURIComponent(thread.email_thread_id)}`}
              className="text-sm text-primary-ink underline"
            >
              {tr("Open in Mailbox")}
            </AccessLink>
          </div>
        </div>
      )}
    </li>
  );
}

export function MailPanel({
  candidate,
  canEdit,
  onWrite,
}: {
  candidate: api.Candidate;
  canEdit: boolean;
  onWrite: () => void;
}) {
  const canMail = useCan("MOD-72");
  const mailVisible = useCanOpenRoute()("/comms/mail");
  const email = candidate.email || "";
  const threads = useResource(
    () => (email && mailVisible ? mail.listThreads({ participant: email, limit: 50 }) : Promise.resolve([])),
    [email, mailVisible],
  );

  if (!mailVisible) {
    return (
      <EmptyState
        title={tr("Mail is not part of your access")}
        hint={tr("Ask an administrator for mailbox access to write to candidates from here.")}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{tr("Mail Trail")}</h2>
        {canEdit && canMail("create") && (
          <Button size="sm" variant="outline" icon={<MailIcon width={16} height={16} />} disabled={!email} onClick={onWrite}>
            {tr("Write Email")}
          </Button>
        )}
      </div>
      {!email && (
        <Callout tone="warn" title={tr("No email address on file")}>
          {tr("This candidate gave no email address, so there is no mail to show.")}
        </Callout>
      )}
      {threads.loading && <LoadingRow />}
      {threads.error && <ErrorState message={threads.error} />}
      {email && !threads.loading && !threads.error && (threads.data || []).length === 0 && (
        <EmptyState
          title={tr("No emails yet")}
          hint={tr("Nothing with this address in the mailboxes you can read.")}
          action={canEdit && canMail("create") ? <Button size="sm" variant="outline" onClick={onWrite}>{tr("Write Email")}</Button> : undefined}
        />
      )}
      <ul className="space-y-2">
        {(threads.data || []).map((t) => (
          <ThreadRow key={t.email_thread_id} thread={t} />
        ))}
      </ul>
    </div>
  );
}
