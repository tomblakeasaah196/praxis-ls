/**
 * New Purge: pick the organisation, find the records or the person, see what
 * would happen (with a dry run), write the reason, and send it to the CEO.
 * Nothing is deleted here: the request page runs it once the CEO approves.
 *
 * Records of any kind are added to ONE request (PRG-07 for clients, suppliers
 * and leads, PRG-09 for every numbered paper), with one choice for their emails
 * and one approval. One paper alone is shown in full; several are shown one
 * section each. A person is removed alone, with a handover.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { defaultMail, isParty, MAIL_LABEL, purge, TYPE_LABEL, type Candidate, type Handover, type MailChoice, type Plan, type PurgeType, type RecordItem, type RecordType, type Selection } from "@/lib/purge";
import { Button, Card, Field, Loading, PageHeader, Pill } from "@/components/ui";
import { Callout, Segmented } from "@/components/blocks";
import { useToast } from "@/components/Toast";
import { FindRecord, type Hit } from "./FindRecord";
import { PlanView } from "./PlanView";

/** A record of the request: what it is, and the children and related records (un)ticked under it. */
type Chosen = Required<RecordItem> & { name: string };
const keyOf = (t: { type: string; id: string }) => `${t.type}:${t.id}`;

/** The same record with one child or related record ticked or unticked. */
function toggled(x: Chosen, c: Candidate): Chosen {
  return c.ticked
    ? { ...x, include: x.include.filter((k) => k !== c.key), exclude: [...new Set([...x.exclude, c.key])] }
    : { ...x, exclude: x.exclude.filter((k) => k !== c.key), include: [...new Set([...x.include, c.key])] };
}

export function NewPurge() {
  const navigate = useNavigate();
  const { fail } = useToast();
  const [slug, setSlug] = useState("");
  const [type, setType] = useState<PurgeType>("costing");
  const [chosen, setChosen] = useState<Chosen[]>([]);
  // The choice for the emails, once the admin made one; until then it follows what is in the request.
  const [mailPicked, setMailPicked] = useState<MailChoice | null>(null);
  const [someone, setSomeone] = useState<string | null>(null);
  const [handover, setHandover] = useState<Handover>({});
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);

  const person = type === "person";
  const mail = mailPicked ?? defaultMail(chosen.map((x) => x.type));
  // One paper alone is sent and shown as itself; anything else is a list.
  const alone = chosen.length === 1 && !isParty(chosen[0].type) ? chosen[0] : null;
  const selection = selectionOf();
  const selectionKey = selection ? JSON.stringify(selection) : "";

  function selectionOf(): Selection | null {
    if (!slug) return null;
    if (person) return someone ? { type: "person", id: someone, handover } : null;
    if (alone) return { type: alone.type, id: alone.id, exclude: alone.exclude, include: alone.include, mail };
    if (!chosen.length) return null;
    return { items: chosen.map(({ name: _name, ...item }) => item), mail };
  }

  // Every change to the selection asks the server again: it decides, not the screen.
  useEffect(() => {
    if (!selection) {
      setPlan(null);
      setPlanning(false);
      return;
    }
    let alive = true;
    setPlanning(true);
    purge
      .preview(slug, selection)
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
  }, [slug, selectionKey]);

  function newOrganisation(next: string) {
    setSlug(next);
    setChosen([]);
    setMailPicked(null);
    setSomeone(null);
    setPlan(null);
  }

  /** The request keeps what was added when the kind changes; the person looked at is dropped. */
  function newType(next: PurgeType) {
    if ((next === "person") !== person) setPlan(null);
    setSomeone(null);
    setType(next);
  }

  const add = (x: Chosen) => setChosen((xs) => (xs.some((y) => keyOf(y) === keyOf(x)) ? xs : [...xs, x]));
  /** The last one taken out: the next request starts with its own choice for the emails. */
  function remove(key: string) {
    const left = chosen.filter((x) => keyOf(x) !== key);
    setChosen(left);
    if (!left.length) setMailPicked(null);
  }
  const isChosen = (h: Hit) => (person ? someone === h.id : chosen.some((x) => keyOf(x) === keyOf({ type, id: h.id })));

  function choose(h: Hit) {
    if (type === "person") {
      setHandover({});
      setPlan(null);
      setSomeone(h.id);
      return;
    }
    if (isChosen(h)) return remove(keyOf({ type, id: h.id }));
    add({ type, id: h.id, name: h.number || h.title || h.id.slice(0, 8), exclude: [], include: [] });
  }

  /** The other side of a company (its supplier or client record), added as a record of its own. */
  const addSide = (c: Candidate) => add({ type: c.type as RecordType, id: c.key.split(":")[1], name: c.number || c.what, exclude: [], include: [] });

  const toggle = (itemKey: string, c: Candidate) => setChosen((xs) => xs.map((x) => (keyOf(x) === itemKey ? toggled(x, c) : x)));

  async function send() {
    if (!selection || !plan) return;
    setSending(true);
    try {
      const r = await purge.request(slug, selection, reason.trim());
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
        <FindRecord slug={slug} onSlug={newOrganisation} type={type} onType={newType} isChosen={isChosen} onChoose={choose} />

        {!person && chosen.length > 0 && (
          <Card title={`Chosen (${chosen.length})`} about="Every record here goes in one request, whatever its kind: one approval by the CEO, one code, and all of them are deleted together or none is. Each keeps its own line in the log.">
            <div className="stack" style={{ gap: 14 }}>
              <div className="stack" style={{ gap: 6 }}>
                {chosen.map((t) => (
                  <div key={keyOf(t)} className="row" style={{ gap: 10, alignItems: "center" }}>
                    <Pill tone="mute">{TYPE_LABEL[t.type]}</Pill>
                    <span>{t.name}</span>
                    <Button size="sm" variant="ghost" onClick={() => remove(keyOf(t))} aria-label={`Remove ${t.name}`}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
              {!alone && <Segmented label="Their Emails" value={mail} onChange={setMailPicked} options={(["delete", "unlink"] as const).map((m) => [m, MAIL_LABEL[m]] as const)} />}
            </div>
          </Card>
        )}

        {selection && (planning && !plan ? <Loading label="Working out what would happen" /> : plan && (
          <>
            <PlanView
              plan={plan}
              onToggle={alone ? (c) => toggle(keyOf(alone), c) : undefined}
              onMail={setMailPicked}
              onToggleItem={toggle}
              onAddItem={addSide}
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
