/**
 * An employee asks for a salary advance and signs the agreement in the same
 * dialog; HR approves or declines it from Deductions (14810, 3 Dec 2026).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { AdvanceRequestQueue, MyAdvanceRequests, RequestAdvanceModal } from "./advance-request";
import type { AdvanceRequest } from "@/lib/hr-api";

vi.mock("@/lib/api-client", async () => apiClientMock());

const m = vi.hoisted(() => ({
  requestAdvance: vi.fn(),
  signAdvanceRequest: vi.fn(),
  cancelAdvanceRequest: vi.fn(),
  approveAdvanceRequest: vi.fn(),
  declineAdvanceRequest: vi.fn(),
  confirmSign: vi.fn(),
}));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  requestAdvance: m.requestAdvance,
  signAdvanceRequest: m.signAdvanceRequest,
  cancelAdvanceRequest: m.cancelAdvanceRequest,
  approveAdvanceRequest: m.approveAdvanceRequest,
  declineAdvanceRequest: m.declineAdvanceRequest,
}));
// The passkey ceremony has its own tests; here it either answers or is backed out of.
vi.mock("@/components/signing/use-signing-proof", () => ({
  useSigningProof: () => [m.confirmSign, null],
}));
// A canvas cannot be drawn on in jsdom: one button stands in for a signature.
vi.mock("@/features/public/signature-pad", () => ({
  SignaturePad: ({ onChange }: { onChange: (v: string | null) => void }) => (
    <button type="button" onClick={() => onChange("data:image/png;base64,AAAA")}>
      draw
    </button>
  ),
}));

function req(over: Partial<AdvanceRequest> = {}): AdvanceRequest {
  return {
    salary_advance_request_id: "req-1",
    doc_number: "AVS-2026-0001",
    employee_id: "e1",
    employee_name: "Awa Nde",
    employer_name: "Sandbox Logistics SARL",
    requested_on: "2026-12-03",
    currency: "XAF",
    amount: 100000,
    instalments: 3,
    instalment_amount: 33334,
    last_instalment_amount: 33332,
    first_period_code: "2099-01",
    last_period_code: "2099-03",
    status: "AWAITING_SIGNATURE",
    agreement_ref: "salary_advance_agreement:req-1",
    ...over,
  };
}

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  m.requestAdvance.mockResolvedValue(req());
  m.signAdvanceRequest.mockResolvedValue(req({ status: "REQUESTED" }));
  m.confirmSign.mockResolvedValue({ passkey: { id: "pk" } });
  m.approveAdvanceRequest.mockResolvedValue(req({ status: "APPROVED" }));
  m.declineAdvanceRequest.mockResolvedValue(req({ status: "DECLINED" }));
  m.cancelAdvanceRequest.mockResolvedValue(req({ status: "CANCELLED" }));
});

describe("Request an Advance", () => {
  it("asks for the amount and the schedule, then opens the agreement to sign", async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    renderScreen(<RequestAdvanceModal onClose={onClose} onDone={onDone} />);
    const user = userEvent.setup();

    expect(screen.getByRole("heading", { name: "Request an Advance" })).toBeInTheDocument();
    const go = screen.getByRole("button", { name: "Continue" });
    expect(go).toBeDisabled();

    await user.type(screen.getByRole("spinbutton", { name: /Amount/ }), "100000");
    const months = screen.getByRole("spinbutton", { name: /Months to Repay/ });
    await user.clear(months);
    await user.type(months, "3");
    // Whole francs rounded up, as payroll will take it.
    expect(screen.getByText(/3 × 33[\s,\u202f]?334/)).toBeInTheDocument();

    await user.click(go);
    expect(m.requestAdvance).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 100000, instalments: 3 }),
    );
    expect(onDone).toHaveBeenCalled();

    // Step two: the same dialog, now the agreement.
    expect(await screen.findByRole("heading", { name: "Sign the Agreement" })).toBeInTheDocument();
    expect(screen.getByText(/article 75 of the Labour Code/)).toBeInTheDocument();
    expect(screen.getByText(/Sandbox Logistics SARL/)).toBeInTheDocument();
  });

  it("signs with the drawn mark and the passkey proof, and sends it to HR", async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    renderScreen(<RequestAdvanceModal existing={req()} onClose={onClose} onDone={onDone} />);
    const user = userEvent.setup();

    const send = screen.getByRole("button", { name: "Sign and Send" });
    expect(send).toBeDisabled(); // nothing drawn yet
    await user.click(screen.getByRole("button", { name: "draw" }));
    await user.click(send);

    expect(m.confirmSign).toHaveBeenCalledWith({
      entityRef: "salary_advance_agreement:req-1",
      docType: "SALARY_ADVANCE_AGREEMENT",
    });
    expect(m.signAdvanceRequest).toHaveBeenCalledWith("req-1", {
      mark_image_b64: "data:image/png;base64,AAAA",
      proof: { passkey: { id: "pk" } },
    });
    expect(onDone).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("sends nothing when the employee backs out of the fingerprint", async () => {
    m.confirmSign.mockResolvedValue(null);
    const onClose = vi.fn();
    renderScreen(<RequestAdvanceModal existing={req()} onClose={onClose} onDone={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "draw" }));
    await user.click(screen.getByRole("button", { name: "Sign and Send" }));
    expect(m.signAdvanceRequest).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("the employee's requests", () => {
  it("offers Sign while unsigned, the agreement once signed, and the reason once declined", () => {
    renderScreen(
      <MyAdvanceRequests
        rows={[
          req(),
          req({ salary_advance_request_id: "req-2", status: "REQUESTED" }),
          req({ salary_advance_request_id: "req-3", status: "DECLINED", decline_reason: "Budget closed for December." }),
        ]}
        onSign={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText("Awaiting Your Signature")).toBeInTheDocument();
    expect(screen.getByText("With HR")).toBeInTheDocument();
    expect(screen.getByText("Budget closed for December.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Sign" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Agreement" })).toHaveLength(1);
    // A declined request is over: nothing to withdraw.
    expect(screen.getAllByRole("button", { name: "Withdraw" })).toHaveLength(2);
  });

  it("withdraws only after a confirmation that names what is lost", async () => {
    const onChanged = vi.fn();
    renderScreen(
      <MyAdvanceRequests rows={[req({ status: "REQUESTED" })]} onSign={vi.fn()} onChanged={onChanged} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/your signature on the agreement is cancelled/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Withdraw Request" }));
    expect(m.cancelAdvanceRequest).toHaveBeenCalledWith("req-1");
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("HR's queue", () => {
  it("approves a signed request into a deduction", async () => {
    const onChanged = vi.fn();
    renderScreen(
      <AdvanceRequestQueue rows={[req({ status: "REQUESTED" })]} canDecide onChanged={onChanged} />,
    );
    const user = userEvent.setup();
    expect(screen.getByText("To Decide")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/signed agreement attached/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Approve Advance" }));
    expect(m.approveAdvanceRequest).toHaveBeenCalledWith("req-1");
    expect(onChanged).toHaveBeenCalled();
  });

  it("declines with a reason the employee will read", async () => {
    renderScreen(<AdvanceRequestQueue rows={[req({ status: "REQUESTED" })]} canDecide onChanged={vi.fn()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Decline" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "Budget closed for December.");
    await user.click(within(dialog).getByRole("button", { name: "Decline Advance" }));
    expect(m.declineAdvanceRequest).toHaveBeenCalledWith("req-1", "Budget closed for December.");
  });

  it("cannot approve what the employee has not signed, and shows no decision without the grant", () => {
    const { unmount } = renderScreen(
      <AdvanceRequestQueue rows={[req()]} canDecide onChanged={vi.fn()} />,
    );
    expect(screen.getByText("Not Signed Yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    unmount();

    renderScreen(<AdvanceRequestQueue rows={[req({ status: "REQUESTED" })]} canDecide={false} onChanged={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Agreement" })).toBeInTheDocument();
  });
});
