/**
 * My HR › Contracts: the person reads their contract and signs it (14830).
 *
 * The pages they read are the issued contract itself, exactly as it prints. Signing is the same ceremony as everywhere else a
 * person binds themselves here: they tick the acceptance statement printed
 * above the signature line, sign, and confirm with their passkey, password or
 * an emailed code (useSigningProof). The signature prints in their box with
 * the statement and a QR anyone can check it against.
 *
 * WHICH SIGNATURE. Their saved one (My Signature), applied as the salary
 * advance and the payslip receipt apply it, so nobody draws it again for each
 * document; the server loads it from the session, never from this screen.
 * Someone with none saved yet draws it here instead, which is the common case
 * for a new hire signing their first contract on their first day.
 *
 * The same contract can also be signed from the emailed link the employer
 * sends; this is the route for someone who is already signed in.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { AccessLink } from "@/components/ui/access-link";
import { Modal } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { SignaturePad } from "@/features/public/signature-pad";
import { getMySignature } from "@/lib/my-signature-api";
import { ContractPreview } from "./contract-preview";
import { KIND_LABEL } from "./contract-vocab";

export function MyContractModal({
  id,
  onClose,
  onSigned,
}: {
  id: string;
  onClose: () => void;
  onSigned: () => void;
}) {
  const toast = useToast();
  const [confirmSign, signUi] = useSigningProof();
  const res = useResource(() => api.myContract(id), [id]);
  // Fresh, so a signature saved on My Signature a moment ago is seen.
  const mine = useResource(() => getMySignature(), [], { fresh: true });
  const saved = mine.data?.signature?.image ? mine.data.signature : null;
  const [mark, setMark] = React.useState<string | null>(null);
  const [agreed, setAgreed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const d = res.data;
  const open = d?.contract.status === "ISSUED" && !d.signed.person;
  const title = d ? d.contract.title || tr(KIND_LABEL[d.contract.kind] || "Contract") : tr("Contract");

  const ready = agreed && (Boolean(saved) || Boolean(mark));

  async function sign() {
    if (!ready) return;
    setError(null);
    const proof = await confirmSign({ entityRef: api.contractSignRef(id), docType: "EMPLOYMENT_CONTRACT" });
    if (!proof) return;
    setBusy(true);
    try {
      // Saved signature: nothing to send, the server applies it. Drawn: the drawing.
      await api.signMyContract(id, saved ? { proof } : { proof, mark_image_b64: mark || undefined });
      toast.success(tr("Signed. A copy is in your documents."));
      onSigned();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} size="wide" title={title}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-h-[60vh] min-w-0 flex-col">
          {res.error ? (
            <ErrorState message={res.error} />
          ) : (
            <ContractPreview load={(signal) => api.myContractPages(id, signal)} stamp={id} className="h-[70vh] lg:h-[78vh]" />
          )}
        </div>
        <div className="flex flex-col gap-4">
          {d?.signed.person ? (
            <Callout tone="ok" title={tr("You have signed this contract")}>
              {d.signed.person_at ? tv("Signed on {{date}}.", { date: dateFmt(d.signed.person_at) }) : null}
            </Callout>
          ) : open ? (
            <>
              {d?.acceptance && (
                <blockquote className="rounded-lg border bg-muted px-3 py-2 text-sm">{d.acceptance}</blockquote>
              )}
              <Checkbox checked={agreed} onCheckedChange={setAgreed} label={tr("I have read this contract and accept it")} />
              <div role="group" aria-labelledby="contract-signature-label" className="space-y-1.5">
                <p id="contract-signature-label" className="text-sm font-medium">
                  {tr("Your Signature")}
                </p>
                {mine.loading ? (
                  <LoadingRow />
                ) : saved ? (
                  <img
                    src={saved.image}
                    alt={tr("Your Signature")}
                    className="h-24 max-w-full rounded-md border bg-background object-contain p-2"
                  />
                ) : (
                  <>
                    <SignaturePad onChange={setMark} clearLabel={tr("Clear")} />
                    <AccessLink to="/workspace/my-signature" className="text-xs text-muted-foreground underline-offset-2 hover:underline">
                      {tr("Save a signature for next time")}
                    </AccessLink>
                  </>
                )}
              </div>
              {error && <ErrorState message={error} />}
              <Button loading={busy} disabled={busy || !ready} onClick={() => void sign()} icon={null}>
                {saved ? tr("Apply My Signature") : tr("Sign Contract")}
              </Button>
            </>
          ) : d ? (
            <Callout tone="info" title={tr("Not open for signature")}>
              {tr("This contract is not waiting for your signature.")}
            </Callout>
          ) : null}
        </div>
      </div>
      {signUi}
    </Modal>
  );
}
