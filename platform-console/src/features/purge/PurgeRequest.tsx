/**
 * One purge: where it stands, what the CEO approved, and the way to run it.
 *
 * Awaiting the CEO: send a new link, attach their signed request instead, or
 * cancel. Approved: run it with your password and a code emailed to you.
 * Done: what went, the numbers, the files kept 30 days, and the snapshot.
 */
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { can } from "@/lib/api";
import { useAsync } from "@/lib/useAsync";
import { fmtDateDmy, fmtDateTime } from "@/lib/format";
import { failMessage } from "@/lib/fail-message";
import { useUpload } from "@/lib/use-upload";
import { download, purge, statusLabel, STATUS_LABEL, STATUS_TONE, warningsOf, type PurgeRequest as Req } from "@/lib/purge";
import { Button, Card, ConfirmModal, Empty, Field, Loading, Modal, PageHeader, Pill } from "@/components/ui";
import { Callout, KeyValue } from "@/components/blocks";
import { FilePicker, UploadList } from "@/components/ui/file-upload";
import { useToast } from "@/components/Toast";
import { PlanView } from "./PlanView";

const MB = 1024 * 1024;

export function PurgeRequest() {
  const { id = "" } = useParams();
  const { toast, fail } = useToast();
  const { data: r, loading, error, reload } = useAsync<Req>(() => purge.get(id), [id]);
  const [attach, setAttach] = useState(false);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [resending, setResending] = useState(false);
  const runner = can("purge.run");

  if (loading && !r) return <Loading />;
  if (error || !r) return <Empty title="Could not load this purge">{error ? failMessage(error) : null}</Empty>;

  const person = r.kind === "person";
  const waiting = r.status === "awaiting_ceo" || r.status === "expired";

  async function resend() {
    setResending(true);
    try {
      const out = await purge.resend(r!.purge_id);
      toast(out.approval_email_sent ? "A new link was emailed to the CEO" : "The link was renewed, but the email did not go out");
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setResending(false);
    }
  }

  return (
    <>
      <PageHeader
        title={r.root_label}
        sub={
          <span className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className="mono">{r.ref}</span>
            <span>{r.tenant_name}</span>
            <Pill tone={STATUS_TONE[r.status]} dot>{STATUS_LABEL[r.status]}</Pill>
          </span>
        }
        actions={
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link to="/purge">Back to Purge</Link>
            {runner && waiting && r.ceo_email && <Button onClick={resend} loading={resending}>Send a New Link</Button>}
            {runner && waiting && <Button onClick={() => setAttach(true)}>Attach Signed Request</Button>}
            {runner && r.status === "approved" && <Button variant="danger" onClick={() => setRunning(true)}>{person ? "Remove This Person" : "Run Purge"}</Button>}
            {runner && (waiting || r.status === "approved") && <Button variant="ghost" onClick={() => setCancelling(true)}>Cancel Purge</Button>}
          </div>
        }
      />
      <div className="stack" style={{ gap: 16 }}>
        {r.status === "failed" && <Callout tone="bad">It did not run, and nothing was changed: {r.failure}</Callout>}
        {r.status === "declined" && <Callout tone="warn">{r.approved_by_name || "The CEO"} declined it{r.decline_note ? `: ${r.decline_note}` : "."}</Callout>}
        {waiting && !r.ceo_email && <Callout tone="warn">The organisation has no active CEO with an email address. Attach their signed request instead.</Callout>}
        {r.status === "expired" && <Callout tone="warn">The Approve link expired before the CEO answered. Send a new one, or attach their signed request.</Callout>}

        <Card title="Request">
          <KeyValue
            items={[
              ["Reason", r.reason],
              ["Asked By", `${r.requested_by_name}, ${fmtDateTime(r.created_at)}`],
              ["CEO", r.ceo_name ? `${r.ceo_name} (${r.ceo_email})` : "None on file"],
              ["Approval", approvalText(r)],
              ...(r.executed_at ? [["Run", `${fmtDateTime(r.executed_at)} by ${r.result?.actor_name || "Praxis"}`] as const] : []),
            ]}
          />
        </Card>

        {r.status === "executed" && r.result && <Result r={r} />}

        <PlanView plan={r.plan} />
      </div>

      {attach && <AttachModal r={r} onClose={() => setAttach(false)} onDone={() => { setAttach(false); reload(); }} />}
      {running && <RunModal r={r} onClose={() => setRunning(false)} onDone={() => { setRunning(false); reload(); }} />}
      {cancelling && (
        <ConfirmModal
          title="Cancel this purge?"
          confirmLabel="Cancel Purge"
          body="Nothing has been deleted. The CEO's link stops working, and a new request is needed to purge it later."
          onClose={() => setCancelling(false)}
          onConfirm={() => purge.cancel(r.purge_id).then(() => { toast("Purge cancelled"); reload(); }).catch(fail)}
        />
      )}
    </>
  );
}

/** "12 records go, with 1 journal entry and 2 files." Only what this purge holds. */
function whatGoes(r: Req): string {
  const extra = [
    r.plan.journal.length ? `${r.plan.journal.length} journal ${r.plan.journal.length === 1 ? "entry" : "entries"}` : null,
    r.plan.files && r.plan.files.length ? `${r.plan.files.length} ${r.plan.files.length === 1 ? "file" : "files"}` : null,
  ].filter(Boolean);
  return `${r.plan.total} ${r.plan.total === 1 ? "record goes" : "records go"}${extra.length ? `, with ${extra.join(" and ")}` : ""}.`;
}

/** The consequence, said where it is committed (the fifth rule: a consequence stays visible in the confirm). */
function personConsequence(r: Req): string {
  const e = r.plan.employee;
  if (e) {
    return e.mode === "delete"
      ? "The employee record is deleted completely, with the rows that belong to it. Links to them from records that stay are cleared. This cannot be undone in the app; the snapshot is kept in the log."
      : "The employee record is marked Terminated and keeps their name. Nothing else changes. This cannot be undone in the app.";
  }
  return "Their sign-in closes, their access to every mailbox ends and their employee record is marked Terminated. This cannot be undone in the app.";
}

/** What becomes of each kind of work they hold, as approved. */
function PersonConsequences({ r }: { r: Req }) {
  const rows = (r.plan.categories || []).filter((c) => c.count > 0);
  if (!rows.length) return null;
  return (
    <ul style={{ margin: 0, paddingLeft: 18 }}>
      {rows.map((c) => <li key={c.key}>{c.label} ({c.count}): {c.outcome}</li>)}
    </ul>
  );
}

function approvalText(r: Req): string {
  if (r.approved_at) {
    const via = r.approved_via === "document" ? `signed request${r.approval_doc_name ? ` (${r.approval_doc_name})` : ""}` : "the emailed link";
    return `${r.approved_by_name || "CEO"}, by ${via}, ${fmtDateTime(r.approved_at)}`;
  }
  if (r.status === "awaiting_ceo") {
    return r.approval_sent_at ? `Link emailed ${fmtDateTime(r.approval_sent_at)}, valid until ${fmtDateTime(r.approval_expires_at)}` : "Link not emailed yet";
  }
  return STATUS_LABEL[r.status];
}

function Result({ r }: { r: Req }) {
  const { fail } = useToast();
  const res = r.result!;
  const kept = r.quarantine_until && !r.quarantine_cleared_at;
  const files = res.files.filter((f) => f.quarantine_key);
  return (
    <Card
      title={r.kind === "person" ? "What Happened" : "What Was Deleted"}
      actions={<Button size="sm" onClick={() => download(`/purge/log/${r.purge_id}/snapshot`, `${r.ref}-snapshot.json`).catch(fail)}>Download Snapshot</Button>}
    >
      <div className="stack" style={{ gap: 12 }}>
        {r.kind === "person" ? (
          <KeyValue
            items={[
              ...Object.entries(res.outcome || {}).map(([cat, o]) => [cat.replace(/^\w/, (m) => m.toUpperCase()), Object.entries(o).map(([k, n]) => `${n} ${k.replace(/_/g, " ")}`).join(", ")] as const),
              ["Sign-In", res.account?.login === "none" ? "None, never signed in" : res.account ? `Closed, ${res.account.sessions_killed} sessions ended` : "Closed"],
              ["Employee Record", statusLabel(res.account?.employee || "terminated")],
            ]}
          />
        ) : (
          <KeyValue items={Object.entries(res.counts).map(([t, n]) => [t.replace(/_/g, " "), String(n)] as const)} />
        )}
        {res.numbers.length > 0 && (
          <div className="stack" style={{ gap: 4 }}>
            {res.numbers.map((n) => (
              <div key={n.key} className="row" style={{ gap: 8 }}>
                <span className="mono">{n.number}</span>
                <Pill tone={n.outcome === "freed" ? "ok" : "warn"}>{n.outcome === "freed" ? "Freed" : "Gap Recorded"}</Pill>
              </div>
            ))}
          </div>
        )}
        {files.length > 0 && (
          kept ? (
            <div>
              <div className="field-label"><b>Files Kept Until {fmtDateDmy(r.quarantine_until)}</b></div>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {files.map((f) => (
                  <li key={f.doc_id}>
                    <button type="button" className="btn-link" onClick={() => download(`/purge/requests/${r.purge_id}/files/${f.doc_id}`, f.name || "file").catch(fail)}>
                      {f.name || f.doc_id}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="muted">The files were destroyed after 30 days.</div>
          )
        )}
        <div className="muted mono" style={{ fontSize: 12 }}>Seal {res.snapshot_sha256}</div>
        {!res.mirrored && <Callout tone="warn">The platform's copy of the log is not written yet. The next sweep copies it from the organisation's own log.</Callout>}
      </div>
    </Card>
  );
}

function AttachModal({ r, onClose, onDone }: { r: Req; onClose: () => void; onDone: () => void }) {
  const { toast, fail } = useToast();
  const [signedBy, setSignedBy] = useState(r.ceo_name || "");
  const [busy, setBusy] = useState(false);
  const upload = useUpload<Req>({
    autoStart: false,
    maxBytes: 20 * MB,
    check: (f) => (f.size > 20 * MB ? "The signed request is limited to 20 MB." : null),
    send: (file, ctx) => purge.attach(r.purge_id, file, signedBy.trim(), ctx),
  });
  const go = async () => {
    setBusy(true);
    try {
      const sent = await upload.start();
      if (!sent.ok) return;
      toast("Approved by signed request");
      onDone();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Attach Signed Request"
      onClose={() => !busy && onClose()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={go} loading={busy || upload.busy} disabled={!upload.items.length || signedBy.trim().length < 2}>Attach and Approve</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Signed By">
          <input value={signedBy} onChange={(e) => setSignedBy(e.target.value)} />
        </Field>
        <FilePicker
          label="Drop the Signed Request Here"
          hint="PDF, image or saved email, up to 20 MB"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.eml,.msg,application/pdf,image/png,image/jpeg,image/webp,message/rfc822"
          disabled={busy}
          onPick={(files) => {
            upload.items.forEach((it) => upload.remove(it.id));
            void upload.pick(Array.from(files || []).slice(0, 1));
          }}
        />
        <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
      </div>
    </Modal>
  );
}

/** What the admin confirms once more, from what the preview warned about. */
function ackText(r: Req): string {
  const { outside, counted } = warningsOf(r.plan);
  if (!counted.length) return "Some of these documents were already sent, received or signed. Delete them anyway.";
  if (!outside.length) return "An approved check already counted some of this money. Delete it anyway.";
  return "Some of these documents were already sent, received or signed, and an approved check already counted some of this money. Delete them anyway.";
}

function RunModal({ r, onClose, onDone }: { r: Req; onClose: () => void; onDone: () => void }) {
  const { toast, fail } = useToast();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const person = r.kind === "person";
  const warned = r.plan.warnings.length > 0;

  async function sendCode() {
    setSending(true);
    setErr(null);
    try {
      const out = await purge.sendCode(r.purge_id);
      setSentTo(out.sent_to);
    } catch (e) {
      fail(e);
    } finally {
      setSending(false);
    }
  }

  async function run() {
    setBusy(true);
    setErr(null);
    try {
      await purge.run(r.purge_id, { password, code, ...(warned ? { acknowledge_sent: ack } : {}) });
      toast(person ? "Person removed" : "Purge done");
      onDone();
    } catch (e) {
      setErr(failMessage(e));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={person ? `Remove ${r.root_label.replace(/^Person /, "")}?` : `Delete ${r.root_label} for good?`}
      onClose={() => !busy && onClose()}
      maxWidth={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" onClick={run} loading={busy} disabled={!sentTo || password.length < 1 || !/^\d{6}$/.test(code) || (warned && !ack)}>
            {person ? "Remove Person" : "Delete for Good"}
          </Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <p className="dim" style={{ margin: 0 }}>
          {person ? personConsequence(r) : `${whatGoes(r)} This cannot be undone in the app; the snapshot is kept in the log.`}
        </p>
        {person && !r.plan.employee && <PersonConsequences r={r} />}
        {sentTo ? (
          <Callout tone="info">A 6-digit code was sent to your address, {sentTo}. It is valid 10 minutes.</Callout>
        ) : (
          <Button onClick={sendCode} loading={sending}>Email Me a Code</Button>
        )}
        <Field label="Code">
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
        </Field>
        <Field label="Your Password">
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {warned && (
          <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>{ackText(r)}</span>
          </label>
        )}
        {err && <Callout tone="bad">{err}</Callout>}
        {sentTo && <button type="button" className="btn-link" onClick={sendCode} disabled={sending}>Send another code</button>}
      </div>
    </Modal>
  );
}
