/**
 * Why a record came back from its approval, on its own page: the reason, who
 * said it and when. The server reads it from the approvals themselves
 * (`services/workflow/refusal.js`), so the page and the Approvals list agree.
 */
import { Callout } from "@/components/ui/callout";
import { dateFmt } from "@/lib/format";
import { tr } from "@/lib/i18n";

export type Refusal = { by: string | null; at: string | null; note: string | null };

export function RefusalCallout({ refusal }: { refusal?: Refusal | null }) {
  if (!refusal) return null;
  const who = [refusal.by, refusal.at && dateFmt(refusal.at)].filter(Boolean).join(", ");
  return (
    <Callout tone="bad" title={tr("Its approval was refused.")}>
      {refusal.note ? <span className="block">{refusal.note}</span> : null}
      {who ? <span className="micro block">{who}</span> : null}
    </Callout>
  );
}
