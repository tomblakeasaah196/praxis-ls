/**
 * The Lead 360: one company (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2, owner
 * decisions D2, D4, D11).
 *
 * One row per company, a Prospect until it is a Client. The header carries who
 * it is, how to reach them, and the NEXT STEP CARD with its Done button. ONE
 * main button, Next Move (lead-next-move.ts), offers the step that moves the
 * company on; beside it the mail icon opens the Praxis composer bound to the
 * lead (ENG-06), and every other action sits behind ⋯ (New Request, Log
 * Activity, Schedule Meeting, Request Costing, Request Documents, New
 * Quotation, Edit, Make Client, Archive). No avatar: a company has no picture,
 * and initials alone only take room. The tabs are everything that points
 * at the company (Activity, Emails, Requests, Quotations, Signatories, Details).
 *
 * A lead comes in, and it is worked from here to the win: documents asked for
 * and filed, costing asked of Operations (ENG-04) and quoted from, the win
 * opening the file and the client.
 *
 * THE LOOP IS THE POINT. An open company always has a dated next step (the API
 * refuses otherwise). Done asks what happened and what is next in one write;
 * completing the step from My Workspace lands here as `?done=<task_id>` and
 * opens the same dialog. A request opens as a sheet over the record, linkable
 * as `?request=<id>`.
 *
 * Embedded in the Leads list (desktop: the right of the split pane; phone: a
 * sheet) and mounted on its own route `/sales/leads/:leadId`, one component so
 * the two cannot drift. Money is the API's to hide: without finance
 * visibility a value arrives null and reads as nothing, never 0.
 */
import * as React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { pageShell } from "@/lib/layout";
import { useResource, errMsg } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { reportActionError } from "@/lib/action-error";
import { useAuth } from "@/app/auth/auth-context";
import { useCan, useCanOpenRoute, useCanUseModule } from "@/lib/route-access";
import { takeRefused, useTakeTask } from "@/lib/task-take";
import { cell, dateFmt, dateTimeFmt, money } from "@/lib/format";
import { channelLabel, serviceNameOf } from "@/lib/quote-request-api";
import { Button } from "@/components/ui/button";
import { NoteBox, NoteText } from "@/components/note-box";
import { Pill, statusTone } from "@/components/ui/pill";
import { SectionTabs } from "@/components/ui/section-tabs";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { AccessLink } from "@/components/ui/access-link";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { RecordDetails } from "@/components/record-details";
import {
  activityKindLabel,
  dialable,
  fetchDossier,
  fetchLeadMails,
  logActivity,
  lostReasonLabel,
  stageLabel,
  whatsappHref,
  type ActivityItem,
  type LeadDossier,
  type LeadMailThread,
  type RequestCard,
} from "@/lib/lead-api";
import {
  ArchiveDialog,
  DoneDialog,
  EditLeadDialog,
  LogActivityDialog,
  MakeClientDialog,
  NextStepDialog,
  ReopenDialog,
  ScheduleMeetingDialog,
} from "./lead-dialogs";
import { DueDate } from "./due-date";
import { RequestSheet } from "./request-sheet";
import type { RequestCompany } from "./request-company";
import { portKindOf, portToConfirmLabel } from "./request-port-labels";
import { requestHref } from "./old-links";
import { MeetingDialog } from "./meeting-dialog";
import { QuoteRequestForm } from "./quote-request-forms";
import { useStartQuotation } from "./new-quotation";
import { quotationHref } from "@/lib/quotation-api";
import { CLIENT_TYPE_LABEL } from "./lead-capture";
import { NewMessageDialog } from "@/features/comms/inbox/composer/new-message";
import { MailsTab } from "./lead-mails";
import { SignatoriesTab } from "@/features/masterdata/signatories-tab";
import { CreateQuotationDialog } from "@/features/costing/create-quotation";
import { RequestCostingDialog } from "./request-costing-dialog";
import { RequestDocumentsDialog } from "./request-documents-dialog";
import { askFor, nextMove, type NextMove } from "./lead-next-move";
import {
  isLive,
  isSentBack,
  leadCostingRequests,
  remindCostingRequest,
  askLabel,
  askTone,
  type CostingRequest,
} from "@/lib/costing-request-api";

/** The five tabs (§3.2, and Emails since LED-03). Their values are the `?tab=` a link can carry. */
export const LEAD_TABS = ["Activity", "Emails", "Requests", "Quotations", "Signatories", "Details"] as const;
type LeadTab = (typeof LEAD_TABS)[number];

type Dialogs =
  | "done"
  | "log"
  | "step"
  | "archive"
  | "reopen"
  | "client"
  | "meeting"
  | "edit"
  | "request"
  | "costing"
  | "documents"
  | "mail"
  | null;

/* ═══════════════════════════════ header ═════════════════════════════════ */

function ContactLine({ phone, email, onEmail }: { phone?: string | null; email?: string | null; onEmail?: () => void }) {
  if (!phone && !email) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {phone ? (
        <>
          <a className="text-primary-ink hover:underline" href={`tel:${dialable(phone)}`}>
            {phone}
          </a>
          <a className="text-primary-ink hover:underline" href={whatsappHref(phone)} target="_blank" rel="noreferrer">
            WhatsApp
          </a>
        </>
      ) : null}
      {email ? (
        // ENG-06: the address opens the Praxis composer, bound to the lead, for
        // anyone who may send mail; mailto only for those who may not.
        onEmail ? (
          <button type="button" className="text-primary-ink hover:underline" onClick={onEmail}>
            {email}
          </button>
        ) : (
          <a className="text-primary-ink hover:underline" href={`mailto:${email}`}>
            {email}
          </a>
        )
      ) : null}
    </p>
  );
}

function NextStepCard({
  d,
  onDone,
  onChange,
  onTaken,
  canEdit,
}: {
  d: LeadDossier;
  onDone: () => void;
  onChange: () => void;
  /** The step, and the lead with it, have an owner now: read the page again. */
  onTaken: () => void;
  canEdit: boolean;
}) {
  const step = d.next_step;
  const { user } = useAuth();
  const canTask = useCan("MOD-00A");
  const toast = useToast();
  const take = useTakeTask();
  const mayTake = Boolean(step && user?.user_id && step.offered_to?.includes(user.user_id) && canTask("edit"));

  async function takeIt() {
    if (!step) return;
    try {
      await take.mutateAsync({ id: step.task_id });
      toast.success(tr("This lead is yours"));
    } catch (err) {
      toast.error(takeRefused(err));
    }
    onTaken();
  }

  if (d.lead.status === "ARCHIVED") {
    return (
      <div className="rounded-lg border p-3">
        <p className="micro">{tr("Archived")}</p>
        {d.lead.archived_reason ? <p className="text-sm text-foreground">{d.lead.archived_reason}</p> : null}
      </div>
    );
  }
  return (
    <section aria-label={tr("Next Step")} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      <div className="min-w-0">
        <p className="micro">{tr("Next Step")}</p>
        {step ? (
          <>
            <p className="truncate text-sm font-medium text-foreground">{step.action}</p>
            <DueDate at={step.due_at} className="text-sm" />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{d.next_step_required ? tr("None set") : tr("Nothing open")}</p>
        )}
      </div>
      {canEdit || mayTake ? (
        <div className="flex flex-wrap gap-2">
          {mayTake ? (
            <Button size="sm" loading={take.isPending} onClick={() => void takeIt()}>
              {tr("Take It")}
            </Button>
          ) : null}
          {canEdit ? (
          <Button variant="ghost" size="sm" onClick={onChange}>
            {step ? tr("Change") : tr("Set Next Step")}
          </Button>
          ) : null}
          {canEdit && step ? (
            <Button size="sm" variant={mayTake ? "outline" : undefined} onClick={onDone}>
              {tr("Done")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/* ═══════════════════════════════ Activity ═══════════════════════════════ */

const QUOTE_SAYS: Record<string, string> = {
  SENT: "Quotation sent",
  VIEWED: "Quotation viewed",
  ACCEPTED: "Quotation accepted",
  DECLINED: "Quotation declined",
};
const STAGE_SAYS: Record<string, string> = {
  CREATED: "Request received",
  STAGE_MOVED: "Moved to",
  WON: "Won",
  LOST: "Lost",
};

/** One line of the timeline: what it was, in words, never a code. */
export function activityHeadline(i: ActivityItem): string {
  switch (i.type) {
    case "activity":
      return activityKindLabel(i.kind);
    case "meeting":
      return `${tr("Meeting")}: ${cell(i.title)}`;
    case "mail":
      return `${tr("Mail")}: ${cell(i.title)}`;
    case "quotation":
      return `${tr(QUOTE_SAYS[String(i.kind)] || "Quotation")} ${cell(i.title)}`;
    case "stage":
      if (i.kind === "STAGE_MOVED") return `${tr("Moved to")} ${stageLabel(i.title)}`;
      return tr(STAGE_SAYS[String(i.kind)] || "Request");
    case "costing":
      return i.kind === "PRICED" ? tr("Costing ready") : tr("Costing requested");
    default:
      return cell(i.title);
  }
}

/** "Ama, Ben, Carla and 2 more": a team of twelve is not twelve names on a line. */
const TOLD_NAMES = 3;
function namesOf(people: string[]): string {
  const shown = people.slice(0, TOLD_NAMES).join(", ");
  const more = people.length - TOLD_NAMES;
  return more > 0 ? tv("{{names}} and {{n}} more", { names: shown, n: more }) : shown;
}

/**
 * A costing on the timeline (LED-07): who asked or priced it, who was told and
 * when, anyone nobody could reach, and Remind while it is still to price.
 *
 * Remind rings and writes to whoever has it to price. The server lets it go out
 * once every few hours for a request, whoever presses, so the button says when
 * it was last used and from when it works again.
 */
function CostingLine({ i, request, canEdit, onReminded }: { i: ActivityItem; request: string | null; canEdit: boolean; onReminded: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const n = i.notice;
  const priced = i.kind === "PRICED";
  const wait = i.remind?.from && new Date(i.remind.from) > new Date() ? i.remind.from : null;

  async function remind() {
    setBusy(true);
    try {
      const sent = await remindCostingRequest(i.ref.id);
      const names = namesOf(sent.reminded_names);
      if (!names) toast.error(tr("The reminder reached nobody. Tell them yourself, or try again in a moment."));
      // Nobody is rung for their own act: whoever presses may be one of the people it goes to.
      else if (sent.you) toast.success(tv("Reminder sent to {{names}}. You can price it too: you are not told of your own reminder.", { names }));
      else toast.success(tv("Reminder sent to {{names}}.", { names }));
      onReminded();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="micro">
        {[
          i.author_name ? tv(priced ? "Priced by {{name}}" : "Asked by {{name}}", { name: i.author_name }) : null,
          n?.told.length ? tv("Told {{names}} on {{when}}", { names: namesOf(n.told), when: dateTimeFmt(n.at) }) : null,
          request,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {n?.missed.length ? <p className="text-xs text-[rgb(var(--warn))]">{tv("Not reached: {{names}}", { names: namesOf(n.missed) })}</p> : null}
      {i.remind && canEdit ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void remind()} loading={busy} disabled={Boolean(wait)}>
            {tr("Remind")}
          </Button>
          {i.remind.last_at ? (
            <span className="micro">
              {[
                i.remind.last_by
                  ? tv("Last reminded {{when}} by {{name}}", { when: dateTimeFmt(i.remind.last_at), name: i.remind.last_by })
                  : tv("Last reminded {{when}}", { when: dateTimeFmt(i.remind.last_at) }),
                wait ? tv("Again from {{when}}", { when: dateTimeFmt(wait) }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ActivityTab({
  d,
  canEdit,
  onLogged,
  onOpenRequest,
  onOpenMeeting,
}: {
  d: LeadDossier;
  canEdit: boolean;
  onLogged: () => void;
  onOpenRequest: (id: string) => void;
  onOpenMeeting: (id: string) => void;
}) {
  const toast = useToast();
  const canOpen = useCanOpenRoute();
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const refOf = new Map(d.requests.map((r) => [r.quote_request_id, r.public_ref || r.title || ""]));

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    try {
      await logActivity(d.lead.lead_id, { kind: "NOTE", body: note.trim() });
      setNote("");
      onLogged();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  function open(i: ActivityItem): (() => void) | null {
    if (i.type === "meeting") return () => onOpenMeeting(i.ref.id);
    if ((i.type === "stage" || i.type === "costing") && i.quote_request_id) return () => onOpenRequest(String(i.quote_request_id));
    return null;
  }
  function href(i: ActivityItem): string | null {
    if (i.type === "mail") return `/comms/mail?thread=${encodeURIComponent(i.ref.id)}`;
    if (i.type === "quotation") return quotationHref(i.ref.id);
    return null;
  }

  return (
    <div className="space-y-3">
      {canEdit && d.lead.status !== "ARCHIVED" ? (
        <form onSubmit={(e) => void addNote(e)} className="flex gap-2">
          <NoteBox on="lead" aria-label={tr("Add a note")} value={note} onValueChange={setNote} maxLength={2000} />
          <Button type="submit" variant="outline" loading={busy} disabled={!note.trim()}>
            {tr("Add")}
          </Button>
        </form>
      ) : null}
      {d.activity.length === 0 ? (
        <EmptyState title={tr("Nothing yet")} />
      ) : (
        <ol className="divide-y rounded-lg border">
          {d.activity.map((i, n) => {
            const act = open(i);
            const to = href(i);
            const headline = activityHeadline(i);
            const req = i.quote_request_id ? refOf.get(String(i.quote_request_id)) : null;
            return (
              <li key={`${i.type}-${i.ref.id}-${i.kind || ""}-${n}`} className="flex items-start justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {act ? (
                      <button type="button" className="text-left hover:underline" onClick={act}>
                        {headline}
                      </button>
                    ) : to && canOpen(to.split("?")[0]) ? (
                      <AccessLink to={to} className="hover:underline">
                        {headline}
                      </AccessLink>
                    ) : (
                      headline
                    )}
                  </p>
                  {i.type === "activity" && i.body ? <p className="whitespace-pre-wrap text-sm text-foreground"><NoteText on="lead" text={i.body} /></p> : null}
                  {i.type === "costing" ? (
                    <CostingLine i={i} request={req || null} canEdit={canEdit && d.lead.status !== "ARCHIVED"} onReminded={onLogged} />
                  ) : (
                    <p className="micro">{[i.author_name, req].filter(Boolean).join(" · ")}</p>
                  )}
                </div>
                <time dateTime={i.at} className="num shrink-0 text-xs text-muted-foreground">
                  {dateTimeFmt(i.at)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/* ═══════════════════════════════ Requests ═══════════════════════════════ */

function StageDots({ stage }: { stage: string }) {
  const steps = ["NEW", "CONTACTED", "MEETING", "QUOTED"];
  const at = steps.indexOf(stage);
  const settled = stage === "WON" || stage === "LOST";
  return (
    <span className="flex items-center gap-1" aria-hidden>
      {steps.map((s, i) => (
        <span
          key={s}
          className={cn(
            "h-1.5 w-6 rounded-full",
            settled
              ? stage === "WON"
                ? "bg-[rgb(var(--ok))]"
                : "bg-[rgb(var(--bad))]"
              : i <= at
                ? "bg-primary"
                : "bg-muted",
          )}
        />
      ))}
    </span>
  );
}

export function requestValue(r: RequestCard, moneyVisible: boolean): string {
  if (!moneyVisible || r.estimated_value === null || r.estimated_value === undefined || r.estimated_value === "") return "";
  return money(r.estimated_value, r.currency || "XAF");
}

function RequestsTab({ d, asks, onOpen }: { d: LeadDossier; asks: CostingRequest[]; onOpen: (id: string) => void }) {
  if (!d.requests.length) return <EmptyState title={tr("No requests yet")} />;
  return (
    <ul className="grid gap-2 lg:grid-cols-2">
      {d.requests.map((r) => {
        const service = serviceNameOf({ name_en: r.service_name_en, name_fr: r.service_name_fr }) || r.service_category || "";
        const route = [r.origin_location, r.destination_location].filter(Boolean).join(" → ");
        const ask = askFor(asks, r.quote_request_id);
        return (
          <li key={r.quote_request_id} className="min-w-0">
            <button
              type="button"
              onClick={() => onOpen(r.quote_request_id)}
              className="lux-card flex w-full flex-col gap-2 p-3 text-left transition-colors hover:border-primary/40"
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold text-foreground">{r.title || r.public_ref || tr("Request")}</span>
                <Pill tone={statusTone(r.stage)}>{stageLabel(r.stage)}</Pill>
              </span>
              <StageDots stage={r.stage} />
              <span className="truncate text-sm text-muted-foreground">{[service, route].filter(Boolean).join(" · ")}</span>
              <span className="flex w-full items-center justify-between gap-2 text-sm">
                <span className="micro">{[r.public_ref, channelLabel(r.intake_channel)].filter(Boolean).join(" · ")}</span>
                <span className="num font-medium text-foreground">{requestValue(r, d.kpis.money_visible)}</span>
              </span>
              {r.ports_to_confirm?.length ? (
                <span>
                  <Pill tone="warn">{portToConfirmLabel(portKindOf(r.service_mode) || "SEAPORT", r.ports_to_confirm.length)}</Pill>
                </span>
              ) : null}
              {r.stage === "LOST" && r.lost_reason_code ? <span className="micro">{lostReasonLabel(r.lost_reason_code)}</span> : null}
              {ask ? (
                <span className="flex items-center gap-2 text-sm">
                  <span className="micro">{trc("Costing", "sheet")}</span>
                  <Pill tone={askTone(ask)}>{askLabel(ask)}</Pill>
                  {isLive(ask) ? <DueDate at={ask.due_at} className="text-xs" /> : null}
                </span>
              ) : null}
              {ask && isSentBack(ask) && ask.costing_sent_back_reason ? (
                <span className="line-clamp-2 break-words text-sm text-muted-foreground">{tv("Reason: {{reason}}", { reason: ask.costing_sent_back_reason })}</span>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ═══════════════════════════════ Quotations ═════════════════════════════ */

const QUOTE_STATUS: Record<string, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  ACCEPTED: "Accepted",
  REJECTED: "Declined",
  EXPIRED: "Expired",
  CONVERTED: "Invoiced",
};

function QuotationsTab({ d }: { d: LeadDossier }) {
  if (!d.quotations.length) return <EmptyState title={tr("No quotations yet")} />;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <THead>
          <TR>
            <TH>{tr("Number")}</TH>
            <TH>{tr("Request")}</TH>
            <TH className="text-right">{tr("Total")}</TH>
            <TH>{tr("Status")}</TH>
            <TH>{tr("Viewed")}</TH>
            <TH>{tr("Valid Until")}</TH>
          </TR>
        </THead>
        <TBody>
          {d.quotations.map((q) => (
            <TR key={q.quotation_id}>
              <TD className="num font-medium">
                <AccessLink to={quotationHref(q.quotation_id)} whenDenied="text" className="hover:underline">
                  {q.doc_number || tr("Draft")}
                </AccessLink>
              </TD>
              <TD>{q.request_ref || q.request_title || ""}</TD>
              <TD className="num text-right">{q.total_ttc === null ? "" : money(q.total_ttc, q.currency || "XAF")}</TD>
              <TD>
                <Pill tone={statusTone(q.status)}>{tr(QUOTE_STATUS[q.status] || q.status)}</Pill>
              </TD>
              <TD className="num">{q.viewed_at ? dateFmt(q.viewed_at) : ""}</TD>
              <TD className="num">{q.valid_until ? dateFmt(q.valid_until) : ""}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

/* ═══════════════════════════════ Details ════════════════════════════════ */

function DetailsTab({ d, onEdit, canEdit }: { d: LeadDossier; onEdit: () => void; canEdit: boolean }) {
  const l = d.lead;
  // What is known, and nothing for what is not (UX-01: no dash for a blank).
  const facts = ([
    [tr("Company or Person"), l.company_name],
    [tr("Contact Person"), l.contact_name],
    [tr("Email"), l.email],
    [tr("Phone"), l.phone],
    [tr("Country"), l.country],
    [tr("Address"), l.address],
    ["NIU", l.niu],
    ["RCCM", l.rccm],
    [tr("Client Type"), l.client_type_hint ? tr(CLIENT_TYPE_LABEL[l.client_type_hint] || l.client_type_hint) : null],
    [tr("Payment Terms"), l.payment_terms_days != null ? `${l.payment_terms_days} ${tr("days")}` : null],
    [tr("Corporate Entity"), l.entity_name],
    [tr("Source"), l.source ? channelLabel(l.source) : null],
    [tr("Owner"), l.owner_name],
    [tr("Since"), l.created_at ? dateFmt(l.created_at) : null],
  ] as [string, React.ReactNode][]).filter(([, v]) => v !== null && v !== undefined && v !== "");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        {d.client ? (
          <AccessLink to={`/master/clients?focus=${d.client.client_id}`} className="btn-surface inline-flex h-9 items-center rounded-lg px-3 text-[13px] no-underline">
            {tr("Open Client Record")}
          </AccessLink>
        ) : null}
        {canEdit ? (
          <Button variant="outline" size="sm" onClick={onEdit}>
            {tr("Edit")}
          </Button>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
        {facts.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="micro">{k}</dt>
            <dd className="truncate text-sm text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      <RecordDetails kind="lead" id={l.lead_id} readWith={d} />
    </div>
  );
}

/* ═══════════════════════════════ the record ═════════════════════════════ */

function RecordSkeleton({ title }: { title?: string }) {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="text-lg font-semibold text-foreground">{title || <Skeleton className="h-5 w-48" />}</div>
      <LoadingRow label={tr("Loading…")} />
    </div>
  );
}

export function LeadRecordView({
  leadId,
  placeholder,
  onChanged,
  onOtherCompany,
  titleAs: Title = "h2",
}: {
  leadId: string;
  placeholder?: { title: string };
  onChanged?: () => void;
  /** `?request=` names another company's request: open that company instead (E2E-45). */
  onOtherCompany?: (company: RequestCompany) => void;
  /** `h1` on its own page, where the company's name is the page's title. */
  titleAs?: "h1" | "h2";
}) {
  const res = useResource<LeadDossier>(() => fetchDossier(leadId), [leadId], { fresh: true });
  const [params, setParams] = useSearchParams();
  // Quotations are their own module (MOD-27): a reader without it gets neither
  // the tab nor its count, and a link to it lands on Activity.
  const canSeeQuotes = useCanUseModule("MOD-27");
  const [tab, setTab] = useUrlTab<LeadTab>(
    canSeeQuotes ? LEAD_TABS : LEAD_TABS.filter((t) => t !== "Quotations"),
    "Activity",
  );
  const can = useCan("MOD-20");
  const canMeet = useCan("MOD-21");
  const canQuote = useCan("MOD-27");
  // Make Client creates a client record, so it asks Clients `create` as well
  // as the lead's `edit` (lead.routes.js, USR-03).
  const canAddClient = useCan("MOD-03")("create");
  // ENG-06: composing is MOD-72 `create`, what POST /mail/send asks.
  const canMail = useCan("MOD-72")("create");
  const quote = useStartQuotation();
  // ENG-04: what Operations were asked to price for this company.
  const asksRes = useResource<CostingRequest[]>(() => leadCostingRequests(leadId), [leadId], { fresh: true });
  const asks = asksRes.data || [];
  const mailsRes = useResource<LeadMailThread[]>(() => fetchLeadMails(leadId), [leadId], { fresh: true });
  const [costingRequestId, setCostingRequestId] = React.useState<string | null>(null);
  const [quoteFrom, setQuoteFrom] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<Dialogs>(null);
  const [doneTask, setDoneTask] = React.useState<string | null>(null);
  const [meetingId, setMeetingId] = React.useState<string | null>(null);
  const [meetingRequest, setMeetingRequest] = React.useState<string | null>(null);

  const d = res.data;
  const requestId = params.get("request");
  // Memoised: the request form resets whenever its seed changes, so a new
  // object on every render would wipe what is being typed.
  const lead0 = d?.lead;
  const requestSeed = React.useMemo(
    () =>
      lead0
        ? {
            lead_id: lead0.lead_id,
            client_id: lead0.client_id || null,
            client_name: lead0.client_name || null,
            requester_company: lead0.company_name,
            requester_name: lead0.contact_name || null,
            requester_email: lead0.email || null,
            requester_phone: lead0.phone || null,
          }
        : null,
    [lead0],
  );

  /** The company's one contact, as somebody to copy from. */
  const signers = React.useMemo(
    () => (lead0?.contact_name ? [{ name: lead0.contact_name, email: lead0.email, phone: lead0.phone }] : []),
    [lead0],
  );

  const reload = React.useCallback(() => {
    res.reload();
    asksRes.reload();
    mailsRes.reload();
    onChanged?.();
  }, [res, asksRes, mailsRes, onChanged]);

  // My Workspace › Done on a lead's step: `?done=<task_id>` opens the same
  // dialog, once, and the parameter goes so a refresh does not reopen it.
  const doneParam = params.get("done");
  React.useEffect(() => {
    if (!doneParam || !d) return;
    if (d.lead.status === "OPEN") {
      setDoneTask(doneParam);
      setDialog("done");
    }
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("done");
        return p;
      },
      { replace: true },
    );
  }, [doneParam, d, setParams]);

  // An alert about a note on a meeting opens the meeting: `?meeting=<id>`, once.
  const meetingParam = params.get("meeting");
  React.useEffect(() => {
    if (!meetingParam) return;
    setMeetingId(meetingParam);
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("meeting");
        return p;
      },
      { replace: true },
    );
  }, [meetingParam, setParams]);

  const openRequest = (id: string | null) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (id) p.set("request", id);
        else p.delete("request");
        return p;
      },
      { replace: !id },
    );

  if (res.error) return <ErrorState message={res.error} />;
  if (!d || !d.lead) return <RecordSkeleton title={placeholder?.title} />;

  const l = d.lead;
  const archived = l.status === "ARCHIVED";
  const canEdit = can("edit");
  const openRequests = d.requests.filter((r) => r.stage !== "WON" && r.stage !== "LOST");
  const openCount = openRequests.length;
  // LED-05: an email to the company opens on the number of the request it is
  // most likely about, the newest open one. It is on screen and can be changed.
  const mailRef = [...openRequests]
    .filter((r) => r.public_ref)
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))[0]?.public_ref;
  // Request Costing is offered on an open request with no live ask on it.
  const costable = openRequests.filter((r) => !asks.some((a) => a.quote_request_id === r.quote_request_id && isLive(a)));
  const close = () => {
    setDialog(null);
    setDoneTask(null);
  };
  const move: NextMove | null = nextMove({
    archived,
    isClient: Boolean(l.client_id),
    requests: d.requests,
    quotations: d.quotations,
    asks,
    can: { edit: canEdit, createRequest: can("create"), addClient: canAddClient, quote: canQuote("create") },
  });
  function runMove(m: NextMove) {
    switch (m.key) {
      case "reopen":
        return setDialog("reopen");
      case "make_client":
        return setDialog("client");
      case "new_request":
        return setDialog("request");
      case "request_costing":
        setCostingRequestId(m.requestId || null);
        return setDialog("costing");
      case "create_quotation":
        return setQuoteFrom(m.costingId || null);
      case "new_quotation":
        return void quote.start({ leadId: l.lead_id, clientId: l.client_id || null, requestId: m.requestId || null });
      case "log_activity":
        return setDialog("log");
    }
  }
  const startMeeting = () => {
    setMeetingRequest(null);
    setDialog("meeting");
  };
  const hidden = move?.key;

  return (
    <div className="space-y-4">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Title className="truncate text-lg font-semibold text-foreground">{l.company_name}</Title>
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Pill tone={l.client_id ? "ok" : "blue"}>{l.client_id ? tr("Client") : tr("Prospect")}</Pill>
              {archived ? <Pill tone="mute">{tr("Archived")}</Pill> : null}
              {l.owner_name ? <span>{l.owner_name}</span> : archived ? null : <Pill tone="warn">{tr("No Owner Yet")}</Pill>}
              {l.contact_name ? <span>{l.contact_name}</span> : null}
            </p>
            <ContactLine phone={l.phone} email={l.email} onEmail={canMail ? () => setDialog("mail") : undefined} />
          </div>
          <div className="flex items-center gap-2">
            {canMail && !archived ? (
              <Button
                size="sm"
                variant="outline"
                aria-label={tr("Email")}
                title={tr("Email")}
                className="w-9 px-0"
                onClick={() => setDialog("mail")}
              >
                <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="m3 7 9 6 9-6" />
                </svg>
              </Button>
            ) : null}
            {move ? (
              <Button size="sm" loading={move.key === "new_quotation" && quote.busy} onClick={() => runMove(move)}>
                {tr(move.label)}
              </Button>
            ) : null}
            <MoreMenu label={tr("Company Actions")}>
              {!archived && can("create") && hidden !== "new_request" ? (
                <DropdownItem onSelect={() => setDialog("request")}>{tr("New Request")}</DropdownItem>
              ) : null}
              {!archived && canEdit && hidden !== "log_activity" ? (
                <DropdownItem onSelect={() => setDialog("log")}>{tr("Log Activity")}</DropdownItem>
              ) : null}
              {!archived && canMeet("create") ? <DropdownItem onSelect={startMeeting}>{tr("Schedule Meeting")}</DropdownItem> : null}
              {!archived && canEdit && costable.length > 0 && hidden !== "request_costing" ? (
                <DropdownItem
                  onSelect={() => {
                    setCostingRequestId(null);
                    setDialog("costing");
                  }}
                >
                  {tr("Request Costing")}
                </DropdownItem>
              ) : null}
              {!archived && canMail ? <DropdownItem onSelect={() => setDialog("documents")}>{tr("Request Documents")}</DropdownItem> : null}
              {/* A client or a prospect (PR 6): the draft opens in the editor. */}
              {!archived && canQuote("create") && hidden !== "new_quotation" ? (
                <DropdownItem onSelect={() => void quote.start({ leadId: l.lead_id, clientId: l.client_id || null })}>
                  {tr("New Quotation")}
                </DropdownItem>
              ) : null}
              {canEdit ? (
                <>
                  <DropdownSeparator />
                  <DropdownItem onSelect={() => setDialog("edit")}>{tr("Edit")}</DropdownItem>
                  {!l.client_id && !archived && canAddClient && hidden !== "make_client" ? (
                    <DropdownItem onSelect={() => setDialog("client")}>{tr("Make Client")}</DropdownItem>
                  ) : null}
                  {archived ? (
                    hidden !== "reopen" ? <DropdownItem onSelect={() => setDialog("reopen")}>{tr("Reopen")}</DropdownItem> : null
                  ) : can("approve") ? (
                    <DropdownItem destructive onSelect={() => setDialog("archive")}>
                      {tr("Archive")}
                    </DropdownItem>
                  ) : null}
                </>
              ) : null}
            </MoreMenu>
          </div>
        </div>
        <NextStepCard d={d} canEdit={canEdit} onDone={() => setDialog("done")} onChange={() => setDialog("step")} onTaken={reload} />
      </header>

      <SectionTabs
        label={tr("Company Sections")}
        value={tab}
        onChange={setTab}
        sticky
        tabs={[
          { value: "Activity", label: tr("Activity"), count: d.counts.activity },
          { value: "Emails", label: tr("Emails"), count: mailsRes.data?.length },
          { value: "Requests", label: tr("Requests"), count: d.counts.requests },
          ...(canSeeQuotes
            ? [{ value: "Quotations" as const, label: tr("Quotations"), count: d.counts.quotations }]
            : []),
          { value: "Signatories", label: tr("Signatories") },
          { value: "Details", label: tr("Details") },
        ]}
      />

      {tab === "Activity" ? (
        <ActivityTab d={d} canEdit={canEdit} onLogged={reload} onOpenRequest={openRequest} onOpenMeeting={setMeetingId} />
      ) : tab === "Emails" ? (
        <MailsTab
          leadId={l.lead_id}
          mails={mailsRes}
          requests={d.requests}
          canFile={canEdit}
          onWrite={canMail ? () => setDialog("mail") : undefined}
        />
      ) : tab === "Requests" ? (
        <RequestsTab d={d} asks={asks} onOpen={openRequest} />
      ) : tab === "Quotations" ? (
        <QuotationsTab d={d} />
      ) : tab === "Signatories" ? (
        <SignatoriesTab party="lead" id={l.lead_id} contacts={signers} canEdit={canEdit} />
      ) : (
        <DetailsTab d={d} canEdit={canEdit} onEdit={() => setDialog("edit")} />
      )}

      <DoneDialog
        open={dialog === "done"}
        lead={l}
        step={d.next_step}
        taskId={doneTask}
        nextStepRequired={d.next_step_required}
        onClose={close}
        onSaved={reload}
        onArchive={() => setDialog("archive")}
      />
      <LogActivityDialog open={dialog === "log"} lead={l} requests={d.requests} onClose={close} onSaved={reload} />
      <NextStepDialog open={dialog === "step"} lead={l} step={d.next_step} onClose={close} onSaved={reload} />
      <ArchiveDialog open={dialog === "archive"} lead={l} openRequests={openCount} onClose={close} onSaved={reload} />
      <ReopenDialog open={dialog === "reopen"} lead={l} onClose={close} onSaved={reload} />
      <MakeClientDialog open={dialog === "client"} lead={l} onClose={close} onSaved={reload} />
      <EditLeadDialog open={dialog === "edit"} lead={l} onClose={close} onSaved={reload} />
      <ScheduleMeetingDialog
        open={dialog === "meeting"}
        lead={l}
        requests={d.requests}
        initialRequestId={meetingRequest}
        onClose={close}
        onSaved={reload}
      />
      <QuoteRequestForm
        open={dialog === "request"}
        editing={null}
        initial={requestSeed}
        onClose={close}
        onSaved={(id) => {
          reload();
          if (id) openRequest(id);
        }}
      />
      <RequestSheet
        requestId={requestId}
        leadId={l.lead_id}
        quotations={d.quotations}
        asks={asks}
        onClose={() => openRequest(null)}
        onChanged={reload}
        onOtherCompany={onOtherCompany}
        onRequestCosting={(id) => {
          setCostingRequestId(id);
          setDialog("costing");
        }}
        onCreateQuotation={setQuoteFrom}
      />
      <MeetingDialog meetingId={meetingId} onClose={() => setMeetingId(null)} onChanged={reload} />
      <RequestCostingDialog
        open={dialog === "costing"}
        requests={costable}
        initialRequestId={costingRequestId}
        onClose={close}
        onSaved={reload}
      />
      <RequestDocumentsDialog open={dialog === "documents"} lead={l} onClose={close} onSent={reload} />
      {dialog === "mail" ? (
        <NewMessageDialog
          open
          to={l.email ? [l.email] : []}
          subjectPrefix={mailRef ? `${mailRef}: ` : ""}
          entityRef={`lead:${l.lead_id}`}
          onClose={close}
          onSent={reload}
        />
      ) : null}
      {quoteFrom ? <CreateQuotationDialog costingId={quoteFrom} onClose={() => setQuoteFrom(null)} /> : null}
    </div>
  );
}

/** `/sales/leads/:leadId`: the same record on its own page, for a pasted link. */
export function LeadRecordPage() {
  const { leadId = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  return (
    <section className={`${pageShell.wide} space-y-4`}>
      <div className="micro">
        <Link to="/sales/leads" className="text-muted-foreground hover:text-foreground">
          {tr("Leads")}
        </Link>
      </div>
      {/* No PageHeader: the company's own name is this page's h1. */}
      <LeadRecordView
        key={leadId}
        leadId={leadId}
        titleAs="h1"
        onOtherCompany={(c) => navigate(requestHref(c.lead_id, params.get("request") || "", params), { replace: true })}
      />
    </section>
  );
}
