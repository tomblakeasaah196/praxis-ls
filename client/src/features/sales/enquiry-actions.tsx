/**
 * What can be done to a message from the website, on its own page (APP-50,
 * APP-51): answer it by email, raise a lead from it, sort it and note it, close it
 * and open it again. Three different acts with three different results: raising a
 * lead is not an answer to the person who wrote.
 */
import * as React from "react";
import { transitionActions } from "@praxis/shared";
import { StepDialog } from "@/components/step-dialog";
import { Field, Modal, Select } from "@/components/ui/modal";
import { FormButtons } from "@/components/ui/form-buttons";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { WorksheetActions, type WorksheetAction } from "@/components/worksheet";
import * as api from "@/lib/enquiry-api";
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { Duplicate } from "@/lib/lead-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { EnquiryReplyForm } from "./enquiry-reply";
import { ENQUIRY_TYPES, enquiryType } from "./enquiry-words";

const NOTES_MAX = 5000;

type Ask = { enquiry: api.EnquiryRecord; onDone: () => void; onClose: () => void };

/** What kind of message it is, and what the team wrote about it. */
function EnquiryEditForm({ enquiry, onDone, onClose }: Ask) {
  const toast = useToast();
  const [type, setType] = React.useState(enquiry.enquiry_type || "GENERAL_ENQUIRY");
  const [notes, setNotes] = React.useState(enquiry.internal_notes || "");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.updateEnquiry(enquiry.contact_enquiry_id, { enquiry_type: type, internal_notes: notes });
      toast.success(tr("Saved."));
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={tr("Type and Notes")}>
      <form onSubmit={(e) => void save(e)} className="space-y-4">
        <Field label={tr("Enquiry Type")}>
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            {ENQUIRY_TYPES.map((t) => (
              <option key={t} value={t}>
                {enquiryType(t)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Internal Notes")} about={tr("For your team only. These notes are never sent to anyone.")} hint={`${num(notes.length)} / ${num(NOTES_MAX)}`}>
          <Textarea rows={5} value={notes} maxLength={NOTES_MAX} onChange={(e) => setNotes(e.target.value)} placeholder={tr("What was decided, who is handling it…")} />
        </Field>
        {error ? <ErrorState message={error} /> : null}
        <FormButtons onCancel={onClose} busy={busy} />
      </form>
    </Modal>
  );
}

export function EnquiryActions({ enquiry, known, onChanged }: { enquiry: api.EnquiryRecord; /** The company already on file. */ known: Duplicate | null; onChanged: () => void }) {
  const can = useCan("MOD-25");
  const mayMove = useCanMove("MOD-25", transitionActions.inboundIntakeTransition);
  const toast = useToast();
  const [open, setOpen] = React.useState<"reply" | "lead" | "edit" | "close" | "reopen" | null>(null);
  const shut = () => setOpen(null);
  const id = enquiry.contact_enquiry_id;
  const closed = enquiry.status === "CLOSED";
  const ask: Ask = { enquiry, onDone: onChanged, onClose: shut };

  const reply = !closed && can("edit") && enquiry.email && { label: enquiry.status === "RESPONDED" ? tr("Reply Again") : tr("Reply by Email"), onSelect: () => setOpen("reply") };
  const lead = !closed && can("edit") && !enquiry.lead_id && { label: known ? tr("Attach to This Company") : tr("Raise Lead"), onSelect: () => setOpen("lead") };
  const close = !closed && mayMove("CLOSED") && { label: tr("Close Enquiry"), onSelect: () => setOpen("close") };
  const reopen = closed && mayMove("READ") && { label: tr("Reopen"), onSelect: () => setOpen("reopen") };
  // Answer it, then make something of it, then put it away: the first that is left is the next step.
  const steps = (enquiry.status === "RESPONDED" ? [lead, close, reply] : [reply, lead, close, reopen]).filter(Boolean) as WorksheetAction[];

  return (
    <WorksheetActions
      menuLabel={tr("Enquiry actions")}
      next={steps[0]}
      change={!closed && can("edit") && { kind: "edit", label: tr("Type and Notes"), onSelect: () => setOpen("edit") }}
      more={steps.slice(1)}
      onChanged={onChanged}
    >
      {open === "reply" ? <EnquiryReplyForm {...ask} /> : null}
      {open === "edit" ? <EnquiryEditForm {...ask} /> : null}
      {open === "lead" ? (
        <StepDialog
          title={known ? tv("Attach It to {{company}}?", { company: known.company_name }) : tr("Raise a Lead from This Message?")}
          body={known ? tr("This company is already in your register. The message is linked to it, and its next step is on your desk. Nothing is sent to anyone.") : tr("The sender's company becomes a lead, with its next step on your desk. Nothing is sent to anyone.")}
          confirmLabel={known ? tr("Attach to This Company") : tr("Raise Lead")}
          act={() => api.raiseLead(id)}
          onDone={() => {
            toast.success(tr("Lead raised. The next step is on your desk."));
            onChanged();
          }}
          onClose={shut}
        />
      ) : null}
      {open === "close" ? (
        <StepDialog
          title={tr("Close This Enquiry?")}
          body={enquiry.status === "RESPONDED" ? tr("It leaves the desk. You can open it again.") : tr("Nobody has answered it by email. It leaves the desk, and you can open it again.")}
          confirmLabel={tr("Close Enquiry")}
          act={() => api.moveEnquiry(id, "CLOSED")}
          onDone={onChanged}
          onClose={shut}
        />
      ) : null}
      {open === "reopen" ? (
        <StepDialog
          title={tr("Open This Enquiry Again?")}
          body={tr("It comes back to the desk, to be answered or noted.")}
          confirmLabel={tr("Reopen")}
          act={() => api.moveEnquiry(id, "READ")}
          onDone={onChanged}
          onClose={shut}
        />
      ) : null}
    </WorksheetActions>
  );
}
