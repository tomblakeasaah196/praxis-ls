/**
 * CERTIFIED COPY OF EMAILS (owner's request, 24/12/2026).
 *
 * A PDF of one email, a few or the whole conversation, with the company's
 * letterhead, the name of who issued it, and a code on every page that anyone
 * can check on the public verification page. Made for a dispute: "you asked us
 * to pre-finance this, here is your email".
 *
 * Issued, never edited. The copy says how many emails were left out, and each
 * one issued is listed here so it can be downloaded again or withdrawn.
 * Needs Export on Mail (MOD-72), the owner's answer on who may take emails out
 * of the company.
 */
import * as React from "react";
import { mailCopy } from "@praxis/shared";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { Segmented } from "@/components/ui/segmented";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { Pill } from "@/components/ui/pill";
import { usePrompt } from "@/components/ui/use-prompt";
import { reportActionError } from "@/lib/action-error";
import { dateTimeFmt } from "@/lib/format";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { useResource } from "@/lib/use-resource";
import * as api from "@/lib/mail-api";
import { usePaperLanguage } from "@/lib/paper-languages";

const { MAX_EMAILS } = mailCopy;
/** How often the window asks how far a copy has got. An email takes a second or so. */
const ASK_AGAIN_MS = 2000;

const senderOf = (m: api.Message) =>
  (m.direction === "OUT" && m.origin_user_name) || m.from_name || m.from_party_name || m.from_address;

/**
 * How far a copy has got: the emails read and checked, then the printing, which
 * is counted as one more step so the bar is never full while there is work left.
 */
function Progress({ copy }: { copy: api.CertifiedCopy }) {
  const steps = copy.emails + 1;
  const words = copy.emails_done < copy.emails
    ? tv("Checking the emails: {{n}} of {{total}}", { n: copy.emails_done, total: copy.emails })
    : tr("Making the PDF…");
  return (
    // Not read aloud at every email: the list says when it is ready.
    <div className="mt-2 space-y-1" aria-live="off">
      <p className="num text-xs text-muted-foreground">{words}</p>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={tv("Copy {{code}}", { code: copy.code })}
        aria-valuemin={0}
        aria-valuemax={steps}
        aria-valuenow={copy.emails_done}
        aria-valuetext={words}
      >
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(copy.emails_done / steps) * 100}%` }} />
      </div>
    </div>
  );
}

export function CertifiedCopyDialog({
  threadId,
  messages,
  startWith,
  onClose,
  onSend,
}: {
  threadId: string;
  /** The emails of the conversation, oldest first: the order they are printed in. */
  messages: api.Message[];
  /** The one email it was opened from; the whole conversation when left out. */
  startWith?: string | null;
  onClose: () => void;
  /** Opens a new message with the PDF attached. */
  onSend: (copy: api.CertifiedCopy) => void;
}) {
  const can = useCan("MOD-72");
  const newestFirst = React.useMemo(() => [...messages].reverse(), [messages]);
  const [chosen, setChosen] = React.useState<Set<string>>(
    () => new Set(startWith ? [startWith] : newestFirst.slice(0, MAX_EMAILS).map((m) => m.email_message_id)),
  );
  const { only } = usePaperLanguage("MAIL_CERTIFIED_COPY");
  const [picked, setLanguage] = React.useState<"en" | "fr">(screenLang);
  const language = only ?? picked;
  const [issuing, setIssuing] = React.useState(false);
  const [waiting, setWaiting] = React.useState(false);
  const [prompt, promptDialog] = usePrompt();
  const copies = useResource(() => api.listCertifiedCopies(threadId), [threadId], {
    fresh: true,
    poll: waiting ? ASK_AGAIN_MS : undefined,
  });
  const issued = copies.data || [];
  const preparing = issued.some((c) => c.status === "PREPARING");
  React.useEffect(() => setWaiting(preparing), [preparing]);
  // On a small screen the copy starts below the emails to choose from, out of
  // sight of whoever just asked for it.
  const progressRef = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    if (preparing) progressRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [preparing]);

  const left = messages.length - chosen.size;
  const tooMany = chosen.size > MAX_EMAILS;

  const toggle = (id: string, on: boolean) => setChosen((was) => {
    const next = new Set(was);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });

  async function start(ask: () => Promise<unknown>) {
    setIssuing(true);
    try {
      await ask();
      setWaiting(true);
    } catch (err) {
      reportActionError(err);
    } finally {
      setIssuing(false);
      copies.reload();
    }
  }
  const issue = () => start(() => api.issueCertifiedCopy(threadId, { message_ids: [...chosen], language }));
  const retry = (copy: api.CertifiedCopy) => start(() => api.retryCertifiedCopy(threadId, copy.email_certified_copy_id));

  async function withdraw(copy: api.CertifiedCopy) {
    const reason = await prompt({
      title: tv("Withdraw copy {{code}}?", { code: copy.code }),
      label: tr("Reason"),
      hint: tr("The public page will say it was withdrawn, not why. This cannot be undone."),
      multiline: true,
      validate: (v) => {
        const read = mailCopy.withdraw.safeParse({ reason: v });
        return read.success ? null : tr(read.error.issues[0].message);
      },
      confirmLabel: tr("Withdraw"),
    });
    if (reason === null) return;
    try {
      await api.withdrawCertifiedCopy(threadId, copy.email_certified_copy_id, reason);
      copies.reload();
    } catch (err) {
      reportActionError(err);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={tr("Certified Copy")}
      description={tr("A PDF of these emails with your company's letterhead, your name, and a code that anyone can check on your public verification page. The page never shows the text of the emails.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>{tr("Close")}</Button>
          <Button onClick={() => void issue()} loading={issuing} disabled={!chosen.size || tooMany || preparing}>
            {tr("Issue Copy")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <section aria-label={tr("Emails to Include")}>
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">
              {tv("Emails chosen: {{n}} of {{total}}", { n: chosen.size, total: messages.length })}
            </p>
            {messages.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setChosen(chosen.size === messages.length ? new Set() : new Set(messages.map((m) => m.email_message_id)))}
              >
                {chosen.size === messages.length ? trc("Clear All", "selection") : tr("Choose All")}
              </Button>
            )}
          </div>
          <ul className="mt-2 max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {newestFirst.map((m) => (
              <li key={m.email_message_id} className="px-3 py-2">
                <Checkbox
                  checked={chosen.has(m.email_message_id)}
                  onCheckedChange={(on) => toggle(m.email_message_id, on)}
                  label={
                    <span className="block min-w-0">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-medium">{senderOf(m)}</span>
                        <span className="num text-xs text-muted-foreground">{dateTimeFmt(m.received_at)}</span>
                      </span>
                      <span className="line-clamp-1 text-xs text-muted-foreground">{m.body_preview || m.subject}</span>
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
          {tooMany ? (
            <p className="mt-2 text-xs text-bad">{tv("A copy holds {{n}} emails at most.", { n: MAX_EMAILS })}</p>
          ) : (
            left > 0 && chosen.size > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                {left === 1 ? tr("The copy will say that 1 email was left out.") : tv("The copy will say that {{n}} emails were left out.", { n: left })}
              </p>
            )
          )}
        </section>

        {!only && (
          <Field
            label={tr("Language of the Copy")}
            about={tr("The letterhead, the headings and the proof. The emails stay in the language they were written in.")}
          >
            <Segmented
              label={tr("Language of the Copy")}
              value={language}
              onChange={setLanguage}
              options={[{ value: "en", label: "English" }, { value: "fr", label: "Français" }]}
            />
          </Field>
        )}

        {copies.error && <Callout tone="bad" title={copies.error} />}
        {issued.length > 0 && (
          <section aria-label={tr("Copies Issued")}>
            <h3 className="text-sm font-semibold">{tr("Copies Issued")}</h3>
            <ul className="mt-2 space-y-2" aria-live="polite">
              {issued.map((c) => (
                <li
                  key={c.email_certified_copy_id}
                  ref={c.status === "PREPARING" ? progressRef : undefined}
                  className="rounded-lg border border-border px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="num text-sm font-medium">{c.code}</span>
                    {c.withdrawn_at && <Pill tone="bad">{tr("Withdrawn")}</Pill>}
                    <span className="ml-auto flex items-center gap-1.5">
                      {c.can_retry && (
                        <Button size="sm" variant="outline" disabled={issuing || preparing} onClick={() => void retry(c)}>
                          {tr("Try Again")}
                        </Button>
                      )}
                      {c.status === "READY" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => { api.downloadCertifiedCopy(threadId, c).catch(reportActionError); }}
                        >
                          {tr("Download")}
                        </Button>
                      )}
                      {c.status === "READY" && !c.withdrawn_at && can("export") && (
                        <MoreMenu label={tr("Copy actions")}>
                          {c.document_vault_id && can("create") && (
                            <DropdownItem onSelect={() => onSend(c)}>{tr("Send by Email")}</DropdownItem>
                          )}
                          <DropdownItem destructive onSelect={() => void withdraw(c)}>{tr("Withdraw")}</DropdownItem>
                        </MoreMenu>
                      )}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {tv("Emails: {{n}} of {{total}}", { n: c.emails, total: c.emails_total })}
                    {` · ${c.issued_by_name} · `}
                    <span className="num">{dateTimeFmt(c.issued_at)}</span>
                  </p>
                  {c.status === "PREPARING" && <Progress copy={c} />}
                  {c.status === "FAILED" && <p className="mt-1 text-xs text-bad">{tr(c.failure || "")}</p>}
                  {c.withdrawn_reason && (
                    <p className="mt-1 text-xs text-muted-foreground">{tv("Reason: {{reason}}", { reason: c.withdrawn_reason })}</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {promptDialog}
    </Dialog>
  );
}
