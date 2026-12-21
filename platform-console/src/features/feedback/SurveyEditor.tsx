/**
 * Write a questionnaire about one feature (Feature Feedback, platform 0149).
 *
 * Pick the screen, say what you want to learn, press Draft with AI: the server
 * drafts at most five short questions in English and French from the screen's
 * purpose and its Help Center chapter, or offers the starter questions when no
 * AI answers. Every word stays editable here before anything is sent.
 *
 * Once a questionnaire has been sent its questions are frozen (people are
 * answering them); the editor then offers the titles, the introductions and
 * the closing day only.
 */
import { useMemo, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { Button, Field, Loading, Modal } from "@/components/ui";
import { DateField } from "@/components/DateField";
import { useToast } from "@/components/Toast";
import { useAsync } from "@/lib/useAsync";
import {
  feedbackApi,
  QUESTION_LIMITS,
  QUESTION_TYPES,
  type Feature,
  type Question,
  type QuestionType,
  type Survey,
  type SurveyDraft,
} from "@/lib/feedback-api";

const blankQuestion = (n: number): Question => ({
  id: `q${n}`,
  type: "text",
  en: "",
  fr: "",
  options: [],
  required: true,
});

/** Ids q1..qN in order: the server keys answers by them. */
const renumber = (qs: Question[]) => qs.map((q, i) => ({ ...q, id: `q${i + 1}` }));

function emptyDraft(): SurveyDraft {
  return {
    feature_route: "",
    focus: "",
    title_en: "",
    title_fr: "",
    intro_en: "",
    intro_fr: "",
    questions: [],
    closes_on: null,
    drafted_by_ai: false,
  };
}

/** What stops the draft being saved, in the order the form reads. */
function problemsOf(d: SurveyDraft): string | null {
  if (!d.feature_route) return "Pick the feature this is about.";
  if (d.title_en.trim().length < 3 || d.title_fr.trim().length < 3) return "Give it a title in English and in French.";
  if (!d.questions.length) return "Ask at least one question.";
  for (const [i, q] of d.questions.entries()) {
    if (q.en.trim().length < 3 || q.fr.trim().length < 3) return `Question ${i + 1} needs its English and French words.`;
    if (q.type === "choice") {
      const opts = q.options.filter((o) => o.en.trim() && o.fr.trim());
      if (opts.length < 2) return `Question ${i + 1} needs at least two answers to choose from, in both languages.`;
    }
  }
  return null;
}

export function SurveyEditor({
  existing,
  onClose,
  onSaved,
}: {
  existing?: Survey | null;
  onClose: () => void;
  onSaved: (s: Survey) => void;
}) {
  const { toast } = useToast();
  const features = useAsync<Feature[]>(() => feedbackApi.features(), []);
  const [d, setD] = useState<SurveyDraft>(() =>
    existing
      ? {
          feature_route: existing.feature_route,
          focus: existing.focus || "",
          title_en: existing.title_en,
          title_fr: existing.title_fr,
          intro_en: existing.intro_en || "",
          intro_fr: existing.intro_fr || "",
          questions: existing.questions.map((q) => ({ ...q, options: q.options || [], required: q.required !== false })),
          closes_on: existing.closes_on,
          drafted_by_ai: existing.drafted_by_ai,
        }
      : emptyDraft(),
  );
  const [find, setFind] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const frozen = !!existing && existing.status !== "DRAFT";

  const set = <K extends keyof SurveyDraft>(k: K, v: SurveyDraft[K]) => setD((p) => ({ ...p, [k]: v }));
  const setQ = (i: number, patch: Partial<Question>) =>
    setD((p) => ({ ...p, questions: p.questions.map((q, k) => (k === i ? { ...q, ...patch } : q)) }));

  const list = useMemo(() => features.data || [], [features.data]);
  const picked = list.find((f) => f.route === d.feature_route) || null;
  const shown = useMemo(() => {
    const t = find.trim().toLowerCase();
    if (!t) return list;
    return list.filter((f) => [f.title, f.title_fr, f.route, f.purpose].some((x) => (x || "").toLowerCase().includes(t)));
  }, [list, find]);

  const draftWithAi = async () => {
    if (!d.feature_route) return setError("Pick the feature first.");
    setError(null);
    setDrafting(true);
    try {
      const r = await feedbackApi.draft({ feature_route: d.feature_route, focus: d.focus });
      setD((p) => ({
        ...p,
        title_en: r.title_en,
        title_fr: r.title_fr,
        intro_en: r.intro_en,
        intro_fr: r.intro_fr,
        questions: renumber(r.questions.map((q) => ({ ...q, options: q.options || [], required: q.required !== false }))),
        drafted_by_ai: r.drafted_by_ai,
      }));
      toast(r.ai ? "Drafted with AI. Read and edit before sending." : "No AI answered: these are the starter questions to edit.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrafting(false);
    }
  };

  const save = async () => {
    const problem = frozen ? null : problemsOf(d);
    if (problem) return setError(problem);
    setError(null);
    setSaving(true);
    try {
      const clean: SurveyDraft = {
        ...d,
        questions: renumber(d.questions).map((q) => ({
          ...q,
          options: q.type === "choice" ? q.options.filter((o) => o.en.trim() && o.fr.trim()) : [],
        })),
      };
      const saved = existing
        ? await feedbackApi.update(
            existing.survey_id,
            frozen
              ? { title_en: d.title_en, title_fr: d.title_fr, intro_en: d.intro_en, intro_fr: d.intro_fr, closes_on: d.closes_on }
              : {
                  title_en: clean.title_en,
                  title_fr: clean.title_fr,
                  intro_en: clean.intro_en,
                  intro_fr: clean.intro_fr,
                  focus: clean.focus,
                  questions: clean.questions,
                  closes_on: clean.closes_on,
                },
          )
        : await feedbackApi.create(clean);
      toast(existing ? "Questionnaire saved" : "Draft saved. Send it when you are ready.");
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={existing ? "Edit Questionnaire" : "New Questionnaire"}
      onClose={onClose}
      maxWidth={860}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {existing ? "Save Changes" : "Save Draft"}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {!existing && (
          <Field label="Feature" hint="The screen the questions are about. The AI reads its purpose and its Help Center chapter.">
            {features.loading ? (
              <Loading />
            ) : features.error ? (
              <div className="empty">Couldn’t load the features: {features.error.message}</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <input
                  className="search"
                  placeholder="Find a screen, for example Mail"
                  aria-label="Find a feature"
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                />
                <select
                  aria-label="Feature"
                  value={d.feature_route}
                  onChange={(e) => set("feature_route", e.target.value)}
                  size={Math.min(8, Math.max(3, shown.length))}
                >
                  {shown.map((f) => (
                    <option key={f.route} value={f.route}>
                      {f.title} · {f.title_fr} ({f.route})
                    </option>
                  ))}
                </select>
                {picked && <div className="muted" style={{ fontSize: 12.5 }}>{picked.purpose}</div>}
              </div>
            )}
          </Field>
        )}
        {existing && (
          <div className="muted" style={{ fontSize: 13 }}>
            About <b>{existing.feature_title}</b> ({existing.feature_route})
          </div>
        )}

        {!frozen && (
          <Field label="What Do You Want to Learn?" hint="In your own words. The AI writes the questions around it.">
            <textarea
              rows={3}
              maxLength={QUESTION_LIMITS.focus}
              value={d.focus}
              onChange={(e) => set("focus", e.target.value)}
              placeholder="For example: is sending from info@ reliable now, and what still gets in the way?"
            />
          </Field>
        )}
        {!frozen && (
          <div className="row" style={{ gap: 8 }}>
            <Button onClick={() => void draftWithAi()} loading={drafting} disabled={!d.feature_route}>
              <Sparkles size={15} aria-hidden="true" /> {d.questions.length ? "Draft Again with AI" : "Draft with AI"}
            </Button>
            {d.drafted_by_ai && <span className="muted" style={{ fontSize: 12 }}>Drafted with AI</span>}
          </div>
        )}

        <div className="grid2">
          <Field label="Title (English)">
            <input maxLength={QUESTION_LIMITS.title} value={d.title_en} onChange={(e) => set("title_en", e.target.value)} />
          </Field>
          <Field label="Title (French)">
            <input maxLength={QUESTION_LIMITS.title} value={d.title_fr} onChange={(e) => set("title_fr", e.target.value)} />
          </Field>
          <Field label="Introduction (English)">
            <textarea rows={2} maxLength={QUESTION_LIMITS.intro} value={d.intro_en} onChange={(e) => set("intro_en", e.target.value)} />
          </Field>
          <Field label="Introduction (French)">
            <textarea rows={2} maxLength={QUESTION_LIMITS.intro} value={d.intro_fr} onChange={(e) => set("intro_fr", e.target.value)} />
          </Field>
        </div>

        {frozen ? (
          <div className="muted" style={{ fontSize: 12.5 }}>The questions no longer change: people are answering them.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {d.questions.map((q, i) => (
              <QuestionEditor
                key={q.id + i}
                n={i + 1}
                q={q}
                onChange={(patch) => setQ(i, patch)}
                onRemove={() => set("questions", renumber(d.questions.filter((_, k) => k !== i)))}
              />
            ))}
            {d.questions.length < QUESTION_LIMITS.questions && (
              <div>
                <Button
                  size="sm"
                  onClick={() => set("questions", renumber([...d.questions, blankQuestion(d.questions.length + 1)]))}
                >
                  <Plus size={14} aria-hidden="true" /> Add Question
                </Button>
              </div>
            )}
          </div>
        )}

        <Field label="Last Day for Answers" hint="Optional. After this day the questionnaire closes by itself.">
          <DateField value={d.closes_on || ""} onChange={(v) => set("closes_on", v || null)} aria-label="Last day for answers" />
        </Field>

        {error && <div role="alert" style={{ fontSize: 13, color: "var(--bad)" }}>{error}</div>}
      </div>
    </Modal>
  );
}

function QuestionEditor({
  n,
  q,
  onChange,
  onRemove,
}: {
  n: number;
  q: Question;
  onChange: (patch: Partial<Question>) => void;
  onRemove: () => void;
}) {
  const setType = (type: QuestionType) =>
    onChange({
      type,
      options: type === "choice" ? (q.options.length ? q.options : [{ en: "", fr: "" }, { en: "", fr: "" }]) : [],
    });
  const setOption = (k: number, patch: Partial<{ en: string; fr: string }>) =>
    onChange({ options: q.options.map((o, j) => (j === k ? { ...o, ...patch } : o)) });

  return (
    <div className="card" style={{ padding: 12 }}>
      <div className="between" style={{ marginBottom: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <b>Question {n}</b>
          <select aria-label={`Question ${n} answer type`} value={q.type} onChange={(e) => setType(e.target.value as QuestionType)} style={{ width: "auto" }}>
            {QUESTION_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>
          <label className="row" style={{ gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={q.required} onChange={(e) => onChange({ required: e.target.checked })} />
            Required
          </label>
        </div>
        <Button size="sm" variant="ghost" onClick={onRemove} aria-label={`Remove question ${n}`}>
          <Trash2 size={14} aria-hidden="true" />
        </Button>
      </div>
      <div className="grid2">
        <input
          aria-label={`Question ${n} in English`}
          placeholder="In English"
          maxLength={QUESTION_LIMITS.question}
          value={q.en}
          onChange={(e) => onChange({ en: e.target.value })}
        />
        <input
          aria-label={`Question ${n} in French`}
          placeholder="En français"
          maxLength={QUESTION_LIMITS.question}
          value={q.fr}
          onChange={(e) => onChange({ fr: e.target.value })}
        />
      </div>
      {q.type === "choice" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
          {q.options.map((o, k) => (
            <div key={k} className="row" style={{ gap: 6 }}>
              <input
                aria-label={`Question ${n} answer ${k + 1} in English`}
                placeholder={`Answer ${k + 1}`}
                maxLength={QUESTION_LIMITS.option}
                value={o.en}
                onChange={(e) => setOption(k, { en: e.target.value })}
              />
              <input
                aria-label={`Question ${n} answer ${k + 1} in French`}
                placeholder={`Réponse ${k + 1}`}
                maxLength={QUESTION_LIMITS.option}
                value={o.fr}
                onChange={(e) => setOption(k, { fr: e.target.value })}
              />
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove answer ${k + 1}`}
                disabled={q.options.length <= 2}
                onClick={() => onChange({ options: q.options.filter((_, j) => j !== k) })}
              >
                <Trash2 size={14} aria-hidden="true" />
              </Button>
            </div>
          ))}
          {q.options.length < QUESTION_LIMITS.options && (
            <div>
              <Button size="sm" variant="ghost" onClick={() => onChange({ options: [...q.options, { en: "", fr: "" }] })}>
                <Plus size={14} aria-hidden="true" /> Add Answer
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
