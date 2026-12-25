/**
 * Answer a questionnaire Praxis sent about one feature (Feature Feedback,
 * platform migration 0149; owner's decisions, 21/12/2026).
 *
 * Opened from the questionnaire's card on Support & Feedback, from the bell,
 * from its email, or from the link Praxis shared (`/support?survey=<id>`,
 * with `&lang=` when it names a language). The questions were written in
 * English AND French in the console; everything here, its buttons included,
 * reads in ONE of them: the language the reader was asked in, which followed
 * them from the email and the bell (platform 0150), else the link's, else
 * their app's (owner, 22/12/2026).
 *
 * The answer form checks the sheet with @praxis/shared's `answerProblems`,
 * the rule the API applies, so a missing answer is said under its question
 * before anything is sent. While the questionnaire is open the reader can
 * change their answers; once it is closed they can only read them. Only their
 * own answers are ever shown here: the others' are Praxis's to read.
 *
 * A tenant admin sees Forward to Colleagues: the colleagues they pick are told
 * in the bell, by push and by email, like the people Praxis named, each in the
 * language picked on their row (the questionnaire's own, to start with).
 */
import * as React from "react";
import type { FeatureSurveyAnswer, FeatureSurveyAnswers, FeatureSurveyQuestion } from "@shared";
import { trIn } from "@/lib/i18n";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { ErrorState, Spinner } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { dateFmt } from "@/lib/format";
import { ApiError } from "@/lib/api-client";
import {
  answerSurvey,
  featureOf,
  featureSurvey,
  forwardSurvey,
  getSurvey,
  introOf,
  listColleagues,
  questionnaireLang,
  titleOf,
  type Survey,
  type SurveyLanguage,
} from "./survey-api";

/** Words in the questionnaire's language, whatever the app is set to. */
const wordsIn = (lang: SurveyLanguage) => (label: string, vars?: Record<string, string | number>) => trIn(lang, label, vars);

/** The two languages, each named in itself. */
const LANGUAGES: { value: SurveyLanguage; label: string }[] = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
];

/** A question's answer control: stars, yes or no, one choice, or words. */
function AnswerControl({
  q,
  value,
  onChange,
  lang,
  readOnly,
  labelledBy,
  describedBy,
}: {
  q: FeatureSurveyQuestion;
  value: FeatureSurveyAnswer | undefined;
  onChange: (v: FeatureSurveyAnswer) => void;
  lang: "en" | "fr";
  readOnly: boolean;
  labelledBy: string;
  describedBy?: string;
}) {
  const t = wordsIn(lang);
  if (q.type === "rating") {
    const score = typeof value === "number" ? value : 0;
    return (
      <div className="flex gap-2" role="radiogroup" aria-labelledby={labelledBy} aria-describedby={describedBy}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={score === n}
            disabled={readOnly}
            onClick={() => onChange(n)}
            className={`h-10 w-10 rounded-md border text-lg transition ${n <= score ? "border-primary bg-primary/10 text-primary-ink" : "border-input text-muted-foreground"}`}
            aria-label={t("{{n}} of 5", { n })}
          >
            ★
          </button>
        ))}
      </div>
    );
  }
  if (q.type === "yes_no") {
    return (
      <div className="flex gap-2" role="radiogroup" aria-labelledby={labelledBy} aria-describedby={describedBy}>
        {[
          { v: true, label: t("Yes") },
          { v: false, label: t("No") },
        ].map((o) => (
          <Button
            key={String(o.v)}
            type="button"
            role="radio"
            aria-checked={value === o.v}
            variant={value === o.v ? "default" : "outline"}
            disabled={readOnly}
            onClick={() => onChange(o.v)}
          >
            {o.label}
          </Button>
        ))}
      </div>
    );
  }
  if (q.type === "choice") {
    return (
      <div className="flex flex-col gap-2" role="radiogroup" aria-labelledby={labelledBy} aria-describedby={describedBy}>
        {(q.options || []).map((o, k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={`answer-${q.id}`}
              checked={value === k}
              disabled={readOnly}
              onChange={() => onChange(k)}
            />
            <span>{featureSurvey.textOf(o, lang)}</span>
          </label>
        ))}
      </div>
    );
  }
  return (
    <Textarea
      rows={3}
      maxLength={featureSurvey.LIMITS.text}
      value={typeof value === "string" ? value : ""}
      readOnly={readOnly}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Pick colleagues to forward an open questionnaire to (tenant admins only). */
function ForwardDialog({ survey, lang, onClose }: { survey: Survey; lang: SurveyLanguage; onClose: () => void }) {
  const toast = useToast();
  const t = wordsIn(lang);
  const [find, setFind] = React.useState("");
  const term = useDebounced(find.trim(), 250);
  const people = useResource(() => listColleagues(survey.survey_id, term), [survey.survey_id, term]);
  // Who is ticked, and the language each is asked in: the questionnaire's own to start with.
  const [picked, setPicked] = React.useState<Record<string, SurveyLanguage>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const rows = (people.data || []).filter((p) => !p.invited);
  const count = Object.keys(picked).length;

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = lang;
      return next;
    });

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const out = await forwardSurvey(
        survey.survey_id,
        Object.entries(picked).map(([user_id, language]) => ({ user_id, language })),
      );
      toast.success(out.forwarded === 1
        ? t("Forwarded to 1 colleague, who is told in their notifications and by email.")
        : t("Forwarded to {{n}} colleagues, who are told in their notifications and by email.", { n: out.forwarded }));
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("Forward to Colleagues")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => void send()} loading={busy} disabled={!count}>
            {count ? t("Forward to {{n}}", { n: count }) : t("Forward")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input
          type="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder={t("Find a colleague")}
          aria-label={t("Find a colleague")}
        />
        {people.error ? (
          <ErrorState message={people.error} />
        ) : people.loading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {people.data?.length ? t("Everyone found here has already been asked.") : t("No colleague matches your search.")}
          </p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {rows.map((p) => {
              const language = picked[p.user_id];
              return (
                <li key={p.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                  <Checkbox
                    checked={!!language}
                    onCheckedChange={() => toggle(p.user_id)}
                    label={
                      <span>
                        <span className="font-medium">{p.full_name || p.email}</span>{" "}
                        <span className="text-muted-foreground">{p.email}</span>
                      </span>
                    }
                  />
                  {language && (
                    <Segmented
                      label={t("Language for {{name}}", { name: p.full_name || p.email })}
                      value={language}
                      options={LANGUAGES}
                      onChange={(v) => setPicked((prev) => ({ ...prev, [p.user_id]: v }))}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}

export function SurveyModal({
  surveyId,
  linkLang = null,
  onClose,
  onAnswered,
}: {
  surveyId: string;
  /** The language the link followed names (`&lang=`), if it named one. */
  linkLang?: SurveyLanguage | null;
  onClose: () => void;
  onAnswered: () => void;
}) {
  const toast = useToast();
  const { data, error, loading, reload } = useResource(() => getSurvey(surveyId), [surveyId]);
  const lang = questionnaireLang(data, linkLang);
  const t = wordsIn(lang);
  const [answers, setAnswers] = React.useState<FeatureSurveyAnswers>({});
  const [problems, setProblems] = React.useState<Record<string, string>>({});
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [sendError, setSendError] = React.useState<string | null>(null);
  const [forwarding, setForwarding] = React.useState(false);

  // The reader's own answers, once, when the questionnaire arrives.
  const seeded = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!data || seeded.current === data.survey_id) return;
    seeded.current = data.survey_id;
    setAnswers(data.answers || {});
    setEditing(!data.answered_at && data.state === "OPEN");
  }, [data]);

  const open = data?.state === "OPEN";
  const readOnly = !open || !editing;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    const found = featureSurvey.answerProblems(data.questions, answers, lang);
    setProblems(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    setSendError(null);
    try {
      await answerSurvey(data.survey_id, { lang, answers: featureSurvey.keptAnswers(data.questions, answers) });
      toast.success(t("Thank you. Your answers went to the Praxis team."));
      onAnswered();
      onClose();
    } catch (err) {
      // The server's own reading of the sheet, under each question.
      if (err instanceof ApiError && err.fields) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(err.fields)) next[k] = Array.isArray(v) ? v.join(" ") : String(v);
        setProblems(next);
      }
      setSendError(errMsg(err));
      reload();
    } finally {
      setBusy(false);
    }
  }

  const title = data ? titleOf(data, lang) : t("Questionnaire");

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={title}
        size="lg"
        footer={
          data ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div>
                {data.can_forward && (
                  <Button type="button" variant="outline" onClick={() => setForwarding(true)}>
                    {t("Forward to Colleagues")}
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                  {editing && open ? t("Cancel") : t("Close")}
                </Button>
                {open && !editing && (
                  <Button type="button" onClick={() => setEditing(true)}>
                    {t("Change My Answers")}
                  </Button>
                )}
                {open && editing && (
                  <Button type="submit" form="feature-survey-form" loading={busy}>
                    {t("Send My Answers")}
                  </Button>
                )}
              </div>
            </div>
          ) : undefined
        }
      >
        {error ? (
          <ErrorState message={error} />
        ) : loading || !data ? (
          <Spinner />
        ) : (
          <form id="feature-survey-form" className="space-y-5" onSubmit={submit} noValidate>
            <div className="space-y-1">
              <p className="text-sm font-medium text-primary-ink">{featureOf(data, lang)}</p>
              {introOf(data, lang) && <p className="text-sm text-muted-foreground">{introOf(data, lang)}</p>}
            </div>
            {!open && (
              <Callout tone="info" title={t("This questionnaire is closed")}>
                {data.answered_at ? t("Your answers are below.") : t("It no longer takes answers.")}
              </Callout>
            )}
            {open && data.answered_at && !editing && (
              <Callout tone="ok" title={t("Answered on {{date}}", { date: dateFmt(data.answer_updated_at || data.answered_at, lang) })}>
                {t("You can change your answers until it closes.")}
              </Callout>
            )}
            <ol className="space-y-5">
              {data.questions.map((q, i) => {
                const problemId = problems[q.id] ? `survey-${q.id}-problem` : undefined;
                return (
                  <li key={q.id} className="space-y-2">
                    <p id={`survey-${q.id}-label`} className="text-sm font-medium text-foreground">
                      {i + 1}. {featureSurvey.textOf(q, lang)}
                      {q.required === false && <span className="font-normal text-muted-foreground"> ({t("optional")})</span>}
                    </p>
                    <AnswerControl
                      q={q}
                      lang={lang}
                      value={answers[q.id]}
                      readOnly={readOnly}
                      labelledBy={`survey-${q.id}-label`}
                      describedBy={problemId}
                      onChange={(v) => {
                        setAnswers((prev) => ({ ...prev, [q.id]: v }));
                        setProblems((prev) => {
                          if (!prev[q.id]) return prev;
                          const next = { ...prev };
                          delete next[q.id];
                          return next;
                        });
                      }}
                    />
                    {problemId && (
                      <p id={problemId} role="alert" className="text-sm text-destructive">
                        {problems[q.id]}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
            {data.closes_on && open && (
              <p className="text-sm text-muted-foreground">{t("Open until {{date}}", { date: dateFmt(data.closes_on, lang) })}</p>
            )}
            {sendError && <ErrorState message={sendError} />}
          </form>
        )}
      </Modal>
      {forwarding && data && <ForwardDialog survey={data} lang={lang} onClose={() => setForwarding(false)} />}
    </>
  );
}
