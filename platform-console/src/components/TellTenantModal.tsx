/**
 * Tell the Tenant (owner's decision 4, 08/12/2026).
 *
 * A fault caused by an organisation's own settings (a mailbox password that
 * changed) reaches the owner first, in Faults. Nothing goes to the tenant by
 * itself: this dialog shows the ready-written email (server-side,
 * services/platform/tell-tenant.service.js), the organisation's admins ticked
 * as the suggestion, and lets the owner tick anyone else, edit the words and
 * send. It is sent from the Praxis address, not the tenant's own mail server,
 * which may be the thing that is broken.
 */

import { useEffect, useState } from "react";
import { errorsApi, type TellDraft } from "@/lib/errors-api";
import { Button, Field, Loading, Modal, Pill } from "@/components/ui";
import { useToast } from "@/components/Toast";

export function TellTenantModal({ errorId, onClose }: { errorId: string; onClose: () => void }) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<TellDraft | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    errorsApi
      .tellDraft(errorId)
      .then((d) => {
        setDraft(d);
        setSubject(d.subject);
        setBody(d.body);
        setPicked(new Set(d.users.filter((u) => u.suggested).map((u) => u.user_id)));
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [errorId]);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const send = async () => {
    if (!picked.size) return toast("Choose at least one person to tell");
    setSending(true);
    try {
      const out = await errorsApi.tellSend(errorId, { user_ids: [...picked], subject, body });
      toast(out.failed.length ? `Sent to ${out.sent.length}, ${out.failed.length} could not be sent` : `Sent to ${out.sent.length}`);
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : "The email could not be sent");
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      title={draft ? `Tell ${draft.tenant.name}` : "Tell the Tenant"}
      onClose={onClose}
      maxWidth={680}
      footer={
        draft && (
          <>
            <Button variant="ghost" onClick={onClose} disabled={sending}>Cancel</Button>
            <Button variant="primary" loading={sending} disabled={!picked.size} onClick={() => void send()}>
              {`Send to ${picked.size} ${picked.size === 1 ? "Person" : "People"}`}
            </Button>
          </>
        )
      }
    >
      {err ? (
        <div className="empty">{err}</div>
      ) : !draft ? (
        <Loading />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Field label="Recipients">
            <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 200, overflowY: "auto" }}>
              {draft.users.map((u) => (
                <label key={u.user_id} className="row" style={{ gap: 8, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" checked={picked.has(u.user_id)} onChange={() => toggle(u.user_id)} />
                  <span>{u.full_name}</span>
                  <span className="muted">{u.email}</span>
                  {u.is_admin && <Pill tone="info">Admin</Pill>}
                </label>
              ))}
              {!draft.users.length && <div className="muted">This organisation has no active users.</div>}
            </div>
          </Field>
          <Field label="Subject">
            <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
          </Field>
          <Field label="Message">
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={12} maxLength={5000} />
          </Field>
        </div>
      )}
    </Modal>
  );
}
