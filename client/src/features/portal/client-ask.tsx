/**
 * "Ask the Client": a document or an answer, by email and in their portal at
 * once (MAI-40). It used to be written in the portal alone, which tells nobody
 * at a client who has never signed in there.
 */
import * as React from "react";
import { clientPortal } from "@shared";
import { localName, tr, tv } from "@/lib/i18n";
import { tenant } from "@/lib/api-client";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import { todayISO } from "@/lib/format";
import { fieldErrors } from "@/lib/zod-errors";
import { Button } from "@/components/ui/button";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateField } from "@/components/ui/date-field";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { ContactPicks } from "@/components/mail/contact-picks";
import { EmailWindowFields } from "@/components/mail/email-window";
import { SendRefused } from "@/components/mail/email-sender";
import { useEmailWindow, type EmailOpening } from "@/components/mail/use-email-window";

type DocType = { code: string; name_en: string | null; name_fr: string | null };
type Opening = { contacts: { name: string; email: string; role: string | null }[]; email: EmailOpening };
type Props = {
  clientId: string;
  dossiers: { dossier_id: string; ref: string }[];
  onClose: () => void;
  onSaved: () => void;
};

/** Each opening is a new request: nothing typed in the last one is left. */
export function AskModal({ open, ...rest }: Props & { open: boolean }) {
  return open ? <Ask {...rest} /> : null;
}

function Ask(props: Props) {
  const path = `/portal/clients/${props.clientId}/ask-options`;
  const { data, error } = useResource(() => tenant<Opening>(path), [path], { fresh: true });
  if (data) return <AskForm opening={data} {...props} />;
  return (
    <Modal open onClose={props.onClose} title={tr("Ask the Client")}>
      {error ? <ErrorState message={error} /> : <LoadingRow />}
    </Modal>
  );
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function AskForm({ opening, clientId, dossiers, onClose, onSaved }: Props & { opening: Opening }) {
  const { rows: types } = useList<DocType>("/portal/client-requests/document-types");
  const toast = useToast();
  const [kind, setKind] = React.useState<"DOCUMENT" | "INFO">("DOCUMENT");
  const [docType, setDocType] = React.useState("");
  const [title, setTitle] = React.useState("");
  /** null until one is picked, so a client's only shipment is offered whenever it lands. */
  const [picked, setPicked] = React.useState<string | null>(null);
  const dossierId = picked ?? (dossiers.length === 1 ? dossiers[0].dossier_id : "");
  const [note, setNote] = React.useState("");
  const [dueOn, setDueOn] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const email = useEmailWindow({ opening: opening.email, to: opening.contacts[0]?.email ?? "" });
  const { people } = email;

  const ready = kind === "DOCUMENT" ? !!docType || !!title.trim() : !!title.trim();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const mail = email.choice();
    if (!mail) return;
    const body = clientPortal.askClient.safeParse({
      client_id: clientId,
      dossier_id: dossierId || null,
      kind,
      doc_type_code: kind === "DOCUMENT" ? docType || null : null,
      title: title.trim() || null,
      note: note.trim() || null,
      due_on: dueOn || null,
      to: people.to,
      mail,
    });
    if (!body.success) {
      const { to, ...others } = fieldErrors(body.error);
      if (to) email.setErrors({ to });
      // Never refused without a word.
      setError(Object.values(others)[0] ?? null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const out = await tenant<{ emailed_to: string; test_mode: boolean }>("/portal/client-requests", { method: "POST", body: body.data });
      toast.success(
        out.test_mode
          ? tr("Request recorded. TEST mode holds the email: nothing is delivered.")
          : tv("Request sent to {{to}}.", { to: out.emailed_to }),
      );
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Ask the Client")}
      description={tr("One email to the client. The request also stands in their portal, where they can answer it.")}
      footer={
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" form="pt-ask-client" loading={busy} disabled={!ready}>
            {tr("Send request")}
          </Button>
        </div>
      }
    >
      <form id="pt-ask-client" noValidate onSubmit={(e) => void save(e)} className="grid gap-4">
        <Segmented<"DOCUMENT" | "INFO">
          label={tr("What You Need")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "DOCUMENT", label: tr("Document") },
            { value: "INFO", label: tr("Information") },
          ]}
        />
        {kind === "DOCUMENT" ? (
          <Field label={tr("Document")} htmlFor="pt-ask-type">
            <Select id="pt-ask-type" value={docType} onChange={(e) => setDocType(e.target.value)}>
              <option value="">{tr("Choose…")}</option>
              {(types || []).map((d) => (
                <option key={d.code} value={d.code}>
                  {localName(d.name_en, d.name_fr) || d.code}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label={kind === "DOCUMENT" ? tr("Title (optional)") : tr("What you need to know")} htmlFor="pt-ask-title">
          <Input id="pt-ask-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "INFO" ? tr("Consignee tax number (NIU)") : undefined} />
        </Field>
        {dossiers.length ? (
          <Field label={tr("Shipment")} htmlFor="pt-ask-dossier">
            <Select id="pt-ask-dossier" value={dossierId} onChange={(e) => setPicked(e.target.value)}>
              <option value="">{tr("Not about one shipment")}</option>
              {dossiers.map((d) => (
                <option key={d.dossier_id} value={d.dossier_id}>
                  {d.ref}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label={tr("Due by (Optional)")} htmlFor="pt-ask-due">
          <DateField id="pt-ask-due" value={dueOn} onChange={setDueOn} min={todayISO()} />
        </Field>
        <Field label={tr("Note to the Client (Optional)")} htmlFor="pt-ask-note">
          <Textarea id="pt-ask-note" value={note} maxLength={2000} rows={3} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ContactPicks
          contacts={opening.contacts}
          chosen={opening.contacts.find((p) => same(p.email, people.to))}
          onPick={(p) => people.set({ to: p.email })}
        />
        <EmailWindowFields
          email={email}
          refs={[dossierId ? `dossier:${dossierId}` : "", `client:${clientId}`].filter(Boolean).join(",")}
          extra={opening.contacts}
          disabled={busy}
        />
        <SendRefused message={error} />
      </form>
    </Modal>
  );
}
