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
 * Used by the contract's page and by the document window.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { contractSendOptions, sendContractToSign, type ContractSendAddress } from "@/lib/hr-api";
import { useResource, errMsg } from "@/lib/use-resource";
import { testNoEmailDone, testSendsNoEmail } from "@/lib/test-mail";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { RadioGroup } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";

const WHERE_LABEL: Record<ContractSendAddress["where"][number], string> = {
  CONTRACT: "On the Contract",
  WORK: "Work Email",
  PERSONAL: "Personal Email",
};
const whereText = (a: ContractSendAddress) => a.where.map((w) => tr(WHERE_LABEL[w])).join(", ");

export function SendContractDialog({
  contractId,
  onClose,
  onSent,
}: {
  contractId: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const toast = useToast();
  const options = useResource(() => contractSendOptions(contractId), [contractId], { fresh: true });
  const [picked, setPicked] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const addresses = options.data?.addresses ?? [];
  const to = picked ?? addresses[0]?.email ?? "";
  const off = options.data ? !options.data.external_signing : false;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const r = await sendContractToSign(contractId, { email: to });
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
      title={tr("Send the contract to sign?")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void send()} loading={busy} disabled={!to || off}>
            {tr("Send")}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {options.error ? (
          <ErrorState message={options.error} />
        ) : !options.data ? (
          <Skeleton className="h-16 w-full" />
        ) : off ? (
          <Callout tone="warn" title={tr("Signing by emailed link is switched off for your company")}>
            {tr("The link would not open. The person can sign in My HR, or on paper.")}
          </Callout>
        ) : !addresses.length ? (
          <Callout tone="warn" title={tr("No email address on file")}>
            {tr("Add an email address on the employee's file, then send it.")}
          </Callout>
        ) : (
          <>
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
                  onValueChange={setPicked}
                  options={addresses.map((a) => ({
                    value: a.email,
                    label: <span className="break-all">{a.email}</span>,
                    hint: whereText(a),
                  }))}
                />
              )}
            </Field>
            <p>
              {testSendsNoEmail()
                ? tr(
                    "This is Test mode, so no email is sent: the signing request is made and shows on the Signing tab, and nobody receives the link. In Live they get it by email.",
                  )
                : tr(
                    "They get a link by email to read and sign it, with a code sent to the same address. No account is needed. The link lasts 7 days, and sending again replaces it.",
                  )}
            </p>
          </>
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Dialog>
  );
}
