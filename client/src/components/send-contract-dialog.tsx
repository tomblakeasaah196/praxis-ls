/**
 * Send for Signature, with the address in the question (PEO-13, PEO-27,
 * PEO-39; People & HR review, 22/12/2026).
 *
 * It used to go to the work email and say so only afterwards. A new hire often
 * cannot open that mailbox yet, and an address typed on the contract itself was
 * ignored. The server lists what can be used, the one printed on the contract
 * first; with two or more the sender picks. It also says when the company has
 * signing by emailed link switched off, because the link would not open.
 *
 * From, the people in copy and the conversation are those of every email window
 * (MAI-40), as far as the contract lets them be: it states the pay, so the
 * server offers only a mailbox nobody else reads, and none of it to a sender
 * whose role hides pay (mail/email-window.js). Used by the contract's page and by the document window.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { contractSendOptions, sendContractToSign, type ContractSendAddress, type ContractSendOptions } from "@/lib/hr-api";
import { useResource, errMsg } from "@/lib/use-resource";
import { testNoEmailDone, testSendsNoEmail } from "@/lib/test-mail";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { RadioGroup } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { Sending, SendRefused } from "@/components/mail/email-sender";
import { EmailWindowFields } from "@/components/mail/email-window";
import { useEmailWindow } from "@/components/mail/use-email-window";

const WHERE_LABEL: Record<ContractSendAddress["where"][number], string> = {
  CONTRACT: "On the Contract",
  WORK: "Work Email",
  PERSONAL: "Personal Email",
};
const whereText = (a: ContractSendAddress) => a.where.map((w) => tr(WHERE_LABEL[w])).join(", ");

type Props = { contractId: string; onClose: () => void; onSent: () => void };

export function SendContractDialog(props: Props) {
  const options = useResource(() => contractSendOptions(props.contractId), [props.contractId], { fresh: true });
  if (options.data?.external_signing && options.data.addresses.length) return <SendForm {...props} options={options.data} />;
  return (
    <Dialog
      open
      onClose={props.onClose}
      title={tr("Send the contract to sign?")}
      footer={
        <Button variant="outline" onClick={props.onClose}>
          {tr("Cancel")}
        </Button>
      }
    >
      {options.error ? (
        <ErrorState message={options.error} />
      ) : !options.data ? (
        <Skeleton className="h-16 w-full" />
      ) : !options.data.external_signing ? (
        <Callout tone="warn" title={tr("Signing by emailed link is switched off for your company")}>
          {tr("The link would not open. The person can sign in My HR, or on paper.")}
        </Callout>
      ) : (
        <Callout tone="warn" title={tr("No email address on file")}>
          {tr("Add an email address on the employee's file, then send it.")}
        </Callout>
      )}
    </Dialog>
  );
}

function SendForm({ contractId, options, onClose, onSent }: Props & { options: ContractSendOptions }) {
  const toast = useToast();
  const { addresses } = options;
  const [to, setTo] = React.useState(addresses[0].email);
  // Only an address on file can sign, whatever the conversation: the code goes there.
  const email = useEmailWindow({ opening: options, to, only: to });
  const [message, setMessage] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function send() {
    const mail = email.choice();
    if (!mail) return;
    setBusy(true);
    setError(null);
    try {
      const r = await sendContractToSign(contractId, { email: to, message: message.trim() || null, mail });
      if (testSendsNoEmail()) toast.info(testNoEmailDone());
      else toast.success(tr("Sent to {email}.").replace("{email}", r.sent_to));
      onSent();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!busy}
      size="lg"
      title={tr("Send the contract to sign?")}
      description={
        testSendsNoEmail()
          ? tr(
              "This is Test mode, so no email is sent: the signing request is made and shows on the Signing tab, and nobody receives the link. In Live they get it by email.",
            )
          : tr(
              "They get a link by email to read and sign it, with a code sent to the same address. No account is needed. The link lasts 7 days, and sending again replaces it.",
            )
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void send()} loading={busy}>
            {tr("Send")}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <Field label={tr("Send To")}>
          {addresses.length === 1 ? (
            <p className="break-words">
              <span className="font-medium">{addresses[0].email}</span>{" "}
              <span className="text-muted-foreground">({whereText(addresses[0])})</span>
            </p>
          ) : (
            <RadioGroup
              aria-label={tr("Send To")}
              value={to}
              onValueChange={setTo}
              options={addresses.map((a) => ({
                value: a.email,
                label: <span className="break-all">{a.email}</span>,
                hint: whereText(a),
              }))}
            />
          )}
        </Field>
        <EmailWindowFields
          email={email}
          to={false}
          copiesAbout={tr("They will read the contract, the pay included. Only the person can sign it, with the code sent to their own address.")}
          disabled={busy}
        />
        <Field label={tr("Message")}>
          <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} placeholder={tr("Optional")} />
        </Field>
        <SendRefused message={error} />
        <Sending on={busy} />
      </div>
    </Dialog>
  );
}
