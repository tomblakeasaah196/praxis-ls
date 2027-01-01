/**
 * Sending a quotation (SIG-23, meeting of 31/12/2026): only a person the client
 * named may accept it, so the window asks for one when nobody is listed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import type { Quotation } from "@/lib/quotation-api";

const h = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method) h.sent.push(opts.body ?? {});
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: {} }) }));

import { SendDialog } from "./quotation-dialogs";

const Q = { quotation_id: "q-1", doc_number: "QUO-1", status: "DRAFT", entity_id: "00000000-0000-4000-8000-0000000000e1", languages: ["EN"], language: "EN", sent_to: null, sent_cc: [] } as unknown as Quotation;
const DEFAULTS = {
  contacts: [{ name: "Peter Example", email: "peter@client.example" }],
  from: { mailboxes: [], company: "sales@company.example", selected: null },
  conversation: null,
};

/** The window with its fields: the one that reads them first is another. */
async function open(signatories: unknown) {
  renderScreen(<SendDialog open onClose={() => {}} q={Q} language="EN" onSent={() => {}} />, {
    routes: {
      "/quotations/q-1/send-defaults": { ...DEFAULTS, signatories },
      "/quotations/q-1/send": { mail: { delivered: true, to: "peter@client.example", attached: true }, link: null },
    },
  });
  await screen.findByRole("region", { name: "Who May Sign" });
  return screen.getByRole("dialog", { name: "Send Quotation" });
}

beforeEach(() => {
  h.sent.length = 0;
});

describe("who may accept the quotation", () => {
  it("is asked when nobody is listed, follows the address in To, and goes with it", async () => {
    const user = userEvent.setup();
    const box = await open({ needed: true, company: "Client Example", people: [] });
    const ask = await within(box).findByRole("region", { name: "Who May Sign" });
    expect(ask).toHaveTextContent("Who May Sign for Client Example?");
    await user.type(within(box).getByRole("textbox", { name: /^To/ }), "peter@client.example");
    expect(within(ask).getByRole("textbox", { name: /Full Name/ })).toHaveValue("Peter Example");
    expect(within(ask).getByRole("textbox", { name: /Their Email/ })).toHaveValue("peter@client.example");
    await user.type(within(ask).getByRole("textbox", { name: /Role/ }), "Manager");
    await user.click(within(box).getByRole("button", { name: "Send Quotation" }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0].signatory).toEqual({ full_name: "Peter Example", role: "Manager", email: "peter@client.example" });
  });

  it("does not leave while nobody is named", async () => {
    const user = userEvent.setup();
    const box = await open({ needed: true, company: "Client Example", people: [] });
    await user.type(await within(box).findByRole("textbox", { name: /^To/ }), "someone@client.example");
    await user.click(within(box).getByRole("button", { name: "Send Quotation" }));
    expect(await within(box).findByText("Their full name is required.")).toBeInTheDocument();
    expect(h.sent).toEqual([]);
  });

  it("says the person it goes to may not accept it, with one button that names them as well", async () => {
    const user = userEvent.setup();
    const box = await open({ needed: false, company: "Client Example", people: [{ signatory_id: "s-1", full_name: "Awa Example", role: null, email: "awa@client.example" }] });
    await user.type(await within(box).findByRole("textbox", { name: /^To/ }), "peter@client.example");
    expect(within(box).getByText(/Peter Example receives this email and cannot sign it/)).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Add to Who May Sign" }));
    await user.click(within(box).getByRole("button", { name: "Send Quotation" }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0].signatory).toEqual({ full_name: "Peter Example", role: null, email: "peter@client.example" });
  });

  it("is said, not asked, when somebody is listed; another can be added on the way", async () => {
    const user = userEvent.setup();
    const box = await open({ needed: false, company: "Client Example", people: [{ signatory_id: "s-1", full_name: "Awa Example", role: null, email: "awa@client.example" }] });
    expect(await within(box).findByText(/Awa Example/)).toBeInTheDocument();
    await user.type(within(box).getByRole("textbox", { name: /^To/ }), "peter@client.example");
    await user.click(within(box).getByRole("button", { name: "Add Someone" }));
    await user.click(within(box).getAllByRole("button", { name: "Cancel" })[0]);
    await user.click(within(box).getByRole("button", { name: "Send Quotation" }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0]).not.toHaveProperty("signatory");
  });
});
