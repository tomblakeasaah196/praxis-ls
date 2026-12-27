/**
 * What a purge would do, drawn from the server's plan: the record and what goes
 * with it, its emails, the accounting, the numbers, what stays but loses a
 * link, and what stops it. For a person, the handover per category.
 *
 * Read-only unless `onToggle` / `onHandover` are given (New Purge passes them;
 * a request's page does not, because the CEO approved exactly this plan).
 *
 * Several records at once (PRG-07): what happens to their emails, then one
 * section per record with what stops it, if anything.
 */
import type { ReactNode } from "react";
import { Button, Card, InfoHint, Pill } from "@/components/ui";
import { Select } from "@/components/ui/select";
import { Callout, KeyValue, Segmented } from "@/components/blocks";
import { mailCountsText, MAIL_LABEL, statusLabel, warningsOf, type AttachedRow, type BatchItem, type Candidate, type Category, type Colleague, type Handover, type Issue, type MailChoice, type Plan, type PlanNode } from "@/lib/purge";

const VIA_LABEL: Record<string, string> = {
  root: "The Record",
  child: "Part of It",
  related: "Chosen With It",
  owned: "Rows It Owns",
  cascade: "Removed With Their Parent",
  journal: "Journal Entries",
  file: "Files",
  mail: "Emails",
};
const VIA_ORDER = ["root", "child", "related", "journal", "file", "mail", "owned", "cascade"];

const TABLE_LABEL: Record<string, string> = {
  dossier: "Operation File", costing: "Costing", quotation: "Quotation", invoice: "Invoice",
  journal_entry: "Journal Entry", journal_line: "Journal Line", document_vault: "File",
  client_master: "Client", supplier_master: "Supplier", lead: "Lead", email_thread: "Email Conversation",
  email_message: "Email", email_attachment: "Email Attachment", email_send_log: "Sent Email Record",
};
const pretty = (t: string) => TABLE_LABEL[t] || t.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());

/** The server's plain words for a table (labels.js), [one, many]; the old Title Case only as a last resort. */
type Labels = Plan["labels"];
const words = (labels: Labels, t: string, n: number) => {
  const w = labels?.[t];
  return w ? w[n === 1 ? 0 : 1] : pretty(t);
};

function nodeLine(n: PlanNode): ReactNode {
  return (
    <>
      <span>{n.what || pretty(n.table)}</span>
      {n.number && <span className="mono"> {n.number}</span>}
      {n.status && <span className="muted"> · {statusLabel(n.status)}</span>}
    </>
  );
}

export function PlanView({
  plan,
  onToggle,
  onToggleItem,
  onAddItem,
  onMail,
  onHandover,
  handover,
  colleagues,
}: {
  plan: Plan;
  onToggle?: (c: Candidate) => void;
  /** One record: keep its emails, or delete them too. */
  onMail?: (choice: MailChoice) => void;
  /** Several records: a child or related record of one item (un)ticked. */
  onToggleItem?: (itemKey: string, c: Candidate) => void;
  /** Several records: add the other side of a company (its supplier or client record) as its own record. */
  onAddItem?: (c: Candidate) => void;
  onHandover?: (key: keyof Handover, userId: string | null) => void;
  handover?: Handover;
  colleagues?: Colleague[];
}) {
  if (plan.kind === "batch") return <BatchPlan plan={plan} onToggleItem={onToggleItem} onAddItem={onAddItem} />;
  return (
    <div className="stack" style={{ gap: 16 }}>
      {plan.blockers.length > 0 && (
        <Callout tone="bad">
          <b>This cannot be purged yet.</b>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {plan.blockers.map((b) => <li key={b.code + b.message}>{b.message}</li>)}
          </ul>
        </Callout>
      )}
      <Warnings plan={plan} />
      {plan.dry_run && !plan.dry_run.skipped && (
        plan.dry_run.ok
          ? <Callout tone="ok">Dry run passed: the database accepted the whole purge, then it was rolled back.</Callout>
          : <Callout tone="bad">Dry run failed: {plan.dry_run.message}</Callout>
      )}
      {plan.kind === "person" ? (
        <PersonPlan plan={plan} onHandover={onHandover} handover={handover} colleagues={colleagues} />
      ) : (
        <RecordPlan plan={plan} onToggle={onToggle} onMail={onMail} />
      )}
    </div>
  );
}

/** What to know before going on. The console asks once more for all but the last. */
function Warnings({ plan }: { plan: Plan }) {
  const { outside, counted } = warningsOf(plan);
  const box = (title: string, list: Issue[], tone: "warn" | "info" = "warn") => list.length > 0 && (
    <Callout tone={tone}>
      <b>{title}</b>
      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {list.map((w, i) => <li key={i}>{w.message}</li>)}
      </ul>
    </Callout>
  );
  return (
    <>
      {box("Somebody outside already has some of this.", outside)}
      {box("An approved check already counted some of this money.", counted)}
      {box("Good to know.", plan.notes || [], "info")}
    </>
  );
}

function RecordPlan({ plan, onToggle, onMail }: { plan: Plan; onToggle?: (c: Candidate) => void; onMail?: (choice: MailChoice) => void }) {
  const groups = VIA_ORDER.map((via) => [via, plan.nodes.filter((n) => n.via === via)] as const).filter(([, ns]) => ns.length);
  const candidates = plan.candidates || [];
  const mailText = mailCountsText(plan.mail);
  const versions = (plan.files || []).filter((f) => f.version_of).length;
  return (
    <>
      {candidates.length > 0 && (
        <Card title="Children and Related Records" about="Ticked records are deleted with the record. Untick one to keep it: its link to what goes is cleared instead.">
          <div className="stack" style={{ gap: 8 }}>
            {candidates.map((c) => (
              <label key={c.key} className="row" style={{ gap: 10, alignItems: "center" }}>
                <input type="checkbox" checked={c.ticked} disabled={!onToggle} onChange={() => onToggle?.(c)} />
                <span style={{ fontWeight: 600 }}>{c.what}</span>
                {c.number && <span className="mono">{c.number}</span>}
                {c.status && <Pill tone="mute">{statusLabel(c.status)}</Pill>}
                <span className="muted" style={{ fontSize: 12.5 }}>{c.why}</span>
              </label>
            ))}
          </div>
        </Card>
      )}
      {plan.mail && mailText && (
        <Card title="Emails" about="Kept, the emails stay in the mailbox with the files people sent, and are no longer linked to anything deleted. A document of ours that was attached to one goes with its record.">
          <div className="stack" style={{ gap: 10 }}>
            <div className="dim">{mailText}</div>
            {onMail ? (
              <Segmented label="The Emails" value={plan.mail.choice} onChange={onMail} options={(["unlink", "delete"] as const).map((m) => [m, MAIL_LABEL[m]] as const)} />
            ) : (
              <div>{MAIL_LABEL[plan.mail.choice]}</div>
            )}
          </div>
        </Card>
      )}
      <Card title={`What Goes (${plan.total})`}>
        <div className="stack" style={{ gap: 14 }}>
          {groups.map(([via, ns]) => (
            <div key={via}>
              <div className="field-label"><b>{VIA_LABEL[via] || via}</b><span className="muted">&nbsp;{ns.length}</span></div>
              {via === "owned" || via === "cascade" ? (
                <div className="dim">{summarise(ns, plan.labels)}</div>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {ns.slice(0, 40).map((n) => <li key={n.key}>{nodeLine(n)}</li>)}
                  {ns.length > 40 && <li className="muted">and {ns.length - 40} more</li>}
                </ul>
              )}
            </div>
          ))}
          {versions > 0 && <div className="dim">And {versions} earlier {versions === 1 ? "version" : "versions"} of these files.</div>}
        </div>
      </Card>
      <Numbers plan={plan} />
      {plan.unlink.length > 0 && (
        <Card title={`Kept, Link Cleared (${plan.unlink.length})`}>
          <div className="dim">{summariseUnlink(plan.unlink, plan.labels)}</div>
        </Card>
      )}
    </>
  );
}

/** Every number of what goes: free for the next one, or a gap for good. */
function Numbers({ plan }: { plan: Plan }) {
  if (!plan.numbers.length) return null;
  return (
    <Card title="Numbers">
      <div className="stack" style={{ gap: 6 }}>
        {plan.numbers.map((n) => (
          <div key={n.key} className="row" style={{ gap: 8, alignItems: "center" }}>
            <span className="muted">{n.what}</span>
            <span className="mono">{n.number}</span>
            <Pill tone={n.outcome === "freed" ? "ok" : "warn"}>{n.outcome === "freed" ? "Freed" : "Gap Recorded"}</Pill>
            <InfoHint label={n.number}>{n.reason}</InfoHint>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Several records in one request: the emails, the totals, then one section per record. */
function BatchPlan({ plan, onToggleItem, onAddItem }: { plan: Plan; onToggleItem?: (itemKey: string, c: Candidate) => void; onAddItem?: (c: Candidate) => void }) {
  const items = plan.items || [];
  const inRequest = new Set(items.map((it) => `${it.type}:${it.id}`));
  const failed = new Map((plan.dry_run?.items || []).filter((x) => !x.ok).map((x) => [x.key, x.message || ""]));
  const blocked = items.filter((it) => it.plan.blockers.length > 0 || failed.has(it.key));
  const mail = plan.mail;
  const mailText = mailCountsText(mail);
  return (
    <div className="stack" style={{ gap: 16 }}>
      {blocked.length > 0 && (
        <Callout tone="bad">
          <b>{blocked.length === 1 ? "One record cannot be purged." : `${blocked.length} records cannot be purged.`}</b>
          <div style={{ marginTop: 4 }}>
            Untick {blocked.length === 1 ? "it" : "them"} to send the rest: {blocked.map((it) => it.label).join(", ")}.
          </div>
        </Callout>
      )}
      <Warnings plan={plan} />
      {plan.dry_run && !plan.dry_run.skipped && plan.dry_run.ok && (
        <Callout tone="ok">Dry run passed: the database accepted the whole purge, then it was rolled back.</Callout>
      )}
      <Card title={`What Goes (${plan.total})`}>
        <KeyValue
          items={[
            ["Records", String(items.length)],
            ["Rows in Total", String(plan.total)],
            [
              "Emails",
              mail && mailText
                ? `${mailText}: ${mail.choice === "unlink" ? "kept in the mailbox, unlinked" : "deleted with them"}`
                : "None linked",
            ],
            ["Choice", mail ? MAIL_LABEL[mail.choice] : MAIL_LABEL.delete],
          ]}
        />
      </Card>
      <Numbers plan={plan} />
      {items.map((it) => (
        <ItemSection
          key={it.key}
          item={it}
          labels={plan.labels}
          failure={failed.get(it.key)}
          inRequest={inRequest}
          onToggle={onToggleItem ? (c) => onToggleItem(it.key, c) : undefined}
          onAdd={onAddItem}
        />
      ))}
    </div>
  );
}

/** The other side of a company: a client's supplier record, or a supplier's client record. */
const SIDE: Record<string, string> = { supplier: "Supplier", client: "Client" };
const isOtherSide = (c: Candidate) => c.role === "related" && !!SIDE[c.type];

function ItemSection({
  item,
  labels,
  failure,
  inRequest,
  onToggle,
  onAdd,
}: {
  item: BatchItem;
  labels: Labels;
  failure?: string;
  inRequest: Set<string>;
  onToggle?: (c: Candidate) => void;
  onAdd?: (c: Candidate) => void;
}) {
  const p = item.plan;
  if (item.covered_by) {
    return (
      <Card title={item.label}>
        <div className="dim">Removed with {item.covered_by}, so nothing more to do for it. It still gets its own line in the log.</div>
      </Card>
    );
  }
  const candidates = (p.candidates || []).filter((c) => !isOtherSide(c));
  // The same company's other side goes in as a record of its own (own log
  // line, own email count), not as a tick inside this one.
  const sides = (p.candidates || []).filter(isOtherSide);
  return (
    <Card title={`${item.label} (${p.total})`}>
      <div className="stack" style={{ gap: 12 }}>
        {p.blockers.length > 0 && (
          <Callout tone="bad">
            <b>This one cannot be purged.</b>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {p.blockers.map((b) => <li key={b.code + b.message}>{b.message}</li>)}
            </ul>
          </Callout>
        )}
        {failure && <Callout tone="bad">Dry run failed for this one: {failure}</Callout>}
        {candidates.length > 0 && (
          <div className="stack" style={{ gap: 6 }}>
            {candidates.map((c) => (
              <label key={c.key} className="row" style={{ gap: 10, alignItems: "center" }}>
                <input type="checkbox" checked={c.ticked} disabled={!onToggle} onChange={() => onToggle?.(c)} />
                <span style={{ fontWeight: 600 }}>{c.what}</span>
                {c.number && <span className="mono">{c.number}</span>}
                {c.status && <Pill tone="mute">{statusLabel(c.status)}</Pill>}
                <span className="muted" style={{ fontSize: 12.5 }}>{c.why}</span>
              </label>
            ))}
          </div>
        )}
        {sides.map((c) => (
          <div key={c.key} className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Pill tone="info">Also a {SIDE[c.type]}</Pill>
            {inRequest.has(`${c.type}:${c.key.split(":")[1]}`) ? (
              <span className="dim">Its {SIDE[c.type].toLowerCase()} side is in this request too, so both go together.</span>
            ) : onAdd ? (
              <Button size="sm" onClick={() => onAdd(c)}>Add Its {SIDE[c.type]} Side Too</Button>
            ) : (
              <span className="dim">Its {SIDE[c.type].toLowerCase()} side stays.</span>
            )}
          </div>
        ))}
        <div className="dim">{summarise(p.nodes, labels) || "Nothing"}</div>
        {p.unlink.length > 0 && (
          <div className="dim">
            <b>Kept, Link Cleared:</b> {summariseUnlink(p.unlink, labels)}
          </div>
        )}
      </div>
    </Card>
  );
}

function summarise(ns: PlanNode[], labels?: Labels): string {
  const by = new Map<string, number>();
  for (const n of ns) by.set(n.table, (by.get(n.table) || 0) + 1);
  return [...by].map(([t, k]) => `${k} ${words(labels, t, k)}`).join(", ");
}
function summariseUnlink(us: Plan["unlink"], labels?: Labels): string {
  const by = new Map<string, number>();
  for (const u of us) by.set(u.table, (by.get(u.table) || 0) + 1);
  return [...by].map(([t, k]) => `${k} ${words(labels, t, k)}`).join(", ");
}

const ATTACHED_TONE: Record<AttachedRow["outcome"], "bad" | "warn" | "mute"> = { goes: "bad", "link cleared": "warn", kept: "mute" };
const ATTACHED_LABEL: Record<AttachedRow["outcome"], string> = { goes: "Removed With Them", "link cleared": "Link Cleared", kept: "Kept" };

/** A person who never signed in: what is attached to the employee record, and what becomes of it. */
function EmployeePlan({ plan }: { plan: Plan }) {
  const p = plan.person!;
  const e = plan.employee!;
  const deleting = e.mode === "delete";
  return (
    <>
      <Card title={p.full_name}>
        <KeyValue
          items={[
            ["Email", p.email ? <span className="mono" key="e">{p.email}</span> : "None"],
            ["Staff Number", p.staff_no ? <span className="mono" key="s">{p.staff_no}</span> : "None"],
            ["Sign-In", "None, never signed in"],
            ["Employee Record", p.employee_status ? statusLabel(p.employee_status) : "None linked"],
          ]}
        />
      </Card>
      <Callout tone={deleting ? "bad" : "warn"}>
        <b>{deleting ? "The employee record will be deleted completely." : "The employee record will be set to Terminated."}</b>
        <div style={{ marginTop: 4 }}>{e.sentences.join(" ")}</div>
      </Callout>
      {e.attached.length > 0 && (
        <Card title="Attached to Them">
          <div className="stack" style={{ gap: 6 }}>
            {e.attached.map((a) => (
              <div key={`${a.table}|${a.outcome}`} className="row" style={{ gap: 10, alignItems: "center" }}>
                <Pill tone={ATTACHED_TONE[a.outcome]}>{ATTACHED_LABEL[a.outcome]}</Pill>
                <span>{a.count} {a.what}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

function PersonPlan({ plan, onHandover, handover, colleagues }: { plan: Plan; onHandover?: (key: keyof Handover, userId: string | null) => void; handover?: Handover; colleagues?: Colleague[] }) {
  const p = plan.person;
  if (p && plan.employee) return <EmployeePlan plan={plan} />;
  return (
    <>
      {p && (
        <Card title={p.full_name}>
          <KeyValue
            items={[
              ["Email", <span className="mono" key="e">{p.email}</span>],
              ["Roles", p.roles.length ? p.roles.join(", ") : "None"],
              ["Sign-In", statusLabel(p.status)],
              ["Employee Record", p.employee_status ? statusLabel(p.employee_status) : "None linked"],
              ["Mailbox Access", plan.mailbox_access && plan.mailbox_access.length ? plan.mailbox_access.join(", ") : "None"],
            ]}
          />
        </Card>
      )}
      <Card title="Handover" about="Pick a colleague to take a category over. A category left on Nobody gets the default shown under it. Whatever is chosen, the sign-in closes, mailbox access ends and the employee record is marked Terminated. The name stays on everything already done.">
        <div className="stack" style={{ gap: 14 }}>
          {(plan.categories || []).map((cat) => (
            <CategoryRow key={cat.key} cat={cat} value={handover ? handover[cat.key as keyof Handover] ?? null : cat.handover_to} colleagues={colleagues} onChange={onHandover} />
          ))}
        </div>
      </Card>
    </>
  );
}

function CategoryRow({ cat, value, colleagues, onChange }: { cat: Category; value: string | null; colleagues?: Colleague[]; onChange?: (key: keyof Handover, userId: string | null) => void }) {
  return (
    <div>
      <div className="row between" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <div className="row" style={{ gap: 6, alignItems: "center" }}>
          <b>{cat.label}</b> <span className="muted">{cat.count}</span>
          <InfoHint label={cat.label}>{cat.outcome}</InfoHint>
        </div>
        {onChange ? (
          <Select
            aria-label={`Hand ${cat.label} Over To`}
            value={value || ""}
            onChange={(e) => onChange(cat.key as keyof Handover, e.target.value || null)}
            style={{ maxWidth: 260 }}
          >
            <option value="">Nobody</option>
            {(colleagues || []).map((c) => <option key={c.user_id} value={c.user_id}>{c.full_name}</option>)}
          </Select>
        ) : (
          <span className="dim">{cat.handover_name || "Nobody"}</span>
        )}
      </div>
      {cat.items.length > 0 && (
        <details style={{ marginTop: 4 }}>
          <summary className="dim" style={{ cursor: "pointer", fontSize: 13 }}>Show {Math.min(cat.items.length, 50)}</summary>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {cat.items.map((it, i) => <li key={i}>{it.what}{it.label ? `: ${it.label}` : ""}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

