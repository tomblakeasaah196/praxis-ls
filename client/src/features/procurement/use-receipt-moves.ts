/**
 * What this reader may do to a goods receipt now. The goods count from the day
 * they are recorded: only the receipt's paper waits for an approver (SIG-08), so
 * its approval holds none of the other steps back.
 */
import { paperToSend } from "@/lib/paper-standing";
import type * as api from "@/lib/procurement-api";
import { useCan } from "@/lib/route-access";

export function useReceiptMoves(grn: api.GrnRecord) {
  const edit = useCan("MOD-61")("edit");
  const here = !grn.wms_inbound_id;
  return {
    approval: grn.approval,
    /** Goods the client signed for never came to us. */
    maySend: edit && here && !grn.delivery_note,
    mayLink: edit && here,
    /** Refused, or made before papers of this kind were approved. */
    mayAsk: edit && paperToSend(grn.paper),
  };
}
