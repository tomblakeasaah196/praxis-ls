/**
 * New Purge: pick the organisation, find the record or the person, see what
 * would happen (with a dry run), write the reason, and send it to the CEO.
 * Nothing is deleted here: the request page runs it once the CEO approves.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { platform } from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { fmtDateDmy } from "@/lib/format";
import type { TenantListRow } from "@/lib/types";
import { purge, statusLabel, TYPE_LABEL, type Candidate, type Handover, type Plan, type PurgeType, type SearchHit } from "@/lib/purge";
import { Button, Card, Field, Loading, PageHeader, Pill } from "@/components/ui";
import { Callout, EmptyState, Segmented } from "@/components/blocks";
import { DateField } from "@/components/DateField";
import { useToast } from "@/components/Toast";
import { PlanView } from "./PlanView";

const TYPES: PurgeType[] = ["dossier", "costing", "quotation", "invoice", "person"];

type Hit = SearchHit & { title?: string | null; party?: string | null; file_ref?: string | null; created_at?: string | null; kind?: string | null };

export function NewPurge() {
  const navigate = useNavigate();
  const { fail } = useToast();
  const tenants = useAsync<TenantListRow[]>(() => platform.tenants() as Promise<TenantListRow[]>, []);
  const [slug, setSlug] = useState("");
  const [type, setType] = useState<PurgeType>("costing");
  const [text, setText] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Hit | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [exclude, setExclude] = useState<string[]>([]);
  const [include, setInclude] = useState<string[]>([]);
  const [handover, setHandover] = useState<Handover>({});
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);

  const live = (tenants.data || []).filter((t) => String(t.status).toUpperCase() === "LIVE");

  // A new organisation or type starts over.
  useEffect(() => {
    setHits(null);
    setPicked(null);
    setPlan(null);
  }, [slug, type]);

  // Every change to the selection asks the server again: it decides, not the screen.
  useEffect(() => {
    if (!picked || !slug) return;
    let alive = true;
    setPlanning(true);
    purge
      .preview(slug, { type, id: picked.id, exclude, include, handover })
      .then((p) => alive && setPlan(p))
      .catch((e) => {
        if (!alive) return;
        fail(e);
        setPlan(null);
      })
      .finally(() => alive && setPlanning(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, slug, type, exclude, include, handover]);

  async function find() {
    if (!slug) return;
    setSearching(true);
    try {
      setHits((await purge.search(slug, type, text.trim(), type === "person" ? undefined : from || undefined, type === "person" ? undefined : to || undefined)) as Hit[]);
    } catch (e) {
      fail(e);
    } finally {
      setSearching(false);
    }
  }

  function choose(h: Hit) {
    setExclude([]);
    setInclude([]);
    setHandover({});
    setPlan(null);
    setPicked(h);
  }

  function toggle(c: Candidate) {
    if (c.ticked) {
      setInclude((xs) => xs.filter((k) => k !== c.key));
      setExclude((xs) => [...new Set([...xs, c.key])]);
    } else {
      setExclude((xs) => xs.filter((k) => k !== c.key));
      setInclude((xs) => [...new Set([...xs, c.key])]);
    }
  }

  async function send() {
    if (!picked || !plan) return;
    setSending(true);
    try {
      const r = await purge.request(slug, { type, id: picked.id, exclude, include, handover }, reason.trim());
      navigate(`/purge/requests/${r.purge_id}`);
    } catch (e) {
      fail(e);
      setSending(false);
    }
  }

  const ready = !!plan && !planning && plan.blockers.length === 0 && (!plan.dry_run || plan.dry_run.ok || !!plan.dry_run.skipped) && reason.trim().length >= 10;

  return (
    <>
      <PageHeader
        title="New Purge"
        desc="Nothing is deleted from this page. Sending the request emails the organisation's CEO an Approve link; the purge runs from its own page once they approve, with your password and a code sent to your email."
        actions={<Link to="/purge">Back to Purge</Link>}
      />
      <div className="stack" style={{ gap: 16 }}>
        <Card title="Find It">
          <div className="stack" style={{ gap: 14 }}>
            <div className="form-grid">
              <Field label="Organisation">
                <select value={slug} onChange={(e) => setSlug(e.target.value)} disabled={tenants.loading}>
                  <option value="">Choose an organisation</option>
                  {live.map((t) => <option key={t.slug} value={t.slug}>{t.display_name}</option>)}
                </select>
              </Field>
            </div>
            <Segmented label="Record Type" value={type} onChange={setType} options={TYPES.map((t) => [t, TYPE_LABEL[t]] as const)} />
            <form
              className="row"
              style={{ gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}
              onSubmit={(e) => {
                e.preventDefault();
                void find();
              }}
            >
              <div style={{ flex: "1 1 260px" }}>
                <Field label="Search">
                  <input value={text} onChange={(e) => setText(e.target.value)} placeholder={type === "person" ? "Name, email or staff number" : "Number, file, client"} />
                </Field>
              </div>
              {type !== "person" && (
                <>
                  <div>
                    <Field label="From"><DateField value={from} onChange={setFrom} /></Field>
                  </div>
                  <div>
                    <Field label="To"><DateField value={to} onChange={setTo} /></Field>
                  </div>
                </>
              )}
              <Button type="submit" variant="primary" loading={searching} disabled={!slug}>Search</Button>
            </form>
            {hits && (hits.length === 0 ? (
              <EmptyState icon={Search} title="Nothing found" />
            ) : (
              <div className="tbl-wrap">
                <table>
                  <thead><tr><th>{TYPE_LABEL[type]}</th><th>Detail</th><th>Status</th><th>Created</th><th></th></tr></thead>
                  <tbody>
                    {hits.map((h) => (
                      <tr key={h.id} aria-selected={picked?.id === h.id}>
                        <td className="mono">{type === "person" ? h.number || h.staff_no || "No email" : h.number || h.label || h.id.slice(0, 8)}</td>
                        <td>{[type === "person" ? h.label : h.title, h.party, h.file_ref, h.kind].filter(Boolean).join(" · ")}</td>
                        <td>
                          {h.status && <Pill tone="mute">{statusLabel(h.status)}</Pill>}
                          {type === "person" && h.has_login === false && <> <Pill tone="info">No Sign-In</Pill></>}
                        </td>
                        <td className="dim">{fmtDateDmy(h.created_at || h.date || null)}</td>
                        <td style={{ textAlign: "right" }}>
                          <Button size="sm" variant={picked?.id === h.id ? "primary" : "default"} onClick={() => choose(h)}>
                            {picked?.id === h.id ? "Chosen" : "Choose"}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </Card>

        {picked && (planning && !plan ? <Loading label="Working out what would happen" /> : plan && (
          <>
            <PlanView
              plan={plan}
              onToggle={toggle}
              handover={handover}
              colleagues={plan.colleagues}
              onHandover={(k, v) => setHandover((h) => ({ ...h, [k]: v }))}
            />
            <Card title="Reason and Request">
              <div className="stack" style={{ gap: 12 }}>
                <Field label="Reason" hint="The CEO reads it in the approval email, and it is kept in the log for good. Write it as a full sentence.">
                  <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} />
                </Field>
                {planning && <Callout tone="info">Checking the new selection.</Callout>}
                <div className="row" style={{ gap: 10 }}>
                  <Button variant="primary" onClick={send} loading={sending} disabled={!ready}>Send to the CEO</Button>
                </div>
              </div>
            </Card>
          </>
        ))}
      </div>
    </>
  );
}
