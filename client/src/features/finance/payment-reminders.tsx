/**
 * Payment reminders, on Ageing (SIG-08): who is late, and the letter that says
 * so. Write Reminder makes one letter to a client, from the company that
 * invoiced them, listing what is late today. It goes to its approver, and opens
 * on its own page, where it is approved, signed, printed and sent.
 *
 * Nothing leaves the company from here.
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { InfoHint } from "@/components/ui/info-hint";
import { Modal, Field } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { writeReminder, type ReminderLetter, type ReminderPlan } from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { tn, tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";

/** Rows shown before Show All. */
const FIRST = 5;
const pageOf = (id: string) => `/documents/DUNNING_LETTER/${id}`;
const keyOf = (l: ReminderLetter) => [l.client_id, l.entity_id, l.currency].join(":");
const daysLate = (n: number) => (n === 1 ? tr("1 day late") : tv("{{n}} days late", { n }));

const STANDS: Record<string, [Tone, string]> = {
  SUBMITTED_FOR_APPROVAL: ["warn", "Waiting for Approval"],
  REJECTED: ["bad", "Not Approved"],
};

export function PaymentReminders({ plan, onChanged }: { plan: ReminderPlan | null; onChanged: () => void }) {
  const can = useCan("MOD-52");
  const navigate = useNavigate();
  const [all, setAll] = React.useState(false);
  const [writing, setWriting] = React.useState<ReminderLetter | null>(null);
  const letters = plan?.letters || [];
  if (!letters.length) return null;

  return (
    <section aria-label={tr("Payment Reminders")} className="mb-5 rounded-lg border border-[rgb(var(--warn))]/40 bg-[rgb(var(--warn))]/10 px-4 py-3">
      <div className="mb-2 flex items-center gap-1.5">
        <h2 className="text-sm font-medium">{tr("Payment Reminders")}</h2>
        <InfoHint label={tr("About Payment Reminders")}>
          {tr("Clients with an invoice past its due date. Write Reminder makes a letter that lists them. It goes for approval, and nothing reaches the client until somebody sends it.")}
        </InfoHint>
        <span className="ml-auto"><Pill tone="warn">{letters.length}</Pill></span>
      </div>
      <ul className="divide-y">
        {(all ? letters : letters.slice(0, FIRST)).map((l) => {
          const last = l.letter;
          const waits = last?.status === "SUBMITTED_FOR_APPROVAL";
          const [tone, words] = (last && STANDS[last.status]) || [];
          return (
            <li key={keyOf(l)} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2 text-sm">
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-medium">{l.client_name || tr("Client")}</p>
                <p className="micro flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>{tn(l.invoices.length, "{{n}} late invoice", "{{n}} late invoices")}, {daysLate(l.days_late)}</span>
                  {tone && words && <Pill tone={tone}>{tr(words)}</Pill>}
                  {last?.status === "APPROVED" && (
                    <AccessLink to={pageOf(last.letter_id)} className="underline underline-offset-2">
                      {tv("Last reminder on {{date}}", { date: dateFmt(last.written_on) })}
                    </AccessLink>
                  )}
                </p>
              </div>
              <span className="num font-medium">{money(l.total, l.currency)}</span>
              <div className="flex gap-2">
                {last && last.status !== "APPROVED" && (
                  <Button size="sm" variant="outline" onClick={() => navigate(pageOf(last.letter_id))}>{tr("Open Reminder")}</Button>
                )}
                {!waits && can("create") && (
                  <Button size="sm" variant="outline" onClick={() => setWriting(l)}>{tr("Write Reminder")}</Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!all && letters.length > FIRST && (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll(true)}>
          {tr("Show All")}
        </Button>
      )}
      {writing && (
        <WriteReminder
          about={writing}
          onClose={() => setWriting(null)}
          onRefused={onChanged}
        />
      )}
    </section>
  );
}

/** The letter before it is made: what it will list, and the company's own words if it wants some. */
function WriteReminder({ about, onClose, onRefused }: { about: ReminderLetter; onClose: () => void; onRefused: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const letter = await writeReminder({ client_id: about.client_id, entity_id: about.entity_id, currency: about.currency, message: message.trim() || null });
      toast.success(letter.status === "APPROVED" ? tr("Reminder ready to send") : tr("Reminder sent for approval"));
      navigate(pageOf(letter.letter_id));
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
      onRefused();
    }
  }

  return (
    <Modal open onClose={onClose} title={tr("Write Reminder")}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {error && <ErrorState message={error} />}
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <p className="font-medium">{about.client_name || tr("Client")}</p>
            <p className="num font-medium">{money(about.total, about.currency)}</p>
          </div>
          <ul className="mt-2 max-h-52 divide-y overflow-y-auto rounded-lg border">
            {about.invoices.map((i) => (
              <li key={i.invoice_id} className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-1.5 text-sm">
                <span className="font-medium">{i.doc_number || tr("Invoice")}</span>
                <span className="micro">{daysLate(i.days_late)}</span>
                <span className="num">{money(i.amount, about.currency)}</span>
              </li>
            ))}
          </ul>
        </div>
        <Field
          label={tr("Your Message (Optional)")}
          about={tr("Left empty, the letter asks politely for payment as soon as possible, and thanks a client who has already paid. What you write here replaces those words.")}
        >
          <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} maxLength={2000} />
        </Field>
        <FormButtons onCancel={onClose} busy={busy} saveLabel={tr("Create Letter")} />
      </form>
    </Modal>
  );
}
