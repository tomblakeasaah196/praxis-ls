/**
 * Clients › Account Opening Form › Form: a company changes what its form asks.
 * What is sent is only what changed, leaving with changes asks first, and two
 * people publishing at once are told instead of one overwriting the other.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ApiError } from "@/lib/api-client";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const publishForm = vi.fn();
vi.mock("@/lib/client-applications-api", async (original) => ({
  ...(await original<typeof import("@/lib/client-applications-api")>()),
  publishForm: (...a: unknown[]) => publishForm(...a),
}));

import { AccountOpeningFormsModal } from "./forms-panel";

const SETTINGS = {
  is_enabled: true, declaration_eu: {}, declaration_other: {}, payment_note: {}, notify_emails: [], notify_user_ids: [], sepa_creditor_id: null, terms_doc_key: null,
};
const row = (id: string, name: string, country: string, over = {}) => ({
  entity_id: id, legal_name: name, trading_name: null, country_code: country, has_form: true, is_enabled: true, link_url: `https://example.com/open-account/${id}`,
  customised: false, notify_people: [], settings: SETTINGS, ...over,
});
const ACF = {
  document_type_id: "5f1c2b9e-7f43-4a53-9a51-0d9a3f1c2b9e", code: "FISCAL_COMPLIANCE", name: "Tax Compliance Certificate (ACF)",
  is_required: true, required_for_activation: true, applies_to_countries: null, exempt_outside_country: "CM",
};
const CARD = { ...ACF, document_type_id: "0d9a3f1c-7f43-4a53-9a51-5f1c2b9e2b9e", code: "TAXPAYER_CARD", name: "Taxpayer Card (NIU)" };
const EDITOR = {
  entity_id: "e1", company: { legal_name: "Example Logistics SARL", trading_name: null, country_code: "CM" }, layout: {}, version: 1, sepa: false,
  updated_at: null, updated_by: null, document_types: [ACF, CARD],
};
const routes = {
  "/client-applications/forms": [row("e1", "Example Logistics SARL", "CM"), row("e2", "Example UG", "DE")],
  "/client-applications/forms/e1/editor": EDITOR,
  "/client-applications/forms/e2/editor": { ...EDITOR, entity_id: "e2" },
};

async function open() {
  const user = userEvent.setup();
  const onClose = vi.fn();
  renderScreen(<AccountOpeningFormsModal open onClose={onClose} />, { routes });
  await user.click(await screen.findByRole("button", { name: "Form" }));
  await screen.findByRole("switch", { name: "Ask for IBAN" });
  return { user, onClose };
}

describe("editing a company's Account Opening Form", () => {
  beforeEach(() => {
    publishForm.mockReset();
    publishForm.mockImplementation(async (_id, layout) => ({ ...EDITOR, layout, version: 2, updated_at: "2026-12-23T10:00:00Z", updated_by: "Test Operator" }));
  });

  it("takes the IBAN off, renames a field and publishes only that", async () => {
    const { user } = await open();
    expect(screen.getByRole("button", { name: "Publish Form" })).toBeDisabled();
    await user.click(screen.getByRole("switch", { name: "Ask for IBAN" }));
    await user.click(screen.getByRole("button", { name: /^Trade name/i }));
    await user.type(screen.getByRole("textbox", { name: "Name, English" }), "Shop Name");
    expect(screen.getByText("Changes not published yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Publish Form" }));
    await waitFor(() => expect(publishForm).toHaveBeenCalledWith("e1", { fields: { "company.trade_name": { label: { en: "Shop Name" } }, "payment.iban": { off: true } } }, 1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Publish Form" })).toBeDisabled());
  });

  it("never offers to take off what an account cannot be opened without", async () => {
    await open();
    expect(screen.queryByRole("switch", { name: "Ask for Legal name" })).toBeNull();
    expect(screen.getAllByText("Always asked").length).toBeGreaterThanOrEqual(3);
  });

  it("asks Cameroonian companies for the ACF without being told to, and once", async () => {
    const { user } = await open();
    const papers = screen.getByRole("region", { name: "Papers" });
    expect(within(papers).getAllByRole("button", { name: /ACF/ })).toHaveLength(1);
    expect(within(papers).getByText("Cameroon")).toBeInTheDocument();
    expect(within(papers).getByRole("checkbox", { name: /ACF/ })).toBeChecked();
    // A company that would rather not require it says so here.
    await user.click(within(papers).getByRole("checkbox", { name: /ACF/ }));
    await user.click(screen.getByRole("button", { name: "Publish Form" }));
    await waitFor(() => expect(publishForm).toHaveBeenCalled());
    expect(publishForm.mock.calls[0][1].documents).toContainEqual({ key: "TAX_COMPLIANCE", required: false });
  });

  it("adds a paper from the document list in one press, for the clients of its country", async () => {
    const { user } = await open();
    const papers = screen.getByRole("region", { name: "Papers" });
    await user.click(within(papers).getByRole("button", { name: /Taxpayer Card/ }));
    expect(within(papers).getAllByText("Cameroon")).toHaveLength(2);
    expect(within(papers).queryByText("Also on your document list for new clients")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Publish Form" }));
    await waitFor(() => expect(publishForm).toHaveBeenCalled());
    const sent = publishForm.mock.calls[0][1];
    expect(sent.documents.find((d: { type_id?: string }) => d.type_id === CARD.document_type_id)).toMatchObject({ countries: ["CM"] });
  });

  it("does not suggest Cameroon's paper to a German company, which can still add it", async () => {
    const user = userEvent.setup();
    renderScreen(<AccountOpeningFormsModal open onClose={() => {}} />, {
      routes: { ...routes, "/client-applications/forms": [row("e2", "Example UG", "DE")], "/client-applications/forms/e2/editor": { ...EDITOR, entity_id: "e2", company: { legal_name: "Example UG", trading_name: null, country_code: "DE" } } },
    });
    await user.click(await screen.findByRole("button", { name: "Form" }));
    const papers = await screen.findByRole("region", { name: "Papers" });
    expect(within(papers).queryByRole("button", { name: /Taxpayer Card/ })).toBeNull();
    await user.click(within(papers).getByRole("button", { name: "Add a Paper" }));
    expect(await screen.findByRole("menuitem", { name: /Taxpayer Card/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /ACF/ })).toBeNull();
  });

  it("shows on the question itself what is missing, and sends nothing", async () => {
    const { user } = await open();
    await user.click(within(screen.getByRole("region", { name: "Company" })).getByRole("button", { name: "Add a Question" }));
    await user.click(screen.getByRole("button", { name: "Publish Form" }));
    expect(await screen.findByText("Write the question")).toBeInTheDocument();
    expect(publishForm).not.toHaveBeenCalled();
    await user.type(screen.getByRole("textbox", { name: "Question, English" }), "Number of trucks");
    choose(screen.getByRole("combobox", { name: "Answer" }), "NUMBER");
    await user.click(screen.getByRole("button", { name: "Publish Form" }));
    await waitFor(() => expect(publishForm).toHaveBeenCalled());
    expect(publishForm.mock.calls[0][1].questions).toEqual([expect.objectContaining({ step: "company", type: "NUMBER", label: { en: "Number of trucks" } })]);
  });

  it("previews the form as a company of another country reads it", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("radio", { name: "Preview" }));
    expect(screen.getAllByText(/RCCM/).length).toBeGreaterThan(0);
    choose(screen.getByRole("combobox", { name: "A Company Registered In" }), "DE");
    await user.click(screen.getByRole("radio", { name: "Deutsch" }));
    expect(screen.queryByText(/RCCM/)).toBeNull();
    expect(screen.getAllByText(/Handelsregister/).length).toBeGreaterThan(0);
  });

  it("keeps changes while another tab is open, and asks before closing on them", async () => {
    const { user, onClose } = await open();
    await user.click(screen.getByRole("switch", { name: "Ask for IBAN" }));
    await user.click(screen.getByRole("button", { name: "Link" }));
    await user.click(screen.getByRole("button", { name: "Form" }));
    expect(screen.getByRole("switch", { name: "Ask for IBAN" })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(await screen.findByRole("button", { name: "Keep Editing" }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Close" }));
    const ask = await screen.findByRole("dialog", { name: "Close without saving?" });
    await user.click(within(ask).getByRole("button", { name: "Close Without Saving" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says so when somebody else published meanwhile", async () => {
    publishForm.mockRejectedValue(new ApiError("FORM_CHANGED", "This form was changed meanwhile", 409));
    const { user } = await open();
    await user.click(screen.getByRole("switch", { name: "Ask for IBAN" }));
    await user.click(screen.getByRole("button", { name: "Publish Form" }));
    expect(await screen.findByText("This form was published by someone else")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load Their Form" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Ask for IBAN" })).toBeChecked());
  });
});
