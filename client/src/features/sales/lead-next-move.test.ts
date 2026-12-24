/**
 * Next Move (lead-next-move.ts): the one main button on a lead's record walks
 * a company from its first request to the win, and never offers a step the
 * reader may not take.
 */
import { describe, it, expect } from "vitest";
import { nextMove, requestStep, type NextMoveGrants } from "./lead-next-move";
import type { QuotationRow, RequestCard } from "@/lib/lead-api";
import type { CostingRequest } from "@/lib/costing-request-api";

const ALL: NextMoveGrants = { edit: true, createRequest: true, addClient: true, quote: true };
const req = (id: string, stage: string, created_at = "2026-12-10T09:00:00Z"): RequestCard => ({ quote_request_id: id, stage, created_at });
const ask = (requestId: string, status: CostingRequest["status"], costing_id: string | null = null): CostingRequest =>
  ({ costing_request_id: `cr-${requestId}`, quote_request_id: requestId, status, costing_id, created_at: "2026-12-11T09:00:00Z" }) as CostingRequest;
const quote = (requestId: string, status = "SENT"): QuotationRow => ({ quotation_id: `qt-${requestId}`, status, total_ttc: 1, quote_request_id: requestId });

const base = { archived: false, isClient: false, requests: [] as RequestCard[], quotations: [] as QuotationRow[], asks: [] as CostingRequest[], can: ALL };

describe("Next Move", () => {
  it("an archived company is reopened", () => {
    expect(nextMove({ ...base, archived: true })?.key).toBe("reopen");
  });

  it("a prospect with a won request becomes a client", () => {
    expect(nextMove({ ...base, requests: [req("q1", "WON")] })?.key).toBe("make_client");
  });

  it("nothing open: a new request", () => {
    expect(nextMove({ ...base, requests: [req("q1", "LOST")] })?.key).toBe("new_request");
  });

  it("an open request with nothing asked: Request Costing, on that request", () => {
    const m = nextMove({ ...base, requests: [req("q1", "NEW")] });
    expect(m).toMatchObject({ key: "request_costing", requestId: "q1" });
  });

  it("the newest open request is the one acted on", () => {
    const m = nextMove({ ...base, requests: [req("old", "NEW", "2026-12-01T00:00:00Z"), req("new", "CONTACTED", "2026-12-09T00:00:00Z")] });
    expect(m?.requestId).toBe("new");
  });

  it("while Operations price it, the move is to follow up", () => {
    expect(nextMove({ ...base, requests: [req("q1", "NEW")], asks: [ask("q1", "IN_PROGRESS", "k1")] })?.key).toBe("log_activity");
  });

  it("priced and not yet quoted: Create Quotation from that costing", () => {
    const m = nextMove({ ...base, requests: [req("q1", "NEW")], asks: [ask("q1", "PRICED", "k1")] });
    expect(m).toMatchObject({ key: "create_quotation", costingId: "k1", label: "Create Quotation" });
  });

  it("a withdrawn ask counts as none", () => {
    expect(nextMove({ ...base, requests: [req("q1", "NEW")], asks: [ask("q1", "CANCELLED")] })?.key).toBe("request_costing");
  });

  it("quoted: follow the quotation up", () => {
    expect(nextMove({ ...base, requests: [req("q1", "QUOTED")], quotations: [quote("q1")] })?.key).toBe("log_activity");
  });

  it("a step the reader may not take falls through, and nothing at all is offered to a reader who may do nothing", () => {
    const viewer = { edit: false, createRequest: false, addClient: false, quote: false };
    expect(nextMove({ ...base, requests: [req("q1", "NEW")], can: viewer })).toBeNull();
    expect(nextMove({ ...base, archived: true, can: viewer })).toBeNull();
    const quoter = { ...viewer, quote: true };
    expect(nextMove({ ...base, requests: [req("q1", "NEW")], can: quoter })?.key).toBe("new_quotation");
    expect(nextMove({ ...base, requests: [req("q1", "WON")], can: { ...ALL, addClient: false } })?.key).toBe("new_request");
  });
});

describe("the step on one request, the same from its own sheet", () => {
  const step = (over: Partial<{ quotations: QuotationRow[]; asks: CostingRequest[]; can: NextMoveGrants }> = {}) =>
    requestStep("q1", { quotations: [], asks: [], can: ALL, ...over });

  it("reads that request's own costing, whatever else is open on the company", () => {
    // The lead's button acts on the newest request; the notice names this one.
    const asks = [ask("newer", "OPEN"), ask("q1", "PRICED", "k1")];
    expect(step({ asks })).toMatchObject({ key: "create_quotation", requestId: "q1", costingId: "k1" });
  });

  it("nothing to press while it is being priced, or once it is quoted", () => {
    expect(step({ asks: [ask("q1", "IN_PROGRESS", "k1")] })).toBeNull();
    expect(step({ asks: [ask("q1", "PRICED", "k1")], quotations: [quote("q1", "DRAFT")] })).toBeNull();
  });

  it("a declined quotation is quoted again from the same costing", () => {
    expect(step({ asks: [ask("q1", "PRICED", "k1")], quotations: [quote("q1", "REJECTED")] })).toMatchObject({ costingId: "k1" });
  });

  it("offers only what the reader may do", () => {
    expect(step({ asks: [ask("q1", "PRICED", "k1")], can: { ...ALL, quote: false } })).toBeNull();
    expect(step({ can: { ...ALL, edit: false } })?.key).toBe("new_quotation");
  });
});
