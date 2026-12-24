/**
 * Next Move: the one main button on a lead's record (owner, 17/12: "Next Move
 * and an email icon"; everything else behind ⋯).
 *
 * It reads where the company stands and offers the step that moves it on, so
 * a lead is worked from its record from the first request to the win:
 *
 *   archived                               Reopen
 *   a prospect with a won request          Make Client
 *   nothing open                           New Request
 *   open, no costing asked, no quotation   Request Costing
 *   costing being priced                   Log Activity (follow up while Ops price)
 *   costing priced, no quotation           Create Quotation (priced from it)
 *   quoted                                 Log Activity (follow the quotation up)
 *
 * A step the reader may not take falls through to the next one they may, so
 * the button never offers what ends in a refusal (CLAUDE.md rule seven).
 * Pure: the screen passes the facts and the grants.
 */
import type { QuotationRow, RequestCard } from "@/lib/lead-api";
import { isLive, type CostingRequest } from "@/lib/costing-request-api";

export type NextMoveKey =
  | "reopen"
  | "make_client"
  | "new_request"
  | "request_costing"
  | "create_quotation"
  | "new_quotation"
  | "log_activity";

export type NextMove = {
  key: NextMoveKey;
  label: string;
  /** The request it acts on, when it acts on one. */
  requestId?: string;
  /** The priced costing a quotation is made from. */
  costingId?: string;
};

export type NextMoveGrants = {
  edit: boolean;
  createRequest: boolean;
  addClient: boolean;
  quote: boolean;
};

const SETTLED = new Set(["WON", "LOST"]);
const LIVE_QUOTE = new Set(["DRAFT", "SENT", "ACCEPTED", "CONVERTED"]);

const LABEL: Record<NextMoveKey, string> = {
  reopen: "Reopen",
  make_client: "Make Client",
  new_request: "New Request",
  request_costing: "Request Costing",
  create_quotation: "Create Quotation",
  new_quotation: "New Quotation",
  log_activity: "Log Activity",
};

const move = (key: NextMoveKey, extra: Partial<NextMove> = {}): NextMove => ({ key, label: LABEL[key], ...extra });

/** The latest ask on a request that was not withdrawn. */
export function askFor(asks: CostingRequest[], requestId: string): CostingRequest | null {
  return (
    asks
      .filter((a) => a.quote_request_id === requestId && a.status !== "CANCELLED")
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null
  );
}

/**
 * The step that moves ONE open request on: ask Operations for its costing, or
 * quote it from the costing they priced. The lead's button and the request's
 * own sheet both read it, so "Costing ready" ends in the same place from
 * either. Null while it is being priced, once it is quoted, and when the
 * reader may take no step.
 */
export function requestStep(
  requestId: string,
  { quotations, asks, can }: { quotations: QuotationRow[]; asks: CostingRequest[]; can: Pick<NextMoveGrants, "edit" | "quote"> },
): NextMove | null {
  if (quotations.some((q) => q.quote_request_id === requestId && LIVE_QUOTE.has(q.status))) return null;
  const ask = askFor(asks, requestId);
  if (ask && ask.status === "PRICED" && ask.costing_id && can.quote) {
    return move("create_quotation", { requestId, costingId: ask.costing_id });
  }
  if (isLive(ask)) return null;
  if (!ask && can.edit) return move("request_costing", { requestId });
  return can.quote ? move("new_quotation", { requestId }) : null;
}

export function nextMove({
  archived,
  isClient,
  requests,
  quotations,
  asks,
  can,
}: {
  archived: boolean;
  isClient: boolean;
  requests: RequestCard[];
  quotations: QuotationRow[];
  asks: CostingRequest[];
  can: NextMoveGrants;
}): NextMove | null {
  if (archived) return can.edit ? move("reopen") : null;

  if (!isClient && requests.some((r) => r.stage === "WON") && can.edit && can.addClient) {
    return move("make_client");
  }

  const open = requests
    .filter((r) => !SETTLED.has(r.stage))
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  if (!open.length) {
    if (can.createRequest) return move("new_request");
    return can.edit ? move("log_activity") : null;
  }

  const requestId = open[0].quote_request_id;
  return requestStep(requestId, { quotations, asks, can }) ?? (can.edit ? move("log_activity", { requestId }) : null);
}
