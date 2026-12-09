/**
 * System Email: the From address (3 Dec 2026).
 *
 * The form had no From field, so a tenant saved its own SMTP with no sender and
 * every message went out "from" the Praxis no-reply address, which the tenant's
 * own server refused. These pin the field: pre-filled with the SMTP user,
 * checked by the shared rule before Save, and a Test that says when the From is
 * not the signed-in account.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

type Email = {
  smtp_host: string | null;
  smtp_port: number;
  smtp_user: string | null;
  from: string | null;
  from_name?: string | null;
  reply_to: string | null;
  pass_set: boolean;
};
const setEmailConfig = vi.fn(async (_b: Record<string, unknown>) => ({}));
const testEmail = vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true }));
let email: Email;
vi.mock("@/lib/smartcomm-api", () => ({
  getCommsConfig: async () => ({ email }),
  setEmailConfig: (b: Record<string, unknown>) => setEmailConfig(b),
  testEmail: () => testEmail(),
}));
vi.mock("../mail-setup-wizard", () => ({ MailSetupWizard: () => null }));
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

import { SystemEmailSection } from "../setup";
import { senderFieldsFrom } from "../system-email-sender";

const ZOHO: Email = {
  smtp_host: "smtp.example.com",
  smtp_port: 465,
  smtp_user: "support@example.com",
  from: null,
  from_name: null,
  reply_to: null,
  pass_set: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  email = { ...ZOHO };
});

async function open() {
  const user = userEvent.setup();
  renderScreen(<SystemEmailSection />);
  await screen.findByDisplayValue("smtp.example.com");
  return user;
}
const fromInput = () => screen.getByLabelText(/^From Address/) as HTMLInputElement;
const userInput = () => screen.getByPlaceholderText("apikey / user") as HTMLInputElement;
const lastBody = () => setEmailConfig.mock.calls.at(-1)?.[0];

describe("System Email: From Address", () => {
  it("pre-fills an empty From with the SMTP user, and saves it", async () => {
    const user = await open();
    expect(fromInput().value).toBe("support@example.com");
    await user.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(setEmailConfig).toHaveBeenCalled());
    expect(lastBody()).toMatchObject({ from: "support@example.com" });
  });

  it("follows the SMTP user until the operator types a From of their own", async () => {
    const user = await open();
    await user.clear(userInput());
    await user.type(userInput(), "desk@example.com");
    expect(fromInput().value).toBe("desk@example.com");

    await user.clear(fromInput());
    await user.type(fromInput(), "billing@example.com");
    await user.clear(userInput());
    await user.type(userInput(), "other@example.com");
    expect(fromInput().value).toBe("billing@example.com");
  });

  it("does not pre-fill a sign-in that is not an address", async () => {
    email = { ...ZOHO, smtp_user: "apikey" };
    await open();
    expect(fromInput().value).toBe("");
  });

  it("asks for a From when the sign-in is not an address, and does not save without one", async () => {
    email = { ...ZOHO, smtp_user: "apikey" };
    const user = await open();
    await user.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByText("Enter the address this server sends from.")).toBeInTheDocument();
    expect(setEmailConfig).not.toHaveBeenCalled();
  });

  it("refuses a From that is not an address, with the shared message, and does not save", async () => {
    const user = await open();
    await user.clear(fromInput());
    await user.type(fromInput(), "support");
    await user.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByText("Enter an email address, such as billing@example.com.")).toBeInTheDocument();
    expect(setEmailConfig).not.toHaveBeenCalled();
  });

  it("splits a saved display-form From into the address and the name, and saves both", async () => {
    email = { ...ZOHO, from: '"Example Support" <support@example.com>' };
    const user = await open();
    expect(fromInput().value).toBe("support@example.com");
    expect(screen.getByDisplayValue("Example Support")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(setEmailConfig).toHaveBeenCalled());
    expect(lastBody()).toMatchObject({ from: "support@example.com", from_name: "Example Support" });
  });

  it("sends null for a Reply-To the operator emptied", async () => {
    email = { ...ZOHO, from: "support@example.com", reply_to: "help@example.com" };
    const user = await open();
    await user.clear(screen.getByDisplayValue("help@example.com"));
    await user.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(setEmailConfig).toHaveBeenCalled());
    expect(lastBody()).toMatchObject({ reply_to: null });
  });
});

describe("System Email: Test", () => {
  it("warns when the From is not the signed-in account", async () => {
    testEmail.mockResolvedValueOnce({ ok: true, smtp_host: "smtp.example.com", from_matches_user: false });
    const user = await open();
    await user.click(screen.getByRole("button", { name: /^test$/i }));
    expect(
      await screen.findByText(/the From address is not the SMTP user/),
    ).toBeInTheDocument();
  });

  it("says nothing more when the From is the signed-in account", async () => {
    testEmail.mockResolvedValueOnce({ ok: true, smtp_host: "smtp.example.com", from_matches_user: true });
    const user = await open();
    await user.click(screen.getByRole("button", { name: /^test$/i }));
    await screen.findByText(/Connected/);
    expect(screen.queryByText(/the From address is not the SMTP user/)).not.toBeInTheDocument();
  });

  it("shows the whole MAIL_FROM_MISSING message, fix included", async () => {
    const message =
      "Your own mail server is set up but has no From address, and its sign-in is not an email address. "
      + "Add a From address in Comms, Setup, System Email.";
    testEmail.mockResolvedValueOnce({ ok: false, code: "MAIL_FROM_MISSING", error: message });
    const user = await open();
    await user.click(screen.getByRole("button", { name: /^test$/i }));
    expect(await screen.findByText(/Add a From address in Comms, Setup, System Email\./)).toBeInTheDocument();
  });
});

describe("System Email: Save, then Test (audit S7)", () => {
  it("says it saved", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: /^save/i }));
    expect(await screen.findByText("System email saved.")).toBeInTheDocument();
  });

  it("waits for Save while there are changes: Test tests what was saved, not what was typed", async () => {
    const user = await open();
    expect(screen.getByRole("button", { name: /^test$/i })).toBeEnabled();
    await user.type(screen.getByPlaceholderText("smtp.provider.com"), "x");
    expect(screen.getByRole("button", { name: /^test$/i })).toBeDisabled();
    expect(screen.getByText("Save first, then test.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^test$/i })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: /^test$/i }));
    expect(testEmail).toHaveBeenCalled();
  });
});

describe("senderFieldsFrom", () => {
  it("keeps a saved bare From and marks it as the operator's own", () => {
    expect(senderFieldsFrom({ ...ZOHO, from: "billing@example.com" })).toMatchObject({
      from: "billing@example.com",
      fromFollowsUser: false,
    });
  });
  it("keeps following the sign-in when the saved From IS the sign-in", () => {
    // The form saves the pre-filled sign-in; a later change of SMTP User must
    // take the From with it, or the server refuses every message.
    expect(senderFieldsFrom({ ...ZOHO, from: "support@example.com" }).fromFollowsUser).toBe(true);
    expect(senderFieldsFrom({ ...ZOHO, from: '"Support" <Support@Example.com>' }).fromFollowsUser).toBe(true);
    expect(senderFieldsFrom({ ...ZOHO, smtp_user: "apikey", from: "support@example.com" }).fromFollowsUser).toBe(false);
  });
  it("prefers a saved From Name over the name inside the From", () => {
    expect(
      senderFieldsFrom({ ...ZOHO, from: '"Old" <a@example.com>', from_name: "New" }),
    ).toMatchObject({ from: "a@example.com", from_name: "New" });
  });
});
