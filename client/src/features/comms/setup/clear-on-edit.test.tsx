/**
 * An emptied field on a comms EDIT form clears the stored value.
 *
 * Both forms here used to send a blank as an ABSENT key, and an absent key is
 * "leave it alone" to the API, so the old value came back on the next open:
 *
 *   · System Email: an SMTP user deleted to move to an unauthenticated relay;
 *   · a mailbox's settings: a display name deleted so mail goes out under the
 *     bare address.
 *
 * A blank is sent as `null` only when the saved record HELD a value, so a field
 * that was never set is not touched, and a blank password still means "keep".
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const setEmailConfig = vi.fn(async (_b: Record<string, unknown>) => ({}));
const config = {
  email: {
    smtp_host: "mail.smtp2go.com",
    smtp_port: 465,
    smtp_user: "relay-user",
    // A relay whose sign-in is not an address needs a From of its own: without
    // one every message fails, and the form refuses to save (#679).
    from: "billing@example.com",
    reply_to: null,
    pass_set: true,
  },
};
vi.mock("@/lib/smartcomm-api", () => ({
  getCommsConfig: async () => config,
  setEmailConfig: (b: Record<string, unknown>) => setEmailConfig(b),
  testEmail: async () => ({ ok: true }),
}));
vi.mock("../mail-setup-wizard", () => ({ MailSetupWizard: () => null }));

const updateImapConnection = vi.fn(
  async (_id: string, _b: Record<string, unknown>) => ({ status: "CONNECTED", test: { ok: true } }),
);
vi.mock("@/lib/mail-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/mail-api")>()),
  updateImapConnection: (id: string, b: Record<string, unknown>) => updateImapConnection(id, b),
}));
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

import { SystemEmailSection } from "../setup";
import { EditMailboxSettings } from "./mailboxes";

beforeEach(() => vi.clearAllMocks());

describe("System Email", () => {
  async function open() {
    const user = userEvent.setup();
    renderScreen(<SystemEmailSection />);
    await screen.findByDisplayValue("relay-user");
    return user;
  }
  const lastBody = () => setEmailConfig.mock.calls.at(-1)?.[0];

  it("sends null for an SMTP user the operator emptied", async () => {
    const user = await open();
    await user.clear(screen.getByDisplayValue("relay-user"));
    await user.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(setEmailConfig).toHaveBeenCalled());
    expect(lastBody()).toMatchObject({ smtp_user: null, smtp_host: "mail.smtp2go.com", smtp_port: 465 });
  });

  it("sends null for an emptied host and port, and leaves a blank password out", async () => {
    const user = await open();
    await user.clear(screen.getByDisplayValue("mail.smtp2go.com"));
    await user.clear(screen.getByDisplayValue("465"));
    await user.click(screen.getByRole("button", { name: /^save/i }));
    await waitFor(() => expect(setEmailConfig).toHaveBeenCalled());
    const body = lastBody()!;
    expect(body.smtp_host).toBeNull();
    expect(body.smtp_port).toBeNull();
    expect(body.smtp_pass).toBeUndefined();
  });
});

describe("Edit Mailbox Settings", () => {
  const CONN = {
    email_connection_id: "c-1",
    email_address: "ops@jbspraxis.com",
    display_name: "Operations",
    provider: "imap_smtp" as const,
    status: "CONNECTED" as const,
    imap_host: "mail.jbspraxis.com",
    imap_port: 993,
    smtp_host: "mail.jbspraxis.com",
    smtp_port: 465,
    auth_user: "ops@jbspraxis.com",
  };
  async function open(conn: Record<string, unknown>) {
    const user = userEvent.setup();
    renderScreen(
      <EditMailboxSettings connectionId="c-1" onClose={() => {}} onDone={() => {}} />,
      { routes: { "/mail/connections": [conn] } },
    );
    await screen.findAllByDisplayValue("ops@jbspraxis.com");
    return user;
  }
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole("button", { name: /save and test/i }));

  it("sends null for a display name the operator emptied", async () => {
    const user = await open(CONN);
    await user.clear(screen.getByDisplayValue("Operations"));
    await save(user);
    await waitFor(() => expect(updateImapConnection).toHaveBeenCalled());
    expect(updateImapConnection.mock.calls[0][1]).toMatchObject({ display_name: null });
  });

  it("STAYS OPEN on a failed test, saying why, and closes on a pass (audit S3)", async () => {
    const closed = vi.fn();
    const done = vi.fn();
    updateImapConnection.mockResolvedValueOnce({
      status: "ERROR",
      test: { ok: false, error: "535 Authentication failed" },
    } as never);
    const user = userEvent.setup();
    renderScreen(
      <EditMailboxSettings connectionId="c-1" onClose={closed} onDone={done} />,
      { routes: { "/mail/connections": [CONN] } },
    );
    await screen.findAllByDisplayValue("ops@jbspraxis.com");
    await save(user);
    expect(await screen.findByText(/535 Authentication failed/)).toBeInTheDocument();
    // Saved, so the list behind is refreshed; but the dialog is still up.
    expect(done).toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();

    await save(user);
    await waitFor(() => expect(closed).toHaveBeenCalled());
  });

  it("does not send a name for a mailbox that never had one", async () => {
    const user = await open({ ...CONN, display_name: null });
    await save(user);
    await waitFor(() => expect(updateImapConnection).toHaveBeenCalled());
    expect(updateImapConnection.mock.calls[0][1].display_name).toBeUndefined();
  });
});
