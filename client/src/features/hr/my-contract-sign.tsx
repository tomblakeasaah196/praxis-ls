/**
 * My HR › Contracts: the person reads their contract and signs it (14830).
 *
 * The page they read is the issued contract itself, rendered by the server
 * exactly as it prints. Signing is the same ceremony as everywhere else a
 * person binds themselves here (the salary advance agreement, the vault):
 * they draw their signature, tick the acceptance statement printed above the
 * signature line, and confirm with their passkey, password or an emailed code
 * (useSigningProof). The signature prints in their box with the statement and
 * a QR anyone can check it against.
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
import { Modal } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { SignaturePad } from "@/features/public/signature-pad";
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
  const [mark, setMark] = React.useState<string | null>(null);
  const [agreed, setAgreed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const d = res.data;
  const open = d?.contract.status === "ISSUED" && !d.signed.person;
  const title = d ? d.contract.title || tr(KIND_LABEL[d.contract.kind] || "Contract") : tr("Contract");

  async function sign() {
    if (!mark || !agreed) return;
    setError(null);
    const proof = await confirmSign({ entityRef: api.contractSignRef(id), docType: "EMPLOYMENT_CONTRACT" });
    if (!proof) return;
    setBusy(true);
    try {
      await api.signMyContract(id, { proof, mark_image_b64: mark });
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
          {res.error ? <ErrorState message={res.error} /> : <ContractPreview html={d?.html || null} />}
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
              <div className="space-y-1.5">
                <p className="text-sm font-medium">{tr("Your Signature")}</p>
                <SignaturePad onChange={setMark} clearLabel={tr("Clear")} />
              </div>
              {error && <ErrorState message={error} />}
              <Button loading={busy} disabled={busy || !mark || !agreed} onClick={() => void sign()} icon={null}>
                {tr("Sign Contract")}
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
