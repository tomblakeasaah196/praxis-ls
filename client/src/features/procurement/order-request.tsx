/**
 * What a purchase order comes from, asked first on its form (BIL-13): the
 * approved purchase request it orders, or why there is none.
 */
import { orderWithoutRequest, purchaseOrder } from "@shared";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { readerName } from "@/lib/dict-label";
import { dateFmt } from "@/lib/format";
import { tr } from "@/lib/i18n";
import type { RequestToOrder } from "@/lib/procurement-api";
import type { NoRequest } from "./order-words";

const requestKey = (r: Row) => String(r.pr_id);
const requestName = (r: Row) => [r.ref, r.justification].filter(Boolean).join(" · ");

function RequestRow({ request }: { request: RequestToOrder }) {
  return (
    <>
      <span className="flex items-baseline justify-between gap-2">
        <span className="num font-medium text-foreground">{request.ref}</span>
        {request.order_state === "PART" ? <span className="micro">{tr("already ordered in part")}</span> : null}
      </span>
      <span className="micro block">
        {[request.justification, request.department, request.asked_by, dateFmt(request.asked_on)].filter(Boolean).join(" · ")}
      </span>
    </>
  );
}

/** The purchase request, or the way out of it: an order with none says why. */
export function OrderRequest({ request, without, noRequest, problem, onRequest, onClear, onWithout, onNoRequest }: {
  request: Pick<RequestToOrder, "pr_id" | "ref" | "justification"> | null;
  /** Somebody said it has no request. */
  without: boolean;
  noRequest: NoRequest;
  /** What is missing, once they tried to save. */
  problem?: string;
  onRequest: (prId: string) => void;
  onClear: () => void;
  onWithout: (without: boolean) => void;
  onNoRequest: (next: NoRequest) => void;
}) {
  return (
    <div className="space-y-2">
      {without ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Why There Is No Request")}
            about={tr("Whoever approves this order sees that nobody approved the need before, and why.")}
            required
            error={problem}
          >
            <Select value={noRequest.reason} onChange={(e) => onNoRequest({ ...noRequest, reason: e.target.value })}>
              <option value="">{tr("Choose a reason…")}</option>
              {orderWithoutRequest.REASONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {readerName(r.en, r.fr)}
                </option>
              ))}
            </Select>
          </Field>
          {noRequest.reason === orderWithoutRequest.OTHER ? (
            <Field label={tr("The Reason")} required>
              <Input value={noRequest.note} maxLength={purchaseOrder.NOTE_MAX} onChange={(e) => onNoRequest({ ...noRequest, note: e.target.value })} />
            </Field>
          ) : null}
        </div>
      ) : (
        <Field
          label={tr("Purchase Request")}
          about={tr("The approved request this order buys for. It fills the items with what is still to order. One request can give several orders.")}
          required
          error={problem}
        >
          <SearchSelect
            path="/purchase-orders/requests"
            // The server searched the number, the reason, the department and the items.
            narrow={false}
            value={request ? requestName(request) : null}
            label={tr("Purchase Request")}
            placeholder={tr("Search by number, reason or item…")}
            noMatch={tr("No approved purchase request with something left to order.")}
            getKey={requestKey}
            getLabel={requestName}
            renderRow={(r) => <RequestRow request={r as RequestToOrder} />}
            onSelect={(r) => onRequest(String(r.pr_id))}
            onClear={onClear}
          />
        </Field>
      )}
      <button type="button" onClick={() => onWithout(!without)} className="text-xs text-muted-foreground underline">
        {without ? tr("Choose a purchase request instead") : tr("This order has no purchase request")}
      </button>
    </div>
  );
}
