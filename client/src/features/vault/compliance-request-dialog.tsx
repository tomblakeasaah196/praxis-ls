/**
 * Request Documents: one email to a client or supplier asking for what is
 * missing, sent from a mailbox the company has connected, to any address
 * (theirs on file or one typed in). A client also gets the same documents on
 * its portal. A reply with attachments comes back to the flag card to approve.
 */
import * as React from "react";
import { compliance } from "@shared";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { RecipientField } from "@/features/comms/inbox/composer/recipient-field";
import { useResource, errMsg } from "@/lib/use-resource";
import { tr, tv } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import { useFamilyLanguage } from "@/lib/paper-languages";
import { serverWords } from "@/lib/server-words";
import {
  requestOptions,
  sendRequest,
  type RequestOptions,
} from "@/lib/compliance-api";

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
  const opts = useResource(() => requestOptions(kind, partyId), [kind, partyId]);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Request Documents")}
      description={tr(
        "One email from a connected mailbox, to any address. A client also sees the request on its portal. Replies with attachments come back to the flag card for you to approve.",
      )}
    >
      {opts.error ? (
        <ErrorState message={opts.error} />
      ) : !opts.data ? (
        <LoadingRow label={tr("Loading…")} />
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

  const [from, setFrom] = React.useState(
    () =>
      (mailboxes.find((m) => m.is_default) ?? mailboxes[0])
        ?.email_connection_id ?? "",
  );
  const [to, setTo] = React.useState(primary?.email ?? "");
  const [cc, setCc] = React.useState("");
  const [picked, setPicked] = React.useState<Set<string>>(() => {
    if (onlyTypeId) return new Set([onlyTypeId]);
    const fresh = options.documents.filter((d) => !d.requested);
    return new Set(
      (fresh.length ? fresh : options.documents).map((d) => d.document_type_id),
    );
  });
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

  function toggle(id: string, on: boolean) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function send() {
    setFailure(null);
    const body = {
      document_type_ids: [...picked],
      connection_id: from,
      to: split(to),
      cc: split(cc),
      language,
      subject: subject.trim() || undefined,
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

  if (!mailboxes.length) {
    return (
      <Callout
        tone="warn"
        title={tr("No mailbox to send from.")}
        action={
          <AccessLink
            to="/comms/setup"
            className="text-sm font-medium text-primary-ink underline-offset-2 hover:underline"
          >
            {tr("Connect a Mailbox")}
          </AccessLink>
        }
      >
        {tr("Connect one in Smart Comms, then come back to send the request.")}
      </Callout>
    );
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

      <Field label={tr("From")} error={errors.connection_id}>
        <Select
          id={`${uid}-from`}
          value={from}
          onValueChange={setFrom}
          options={mailboxes.map((m) => ({
            value: m.email_connection_id,
            label: m.display_name
              ? `${m.display_name} <${m.email_address}>`
              : m.email_address,
            text: m.email_address,
          }))}
        />
      </Field>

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

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-foreground">
          {tr("Documents")}
        </legend>
        <div className="space-y-1.5 rounded-lg border border-border p-3">
          {options.documents.map((d) => (
            <Checkbox
              key={d.document_type_id}
              checked={picked.has(d.document_type_id)}
              onCheckedChange={(on) => toggle(d.document_type_id, on)}
              label={
                <span className="flex flex-wrap items-center gap-2">
                  <span>{documentTypeName(d.name)}</span>
                  {d.problem && (
                    <span className="text-xs text-muted-foreground">{serverWords(d.problem)}</span>
                  )}
                  {d.requested && (
                    <span className="text-xs text-muted-foreground">
                      {tr("Already requested")}
                    </span>
                  )}
                </span>
              }
            />
          ))}
        </div>
        {errors.document_type_ids && (
          <p className="mt-1 text-xs text-destructive">{tr("Pick at least one document.")}</p>
        )}
      </fieldset>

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

      <Field label={tr("Subject")} error={errors.subject}>
        <Input
          id={`${uid}-subject`}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          maxLength={200}
        />
      </Field>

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

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onClose} disabled={sending}>
          {tr("Cancel")}
        </Button>
        <Button onClick={send} loading={sending} disabled={!picked.size}>
          {picked.size > 1
            ? tv("Request {{n}} Documents", { n: picked.size })
            : tr("Send Request")}
        </Button>
      </div>
    </div>
  );
}
