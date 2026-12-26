/**
 * New Purge: pick the organisation, find the record or the person, see what
 * would happen (with a dry run), write the reason, and send it to the CEO.
 * Nothing is deleted here: the request page runs it once the CEO approves.
 *
 * Test clients, suppliers and leads (PRG-07) are ticked several at a time,
 * across the three types, into ONE request, with one choice for their emails.
 * Any other record has the same choice, and starts on keeping them.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { platform } from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { fmtDateDmy } from "@/lib/format";
import type { TenantListRow } from "@/lib/types";
import { isParty, MAIL_LABEL, purge, statusLabel, TYPE_LABEL, type Candidate, type Handover, type MailChoice, type PartyItem, type PartyType, type Plan, type PurgeType, type SearchHit } from "@/lib/purge";
import { Button, Card, Field, Loading, PageHeader, Pill } from "@/components/ui";
import { Select } from "@/components/ui/select";
import { Callout, EmptyState, Segmented } from "@/components/blocks";
import { DateField } from "@/components/DateField";
import { useToast } from "@/components/Toast";
import { PlanView } from "./PlanView";

const TYPES: PurgeType[] = ["dossier", "costing", "quotation", "invoice", "client", "supplier", "lead", "person"];

type Hit = SearchHit & { title?: string | null; party?: string | null; file_ref?: string | null; created_at?: string | null; kind?: string | null };

/** A ticked party: what it is, and the children and related records (un)ticked under it. */
type Ticked = { type: PartyType; id: string; name: string; exclude: string[]; include: string[] };
const keyOf = (t: { type: string; id: string }) => `${t.type}:${t.id}`;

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
  // One record's emails: kept unless the admin says otherwise, each time.
  const [paperMail, setPaperMail] = useState<MailChoice>("unlink");
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);

  // Several parties (PRG-07): the ticked records, their plan, and the email choice.
  const [ticked, setTicked] = useState<Ticked[]>([]);
  const [mail, setMail] = useState<MailChoice>("delete");
  const [batch, setBatch] = useState<Plan | null>(null);
  const party = isParty(type);

  const live = (tenants.data || []).filter((t) => String(t.status).toUpperCase() === "LIVE");

  // A new organisation or type starts over. The ticked parties survive a switch
  // between Client, Supplier and Lead, but not a new organisation.
  useEffect(() => {
    setHits(null);
    setPicked(null);
    setPlan(null);
  }, [slug, type]);
  useEffect(() => {
    setTicked([]);
    setBatch(null);
  }, [slug]);

  const items: PartyItem[] = ticked.map((t) => ({ type: t.type, id: t.id, exclude: t.exclude, include: t.include }));
  const itemsKey = JSON.stringify(items);

  // The ticked parties, planned together, whenever the list or the choice changes.
  useEffect(() => {
    if (!slug || !ticked.length) {
      setBatch(null);
      return;
    }
    let alive = true;
    setPlanning(true);
    purge
      .preview(slug, { items, mail })
      .then((p) => alive && setBatch(p))
      .catch((e) => {
        if (!alive) return;
        fail(e);
        setBatch(null);
      })
      .finally(() => alive && setPlanning(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, itemsKey, mail]);

  /** One record as the server reads it; a person has no emails to choose for. */
  const one = (id: string) => ({ type, id, exclude, include, handover, ...(type === "person" ? {} : { mail: paperMail }) });

  // Every change to the selection asks the server again: it decides, not the screen.
  useEffect(() => {
    if (!picked || !slug || isParty(type)) return;
    let alive = true;
    setPlanning(true);
    purge
      .preview(slug, one(picked.id))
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
  }, [picked, slug, type, exclude, include, handover, paperMail]);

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
    setPaperMail("unlink");
    setPlan(null);
    setPicked(h);
  }

  function tick(h: Hit) {
    const t = type as PartyType;
    const k = keyOf({ type: t, id: h.id });
    setTicked((xs) =>
      xs.some((x) => keyOf(x) === k)
        ? xs.filter((x) => keyOf(x) !== k)
        : [...xs, { type: t, id: h.id, name: h.number || h.title || h.id.slice(0, 8), exclude: [], include: [] }],
    );
  }

/** The other side of a company (its supplier or client record), added as a record of its own. */
  function addSide(c: Candidate) {
    const t = c.type as PartyType;
    const id = c.key.split(":")[1];
    setTicked((xs) => (xs.some((x) => keyOf(x) === keyOf({ type: t, id })) ? xs : [...xs, { type: t, id, name: c.number || c.what, exclude: [], include: [] }]));
  }

  /** A child or related record of one ticked party, (un)ticked. */
  function toggleItem(itemKey: string, c: Candidate) {
    setTicked((xs) =>
      xs.map((x) => {
        if (keyOf(x) !== itemKey) return x;
        return c.ticked
          ? { ...x, include: x.include.filter((k) => k !== c.key), exclude: [...new Set([...x.exclude, c.key])] }
          : { ...x, exclude: x.exclude.filter((k) => k !== c.key), include: [...new Set([...x.include, c.key])] };
      }),
    );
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
    if (party ? !batch : !picked || !plan) return;
    setSending(true);
    try {
      const r = party
        ? await purge.request(slug, { items, mail }, reason.trim())
        : await purge.request(slug, one(picked!.id), reason.trim());
      navigate(`/purge/requests/${r.purge_id}`);
    } catch (e) {
      fail(e);
      setSending(false);
    }
  }

  const shown = party ? batch : plan;
  const ready = !!shown && !planning && shown.blockers.length === 0 && (!shown.dry_run || shown.dry_run.ok || !!shown.dry_run.skipped) && reason.trim().length >= 10;
  const isTicked = (h: Hit) => ticked.some((x) => keyOf(x) === keyOf({ type, id: h.id }));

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
                <Select value={slug} onChange={(e) => setSlug(e.target.value)} disabled={tenants.loading}>
                  <option value="">Choose an organisation</option>
                  {live.map((t) => <option key={t.slug} value={t.slug}>{t.display_name}</option>)}
                </Select>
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
                  <input value={text} onChange={(e) => setText(e.target.value)} placeholder={type === "person" ? "Name, email or staff number" : party ? "Name, reference or email" : "Number, file, client"} />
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
                          {h.also_supplier && <> <Pill tone="info">Also a Supplier</Pill></>}
                          {h.also_client && <> <Pill tone="info">Also a Client</Pill></>}
                        </td>
                        <td className="dim">{fmtDateDmy(h.created_at || h.date || null)}</td>
                        <td style={{ textAlign: "right" }}>
                          {party ? (
                            <Button size="sm" variant={isTicked(h) ? "primary" : "default"} onClick={() => tick(h)} aria-pressed={isTicked(h)}>
                              {isTicked(h) ? "Added" : "Add"}
                            </Button>
                          ) : (
                            <Button size="sm" variant={picked?.id === h.id ? "primary" : "default"} onClick={() => choose(h)}>
                              {picked?.id === h.id ? "Chosen" : "Choose"}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </Card>

        {party && ticked.length > 0 && (
          <Card title={`Chosen (${ticked.length})`} about="Every record here goes in one request: one approval by the CEO, one code, and all of them are deleted together or none is. Each keeps its own line in the log.">
            <div className="stack" style={{ gap: 14 }}>
              <div className="stack" style={{ gap: 6 }}>
                {ticked.map((t) => (
                  <div key={keyOf(t)} className="row" style={{ gap: 10, alignItems: "center" }}>
                    <Pill tone="mute">{TYPE_LABEL[t.type]}</Pill>
                    <span>{t.name}</span>
                    <Button size="sm" variant="ghost" onClick={() => setTicked((xs) => xs.filter((x) => keyOf(x) !== keyOf(t)))} aria-label={`Remove ${t.name}`}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
              <Segmented label="Their Emails" value={mail} onChange={setMail} options={(["delete", "unlink"] as const).map((m) => [m, MAIL_LABEL[m]] as const)} />
            </div>
          </Card>
        )}

        {party && ticked.length > 0 && (planning && !batch ? <Loading label="Working out what would happen" /> : batch && (
          <>
            <PlanView plan={batch} onToggleItem={toggleItem} onAddItem={addSide} />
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

        {!party && picked && (planning && !plan ? <Loading label="Working out what would happen" /> : plan && (
          <>
            <PlanView
              plan={plan}
              onToggle={toggle}
              onMail={setPaperMail}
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
