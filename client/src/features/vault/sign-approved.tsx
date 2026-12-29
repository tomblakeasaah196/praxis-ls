/**
 * Sign, on the page of a paper that is approved and that nobody has signed for
 * the company (SIG-08).
 *
 * Whoever approves a paper last signs it, so this is for the others: approved
 * before that was so, approved with no approval chain, approved by somebody
 * whose signature could not be put on it, or a kind nobody is asked to approve.
 * The server says which (`to_sign`).
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { SignatureIcon } from "@/components/ui/icons";
import { SignDocumentModal } from "./sign-document";

export default function SignApproved({ docType, entityRef, onSigned }: { docType: string; entityRef: string; onSigned: () => void }) {
  // Signing for the company is `approve` on the vault, as on every other paper.
  const can = useCan("MOD-64");
  const [open, setOpen] = React.useState(false);
  if (!can("approve")) return null;
  return (
    <>
      <div className="flex items-center gap-2">
        <Button className="flex-1" icon={<SignatureIcon width={16} height={16} />} onClick={() => setOpen(true)}>
          {tr("Sign")}
        </Button>
        <InfoHint label={tr("About Sign")} side="left">
          {tr("Nobody has signed it for the company yet. Once signed, it prints a code anyone can check.")}
        </InfoHint>
      </div>
      <SignDocumentModal
        open={open}
        entityRef={entityRef}
        docType={docType}
        reasonCode="REVIEWED_ACCEPTED"
        onClose={() => setOpen(false)}
        onSaved={onSigned}
      />
    </>
  );
}
