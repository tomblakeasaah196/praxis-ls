/**
 * An invoice for a client with no tax number (E2E-84): the person is told before
 * they submit, may add the number there, and may go on without it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { ApiError } from "@/lib/api-client";
import { setLang } from "@/lib/i18n";
import type { NavAccess } from "@/lib/nav-access";

const CLIENT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const h = vi.hoisted(() => ({ submitInvoice: vi.fn(), updateClient: vi.fn(), missing: null as Record<string, unknown> | null }));

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/masterdata-api", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), updateClient: h.updateClient }));
vi.mock("@/lib/finance-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  submitInvoice: h.submitInvoice,
  getInvoiceTotals: async () => ({
    totals: { subtotal_ht: 100000, disbursement_total: 0, tax_total: 19250, total: 119250 }, advance_applied: 0, net_due: 119250,
    line_count: 1, missing: [], unnamed: [], books: null, tax_number_missing: h.missing,
  }),
}));

const none = { client_id: CLIENT, client: "Example Trading", country: "CM", declared_none: false, waiting: false };

async function show({ clients = ["view", "edit"], onSubmitted = () => {} }: { clients?: string[]; onSubmitted?: () => void } = {}) {
  const { InvoiceSubmitForm } = await import("./invoice-forms");
  const access = {
    modules: ["MOD-03", "MOD-51"], groups: [], byGroup: {}, isCeo: false, version: "v",
    actions: { "MOD-03": clients, "MOD-51": ["view", "create", "edit"] },
  } as unknown as NavAccess;
  renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <InvoiceSubmitForm invoice={{ invoice_id: "inv-1", status: "DRAFT" }} onClose={() => {}} onSubmitted={onSubmitted} onEdit={() => {}} />
    </ShellContext.Provider>,
    { routes: {} },
  );
  await screen.findByText(/119[,\s]250/);
  return userEvent.setup();
}
const submit = () => screen.getByRole("button", { name: "Submit Invoice" });

beforeEach(() => {
  vi.clearAllMocks();
  h.submitInvoice.mockResolvedValue({});
  h.updateClient.mockResolvedValue({});
  h.missing = none;
});
afterEach(() => setLang("en"));

describe("submitting an invoice for a client with no NIU", () => {
  it("says so, and lets it go without the number", async () => {
    const user = await show();
    expect(screen.getByText(/An invoice should carry the NIU of Example Trading\./)).toBeInTheDocument();
    await user.click(submit());
    await waitFor(() => expect(h.submitInvoice).toHaveBeenCalledTimes(1));
    expect(h.updateClient).not.toHaveBeenCalled();
  });

  it("puts the number typed there on the client, then submits", async () => {
    const onSubmitted = vi.fn();
    const user = await show({ onSubmitted });
    await user.type(screen.getByRole("textbox", { name: /NIU/ }), " M012345678901X ");
    await user.click(submit());
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1));
    expect(h.updateClient).toHaveBeenCalledWith(CLIENT, { registrations: [{ kind: "NIU", number: "M012345678901X", country_code: "CM" }] });
    expect(h.updateClient.mock.invocationCallOrder[0]).toBeLessThan(h.submitInvoice.mock.invocationCallOrder[0]);
    expect(await screen.findByText("The NIU of Example Trading was added.")).toBeInTheDocument();
  });

  it("says when the number waits for an approval, and asks for it once", async () => {
    h.updateClient.mockResolvedValue({ pending_changes: [{ change_type: "TAX_REGISTRATION" }] });
    h.submitInvoice.mockRejectedValueOnce(new ApiError("LOCKED", "The server's own words.", 409));
    const user = await show();
    await user.type(screen.getByRole("textbox", { name: /NIU/ }), "M012345678901X");
    await user.click(submit());
    expect(await screen.findByText("The server's own words.")).toBeInTheDocument();
    expect(screen.getByText("The NIU of Example Trading was sent for approval.")).toBeInTheDocument();
    await user.click(submit());
    await waitFor(() => expect(h.submitInvoice).toHaveBeenCalledTimes(2));
    expect(h.updateClient).toHaveBeenCalledTimes(1);
  });

  it("points at a number that cannot be one, and saves nothing until it is put right or taken out", async () => {
    const user = await show();
    const box = screen.getByRole("textbox", { name: /NIU/ });
    await user.type(box, "M01");
    expect(screen.queryByText(/does not look right/)).toBeNull();
    await user.click(submit());
    expect(screen.getByText("This NIU does not look right. Example: M012345678901A")).toBeInTheDocument();
    expect(h.submitInvoice).not.toHaveBeenCalled();
    await user.clear(box);
    await user.click(submit());
    await waitFor(() => expect(h.submitInvoice).toHaveBeenCalledTimes(1));
    expect(h.updateClient).not.toHaveBeenCalled();
  });

  it("offers no box to somebody who may not change clients, and none while one is waiting", async () => {
    await show({ clients: ["view"] });
    expect(screen.getByText(/someone who manages clients can add it/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /NIU/ })).toBeNull();
  });

  it("reads differently for one recorded as having none, and for one already typed", async () => {
    h.missing = { ...none, declared_none: true };
    await show();
    expect(screen.getByText(/Example Trading is recorded as having no NIU\. If that has changed, add it below\./)).toBeInTheDocument();
  });

  it("is said in French to a French reader", async () => {
    setLang("fr");
    h.missing = { ...none, waiting: true };
    await show();
    expect(screen.getByText("NIU en attente d'approbation")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Identifiant Unique/ })).toBeNull();
  });

  it("says nothing when there is nothing to say", async () => {
    h.missing = null;
    await show();
    expect(screen.queryByText(/NIU/)).toBeNull();
  });
});
