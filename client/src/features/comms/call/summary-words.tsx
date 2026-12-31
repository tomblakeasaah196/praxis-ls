/**
 * A summary as it is read: the prose, the key points with who raised them, and
 * who does what by when. For the card in a chat (call-summary-card.tsx) and the
 * record of a group call (group-record.tsx).
 */
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { dateDmy } from "@/lib/format";
import type { CallSpeaker, CallSummaryDraft } from "@/lib/smartcomm-api";

export function SummaryWords({ summary, who, compact = false }: {
  summary: Pick<CallSummaryDraft, "summary_text" | "key_points" | "follow_ups">;
  /** The name beside a point or a task; null where it is nobody in particular. */
  who: (side: CallSpeaker | null) => string | null;
  /** In a chat: a size smaller. */
  compact?: boolean;
}) {
  const line = cn("text-foreground", compact ? "text-xs" : "text-sm");
  return (
    <>
      <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{summary.summary_text}</p>

      {summary.key_points.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {summary.key_points.map((p, i) => (
            <li key={`kp-${i}`} className={line}>
              • {p.text}{" "}
              {who(p.raised_by) && <span className="text-micro text-muted-foreground">({who(p.raised_by)})</span>}
            </li>
          ))}
        </ul>
      )}

      {summary.follow_ups.length > 0 && (
        <div className="mt-2">
          <p className="text-micro font-medium text-muted-foreground">{tr("Follow-Ups")}</p>
          <ul className="space-y-0.5">
            {summary.follow_ups.map((f, i) => (
              <li key={`fu-${i}`} className={line}>
                • {f.text}
                {/* Who does it was chosen in the draft and never shown (C14). */}
                {who(f.owner) && ` · ${who(f.owner)}`}
                {f.due ? ` · ${dateDmy(f.due)}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
