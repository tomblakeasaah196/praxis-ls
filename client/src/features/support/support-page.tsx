/**
 * Support & Feedback (tenant side, PRD §11.2) — the tenant→Praxis channel.
 * Users raise support/bug/feature (and more) tickets with screenshots, watch
 * their lifecycle (NEW → TRIAGED → IN_PROGRESS → SHIPPED/DECLINED), and now
 * carry the THREAD with Praxis: replies land here and in the notification
 * bell, and the console side is the mirror. CSAT once a ticket is resolved.
 * Backed by the ungated tenant API `/support/tickets` (central platform ticket
 * store, scoped to this tenant).
 *
 * THE PAGE IS A CALLER, NOT THE OWNER, of the raise form — GlobalRaiseTicket
 * mounts it once at the shell so the icon rail can open it from any screen.
 * `?ticket=<id>` (from a notification's deep link) opens that ticket's thread
 * and is then stripped, the same shape the mail inbox uses for `?thread=`.
 */
import { pageShell } from "@/lib/layout";
import { tn, tr, trc } from "@/lib/i18n";
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { RowActions } from "@/components/ui/row-actions";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { num, dateFmt } from "@/lib/format";
import { fold } from "@/lib/search-match";
import {
  postCsat,
  KIND_LABEL,
  KIND_TONE,
  STATUS_TONE,
  isResolved,
  kindWords,
  raiserOf,
  statusWords,
  type Ticket,
} from "./support-api";
import { TicketThreadModal } from "./ticket-thread";
import { SurveyModal } from "./survey-modal";
import { SurveyStrip } from "./survey-strip";
import { linkLanguage, listSurveys, type SurveyLanguage } from "./survey-api";
import { openRaiseTicket, SUPPORT_CHANGED_EVENT } from "./raise-ticket-bus";

function CsatModal({
  ticket,
  onClose,
  onRated,
}: {
  ticket: Ticket;
  onClose: () => void;
  onRated: () => void;
}) {
  const [score, setScore] = React.useState<number>(5);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await postCsat(ticket.ticket_id, score);
      onRated();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Rate This Resolution")}
      description={ticket.title}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("How Satisfied Are You?")} required>
          <div className="flex gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setScore(n)}
                className={`h-10 w-10 rounded-md border text-lg transition ${n <= score ? "border-primary bg-primary/10 text-primary-ink" : "border-input text-muted-foreground"}`}
                aria-label={tn(n, "1 star", "{{n}} stars")}
              >
                ★
              </button>
            ))}
          </div>
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {tr("Submit Rating")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * What the status cards filter to. They partition the list, so Open, Shipped
 * and Declined add up to the total: "open" is everything Praxis has not closed
 * yet, In Progress included (support ticket 08/12, "let us filter").
 */
type StatusFilter = "ALL" | "OPEN" | "SHIPPED" | "DECLINED";

const inFilter = (t: Ticket, f: StatusFilter) =>
  f === "ALL" ||
  (f === "OPEN" ? !isResolved(t.status) : t.status === f);

/** Title, details, type and who raised it, folded so "facture" finds
 *  "Facturé" and "brice" finds Brice's tickets. The type is found by its name
 *  in either language. */
const matches = (t: Ticket, q: string) =>
  !q ||
  fold([t.title, t.body, KIND_LABEL[t.kind], kindWords(t.kind), raiserOf(t)].join(" ")).includes(q);

export function SupportPage() {
  const { rows, error, loading, reload } = useList<Ticket>("/support/tickets");
  const [rating, setRating] = React.useState<Ticket | null>(null);
  const [thread, setThread] = React.useState<string | null>(null);
  // Feature Feedback (platform 0149): the questionnaires Praxis sent here, and
  // the one open in its dialog (from its card, the bell or a shared link).
  const surveys = useResource(() => listSurveys(), []);
  const [survey, setSurvey] = React.useState<string | null>(null);
  // The language the shared link names (`&lang=fr`), for a reader Praxis did not name.
  const [surveyLinkLang, setSurveyLinkLang] = React.useState<SurveyLanguage | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const list = rows || [];

  const [status, setStatus] = React.useState<StatusFilter>("ALL");
  const [term, setTerm] = React.useState("");
  const q = fold(term.trim());

  const count = (f: StatusFilter) => list.filter((t) => inFilter(t, f)).length;
  const shown = rows
    ? rows.filter((t) => inFilter(t, status) && matches(t, q))
    : rows;
  const filtering = status !== "ALL" || !!q;
  /** A card is a toggle: press it to narrow the list, press it again to clear. */
  const pick = (f: StatusFilter) => setStatus((cur) => (cur === f ? "ALL" : f));

  // A notification's deep link: /support?ticket=<id>. Consume it once, then
  // strip it so a refresh does not re-open the thread (the mail inbox does
  // exactly this for ?thread=).
  React.useEffect(() => {
    const id = searchParams.get("ticket");
    const asked = searchParams.get("survey");
    if (!id && !asked) return;
    if (id) setThread(id);
    // `?survey=` is the questionnaire's link, the one Praxis shares in a chat
    // and the bell opens: the same consume-then-strip as `?ticket=`.
    if (asked) {
      setSurvey(asked);
      setSurveyLinkLang(linkLanguage(searchParams.get("lang")));
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("ticket");
        next.delete("survey");
        if (asked) next.delete("lang");
        return next;
      },
      { replace: true },
    );
  }, [searchParams, setSearchParams]);

  // The raise modal and the thread live outside this page now — when either
  // creates or changes anything, the list re-reads from wherever it happened.
  React.useEffect(() => {
    const h = () => reload();
    window.addEventListener(SUPPORT_CHANGED_EVENT, h);
    return () => window.removeEventListener(SUPPORT_CHANGED_EVENT, h);
  }, [reload]);

  const columns: Column<Ticket>[] = [
    {
      key: "title",
      label: tr("Ticket"),
      // Plain content: the list's own row activator wraps this cell in the
      // button that opens the thread (`onRowClick`), and a second button inside
      // it was a nested control that screen readers announce twice.
      render: (r) => (
        <span className="block">
          <span className="block font-medium text-foreground">{r.title}</span>
          {r.body ? (
            <span className="micro line-clamp-1 block max-w-md text-muted-foreground">
              {r.body}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: "kind",
      label: tr("Type"),
      render: (r) => (
        <Pill tone={KIND_TONE[r.kind] || "mute"}>
          {kindWords(r.kind)}
        </Pill>
      ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => (
        <Pill tone={STATUS_TONE[r.status] || "mute"}>
          {statusWords(r.status)}
        </Pill>
      ),
    },
    {
      key: "raised_by",
      label: tr("Raised By"),
      render: (r) => raiserOf(r) || "—",
    },
    {
      key: "created_at",
      label: trc("Raised", "ticket"),
      render: (r) => dateFmt(r.created_at),
    },
    {
      key: "csat",
      label: trc("Rating", "stars"),
      render: (r) => {
        if (r.csat)
          return (
            <span className="num text-primary-ink">
              {"★".repeat(r.csat)}
              <span className="text-muted-foreground">
                {"★".repeat(5 - r.csat)}
              </span>
            </span>
          );
        if (isResolved(r.status))
          return (
            <RowActions>
              <Button size="sm" variant="outline" onClick={() => setRating(r)}>
                {tr("Rate the Fix")}
              </Button>
            </RowActions>
          );
        return <span className="text-muted-foreground">—</span>;
      },
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        title={tr("Support & Feedback")}
        description={tr("Report a problem to the Praxis team with a screenshot, follow their answer, and rate the fix. Every ticket of your company is listed here.")}
        action={
          // @access:open a ticket to Praxis needs a session and no grant: every signed-in person may raise one.
          <Button onClick={() => openRaiseTicket()}>{tr("Report a Problem")}</Button>
        }
      />
      <SurveyStrip
        surveys={surveys.data}
        onOpen={(id) => {
          setSurveyLinkLang(null);
          setSurvey(id);
        }}
      />
      <KpiRow>
        <KpiTile
          label={tr("Total Tickets")}
          value={num(list.length)}
          active={status === "ALL"}
          onClick={() => setStatus("ALL")}
          ariaLabel={tr("Show all tickets")}
        />
        <KpiTile
          label={trc("Open", "count")}
          value={num(count("OPEN"))}
          tone={status === "OPEN" ? "warn" : "accent"}
          active={status === "OPEN"}
          onClick={() => pick("OPEN")}
          ariaLabel={tr("Show open tickets")}
        />
        <KpiTile
          label={trc("Resolved", "count")}
          value={num(count("SHIPPED"))}
          tone={status === "SHIPPED" ? "ok" : "accent"}
          active={status === "SHIPPED"}
          onClick={() => pick("SHIPPED")}
          ariaLabel={tr("Show resolved tickets")}
        />
        <KpiTile
          label={trc("Declined", "count")}
          value={num(count("DECLINED"))}
          tone={status === "DECLINED" ? "bad" : "accent"}
          active={status === "DECLINED"}
          onClick={() => pick("DECLINED")}
          ariaLabel={tr("Show declined tickets")}
        />
      </KpiRow>
      <div className="mb-3">
        <Input
          type="search"
          className="max-w-xs"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={tr("Search tickets")}
          aria-label={tr("Search tickets")}
        />
      </div>
      <DataList
        columns={columns}
        rows={shown}
        error={error}
        loading={loading}
        rowKey={(r) => r.ticket_id}
        onRowClick={(r) => setThread(r.ticket_id)}
        empty={
          filtering
            ? {
                title: tr("No ticket matches that"),
                action: (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setStatus("ALL");
                      setTerm("");
                    }}
                  >
                    {tr("Clear Filters")}
                  </Button>
                ),
              }
            : {
                title: tr("No tickets yet"),
                hint: tr("Press Report a Problem to reach the Praxis team."),
              }
        }
      />
      {thread && (
        <TicketThreadModal
          ticketId={thread}
          onClose={() => setThread(null)}
          onChanged={reload}
          onRate={(t) => {
            setThread(null);
            setRating(t);
          }}
        />
      )}
      {survey && (
        <SurveyModal
          surveyId={survey}
          linkLang={surveyLinkLang}
          onClose={() => setSurvey(null)}
          onAnswered={surveys.reload}
        />
      )}
      {rating && (
        <CsatModal
          ticket={rating}
          onClose={() => setRating(null)}
          onRated={reload}
        />
      )}
    </section>
  );
}
