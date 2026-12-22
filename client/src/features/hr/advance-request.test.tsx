/**
 * An employee asks for a salary advance and signs the agreement in the same
 * dialog, with Apply My Signature (their saved signature, and their name stamp
 * when they have one); HR approves or declines it from Deductions (14810).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { AdvanceRequestQueue, MyAdvanceRequests, RequestAdvanceModal } from "./advance-request";
import type { AdvanceRequest } from "@/lib/hr-api";
import { ApiError } from "@/lib/api-client";
import { findSheet } from "@/test/pdf-pages";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/lib/pdfjs", async () => (await import("@/test/pdf-pages")).pdfjsMock());

const m = vi.hoisted(() => ({
  requestAdvance: vi.fn(),
  signAdvanceRequest: vi.fn(),
  cancelAdvanceRequest: vi.fn(),
  approveAdvanceRequest: vi.fn(),
  declineAdvanceRequest: vi.fn(),
  advanceAgreementPages: vi.fn(),
  downloadAdvanceAgreement: vi.fn(),
  confirmSign: vi.fn(),
}));
vi.mock("@/lib/hr-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/hr-api")>()),
  requestAdvance: m.requestAdvance,
  signAdvanceRequest: m.signAdvanceRequest,
  cancelAdvanceRequest: m.cancelAdvanceRequest,
  approveAdvanceRequest: m.approveAdvanceRequest,
  declineAdvanceRequest: m.declineAdvanceRequest,
  advanceAgreementPages: m.advanceAgreementPages,
  downloadAdvanceAgreement: m.downloadAdvanceAgreement,
}));
// The passkey ceremony has its own tests; here it either answers or is backed out of.
vi.mock("@/components/signing/use-signing-proof", () => ({
  useSigningProof: () => [m.confirmSign, null],
}));
/** What My Signature holds for the employee: a signature, and a name stamp or not. */
function signatureRoutes({ signature = true, stamp = false, stampDefault = false } = {}) {
  const mark = (kind: string, image: string) => ({
    mark_id: kind, kind, source: "UPLOADED", image, set_at: "2026-12-01T09:00:00Z", proof_method: "PASSKEY",
  });
  return {
    "/my-signature/apply-options": {
      has_signature: signature,
      has_name_stamp: stamp,
      seals: [],
      defaults: { require_seal: false, name_stamp: stampDefault, company_seal: false },
    },
    "/my-signature": {
      signature: signature ? mark("SIGNATURE", "data:image/png;base64,SIG") : null,
      name_stamp: stamp ? mark("NAME_STAMP", "data:image/png;base64,STAMP") : null,
      seals: [],
      can_manage_seals: false,
    },
  };
}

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
  m.advanceAgreementPages.mockImplementation(async () => new Blob(["%PDF-1.7"], { type: "application/pdf" }));
  m.downloadAdvanceAgreement.mockResolvedValue(undefined);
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

  it("applies the saved signature with the passkey proof, and sends it to HR", async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    renderScreen(<RequestAdvanceModal existing={req()} onClose={onClose} onDone={onDone} />, { routes: signatureRoutes() });
    const user = userEvent.setup();

    // The saved signature, as it prints; nothing to draw.
    const img = await screen.findByRole("img", { name: "Your Signature" });
    expect(img).toHaveAttribute("src", "data:image/png;base64,SIG");
    expect(screen.queryByRole("img", { name: "Signature drawing area" })).not.toBeInTheDocument();
    // No name stamp saved: the tick is not offered at all.
    expect(screen.queryByRole("checkbox", { name: "Add My Name Stamp" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Apply My Signature" }));

    expect(m.confirmSign).toHaveBeenCalledWith({
      entityRef: "salary_advance_agreement:req-1",
      docType: "SALARY_ADVANCE_AGREEMENT",
    });
    // The language they read it in on this screen is recorded as the one signed (B-09).
    expect(m.signAdvanceRequest).toHaveBeenCalledWith("req-1", {
      add_name_stamp: false,
      proof: { passkey: { id: "pk" } },
      language: "en",
    });
    expect(onDone).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("offers the name stamp when one is saved, shows it beside the signature, and sends the tick", async () => {
    renderScreen(<RequestAdvanceModal existing={req()} onClose={vi.fn()} onDone={vi.fn()} />, {
      routes: signatureRoutes({ stamp: true }),
    });
    const user = userEvent.setup();

    const tick = await screen.findByRole("checkbox", { name: "Add My Name Stamp" });
    expect(tick).not.toBeChecked();
    expect(screen.queryByRole("img", { name: "Name Stamp" })).not.toBeInTheDocument();
    await user.click(tick);
    expect(screen.getByRole("img", { name: "Name Stamp" })).toHaveAttribute("src", "data:image/png;base64,STAMP");

    await user.click(screen.getByRole("button", { name: "Apply My Signature" }));
    expect(m.signAdvanceRequest).toHaveBeenCalledWith("req-1", {
      add_name_stamp: true,
      proof: { passkey: { id: "pk" } },
      language: "en",
    });
  });

  it("ticks the name stamp when the seal rules say so for the agreement", async () => {
    renderScreen(<RequestAdvanceModal existing={req()} onClose={vi.fn()} onDone={vi.fn()} />, {
      routes: signatureRoutes({ stamp: true, stampDefault: true }),
    });
    expect(await screen.findByRole("checkbox", { name: "Add My Name Stamp" })).toBeChecked();
  });

  it("sends them to My Signature when no signature is saved", async () => {
    renderScreen(<RequestAdvanceModal existing={req()} onClose={vi.fn()} onDone={vi.fn()} />, {
      routes: signatureRoutes({ signature: false }),
    });
    expect(await screen.findByText("Add your signature first.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open My Signature" })).toHaveAttribute("href", "/workspace/my-signature");
    expect(screen.getByRole("button", { name: "Apply My Signature" })).toBeDisabled();
    expect(screen.queryByRole("img", { name: "Your Signature" })).not.toBeInTheDocument();
  });

  it("says the same when the server finds the signature gone", async () => {
    m.signAdvanceRequest.mockRejectedValue(new ApiError("NO_SIGNATURE_ON_FILE", "No signature", 422));
    renderScreen(<RequestAdvanceModal existing={req()} onClose={vi.fn()} onDone={vi.fn()} />, { routes: signatureRoutes() });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Apply My Signature" }));
    expect(await screen.findByText("Add your signature first.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply My Signature" })).toBeDisabled();
  });

  it("sends nothing when the employee backs out of the fingerprint", async () => {
    m.confirmSign.mockResolvedValue(null);
    const onClose = vi.fn();
    renderScreen(<RequestAdvanceModal existing={req()} onClose={onClose} onDone={vi.fn()} />, { routes: signatureRoutes() });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Apply My Signature" }));
    expect(m.signAdvanceRequest).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

/* ── B-08 / B-09: reading the agreement ───────────────────────────────────
 *
 * The CEO demo (3 Dec 2026): "Read the Full Agreement" needed several clicks,
 * and the agreement came up in French for an English-speaking employee. The
 * button downloaded a PDF rendered by a headless browser per click (seconds of
 * nothing, button still live), and HR's button opened a window after the
 * fetch, which the popup blocker ate. Reading is a dialog that opens on the
 * click, in the reader's language, on the agreement's own pages. */
const sheet = { name: "Salary Advance Agreement, Page 1 of 1" };
const asked = (...args: unknown[]) => [...args, expect.any(AbortSignal)];

describe("reading the agreement", () => {
  it("opens on the first click, in the reader's own language, with a placeholder while it loads", async () => {
    let finish: (v: unknown) => void = () => {};
    m.advanceAgreementPages.mockImplementation(() => new Promise((r) => { finish = r; }));
    renderScreen(<RequestAdvanceModal existing={req()} onClose={vi.fn()} onDone={vi.fn()} />, { routes: signatureRoutes() });
    const user = userEvent.setup();

    const read = await screen.findByRole("button", { name: "Read the Full Agreement" });
    await user.click(read);

    // Open at once, before anything has come back, and only one fetch.
    expect(screen.getByRole("heading", { name: "Salary Advance Agreement" })).toBeInTheDocument();
    expect(screen.queryByRole("group", sheet)).not.toBeInTheDocument();
    await waitFor(() => expect(m.advanceAgreementPages).toHaveBeenCalledTimes(1));
    expect(m.advanceAgreementPages).toHaveBeenCalledWith(...asked("req-1", "en", "self"));
    expect(read).toBeDisabled();
    // Reading saves no file.
    expect(m.downloadAdvanceAgreement).not.toHaveBeenCalled();

    finish(new Blob(["%PDF-1.7"], { type: "application/pdf" }));
    expect(await findSheet(sheet)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "English" })).toHaveAttribute("aria-checked", "true");
  });

  it("downloads the printing chosen, says it is working, and never fetches twice", async () => {
    let done: () => void = () => {};
    m.downloadAdvanceAgreement.mockImplementation(() => new Promise<void>((r) => { done = r; }));
    const signed = req({ status: "REQUESTED", signed_language: "en" });
    renderScreen(<MyAdvanceRequests rows={[signed]} onSign={vi.fn()} onChanged={vi.fn()} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Agreement" }));
    // English or French only: no document carries both languages (LNG-01).
    expect(screen.queryByRole("radio", { name: "Both" })).toBeNull();
    await user.click(await screen.findByRole("radio", { name: "French" }));
    await waitFor(() => expect(m.advanceAgreementPages).toHaveBeenLastCalledWith(...asked("req-1", "fr", "self")));

    const save = screen.getByRole("button", { name: "Download PDF" });
    await user.click(save);
    expect(save).toBeDisabled();
    await user.click(save);
    expect(m.downloadAdvanceAgreement).toHaveBeenCalledTimes(1);
    expect(m.downloadAdvanceAgreement).toHaveBeenCalledWith(signed, "fr", "self");
    done();
    await waitFor(() => expect(save).not.toBeDisabled());
  });

  it("opens a signed agreement in the language it was signed in, and says so", async () => {
    renderScreen(
      <MyAdvanceRequests rows={[req({ status: "APPROVED", signed_language: "fr" })]} onSign={vi.fn()} onChanged={vi.fn()} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Agreement" }));
    expect(await screen.findByText("Signed in French")).toBeInTheDocument();
    await waitFor(() => expect(m.advanceAgreementPages).toHaveBeenCalledWith(...asked("req-1", "fr", "self")));
    expect(screen.getByRole("radio", { name: "French" })).toHaveAttribute("aria-checked", "true");
  });

  it("gives HR the same viewer through HR's routes, and opens no window", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    renderScreen(
      <AdvanceRequestQueue rows={[req({ status: "REQUESTED", signed_language: "en" })]} canDecide onChanged={vi.fn()} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Agreement" }));
    expect(await findSheet(sheet)).toBeInTheDocument();
    expect(m.advanceAgreementPages).toHaveBeenCalledWith(...asked("req-1", "en", "hr"));
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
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
