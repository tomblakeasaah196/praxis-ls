/**
 * Support as a list (owner, 21/12/2026: "switch view to list ... make the list
 * quite rich"). The board shows where tickets stand; the list shows each one
 * in full on one line, so the triager can sort and scan:
 *
 *   the ticket, its first words, its screenshots; the organisation and who
 *   raised it; the kind and the status; when it was raised; the conversation
 *   (public replies, internal notes, the last word and who said it); whose
 *   turn it is; and the rating.
 *
 * "Whose turn" is the one figure the board cannot show: an open ticket whose
 * last public word is the organisation's (or that nobody has answered) is
 * waiting on Praxis. The list opens on those first.
 */
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, MessageSquare, Paperclip, StickyNote } from "lucide-react";
import { Pill } from "@/components/ui";
import { fmtDate, fmtDateTime, titleCase } from "@/lib/format";
import type { TicketKind, TicketStatus } from "@/lib/types";
import { RESOLVED, waitingOnPraxis, type SupportListRow } from "@/lib/support-list";

type Tone = "mute" | "warn" | "info" | "ok" | "bad";
type SortKey = "turn" | "title" | "organisation" | "kind" | "status" | "raised" | "activity" | "rating";

const STATUS_ORDER: TicketStatus[] = ["NEW", "TRIAGED", "IN_PROGRESS", "SHIPPED", "DECLINED"];

/** The last time anything public happened on it: the last reply, or its filing. */
const activityOf = (t: SupportListRow) => t.last_reply_at || t.created_at;

function turnOf(t: SupportListRow): { label: string; tone: Tone } {
  if (RESOLVED.includes(t.status)) return { label: "Closed", tone: "mute" };
  return waitingOnPraxis(t) ? { label: "Praxis to Answer", tone: "warn" } : { label: "Waiting on Them", tone: "info" };
}

const time = (v?: string | null) => (v ? new Date(v).getTime() || 0 : 0);

function compare(a: SupportListRow, b: SupportListRow, key: SortKey): number {
  switch (key) {
    case "turn":
      // Praxis's turn first, then the longest waiting.
      return Number(waitingOnPraxis(b)) - Number(waitingOnPraxis(a)) || time(activityOf(a)) - time(activityOf(b));
    case "title":
      return a.title.localeCompare(b.title);
    case "organisation":
      return (a.tenant_name || a.tenant_slug).localeCompare(b.tenant_name || b.tenant_slug);
    case "kind":
      return a.kind.localeCompare(b.kind);
    case "status":
      return STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
    case "raised":
      return time(a.created_at) - time(b.created_at);
    case "activity":
      return time(activityOf(a)) - time(activityOf(b));
    case "rating":
      return (a.csat || 0) - (b.csat || 0);
  }
}

const COLUMNS: { key: SortKey; label: string; num?: boolean }[] = [
  { key: "title", label: "Ticket" },
  { key: "organisation", label: "Organisation" },
  { key: "kind", label: "Kind" },
  { key: "status", label: "Status" },
  { key: "turn", label: "Next" },
  { key: "raised", label: "Raised" },
  { key: "activity", label: "Last Activity" },
  { key: "rating", label: "Rating", num: true },
];

export function SupportList({
  tickets,
  kindTone,
  statusTone,
  onOpen,
}: {
  tickets: SupportListRow[];
  kindTone: (k: TicketKind) => Tone;
  statusTone: (s: TicketStatus) => Tone;
  onOpen: (t: SupportListRow) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "turn", desc: false });
  const rows = useMemo(() => {
    const out = [...tickets].sort((a, b) => compare(a, b, sort.key));
    return sort.desc ? out.reverse() : out;
  }, [tickets, sort]);

  const by = (key: SortKey) =>
    setSort((cur) => (cur.key === key ? { key, desc: !cur.desc } : { key, desc: key === "raised" || key === "activity" || key === "rating" }));

  return (
    <div className="tbl-wrap">
      <table>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.key}
                className={c.num ? "num" : undefined}
                aria-sort={sort.key === c.key ? (sort.desc ? "descending" : "ascending") : "none"}
              >
                <button type="button" className="btn-link" style={{ color: "inherit", font: "inherit" }} onClick={() => by(c.key)}>
                  {c.label}
                  {sort.key === c.key &&
                    (sort.desc ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const turn = turnOf(t);
            return (
              <tr key={t.ticket_id} className="clk" onClick={() => onOpen(t)}>
                <td style={{ maxWidth: 420 }}>
                  <button
                    type="button"
                    className="btn-link"
                    style={{ color: "var(--ink)", fontSize: 14, textAlign: "left", whiteSpace: "normal" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(t);
                    }}
                  >
                    {t.title}
                  </button>
                  {t.body && (
                    <div className="muted" style={{ fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {t.body}
                    </div>
                  )}
                  <div className="row muted" style={{ gap: 10, fontSize: 12, marginTop: 2 }}>
                    <span title="Public replies" className="row" style={{ gap: 3 }}>
                      <MessageSquare size={12} aria-hidden="true" /> {t.reply_count || 0}
                    </span>
                    {!!t.note_count && (
                      <span title="Internal notes" className="row" style={{ gap: 3 }}>
                        <StickyNote size={12} aria-hidden="true" /> {t.note_count}
                      </span>
                    )}
                    {!!t.attachment_count && (
                      <span title="Screenshots" className="row" style={{ gap: 3 }}>
                        <Paperclip size={12} aria-hidden="true" /> {t.attachment_count}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <div style={{ fontWeight: 600 }}>{t.tenant_name || t.tenant_slug}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{t.raised_by_email || t.tenant_slug}</div>
                </td>
                <td><Pill tone={kindTone(t.kind)}>{titleCase(t.kind)}</Pill></td>
                <td><Pill tone={statusTone(t.status)}>{titleCase(t.status)}</Pill></td>
                <td><Pill tone={turn.tone}>{turn.label}</Pill></td>
                <td style={{ whiteSpace: "nowrap" }}>{fmtDate(t.created_at)}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {fmtDateTime(activityOf(t))}
                  <div className="muted" style={{ fontSize: 12 }}>
                    {t.last_reply_side === "PRAXIS" ? "Praxis replied" : t.last_reply_side === "TENANT" ? "They replied" : "Raised"}
                  </div>
                </td>
                <td className="num" style={{ whiteSpace: "nowrap" }}>
                  {t.csat ? (
                    <span aria-label={`${t.csat} of 5`}>
                      {"★".repeat(t.csat)}
                      <span className="muted">{"★".repeat(5 - t.csat)}</span>
                    </span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr>
              <td colSpan={COLUMNS.length} className="muted" style={{ textAlign: "center", padding: 24 }}>
                No ticket matches that.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
