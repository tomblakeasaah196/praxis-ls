/**
 * The message of an invoice's Send window (DEL-14, tenant test of 31/12/2026):
 * already written, in the client's language, and the sender's to change.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, renderScreen } from "@/test/screen-harness";

const h = vi.hoisted(() => ({
  calls: [] as Record<string, unknown>[],
  mail: { delivered: true, suppressed: false, reason: null, to: "office@client.example", cc: [], from: null, link: false, on_portal: false, portal_failed: false, documents: 1, pages: 2, conversation: null },
}));
vi.mock("@/lib/api-client", async () => {
  const mock = await (await import("@/test/screen-harness")).apiClientMock();
  return {
    ...mock,
    tenant: (path: string, o?: { method?: string; body?: Record<string, unknown> }) => {
      if (o?.method !== "POST") return (mock.tenant as (p: string, ...r: unknown[]) => unknown)(path, o);
      h.calls.push(o.body || {});
      return Promise.resolve({ package: null, mail: h.mail });
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { InvoicePackageSendDialog } from "./invoice-package-send";

const MESSAGE = { EN: "Dear Sir or Madam,\n\nPlease find attached our invoice.", FR: "Madame, Monsieur,\n\nVeuillez trouver ci-joint notre facture." };
const DEFAULTS = {
  stage: "APPROVED", may_send: true, why_not: null, to: "office@client.example", cc: [], contacts: [], client_name: "Acme",
  language: "FR", languages: ["EN", "FR"], subject: { EN: "Invoice INV-1", FR: "Facture INV-1" }, message: MESSAGE, documents: 1, on_portal: false,
  from: { mailboxes: [], company: "ops@company.example", selected: null }, conversation: null,
};

const open = async () => {
  h.calls.length = 0;
  const user = userEvent.setup();
  renderScreen(<InvoicePackageSendDialog invoiceId="inv-1" again={false} onClose={() => {}} onChanged={() => {}} />, {
    routes: { "/invoice-packages/inv-1/send": DEFAULTS },
  });
  // The form takes the place of the window it was loading in.
  const message = await screen.findByRole("textbox", { name: /^Message/ });
  return { user, box: screen.getByRole("dialog", { name: "Send to Client" }), message };
};

describe("the message of an invoice's Send window", () => {
  it("opens written in the client's language, and goes as the sender leaves it", async () => {
    const { user, box, message } = await open();
    expect(message).toHaveValue(MESSAGE.FR);
    await user.click(within(box).getByRole("radio", { name: "EN" }));
    expect(message).toHaveValue(MESSAGE.EN);
    await user.type(message, "\n\nThank you.");
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ language: "EN", message: `${MESSAGE.EN}\n\nThank you.` });
  });

  it("untouched, the server writes it: only it knows whether the file is attached or behind a button", async () => {
    const { user, box } = await open();
    await user.click(within(box).getByRole("button", { name: "Send to Client" }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0].message).toBeNull();
  });
});
