/**
 * The questionnaires Praxis sent this organisation (Feature Feedback, platform
 * migration 0149), above the tickets on Support & Feedback: the ones waiting
 * for the reader first, then the ones they answered. Nothing at all when there
 * are none, so the page is unchanged for most people most days. Each one is
 * named in the language its reader was asked in (platform 0150).
 */
import { tn, tr, trc, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { dateFmt } from "@/lib/format";
import { featureOf, questionnaireLang, titleOf, type SurveySummary } from "./survey-api";

export function SurveyStrip({ surveys, onOpen }: { surveys: SurveySummary[] | null; onOpen: (id: string) => void }) {
  if (!surveys || !surveys.length) return null;
  return (
    <section aria-label={tr("Questionnaires From Praxis")} className="mb-4 space-y-2">
      <h2 className="text-sm font-semibold text-foreground">{tr("Questionnaires From Praxis")}</h2>
      <ul className="grid gap-2 md:grid-cols-2">
        {surveys.map((s) => {
          const waiting = s.state === "OPEN" && !s.answered_at;
          // Its name in the language the reader was asked in, as the questionnaire itself reads.
          const lang = questionnaireLang(s);
          return (
            <li
              key={s.survey_id}
              className={`flex items-center justify-between gap-3 rounded-lg border bg-card p-3 ${waiting ? "border-primary" : "border-border"}`}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{titleOf(s, lang)}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {featureOf(s, lang)} · {tn(s.question_count || 0, "{{n}} question", "{{n}} questions")}
                  {s.closes_on && s.state === "OPEN" ? ` · ${tv("Open until {{date}}", { date: dateFmt(s.closes_on) })}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {s.answered_at ? <Pill tone="ok">{trc("Answered", "survey")}</Pill> : null}
                {s.state === "CLOSED" ? <Pill tone="mute">{tr("Closed")}</Pill> : null}
                <Button size="sm" variant={waiting ? "default" : "outline"} onClick={() => onOpen(s.survey_id)}>
                  {waiting ? tr("Answer") : tr("View")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
