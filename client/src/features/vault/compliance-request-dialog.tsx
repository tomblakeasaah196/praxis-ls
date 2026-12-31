/**
 * Request Documents: one email to a client or supplier asking for its papers,
 * sent from a mailbox the company has connected, to any address (theirs on file
 * or one typed in). A client also gets the same documents on its portal. A
 * reply with attachments comes back to approve.
 *
 * One window: a Compliance Flags card and "Request from Client" on a client's
 * Documents tab open the same one (31/12/2026). The tab's own used to write in
 * the portal only, and told nobody at a client who had never signed in to it.
 */
import * as React from "react";
import { compliance } from "@shared";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { LockedSubject, SenderFields, Sending } from "@/components/mail/email-sender";
import { answered, chooseConversation, useSender } from "@/components/mail/use-email-sender";
import { conversationsPath } from "@/lib/mail-api-work";
import { RecipientField } from "@/features/comms/inbox/composer/recipient-field";
import { useResource, errMsg } from "@/lib/use-resource";
import { tr, tv } from "@/lib/i18n";
import { useFamilyLanguage } from "@/lib/paper-languages";
import { serverWords } from "@/lib/server-words";
import { useCan, useCanUseModule } from "@/lib/route-access";
import {
  requestOptions,
  sendRequest,
  type RequestOptions,
} from "@/lib/compliance-api";
import { DocumentPicker } from "./compliance-request-picker";
import { NobodyToTell, PortalRequestForm } from "./compliance-request-portal";
import { useAsked } from "./use-asked";

type Lang = "en" | "fr";

const split = (v: string) =>
  v
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** First message per field from a Zod error, keyed by the field's top-level name. */
function fieldErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const k = String(i.path[0] ?? "");
    if (!out[k]) out[k] = i.message;
  }
  return out;
}

export function RequestDocumentsDialog({
  kind,
  partyId,
  onlyTypeId,
  onClose,
  onSent,
}: {
  kind: "client" | "supplier";
  partyId: string;
  /** Open on one document (the row's Request), rather than everything missing. */
  onlyTypeId?: string;
  onClose: () => void;
  onSent: () => void;
}) {
  // Read when it opens: where each document stands moves with every upload.
  const opts = useResource(() => requestOptions(kind, partyId), [kind, partyId], { fresh: true });
  // Asking on the portal is its own grant, and only a client has one.
  const portalOn = useCanUseModule("MOD-29");
  const mayPortal = useCan("MOD-29")("edit") && portalOn && kind === "client";
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Request Documents")}
      description={tr(
        "One email from a connected mailbox, to any address. A client also sees the request on its portal. Files sent in reply come back for you to approve.",
      )}
    >
      {opts.error ? (
        <ErrorState message={opts.error} />
      ) : !opts.data ? (
        <LoadingRow label={tr("Loading…")} />
      ) : !opts.data.mailboxes.length ? (
        mayPortal && opts.data.portal_people.length ? (
          <PortalRequestForm options={opts.data} partyId={partyId} onlyTypeId={onlyTypeId} onClose={onClose} onSent={onSent} />
        ) : (
          <NobodyToTell client={kind === "client"} />
        )
      ) : (
        <RequestForm
          options={opts.data}
          kind={kind}
          partyId={partyId}
          onlyTypeId={onlyTypeId}
          onClose={onClose}
          onSent={onSent}
        />
      )}
    </Dialog>
  );
}

function RequestForm({
  options,
  kind,
  partyId,
  onlyTypeId,
  onClose,
  onSent,
}: {
  options: RequestOptions;
  kind: "client" | "supplier";
  partyId: string;
  onlyTypeId?: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const toast = useToast();
  const uid = React.useId();
  const mailboxes = options.mailboxes;
  const primary =
    options.contacts.find((c) => c.is_primary) ?? options.contacts[0];

  const [to, setTo] = React.useState(primary?.email ?? "");
  const [cc, setCc] = React.useState("");
  const [bcc, setBcc] = React.useState("");
  /** What was written before a conversation filled it in. */
  const before = React.useRef<{ to: string; cc: string; bcc: string } | null>(null);
  // The conversations are read from the mail module, by somebody who may write there.
  const mayWrite = useCan("MOD-72")("create");
  const sender = useSender({
    choices: {
      mailboxes: mailboxes.map((m) => ({ id: m.email_connection_id, address: m.email_address, is_default: m.is_default })),
      company: null,
      selected: (mailboxes.find((m) => m.is_default) ?? mailboxes[0])?.email_connection_id ?? null,
    },
    onConversation: (next) => {
      const own = before.current ?? { to, cc, bcc };
      before.current = next ? own : null;
      const now = next ? answered(next, own, options.contacts.map((c) => c.email)) : own;
      setTo(now.to);
      setCc(now.cc);
      setBcc(now.bcc);
    },
  });
  const joined = sender.conversation;
  const asked = useAsked(options.documents, onlyTypeId);
  // With one language allowed the server opens in it, and there is no switch.
  const { only } = useFamilyLanguage("BUSINESS");
  const [language, setLanguage] = React.useState<Lang>(options.language);
  const [subject, setSubject] = React.useState(
    options.defaults[options.language].subject,
  );
  const [intro, setIntro] = React.useState(
    options.defaults[options.language].intro,
  );
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [sending, setSending] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);

  // Switching language swaps the wording only while it is still ours: an
  // edited subject or message is the user's and is left alone.
  function switchLanguage(next: Lang) {
    const was = options.defaults[language];
    const now = options.defaults[next];
    if (subject === was.subject) setSubject(now.subject);
    if (intro === was.intro) setIntro(now.intro);
    setLanguage(next);
  }

  async function send() {
    setFailure(null);
    if (sender.unanswered) {
      setErrors({ conversation_id: chooseConversation() });
      return;
    }
    const body = {
      document_type_ids: [...asked.picked],
      ...(asked.others.length ? { others: asked.others } : {}),
      ...(asked.dueOn ? { due_on: asked.dueOn } : {}),
      connection_id: sender.mailbox,
      ...(joined ? { conversation_id: joined.conversation_id } : split(bcc).length ? { bcc: split(bcc) } : {}),
      to: split(to),
      cc: split(cc),
      language,
      subject: joined ? undefined : subject.trim() || undefined,
      intro: intro.trim() || undefined,
    };
    const parsed = compliance.documentRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setSending(true);
    try {
      const res = await sendRequest(kind, partyId, body);
      toast.success(
        res.test_mode
          ? tr("Request recorded. TEST mode holds the email: nothing is delivered.")
          : tv("Request sent to {{to}}.", { to: body.to.join(", ") }),
      );
      onSent();
      onClose();
    } catch (e) {
      setFailure(errMsg(e));
    } finally {
      setSending(false);
    }
  }

  const contactSuggestions = [
    ...options.contacts.map((c) => ({
      name: c.name,
      email: c.email,
      note: c.title || (c.is_primary ? tr("Primary contact") : tr("Contact")),
    })),
  ];

  return (
    <div className="space-y-4">
      {failure && <ErrorState message={failure} />}

      <SenderFields
        sender={sender}
        attachable={mayWrite}
        path={conversationsPath(`${kind}:${partyId}`)}
        error={errors.conversation_id}
      />
      {errors.connection_id && <p className="text-xs text-destructive">{serverWords(errors.connection_id)}</p>}

      <div>
        <label htmlFor={`${uid}-to`} className="mb-1.5 block text-sm font-medium text-foreground">
          {tr("To")}
        </label>
        <RecipientField
          id={`${uid}-to`}
          value={to}
          onChange={setTo}
          extra={contactSuggestions}
          placeholder={tr("name@company.com")}
        />
        {!options.contacts.length && !to ? (
          <p className="mt-1 text-xs text-muted-foreground">{tr("No email on file for them yet: write the address here.")}</p>
        ) : null}
        {errors.to && <p className="mt-1 text-xs text-destructive">{serverWords(errors.to)}</p>}
      </div>

      <div>
        <label htmlFor={`${uid}-cc`} className="mb-1.5 block text-sm font-medium text-foreground">
          {tr("Cc")}
        </label>
        <RecipientField
          id={`${uid}-cc`}
          value={cc}
          onChange={setCc}
          extra={contactSuggestions}
        />
        {errors.cc && <p className="mt-1 text-xs text-destructive">{serverWords(errors.cc)}</p>}
      </div>

      {sender.attach ? null : (
        <Field label={tr("Bcc")} htmlFor={`${uid}-bcc`} about={tr("Hidden from everyone else on the email.")} error={errors.bcc}>
          <RecipientField id={`${uid}-bcc`} value={bcc} onChange={setBcc} extra={contactSuggestions} />
        </Field>
      )}

      <DocumentPicker documents={options.documents} asked={asked} errors={errors} />

      {!only && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium text-foreground">{tr("Language")}</span>
          <Segmented
            label={tr("Email language")}
            value={language}
            onChange={switchLanguage}
            options={[
              { value: "en", label: "English" },
              { value: "fr", label: "Français" },
            ]}
          />
        </div>
      )}

      {joined ? <LockedSubject subject={joined.reply_subject} /> : (
        <Field label={tr("Subject")} error={errors.subject}>
          <Input
            id={`${uid}-subject`}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={200}
          />
        </Field>
      )}

      <Field
        label={tr("Message")}
        about={tr("The list of documents and the reply instructions are added under your message.")}
        error={errors.intro}
      >
        <Textarea
          id={`${uid}-intro`}
          value={intro}
          onChange={(e) => setIntro(e.target.value)}
          rows={4}
        />
      </Field>

      <Sending on={sending} />
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onClose} disabled={sending}>
          {tr("Cancel")}
        </Button>
        <Button onClick={send} loading={sending} disabled={!asked.count}>
          {asked.count > 1
            ? tv("Request {{n}} Documents", { n: asked.count })
            : tr("Send Request")}
        </Button>
      </div>
    </div>
  );
}
