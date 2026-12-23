/**
 * Feature Feedback (platform migration 0149; owner's decisions, 21/12/2026).
 *
 * Instead of typing the same three questions in a chat to each person, Praxis
 * writes one short questionnaire about a feature, the AI drafts its questions
 * in English and French, and it goes to organisations (one link each) and to
 * people there by name. They answer on their own Support & Feedback page, in
 * their app's language; the answers come back here, named, with a count per
 * question and the AI's reading of them.
 *
 *   /feedback          the questionnaires
 *   /feedback?id=<id>  one of them: its answers, its people, its links
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, BellRing, CopyPlus, Lock, Pencil, Send, Sparkles, Trash2, Unlock } from "lucide-react";
import { Button, Card, ConfirmModal, Empty, Loading, PageHeader, Pill } from "@/components/ui";
import { Segmented } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import { can } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { useAsync } from "@/lib/useAsync";
import {
  feedbackApi,
  LANGUAGE_LABEL,
  QUESTION_TYPES,
  STATE_LABEL,
  STATE_TONE,
  type Language,
  type Question,
  type Survey,
  type SurveyRow,
  type Tally,
} from "@/lib/feedback-api";
import { SurveyEditor } from "./feedback/SurveyEditor";
import { CopyLinks, SendModal } from "./feedback/SendModal";
import { useCopyLink } from "@/lib/copy-link";

const typeLabel = (t: string) => QUESTION_TYPES.find((x) => x.value === t)?.label || t;

export function Feedback() {
  const [params, setParams] = useSearchParams();
  const open = params.get("id");
  const go = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("id", id);
    else next.delete("id");
    setParams(next);
  };
  return open ? <SurveyDetail id={open} onBack={() => go(null)} onOpen={go} /> : <SurveyList onOpen={go} />;
}

function SurveyList({ onOpen }: { onOpen: (id: string) => void }) {
  const { data, loading, error, reload } = useAsync<SurveyRow[]>(() => feedbackApi.list(), []);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState("");
  const canWrite = can("support.write");
  const rows = useMemo(() => {
    const f = q.trim().toLowerCase();
    return (data || []).filter(
      (r) => !f || [r.title_en, r.title_fr, r.feature_title, r.feature_route].some((x) => (x || "").toLowerCase().includes(f)),
    );
  }, [data, q]);

  return (
    <>
      <PageHeader
        title="Feature Feedback"
        desc="Short questionnaires about one feature, drafted with AI in English and French, answered on each person's Support & Feedback page."
        actions={canWrite && <Button variant="primary" onClick={() => setCreating(true)}>New Questionnaire</Button>}
      />
      {loading ? (
        <Loading />
      ) : error ? (
        <Empty>Couldn’t load the questionnaires: {error.message}</Empty>
      ) : !data || data.length === 0 ? (
        <Empty
          title="No questionnaires yet"
          action={canWrite && <Button variant="primary" onClick={() => setCreating(true)}>New Questionnaire</Button>}
        >
          Ask the people who use a feature how it is going.
        </Empty>
      ) : (
        <>
          <div className="toolbar">
            <input className="search" placeholder="Search questionnaires" aria-label="Search questionnaires" value={q} onChange={(e) => setQ(e.target.value)} />
            <span className="muted">{rows.length} of {data.length}</span>
          </div>
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Questionnaire</th>
                  <th>Feature</th>
                  <th>State</th>
                  <th>Organisations</th>
                  <th>Answers</th>
                  <th>Sent</th>
                  <th>Last Day</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.survey_id} className="clk" onClick={() => onOpen(r.survey_id)}>
                    <td>
                      <button
                        type="button"
                        className="btn-link"
                        style={{ color: "var(--ink)", fontSize: 14 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(r.survey_id);
                        }}
                      >
                        {r.title_en}
                      </button>
                      <div className="muted" style={{ fontSize: 12 }}>{r.question_count} questions</div>
                    </td>
                    <td>{r.feature_title}</td>
                    <td><Pill tone={STATE_TONE[r.state]}>{STATE_LABEL[r.state]}</Pill></td>
                    <td className="num">{r.organisations}</td>
                    <td className="num">{r.responses}{r.people ? ` of ${r.people} named` : ""}</td>
                    <td>{fmtDate(r.sent_at)}</td>
                    <td>{fmtDate(r.closes_on)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {creating && (
        <SurveyEditor
          onClose={() => setCreating(false)}
          onSaved={(s) => {
            setCreating(false);
            reload();
            onOpen(s.survey_id);
          }}
        />
      )}
    </>
  );
}

function SurveyDetail({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const { toast } = useToast();
  const copyLink = useCopyLink();
  const { data, loading, error, reload } = useAsync<Survey>(() => feedbackApi.get(id), [id]);
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  const [confirm, setConfirm] = useState<"delete" | "close" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lang, setLang] = useState<"en" | "fr">("en");
  const canWrite = can("support.write");

  if (loading && !data) return <Loading />;
  if (error || !data) {
    return (
      <>
        <Button variant="ghost" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" /> All Questionnaires</Button>
        <Empty>Couldn’t load this questionnaire: {error ? error.message : "not found"}</Empty>
      </>
    );
  }
  const s = data;
  const waiting = s.recipients.filter((r) => !r.answered).length;

  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await fn();
      toast(done);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "bad");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div style={{ marginBottom: 8 }}>
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft size={15} aria-hidden="true" /> All Questionnaires</Button>
      </div>
      <PageHeader
        title={s.title_en}
        sub={
          <span className="row" style={{ gap: 8 }}>
            <Pill tone={STATE_TONE[s.state]}>{STATE_LABEL[s.state]}</Pill>
            <span>{s.feature_title}</span>
            {s.closes_on && <span className="muted">Last day {fmtDate(s.closes_on)}</span>}
          </span>
        }
        actions={
          canWrite && (
            <>
              {s.state !== "CLOSED" && (
                <Button variant="primary" onClick={() => setSending(true)}>
                  <Send size={15} aria-hidden="true" /> {s.status === "DRAFT" ? "Send" : "Send to More"}
                </Button>
              )}
              {s.state === "OPEN" && waiting > 0 && (
                <Button loading={busy === "remind"} onClick={() => void run("remind", () => feedbackApi.remind(s.survey_id), `Reminded the people who have not answered`)}>
                  <BellRing size={15} aria-hidden="true" /> Remind {waiting}
                </Button>
              )}
              <Button onClick={() => setEditing(true)} aria-label="Edit">
                <Pencil size={15} aria-hidden="true" /> Edit
              </Button>
              {s.state === "OPEN" && (
                <Button onClick={() => setConfirm("close")}><Lock size={15} aria-hidden="true" /> Close</Button>
              )}
              {s.state === "CLOSED" && (
                <Button loading={busy === "reopen"} onClick={() => void run("reopen", () => feedbackApi.update(s.survey_id, { status: "OPEN" }), "Reopened")}>
                  <Unlock size={15} aria-hidden="true" /> Reopen
                </Button>
              )}
              {s.status !== "DRAFT" && (
                <Button
                  loading={busy === "copy"}
                  onClick={async () => {
                    setBusy("copy");
                    try {
                      const copy = await feedbackApi.copy(s.survey_id);
                      toast("A new draft with the same questions");
                      onOpen(copy.survey_id);
                    } catch (e) {
                      toast(e instanceof Error ? e.message : String(e), "bad");
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  <CopyPlus size={15} aria-hidden="true" /> Ask Again
                </Button>
              )}
              {s.status === "DRAFT" && (
                <Button variant="danger" onClick={() => setConfirm("delete")}><Trash2 size={15} aria-hidden="true" /> Delete</Button>
              )}
            </>
          )
        }
      />

      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {s.status !== "DRAFT" && (
          <Card
            title="Answers"
            about="Every answer is named, so you can follow up. Written answers are shown in the language they were given."
            actions={<span className="muted">{s.responses.length} {s.responses.length === 1 ? "answer" : "answers"}</span>}
          >
            {s.responses.length === 0 ? (
              <div className="muted">No answers yet.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {s.questions.map((q, i) => (
                  <TallyView key={q.id} n={i + 1} q={q} t={s.tally[i]} />
                ))}
              </div>
            )}
          </Card>
        )}

        {s.status !== "DRAFT" && (
          <Card
            title="AI Reading"
            about="The AI reads the counts and the written answers, without people's names, and says what works, what hurts and who to follow up."
            actions={
              canWrite &&
              s.responses.length > 0 && (
                <Button size="sm" loading={busy === "summary"} onClick={() => void run("summary", () => feedbackApi.summarise(s.survey_id), "Read")}>
                  <Sparkles size={14} aria-hidden="true" /> {s.summary ? "Read Again" : "Read the Answers"}
                </Button>
              )
            }
          >
            {s.summary ? (
              <>
                <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.55 }}>{s.summary}</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                  {fmtDateTime(s.summary_at)}, from {s.summary_count} {s.summary_count === 1 ? "answer" : "answers"}
                  {s.summary_count !== s.responses.length ? `. ${s.responses.length - (s.summary_count || 0)} more since: read again.` : ""}
                </div>
              </>
            ) : (
              <div className="muted">{s.responses.length ? "Not read yet." : "Waiting for the first answers."}</div>
            )}
          </Card>
        )}

        {s.organisations.length > 0 && (
          <Card title="Organisations and Links" about="Copy an organisation's link into a chat or an email, in the language its readers should see. Anyone signed in there can open it and answer once." flush>
            <div className="tbl-wrap" style={{ border: "none" }}>
              <table>
                <thead>
                  <tr><th>Organisation</th><th>Named</th><th>Answers</th><th>Link</th></tr>
                </thead>
                <tbody>
                  {s.organisations.map((o) => (
                    <tr key={o.tenant_id}>
                      <td><b>{o.name}</b> <span className="muted mono">{o.slug}</span></td>
                      <td className="num">{o.people}</td>
                      <td className="num">{o.answered}</td>
                      <td>
                        {o.link ? (
                          <CopyLinks link={o.link} name={o.name} onCopy={(l) => void copyLink(l)} />
                        ) : (
                          <span className="muted">No address yet</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {s.recipients.length > 0 && (
          <Card
            title="People"
            about="The people named by Praxis or forwarded by an admin of their organisation. Each is asked in their language, everywhere: the email, the bell and the questionnaire. Someone named before a language was picked reads their organisation's default until you pick one; Remind then sends them the full email with the link."
            flush
          >
            <div className="tbl-wrap" style={{ border: "none" }}>
              <table>
                <thead>
                  <tr><th>Person</th><th>Organisation</th><th>Language</th><th>Asked By</th><th>Asked</th><th>Reminded</th><th>Answered</th></tr>
                </thead>
                <tbody>
                  {s.recipients.map((r) => (
                    <tr key={`${r.tenant_id}:${r.email}`}>
                      <td>{r.full_name || r.email}<div className="muted" style={{ fontSize: 12 }}>{r.email}</div></td>
                      <td className="mono">{r.tenant_slug}</td>
                      <td>
                        {canWrite && !r.answered && s.state === "OPEN" ? (
                          <span className="row" style={{ gap: 6 }}>
                            <Segmented
                              label={`Language for ${r.full_name || r.email}`}
                              value={r.language || ("" as Language)}
                              options={[["en", LANGUAGE_LABEL.en], ["fr", LANGUAGE_LABEL.fr]] as const}
                              onChange={(language) =>
                                void run(
                                  `lang:${r.email}`,
                                  () => feedbackApi.setLanguage(s.survey_id, { organisation: r.tenant_slug, email: r.email, language }),
                                  `${r.full_name || r.email} is asked in ${LANGUAGE_LABEL[language]}`,
                                )
                              }
                            />
                            {!r.language && <span className="muted" style={{ fontSize: 12 }}>Not picked</span>}
                          </span>
                        ) : r.language ? (
                          LANGUAGE_LABEL[r.language]
                        ) : (
                          <span className="muted">Organisation default</span>
                        )}
                      </td>
                      <td>{r.invited_by === "PRAXIS" ? "Praxis" : `Forwarded by ${r.invited_by}`}</td>
                      <td>{fmtDate(r.invited_at)}{r.emailed ? ", by email" : ""}</td>
                      <td>{r.reminders ? `${r.reminders}, last ${fmtDate(r.reminded_at)}` : "—"}</td>
                      <td>{r.answered ? <Pill tone="ok">Answered</Pill> : <Pill tone="mute">Waiting</Pill>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <Card
          title="Questions"
          actions={
            <Segmented label="Language" value={lang} options={[["en", "English"], ["fr", "Français"]] as const} onChange={setLang} />
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <b>{lang === "fr" ? s.title_fr : s.title_en}</b>
              {(lang === "fr" ? s.intro_fr : s.intro_en) && (
                <div className="muted" style={{ fontSize: 13 }}>{lang === "fr" ? s.intro_fr : s.intro_en}</div>
              )}
            </div>
            <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8 }}>
              {s.questions.map((q) => (
                <li key={q.id}>
                  {lang === "fr" ? q.fr : q.en}
                  <span className="muted" style={{ fontSize: 12 }}> · {typeLabel(q.type)}{q.required ? "" : ", optional"}</span>
                  {q.type === "choice" && (
                    <div className="muted" style={{ fontSize: 12.5 }}>{q.options.map((o) => (lang === "fr" ? o.fr : o.en)).join(" / ")}</div>
                  )}
                </li>
              ))}
            </ol>
            <div className="muted" style={{ fontSize: 12 }}>
              Written by {s.created_by_label || "Praxis"} on {fmtDate(s.created_at)}{s.drafted_by_ai ? ", drafted with AI" : ""}
              {s.focus ? `. To learn: ${s.focus}` : ""}
            </div>
          </div>
        </Card>
      </div>

      {editing && (
        <SurveyEditor existing={s} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />
      )}
      {sending && <SendModal survey={s} onClose={() => { setSending(false); reload(); }} onSent={() => undefined} />}
      {confirm === "delete" && (
        <ConfirmModal
          title="Delete This Draft?"
          body="Nobody received it, so nothing is lost but the draft."
          confirmLabel="Delete Draft"
          danger
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await feedbackApi.remove(s.survey_id);
            toast("Draft deleted");
            onBack();
          }}
        />
      )}
      {confirm === "close" && (
        <ConfirmModal
          title="Close This Questionnaire?"
          body="No more answers are taken. The answers already given stay, and you can reopen it."
          confirmLabel="Close"
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await feedbackApi.update(s.survey_id, { status: "CLOSED" });
            toast("Closed");
            reload();
          }}
        />
      )}
    </>
  );
}

/** One question's answers, added up. */
function TallyView({ n, q, t }: { n: number; q: Question; t: Tally | undefined }) {
  if (!t) return null;
  const total = Math.max(t.answered, 1);
  const bar = (count: number, label: string, key: string | number) => (
    <div key={key} className="meter" style={{ marginBottom: 6 }}>
      <div className="meta"><span>{label}</span><b>{count}</b></div>
      <div className="track"><div className="fill" style={{ width: `${(count / total) * 100}%` }} /></div>
    </div>
  );
  return (
    <div>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>
        {n}. {q.en}
        <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}> · {t.answered} answered</span>
      </div>
      {t.type === "rating" && (
        <>
          <div style={{ fontSize: 13, marginBottom: 6 }}>Average <b>{t.average ?? "—"}</b> of 5</div>
          {[5, 4, 3, 2, 1].map((star) => bar(t.spread[star - 1], "★".repeat(star), star))}
        </>
      )}
      {t.type === "yes_no" && (
        <>
          {bar(t.yes, "Yes", "yes")}
          {bar(t.no, "No", "no")}
        </>
      )}
      {t.type === "choice" && q.options.map((o, k) => bar(t.counts[k] || 0, o.en, k))}
      {t.type === "text" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {t.texts.map((x, k) => (
            <div key={k} style={{ borderLeft: "3px solid var(--line-strong)", paddingLeft: 10 }}>
              <div style={{ fontSize: 14, whiteSpace: "pre-wrap" }}>{x.text}</div>
              <div className="muted" style={{ fontSize: 12 }}>{x.name}, {x.organisation}{x.lang === "fr" ? ", in French" : ""}</div>
            </div>
          ))}
          {!t.texts.length && <div className="muted">No written answers.</div>}
        </div>
      )}
    </div>
  );
}
