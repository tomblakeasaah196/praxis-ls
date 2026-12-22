/**
 * Send a questionnaire (Feature Feedback, platform 0149 and 0150; owner's
 * decisions, 21 and 22/12/2026).
 *
 * Two ways at once: every organisation picked gets ONE link, which anyone
 * signed in there can open to answer (copy it into a chat, in English or in
 * French), and the people ticked in it are told by name, in the bell, by push
 * and, with the box ticked, by an email that carries the link and the
 * questions. Each person ticked is asked in the language picked on their row,
 * and that language follows them: the email, the bell, the questionnaire
 * itself. Sending again later adds organisations or people; nobody already
 * told is told twice (Remind is for that).
 */
import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { Button, Field, Loading, Modal, Pill } from "@/components/ui";
import { Segmented } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import { platform } from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { feedbackApi, LANGUAGE_LABEL, linkIn, type Language, type Person, type SendResult, type Survey } from "@/lib/feedback-api";
import type { TenantListRow } from "@/lib/types";
import { copyLink } from "@/lib/copy-link";

/** Who is ticked in one organisation, and the language each is asked in. */
type Picked = Record<string, Language>;

const LANGUAGES = [["en", LANGUAGE_LABEL.en], ["fr", LANGUAGE_LABEL.fr]] as const;

function PeopleOf({
  slug,
  already,
  picked,
  language,
  onChange,
}: {
  slug: string;
  already: Set<string>;
  picked: Picked;
  language: Language;
  onChange: (next: Picked) => void;
}) {
  const people = useAsync<Person[]>(() => feedbackApi.people(slug), [slug]);
  const rows = (people.data || []).filter((p) => !already.has(p.email.toLowerCase()));
  const toggle = (id: string) => {
    const next = { ...picked };
    if (next[id]) delete next[id];
    else next[id] = language;
    onChange(next);
  };
  // Picking a group keeps the language already chosen for anyone in it.
  const only = (ids: string[]) => onChange(Object.fromEntries(ids.map((id) => [id, picked[id] || language])));
  if (people.loading) return <Loading label="Loading people" />;
  if (people.error) return <div className="muted">Couldn’t load the people: {people.error.message}</div>;
  if (!rows.length) return <div className="muted" style={{ fontSize: 13 }}>Nobody left to name here.</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <div className="row" style={{ gap: 6 }}>
        <Button size="sm" variant="ghost" onClick={() => only(rows.filter((p) => p.is_admin).map((p) => p.user_id))}>
          Admins Only
        </Button>
        <Button size="sm" variant="ghost" onClick={() => only(rows.map((p) => p.user_id))}>Everyone</Button>
        <Button size="sm" variant="ghost" onClick={() => onChange({})}>Nobody</Button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 220, overflowY: "auto" }}>
        {rows.map((p) => {
          const lang = picked[p.user_id];
          return (
            <div key={p.user_id} className="between" style={{ gap: 8, minHeight: 32 }}>
              <label className="row" style={{ gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={!!lang} onChange={() => toggle(p.user_id)} />
                <span>{p.full_name || p.email}</span>
                <span className="muted">{p.email}</span>
                {p.is_admin && <Pill tone="info">Admin</Pill>}
              </label>
              {lang && (
                <Segmented
                  label={`Language for ${p.full_name || p.email}`}
                  value={lang}
                  options={LANGUAGES}
                  onChange={(v) => onChange({ ...picked, [p.user_id]: v })}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Copy an organisation's link, in English or in French. */
export function CopyLinks({ link, name, onCopy }: { link: string; name: string; onCopy: (link: string) => void }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      {LANGUAGES.map(([lang]) => {
        const text = lang === "en" ? "Copy English Link" : "Copy French Link";
        return (
          <Button key={lang} size="sm" onClick={() => onCopy(linkIn(link, lang))} aria-label={`${text} for ${name}`}>
            <Copy size={14} aria-hidden="true" /> {text}
          </Button>
        );
      })}
    </span>
  );
}

export function SendModal({ survey, onClose, onSent }: { survey: Survey; onClose: () => void; onSent: (s: Survey) => void }) {
  const { toast } = useToast();
  const tenants = useAsync<TenantListRow[]>(() => platform.tenants() as Promise<TenantListRow[]>, []);
  const [find, setFind] = useState("");
  const [orgs, setOrgs] = useState<string[]>(() => survey.organisations.map((o) => o.slug));
  const [people, setPeople] = useState<Record<string, Picked>>({});
  const [language, setLanguage] = useState<Language>("fr");
  const [email, setEmail] = useState(true);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);

  // Organisations already sent to stay listed; the ones live today come first.
  const list = useMemo(() => {
    const t = find.trim().toLowerCase();
    return (tenants.data || [])
      .filter((x) => !["ARCHIVED", "SUSPENDED"].includes(String(x.status)))
      .filter((x) => !t || x.display_name.toLowerCase().includes(t) || x.slug.includes(t))
      .sort((a, b) => Number(b.is_live) - Number(a.is_live) || a.display_name.localeCompare(b.display_name));
  }, [tenants.data, find]);

  const alreadyBySlug = useMemo(() => {
    const m: Record<string, Set<string>> = {};
    for (const r of survey.recipients) (m[r.tenant_slug] ||= new Set()).add(r.email.toLowerCase());
    return m;
  }, [survey.recipients]);

  const nameOf = (slug: string) => (tenants.data || []).find((t) => t.slug === slug)?.display_name || slug;
  const toggleOrg = (slug: string) => setOrgs((p) => (p.includes(slug) ? p.filter((s) => s !== slug) : [...p, slug]));
  const countOf = (slug: string) => Object.keys(people[slug] || {}).length;
  const named = orgs.reduce((n, slug) => n + countOf(slug), 0);

  // Organisations that were already sent to and got nobody new need no call.
  const fresh = orgs.filter((s) => !survey.organisations.some((o) => o.slug === s) || countOf(s) > 0);

  const send = async () => {
    if (!fresh.length) return toast("Pick an organisation, or name someone new.", "bad");
    setSending(true);
    try {
      const out = await feedbackApi.send(survey.survey_id, {
        organisations: fresh.map((slug) => ({
          slug,
          people: Object.entries(people[slug] || {}).map(([user_id, lang]) => ({ user_id, language: lang })),
        })),
        email,
      });
      setResult(out);
      onSent(out.survey);
      const told = out.sent.reduce((n, s) => n + s.told, 0);
      toast(told ? `Sent. ${told} ${told === 1 ? "person was" : "people were"} told.` : "Sent. Copy each link to share it.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "The questionnaire could not be sent", "bad");
    } finally {
      setSending(false);
    }
  };

  if (result) {
    return (
      <Modal title="Sent" onClose={onClose} maxWidth={720} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {result.sent.map((s) => (
            <div key={s.slug} className="card" style={{ padding: 12 }}>
              <div className="between">
                <b>{s.name}</b>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  {s.told} told{s.not_found ? `, ${s.not_found} not reached` : ""}
                </span>
              </div>
              {s.link ? (
                <div className="row" style={{ gap: 8, marginTop: 6 }}>
                  <input readOnly value={s.link} aria-label={`Link for ${s.name}`} onFocus={(e) => e.currentTarget.select()} />
                  <CopyLinks link={s.link} name={s.name} onCopy={(l) => void copyLink(l, toast)} />
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 12.5 }}>This organisation has no address yet.</div>
              )}
            </div>
          ))}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={`Send: ${survey.title_en}`}
      onClose={onClose}
      maxWidth={760}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={sending}>Cancel</Button>
          <Button variant="primary" loading={sending} disabled={!fresh.length} onClick={() => void send()}>
            {named ? `Send and Tell ${named} ${named === 1 ? "Person" : "People"}` : "Send"}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Field label="Organisations" hint="Each gets one link. Anyone signed in there can open it and answer once.">
          {tenants.loading ? (
            <Loading />
          ) : tenants.error ? (
            <div className="muted">Couldn’t load the organisations: {tenants.error.message}</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <input className="search" placeholder="Find an organisation" aria-label="Find an organisation" value={find} onChange={(e) => setFind(e.target.value)} />
              <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 160, overflowY: "auto" }}>
                {list.map((t) => (
                  <label key={t.slug} className="row" style={{ gap: 8, fontSize: 13 }}>
                    <input type="checkbox" checked={orgs.includes(t.slug)} onChange={() => toggleOrg(t.slug)} />
                    <span>{t.display_name}</span>
                    <span className="muted mono">{t.slug}</span>
                    {survey.organisations.some((o) => o.slug === t.slug) && <Pill tone="ok">Sent</Pill>}
                  </label>
                ))}
              </div>
            </div>
          )}
        </Field>

        {orgs.length > 0 && (
          <Field label="Language for New People" hint="Each person you tick starts in this language; change it on their row. They are asked in it everywhere: the email, the bell and the questionnaire itself.">
            <div>
              <Segmented label="Language for new people" value={language} options={LANGUAGES} onChange={setLanguage} />
            </div>
          </Field>
        )}

        {orgs.map((slug) => (
          <Field key={slug} label={`People to Tell at ${nameOf(slug)}`} hint="Told in the bell and by push, and by email when the box below is ticked. Leave everyone unticked to only share the link.">
            <PeopleOf
              slug={slug}
              already={alreadyBySlug[slug] || new Set()}
              picked={people[slug] || {}}
              language={language}
              onChange={(next) => setPeople((p) => ({ ...p, [slug]: next }))}
            />
          </Field>
        ))}

        <label className="row" style={{ gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} />
          Email the people named, with the link and the questions, as well as the bell and push
        </label>
      </div>
    </Modal>
  );
}
