/**
 * One message from the website's contact form, on its own page (APP-51): where it
 * stands, what was written, every reply and how it went. A page on a desktop
 * (`/sales/enquiries/:enquiryId`), a sheet over the list on a phone
 * (components/record-360.tsx). What can be DONE is `enquiry-actions.tsx`.
 *
 * OPENING IT MARKS IT READ, which is what makes the "New" total mean unread. It is
 * asked once, and its failure is not shown: whoever reads a message must not see an
 * error because a bookkeeping write lost a race.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Pill, StatusPill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { StepBar } from "@/components/ui/workflow";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import * as api from "@/lib/enquiry-api";
import { dateFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { errMsg, useResource } from "@/lib/use-resource";
import { EnquiryActions } from "./enquiry-actions";
import { ENQUIRIES_PATH, enquiryTitle, enquiryType } from "./enquiry-words";
import { useDuplicateCheck } from "./lead-capture";

function standing(e: api.EnquiryRecord): string {
  if (e.status === "CLOSED") return tr("Closed. Open it again to answer it or to change its notes.");
  if (e.status === "RESPONDED") return e.responded_at ? tv("Answered by email on {{date}}.", { date: dateFmt(e.responded_at) }) : tr("Answered by email.");
  if (!e.email) return tr("It was sent without an email address, so there is nowhere to reply to. Write down the outcome in the notes, then close it.");
  return tr("Nobody has answered it yet. Reply by email and it is marked as responded.");
}

/** Closed without an answer: its road does not say it had one. */
const roadOf = (e: api.EnquiryRecord) => [
  { key: "NEW", label: tr("New") },
  { key: "READ", label: tr("Read") },
  ...(e.status === "CLOSED" && !e.responded_at ? [] : [{ key: "RESPONDED", label: trc("Responded", "state") }]),
  { key: "CLOSED", label: tr("Closed") },
];

function Message({ enquiry }: { enquiry: api.EnquiryRecord }) {
  const toast = useToast();
  return (
    <Panel title={tr("What Was Written")}>
      <p className="whitespace-pre-wrap break-words text-sm text-foreground">{enquiry.message || tr("(no message body)")}</p>
      {enquiry.attachments?.length ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {enquiry.attachments.map((a) => (
            <li key={a.doc_id}>
              <Button variant="outline" size="sm" onClick={() => void api.downloadEnquiryFile(enquiry.contact_enquiry_id, a).catch((e) => toast.error(errMsg(e)))}>
                {a.original_name || tr("Attached file")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

function Sender({ enquiry }: { enquiry: api.EnquiryRecord }) {
  return (
    <Panel title={tr("Who Wrote")}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label={tr("Name")} value={enquiry.name} />
        <Fact label={tr("Company")} value={enquiry.company_name} />
        <Fact label={tr("Email")} value={enquiry.email} />
        <Fact label={tr("Phone")} value={enquiry.phone} />
        <Fact label={tr("Received On")} value={dateFmt(enquiry.created_at)} />
        <Fact label={tr("Reference")} value={enquiry.public_ref} />
        <Fact label={tr("Website Page")} value={enquiry.origin_page} />
        {enquiry.public_ref ? <Fact label={tr("Website Inbox")} value={enquiry.inbox_notified_at ? tr("Emailed") : tr("Not emailed")} /> : null}
      </dl>
      {enquiry.mail_error ? <p className="mt-3 text-xs text-bad">{enquiry.mail_error}</p> : null}
    </Panel>
  );
}

/** One reply. A long one opens in place: the whole text is there, only its height is held. */
function Reply({ reply }: { reply: api.EnquiryReply }) {
  const [open, setOpen] = React.useState(false);
  const long = reply.body.length > 400;
  return (
    <li className="space-y-1 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={reply.send_status} />
        <span className="text-xs text-muted-foreground">{[dateFmt(reply.sent_at || reply.created_at), reply.to_address].filter(Boolean).join(" · ")}</span>
      </div>
      <p className={`whitespace-pre-wrap break-words text-sm text-foreground ${long && !open ? "line-clamp-4" : ""}`}>{reply.body}</p>
      {long ? (
        <button type="button" className="text-xs font-medium text-primary-ink underline underline-offset-2" onClick={() => setOpen((v) => !v)}>
          {open ? tr("Show less") : tr("Show full reply")}
        </button>
      ) : null}
      {/* Shown, not hidden: the send started and nobody knows how it ended. */}
      {reply.send_status === "PENDING" ? <p className="text-xs text-warn">{tr("Sent, but the mail server never confirmed. Check the mail log before resending.")}</p> : null}
      {reply.send_status === "FAILED" && reply.error ? <p className="text-xs text-bad">{reply.error}</p> : null}
    </li>
  );
}

export function Enquiry360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (enquiry: api.EnquiryRecord) => void;
}) {
  const can = useCan("MOD-25");
  const canOpen = useCanOpenRoute();
  const { data: enquiry, loading, error, reload } = useResource(() => api.getEnquiry(id), [id]);
  const refresh = useRecordRefresh([reload], onChanged);
  useTrailTitle(variant === "page" && enquiry ? enquiryTitle(enquiry) : null);
  React.useEffect(() => {
    if (enquiry) onRead?.(enquiry);
  }, [enquiry, onRead]);

  const marked = React.useRef("");
  const unread = enquiry?.status === "NEW" && can("edit");
  React.useEffect(() => {
    if (!unread || marked.current === id) return;
    marked.current = id;
    void api
      .markEnquiryRead(id)
      .then(refresh)
      .catch(() => {
        /* @silent:parse a read receipt must never interrupt reading */
      });
  }, [unread, id, refresh]);

  // Raise Lead lands on the company already on file (§3.3): the page names it first.
  const [known] = useDuplicateCheck({ company_name: enquiry?.company_name ?? "", email: enquiry?.email ?? "", phone: enquiry?.phone ?? "" }, Boolean(enquiry && !enquiry.lead_id));

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!enquiry) return <EmptyState title={tr("Not found")} hint={tr("This enquiry could not be loaded.")} />;

  const lead = enquiry.lead_id ? `/sales/leads/${enquiry.lead_id}` : null;
  const replies = enquiry.responses ?? [];
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={enquiryTitle(enquiry)}
        pills={
          <>
            <StatusPill status={enquiry.status} />
            <Pill tone="mute">{enquiryType(enquiry.enquiry_type)}</Pill>
          </>
        }
        meta={[enquiry.name || tr("Anonymous"), enquiry.company_name, dateFmt(enquiry.created_at)]}
        actions={<EnquiryActions enquiry={enquiry} known={known ?? null} onChanged={refresh} />}
      />
      <div className="space-y-2 rounded-xl border bg-card p-4">
        <StepBar steps={roadOf(enquiry)} current={enquiry.status} />
        <p className="text-sm text-foreground">{standing(enquiry)}</p>
      </div>
      <Message enquiry={enquiry} />
      {enquiry.internal_notes ? (
        <Panel title={tr("Internal Notes")} about={tr("For your team only. These notes are never sent to anyone.")}>
          <p className="whitespace-pre-wrap break-words text-sm text-foreground">{enquiry.internal_notes}</p>
        </Panel>
      ) : null}
      {replies.length ? (
        <Panel title={tr("Replies")}>
          <ul className="space-y-2">
            {replies.map((r) => (
              <Reply key={r.contact_enquiry_response_id} reply={r} />
            ))}
          </ul>
        </Panel>
      ) : null}
      <Sender enquiry={enquiry} />
      {lead || known ? (
        <Record360Rail>
          {lead ? <Record360Card label={tr("Lead")} value={tr("Open Lead")} to={canOpen(lead) ? lead : undefined} /> : null}
          {known ? <Record360Card label={tr("Already in Your Register")} value={known.company_name} hint={known.is_client ? tr("Client") : tr("Prospect")} /> : null}
        </Record360Rail>
      ) : null}
      <RecordDetails kind="contact_enquiry" id={id} readWith={enquiry} />
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function Enquiry360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: api.Enquiry | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<api.EnquiryRecord>();
  const enquiry = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={enquiry ? enquiryTitle(enquiry) : tr("Enquiry")} description={enquiry?.name || undefined}>
      <Enquiry360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/sales/enquiries/:enquiryId`: the desktop shell. */
export function Enquiry360Page() {
  const { enquiryId = "" } = useParams();
  return (
    <Record360Page basePath={ENQUIRIES_PATH} backLabel={tr("General Enquiries")} id={enquiryId}>
      <Enquiry360 id={enquiryId} />
    </Record360Page>
  );
}
