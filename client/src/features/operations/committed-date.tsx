/**
 * The committed delivery date of a file, and the way to change it.
 *
 * Owner, 08/12/2026, on the Milestones screen: "can we have access to the date of
 * the delivery first of all, so we edit it?" The date was shown on the SLA stage
 * only as one small grey line among the others, and the one place it could be
 * edited (the file's own form) changed nothing on the chain. This strip leads the
 * chain with the date the client was promised, says what the engine now forecasts
 * when the two disagree, and offers Change Date to whoever may edit milestones.
 *
 * ── WHAT CHANGING IT DOES ────────────────────────────────────────────────────
 *
 * A reason is required and takes effect at once: no approval step. The history
 * beneath the date keeps the date before, the date after, the reason, who and
 * when. The chain is re-forecast against the NEW date, and the first promise
 * stays on the file as the baseline.
 *
 * ── TELLING THE CLIENT IS A CHOICE, MADE EACH TIME ───────────────────────────
 *
 * The "Tell the client" tick is unchecked by default. Ticked, it opens an email
 * the assistant has drafted, in English or French, which the person edits and
 * approves; sending is the same click that changes the date. The new date always
 * shows on the portal and public tracking whatever they choose. The REASON is
 * for the team: it is never in the email and never given to the assistant (see
 * committed-date-email.ts).
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import { DateField } from "@/components/ui/date-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { Pill } from "@/components/ui/pill";
import { InfoHint } from "@/components/ui/info-hint";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState } from "@/components/ui/states";
import { useOptionalToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { currentLocale, tr } from "@/lib/i18n";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { errMsg, useResource } from "@/lib/use-resource";
import { useCan } from "@/lib/route-access";
import { stageLabel } from "@/lib/stage-name";
import * as api from "@/lib/operations-api";
import * as mail from "@/lib/mail-api";
import * as mailWork from "@/lib/mail-api-work";
import { RecipientField, type ExtraRecipient } from "@/features/comms/inbox/composer/recipient-field";
import { canWriteFrom } from "@/features/comms/inbox/composer/can-write-from";
import { isAddress, parseAddresses } from "@/features/comms/inbox/composer/addresses";
import { newIdempotencyKey } from "@/features/comms/inbox/composer/offline-queue";
import {
  assistBrief,
  emailLang,
  fixedEmail,
  toEditorDoc,
  type EmailLang,
} from "./committed-date-email";

const gap = (a?: string | null, b?: string | null) => {
  if (!a || !b) return 0;
  return Math.round(
    (new Date(String(b).slice(0, 10)).getTime() - new Date(String(a).slice(0, 10)).getTime()) / 86400000,
  );
};

const SOURCE_LABEL: Record<api.MilestoneCommitment["history"][number]["source"], string> = {
  MILESTONES: "",
  FILE_FORM: "from the file",
  AI: "by Praxis AI",
};

type Commitment = api.MilestoneCommitment;

/** Where the draft in the box came from, so a person knows how much to check it. */
type DraftSource = "assistant" | "standard";

export function ChangeDateDialog({
  commitment,
  onClose,
  onChanged,
}: {
  commitment: Commitment;
  onClose: () => void;
  /** Called as soon as the date is saved, so the screen is right even if the email then fails. */
  onChanged: () => void;
}) {
  const toast = useOptionalToast();
  const can = useCan("MOD-31");
  const [confirm, confirmDialog] = useConfirm();
  // Sending is MOD-72 `create` (POST /mail/send). A role that cannot send is not
  // offered the tick, rather than being refused after it has typed an email.
  const mayEmail = can("create", "MOD-72");

  const current = commitment.committed_date || "";
  const ref = commitment.ref;
  const contacts = React.useMemo(() => commitment.client?.contacts ?? [], [commitment.client]);

  const [date, setDate] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [tell, setTell] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** The date is saved; only the email is left to send (or to give up on). */
  const [saved, setSaved] = React.useState(false);
  const [emailError, setEmailError] = React.useState<string | null>(null);

  // The email.
  const [lang, setLang] = React.useState<EmailLang>(() =>
    emailLang(commitment.client?.language, currentLocale()),
  );
  const [mailboxes, setMailboxes] = React.useState<mail.Mailbox[] | null>(null);
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState(() => {
    const primary = contacts.find((c) => c.is_primary) ?? contacts[0];
    return primary ? primary.email : "";
  });
  const [note, setNote] = React.useState("");
  const [subject, setSubject] = React.useState("");
  const [body, setBody] = React.useState("");
  const [drafting, setDrafting] = React.useState(false);
  const [draftSource, setDraftSource] = React.useState<DraftSource | null>(null);
  /** The person has typed in the subject or body, so a new draft must ask first. */
  const dirty = React.useRef(false);
  const request = React.useRef(0);
  /** One key per dialog: a retry after a failed send must not become a second email. */
  const sendKey = React.useRef(newIdempotencyKey());

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date !== current;
  const sendable = (mailboxes ?? []).filter(canWriteFrom);
  const contactFor = React.useCallback(
    (address: string) =>
      contacts.find((c) => c.email.toLowerCase() === address.toLowerCase()) ?? null,
    [contacts],
  );
  const recipients = parseAddresses(to);

  /* Mailboxes are only fetched once the box is ticked: most changes tell nobody. */
  React.useEffect(() => {
    if (!tell || mailboxes !== null) return;
    let live = true;
    mail
      .myMailboxes()
      .then((rows) => {
        if (!live) return;
        setMailboxes(rows);
        const usable = rows.filter(canWriteFrom);
        setFrom((cur) => cur || (usable.find((m) => m.is_default) ?? usable[0])?.email_connection_id || "");
      })
      .catch((e) => {
        if (!live) return;
        setMailboxes([]);
        setEmailError(errMsg(e));
      });
    return () => {
      live = false;
    };
  }, [tell, mailboxes]);

  /**
   * Write the email: the assistant first, the fixed wording when it is off,
   * fails, or has nothing to say. The assistant receives the file reference, the
   * two dates and the one optional line, and nothing else (committed-date-email).
   */
  const write = React.useCallback(
    async (language: EmailLang) => {
      if (!validDate) return;
      const mine = ++request.current;
      const move = { ref, oldDate: current, newDate: date };
      const first = recipients[0] ? contactFor(recipients[0]) : null;
      const fallback = fixedEmail(language, move, first?.name);
      setDrafting(true);
      let next = { subject: fallback.subject, body: fallback.body };
      let source: DraftSource = "standard";
      try {
        const out = await mailWork.assistCompose({
          tone: "notice",
          language,
          instruction: assistBrief(language, move, note),
          want_subject: true,
        });
        if (out && out.draft_text && out.draft_text.trim()) {
          next = { subject: out.subject_text?.trim() || fallback.subject, body: out.draft_text.trim() };
          source = "assistant";
        }
      } catch {
        // @silent:parse the assistant being off or unavailable is an expected state, and the fixed wording below is what answers it
      }
      if (mine !== request.current) return;
      setSubject(next.subject);
      setBody(next.body);
      setDraftSource(source);
      setDrafting(false);
      dirty.current = false;
    },
    // `recipients` and `contactFor` only choose the greeting of the fixed wording.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [validDate, ref, current, date, note, to],
  );

  // Ticking the box, or choosing a date while it is ticked, writes the first draft
  // unless the person has already started editing one.
  React.useEffect(() => {
    if (!tell || !validDate || saved || dirty.current) return;
    void write(lang);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tell, validDate, date]);

  async function rewrite(language: EmailLang) {
    if (dirty.current) {
      const ok = await confirm({
        title: language === lang ? "Write The Email Again?" : `Write The Email In ${language === "fr" ? "French" : "English"}?`,
        body: "What you changed in the subject and the message will be replaced.",
        confirmLabel: "Write It Again",
        cancelLabel: "Keep My Edits",
        destructive: true,
      });
      if (!ok) return;
    }
    setLang(language);
    await write(language);
  }

  const emailReady =
    !tell ||
    (!!from &&
      recipients.length > 0 &&
      recipients.every(isAddress) &&
      subject.trim().length > 0 &&
      body.trim().length > 0 &&
      !drafting);
  const canSubmit = saved
    ? emailReady
    : validDate && reason.trim().length >= 3 && emailReady && !busy;

  async function sendEmail() {
    await mail.sendMessage({
      connectionId: from,
      to: recipients,
      subject: subject.trim(),
      body_json: toEditorDoc(body),
      idempotency_key: sendKey.current,
    });
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setEmailError(null);
    try {
      if (!saved) {
        await api.changeCommittedDate(commitment.dossier_id, { date, reason: reason.trim() });
        setSaved(true);
        onChanged();
      }
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
      return;
    }
    if (!tell) {
      toast?.success("Delivery date changed");
      setBusy(false);
      onClose();
      return;
    }
    try {
      await sendEmail();
      toast?.success("Delivery date changed. The email to the client is on its way.");
      onClose();
    } catch (e) {
      // The date IS changed; say so, and keep the email here to try again.
      setEmailError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const label = tell
    ? saved
      ? "Send Email"
      : "Change Date And Send"
    : "Change Date";

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Change Delivery Date"
      description="Moves the date promised to the client. The stages that follow are re-forecast against it, and the first promise stays on the file. The new date shows on the portal and on public tracking."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {saved ? "Close" : "Cancel"}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {label}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <div>
            <span className="micro">Committed Now</span>
            <div className="num text-sm text-foreground">{dateFmt(current)}</div>
          </div>
          {commitment.original_date && commitment.original_date !== current && (
            <div>
              <span className="micro">First Promised</span>
              <div className="num text-sm text-foreground">{dateFmt(commitment.original_date)}</div>
            </div>
          )}
        </div>

        {saved && (
          <Callout tone="ok" title="The date is changed">
            Only the email is left to send.
          </Callout>
        )}

        <Field label="New Delivery Date" required>
          <DateField
            value={date}
            onChange={setDate}
            min={commitment.opened_on || undefined}
            required
            disabled={saved}
          />
        </Field>
        <Field
          label="Why Is The Date Moving?"
          required
          about="Your team can read this in the history. It is never shown to the client and never given to the assistant."
        >
          <Input
            value={reason}
            maxLength={500}
            disabled={saved}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Port strike at Douala"
          />
        </Field>

        {mayEmail && (
          <Checkbox
            checked={tell}
            onCheckedChange={setTell}
            label="Tell the client"
          />
        )}

        {mayEmail && tell && (
          <div className="space-y-3 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                label="Language Of The Email"
                value={lang}
                onChange={(l) => void rewrite(l)}
                options={[
                  { value: "en", label: "English" },
                  { value: "fr", label: "Français" },
                ]}
              />
              <div className="flex items-center gap-2">
                {draftSource && !drafting && (
                  <Pill tone={draftSource === "assistant" ? "blue" : "mute"}>
                    {draftSource === "assistant" ? "Written by the assistant" : "Standard wording"}
                  </Pill>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void rewrite(lang)}
                  disabled={!validDate || drafting}
                  loading={drafting}
                >
                  Write It Again
                </Button>
              </div>
            </div>

            {mailboxes !== null && sendable.length === 0 && (
              <Callout tone="warn" title="No mailbox to send from">
                None of your mailboxes can send right now. You can still change the date, and untick this box.
              </Callout>
            )}

            <Field label="From">
              <Select value={from} onChange={(e) => setFrom(e.target.value)} disabled={saved && !emailError}>
                {sendable.length === 0 && <option value="">{mailboxes === null ? "Loading" : "No mailbox"}</option>}
                {sendable.map((m) => (
                  <option key={m.email_connection_id} value={m.email_connection_id}>
                    {m.display_name ? `${m.display_name} (${m.email_address})` : m.email_address}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="To" required>
              <RecipientField
                id="committed-date-to"
                value={to}
                onChange={setTo}
                extra={contacts.map<ExtraRecipient>((c) => ({
                  name: c.name,
                  email: c.email,
                  note: c.is_primary ? "Primary contact" : "Contact",
                }))}
                placeholder="Choose a contact or type an address"
              />
            </Field>
            <Field
              label="One Line For The Assistant"
              about="Optional. The assistant sees only the file reference, the two dates and this line. It never sees the reason above."
            >
              <Input
                value={note}
                maxLength={300}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Mention that the container is already at the port"
              />
            </Field>
            <Field label="Subject" required>
              <Input
                value={subject}
                onChange={(e) => {
                  dirty.current = true;
                  setSubject(e.target.value);
                }}
                disabled={drafting}
              />
            </Field>
            <Field label="Message" required>
              <Textarea
                rows={9}
                value={drafting ? "" : body}
                onChange={(e) => {
                  dirty.current = true;
                  setBody(e.target.value);
                }}
                disabled={drafting}
                placeholder={drafting ? "Writing the email" : validDate ? "" : "Choose the new date to write the email"}
              />
            </Field>
            {emailError && (
              <Callout tone="bad" title={saved ? "The date is changed but the email was not sent" : "Could not prepare the email"}>
                {emailError}
              </Callout>
            )}
          </div>
        )}

        {error && <p className="text-sm text-[rgb(var(--bad))]">{error}</p>}
      </div>
      {confirmDialog}
    </Modal>
  );
}

/**
 * The strip itself. Renders nothing for a file whose chain has no single SLA
 * stage: with none there is no promise to show, and with two (warehousing,
 * business representation) "the delivery date" is not one thing.
 */
export function CommittedDate({
  dossierId,
  canEdit,
  onChanged,
  reloadKey = 0,
}: {
  dossierId: string;
  canEdit: boolean;
  /** The chain below re-reads itself when the date moves. */
  onChanged: () => void;
  /** Bumps when the chain is reloaded for another reason (Re-forecast, an advance). */
  reloadKey?: number;
}) {
  const data = useResource(() => api.milestoneCommitment(dossierId), [dossierId]);
  // Re-read when the chain was reloaded for another reason. It is a signal, not a
  // key: a new key would drop the data and draw the strip as nothing for a moment,
  // which closes an open dialog and moves the chain beneath it.
  const seenKey = React.useRef(reloadKey);
  const { reload } = data;
  React.useEffect(() => {
    if (reloadKey === seenKey.current) return;
    seenKey.current = reloadKey;
    reload();
  }, [reloadKey, reload]);
  const [changing, setChanging] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);

  if (data.loading && !data.data) return null;
  if (data.error) return <ErrorState message={data.error} />;
  const c = data.data;
  if (!c || !c.stage) return null;

  const history = c.history ?? [];
  const late = gap(c.committed_date, c.forecast_date);
  const moved = !!c.original_date && c.original_date !== c.committed_date;
  const name = stageLabel(c.stage.label_fr, c.stage.label_en) || c.stage.code;

  return (
    <section aria-label="Committed delivery date" className="rounded-md border border-border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="micro">Committed Delivery</span>
            <Pill tone="orange">{name}</Pill>
            {!c.can_change && c.blocked_message && (
              <InfoHint label="About the committed delivery date">{c.blocked_message}</InfoHint>
            )}
          </div>
          <div className="num text-base font-medium text-foreground">{dateFmt(c.committed_date)}</div>
          {late !== 0 && (
            <div className={`micro ${late > 0 ? "text-[rgb(var(--bad))]" : ""}`}>
              forecast {dateFmt(c.forecast_date)} · {Math.abs(late)} {Math.abs(late) === 1 ? "day" : "days"}{" "}
              {late > 0 ? "later" : "earlier"}
            </div>
          )}
          {moved && <div className="micro">First promised {dateFmt(c.original_date)}</div>}
        </div>
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}>
              {tr("History")} ({history.length})
            </Button>
          )}
          {canEdit && c.can_change && (
            <Button size="sm" variant="outline" onClick={() => setChanging(true)}>
              Change Date
            </Button>
          )}
        </div>
      </div>

      {showHistory && (
        <ul className="mt-2 space-y-1 border-t border-border pt-2">
          {history.map((h) => (
            <li key={h.id} className="micro">
              <span className="num text-foreground">
                {dateFmt(h.old_date)} to {dateFmt(h.new_date)}
              </span>
              {h.reason ? ` · ${h.reason}` : ""}
              {" · "}
              {h.changed_by_name || "Someone"}
              {SOURCE_LABEL[h.source] ? ` ${SOURCE_LABEL[h.source]}` : ""}
              {" · "}
              {dateTimeFmt(h.occurred_at)}
            </li>
          ))}
        </ul>
      )}

      {changing && (
        <ChangeDateDialog
          commitment={c}
          onClose={() => setChanging(false)}
          onChanged={() => {
            reload();
            onChanged();
          }}
        />
      )}
    </section>
  );
}
