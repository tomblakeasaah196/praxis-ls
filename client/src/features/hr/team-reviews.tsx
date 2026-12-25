/**
 * My HR, Reviews: the people who report to you, to rate (owner, 23/12/2026).
 *
 * Whoever is set as somebody's Line Manager rates them, and needs no right on
 * Appraisals for it: the server reads the reporting line. So the way in is here,
 * on a page every employee has, and not on the Appraisals screen, which is HR's.
 *
 * Shown only to somebody with a team in a round being scored or released.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { num } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import type { useResource } from "@/lib/use-resource";
import type { TeamReview } from "@/lib/hr-api";
import { AppraisalReviewModal } from "./appraisal-review";
import { reviewStatusLabel } from "./appraisal-sources";

/** What the button does for this review, in one word or two. */
const action = (r: TeamReview) => (!r.to_do ? tr("Open") : r.status === "DISPUTED" ? tr("Answer") : trc("Rate", "appraise"));

export function TeamReviews({ team, onSaved }: { team: ReturnType<typeof useResource<TeamReview[]>>; onSaved: () => void }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const rows = team.data || [];
  if (!rows.length) return null;
  return (
    <section className="lux-card p-4" aria-label={tr("Your Team's Reviews")}>
      <h2 className="text-base font-semibold">{tr("Your Team's Reviews")}</h2>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.appraisal_review_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="font-medium text-foreground">{r.employee_name || tr("Unknown")}</div>
              <div className="text-xs text-muted-foreground">{[r.job_title, r.cycle_name].filter(Boolean).join(" · ")}</div>
            </div>
            <div className="flex items-center gap-2">
              {r.overall_score != null && <span className="num text-sm text-muted-foreground">{num(r.overall_score)}</span>}
              <Pill tone={r.status === "DISPUTED" ? "bad" : r.to_do ? "warn" : "mute"}>{reviewStatusLabel(r.status)}</Pill>
              <Button
                size="sm"
                variant={r.to_do ? "default" : "outline"}
                aria-label={tv("{{label}}: {{value}}", { label: action(r), value: r.employee_name || "" })}
                onClick={() => setOpen(r.appraisal_review_id)}
              >
                {action(r)}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {open && <AppraisalReviewModal reviewId={open} onClose={() => setOpen(null)} onSaved={onSaved} />}
    </section>
  );
}
