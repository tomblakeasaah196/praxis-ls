/**
 * "Sign in with Zoho" and several personal mailboxes (owner, 2 Dec 2026).
 *
 *   · A fourth card in the chooser, on My Mailbox AND Company Mail, opening a
 *     form with three fields: display name, email address, password.
 *   · The form never sends a server host: it sends `preset: "zoho"` and the
 *     server works the hosts out.
 *   · A refused test keeps the person on the form with Zoho's advice and lets
 *     them try another password on the SAME mailbox.
 *   · Typing an address that is on Zoho into the long form switches to the
 *     short one by itself.
 *   · "Add Mailbox" once somebody has one; "Make this my default" off unless
 *     ticked, and offered only when there is a default to change.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import * as apiClient from "@/lib/api-client";
import { resetZohoDetectCache } from "@/components/mail/use-zoho-detect";
import { MailboxesTab } from "./mailboxes";
import { MyMailboxTab } from "./my-mailbox";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

const METHODS = {
  imap_smtp: { available: true, enabled: true, configured: true, reason: null },
  microsoft_graph: { available: true, enabled: true, configured: true, reason: null },
  google_gmail: { available: false, enabled: false, configured: false, reason: "NOT_ENABLED" },
};

const personal = (id: string, address: string, isDefault: boolean) => ({
  email_connection_id: id,
  email_address: address,
  provider: "imap_smtp",
  kind: "PERSONAL",
  status: "CONNECTED",
  is_default: isDefault,
  access_role: "OWNER",
  health: "HEALTHY",
});

const CONNECTED = { email_connection_id: "new-1", email_address: "tom@smartlsgroup.com", status: "CONNECTED", test: { ok: true } };
const REFUSED = {
  email_connection_id: "new-1",
  email_address: "tom@smartlsgroup.com",
  status: "ERROR",
  // What the server sends for Zoho's "Invalid credentials": the window builds
  // its own sentence from `cause`, so the raw reply in `detail` never shows.
  test: {
    ok: false,
    code: "IMAP_AUTH_FAILED",
    cause: "wrong_password",
    sign_in_site: "mail.zoho.eu",
    error: "Zoho says this password is wrong for tom@smartlsgroup.com. Use the password you sign in to mail.zoho.eu with.",
    detail: "Receiving (IMAP) was refused: the mail server rejected this mailbox's sign-in (3 NO [AUTHENTICATIONFAILED] Invalid credentials(Failure)).",
  },
};

const ZOHO_CARD = /Sign in with Zoho/i;

/** The body of the first call to `path` with this method, as the server would receive it. */
function bodyOf(tenant: { mock: { calls: unknown[][] } }, path: string, method: string) {
  const call = tenant.mock.calls.find((c) => String(c[0]) === path && (c[1] as { method?: string } | undefined)?.method === method);
  return call ? ((call[1] as { body?: Record<string, unknown> }).body ?? {}) : null;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetZohoDetectCache();
});

describe("the Zoho card", () => {
  it("is offered to a person connecting their own mailbox, and opens a three-field form", async () => {
    const user = userEvent.setup();
    renderScreen(<MyMailboxTab />, { routes: { "/mail/mailboxes/mine": [], "/mail/connect-methods": METHODS } });

    await user.click(await screen.findByRole("button", { name: /Connect my mailbox/i }));
    await user.click(await screen.findByRole("button", { name: ZOHO_CARD }));

    expect(await screen.findByLabelText(/^Display Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email Address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password/i)).toBeInTheDocument();
    // None of the server settings the long form asks for.
    expect(screen.queryByLabelText(/IMAP/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/SMTP/i)).not.toBeInTheDocument();
    // The IMAP-access and app-password advice is behind the ⓘ, not printed.
    expect(screen.getByRole("button", { name: /About the Zoho password/i })).toBeInTheDocument();
  });

  it("is offered on Company Mail too, for a team address", async () => {
    const user = userEvent.setup();
    renderScreen(<MailboxesTab canCreate />, {
      routes: { "/mail/mailboxes": [], "/mail/catalogue": [], "/mail/connect-methods": METHODS },
    });

    await user.click(await screen.findByRole("button", { name: /new shared mailbox/i }));
    await user.click(await screen.findByRole("button", { name: ZOHO_CARD }));

    expect(await screen.findByLabelText(/^Email Address/i)).toBeInTheDocument();
    // A team address is never anybody's default.
    expect(screen.queryByRole("checkbox", { name: /Make this my default/i })).not.toBeInTheDocument();
  });
});

describe("the short form saves", () => {
  it("sends the address and password with preset zoho, and no hosts", async () => {
    const user = userEvent.setup();
    const tenant = vi.spyOn(apiClient, "tenant");
    renderScreen(<MyMailboxTab />, {
      routes: { "/mail/mailboxes/mine": [], "/mail/connect-methods": METHODS, "/mail/connections": CONNECTED },
    });

    await user.click(await screen.findByRole("button", { name: /Connect my mailbox/i }));
    await user.click(await screen.findByRole("button", { name: ZOHO_CARD }));
    await user.type(await screen.findByLabelText(/^Display Name/i), "Tom Forghab");
    await user.type(screen.getByLabelText(/^Email Address/i), "tom@smartlsgroup.com");
    await user.type(screen.getByLabelText(/^Password/i), "app-password");
    await user.click(screen.getByRole("button", { name: /Connect and Test/i }));

    expect(await screen.findByText(/Connected: tom@smartlsgroup.com/)).toBeInTheDocument();
    const body = bodyOf(tenant, "/mail/connections", "POST");
    expect(body).toMatchObject({
      preset: "zoho", provider: "imap_smtp",
      email_address: "tom@smartlsgroup.com", display_name: "Tom Forghab", password: "app-password",
    });
    expect(body).not.toHaveProperty("imap_host");
    expect(body).not.toHaveProperty("smtp_host");
    // A first mailbox: nothing to tick, and nothing sent.
    expect(body?.make_default).toBeUndefined();
  });

  it("a team address goes through the shared-mailbox route with its slot", async () => {
    const user = userEvent.setup();
    const tenant = vi.spyOn(apiClient, "tenant");
    renderScreen(<MailboxesTab canCreate />, {
      routes: {
        "/mail/mailboxes/shared": { ...CONNECTED, email_address: "operations@smartlsgroup.com" },
        "/mail/mailboxes": [],
        "/mail/catalogue": [{ catalogue_key: "OPERATIONS", label_en: "Operations", suggested_local_part: "operations", department: "Ops", configured: false, is_enabled: true, feeds: [] }],
        "/mail/connect-methods": METHODS,
      },
    });

    await user.click(await screen.findByText("Operations"));
    await user.click(await screen.findByRole("button", { name: ZOHO_CARD }));
    await user.type(await screen.findByLabelText(/^Email Address/i), "operations@smartlsgroup.com");
    await user.type(screen.getByLabelText(/^Password/i), "pw");
    await user.click(screen.getByRole("button", { name: /Connect and Test/i }));

    await screen.findByText(/Connected: operations@smartlsgroup.com/);
    expect(bodyOf(tenant, "/mail/mailboxes/shared", "POST")).toMatchObject({
      preset: "zoho", catalogue_key: "OPERATIONS", department: "Ops", email_address: "operations@smartlsgroup.com",
    });
  });

  it("a refused password says the password is wrong, and Try Again re-tests the same mailbox", async () => {
    const user = userEvent.setup();
    const tenant = vi.spyOn(apiClient, "tenant");
    renderScreen(<MyMailboxTab />, {
      routes: {
        "/mail/mailboxes/mine": [],
        "/mail/connect-methods": METHODS,
        "/mail/connections/new-1": CONNECTED,
        "/mail/connections": REFUSED,
      },
    });

    await user.click(await screen.findByRole("button", { name: /Connect my mailbox/i }));
    await user.click(await screen.findByRole("button", { name: ZOHO_CARD }));
    await user.type(await screen.findByLabelText(/^Email Address/i), "tom@smartlsgroup.com");
    await user.type(screen.getByLabelText(/^Password/i), "usual-password");
    await user.click(screen.getByRole("button", { name: /Connect and Test/i }));

    expect(
      await screen.findByText("Zoho says this password is wrong for tom@smartlsgroup.com. Use the password you sign in to mail.zoho.eu with."),
    ).toBeInTheDocument();
    // No guesses and no protocol dump in the window.
    expect(screen.queryByText(/AUTHENTICATIONFAILED|Invalid credentials|IMAP access|Check three things/)).not.toBeInTheDocument();
    // The one other cause is the ⓘ on the password field.
    expect(screen.getByRole("button", { name: /About the Zoho password/i })).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Password/i), "app-password");
    await user.click(screen.getByRole("button", { name: /Try Again/i }));

    expect(await screen.findByText(/Connected: tom@smartlsgroup.com/)).toBeInTheDocument();
    expect(bodyOf(tenant, "/mail/connections/new-1", "PATCH")).toEqual({ preset: "zoho", password: "app-password" });
    // One create only: the retry did not try to connect the address twice.
    expect(tenant.mock.calls.filter((c) => String(c[0]) === "/mail/connections" && (c[1] as { method?: string })?.method === "POST")).toHaveLength(1);
  });
});

describe("Zoho is noticed while the address is typed", () => {
  it("the team address form switches to the Zoho form by itself", async () => {
    const user = userEvent.setup();
    renderScreen(<MailboxesTab canCreate />, {
      routes: {
        "/mail/zoho-preset": { email: "ops@smartlsgroup.com", zoho: true, data_centre: "US" },
        "/mail/mailboxes": [],
        "/mail/catalogue": [],
        "/mail/connect-methods": METHODS,
      },
    });

    await user.click(await screen.findByRole("button", { name: /new shared mailbox/i }));
    await user.click(await screen.findByRole("button", { name: /Use Your Own Mail Server/i }));
    expect(await screen.findByLabelText(/IMAP Host/i)).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/@yourcompany\.cm/), "ops@smartlsgroup.com");

    // The long form goes; the short one arrives with the address already in it.
    await waitFor(() => expect(screen.queryByLabelText(/IMAP Host/i)).not.toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByLabelText(/^Email Address/i)).toHaveValue("ops@smartlsgroup.com");
  });

  it("the personal form switches too", async () => {
    const user = userEvent.setup();
    renderScreen(<MyMailboxTab />, {
      routes: {
        "/mail/zoho-preset": { email: "tom@smartlsgroup.com", zoho: true },
        "/mail/mailboxes/mine": [],
        "/mail/connect-methods": METHODS,
      },
    });

    await user.click(await screen.findByRole("button", { name: /Connect my mailbox/i }));
    await user.click(await screen.findByRole("button", { name: /Use Your Own Mail Server/i }));
    await user.type(await screen.findByPlaceholderText("you@yourcompany.cm"), "tom@smartlsgroup.com");

    expect(await screen.findByLabelText(/^Email Address/i, {}, { timeout: 3000 })).toHaveValue("tom@smartlsgroup.com");
  });

  it("an address that is not on Zoho leaves the long form alone", async () => {
    const user = userEvent.setup();
    renderScreen(<MailboxesTab canCreate />, {
      routes: {
        "/mail/zoho-preset": { email: "ops@smartls.cm", zoho: false },
        "/mail/mailboxes": [],
        "/mail/catalogue": [],
        "/mail/connect-methods": METHODS,
      },
    });

    await user.click(await screen.findByRole("button", { name: /new shared mailbox/i }));
    await user.click(await screen.findByRole("button", { name: /Use Your Own Mail Server/i }));
    await user.type(await screen.findByPlaceholderText(/@yourcompany\.cm/), "ops@smartls.cm");
    await new Promise((r) => setTimeout(r, 900));
    expect(screen.getByLabelText(/IMAP Host/i)).toBeInTheDocument();
  });
});

describe("several personal mailboxes", () => {
  const TWO = [personal("c1", "tom@smartls.cm", true), personal("c2", "t.forghab@smartlsgroup.com", false)];

  it("lists every personal mailbox and offers Add Mailbox", async () => {
    renderScreen(<MyMailboxTab />, { routes: { "/mail/mailboxes/mine": TWO, "/mail/connect-methods": METHODS } });

    expect(await screen.findByText("tom@smartls.cm")).toBeInTheDocument();
    expect(screen.getByText("t.forghab@smartlsgroup.com")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Sync Now$/ })).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Add Mailbox$/ })).toBeInTheDocument();
  });

  it("nobody with no mailbox yet is shown Add Mailbox or the tick box", async () => {
    const user = userEvent.setup();
    renderScreen(<MyMailboxTab />, { routes: { "/mail/mailboxes/mine": [], "/mail/connect-methods": METHODS } });

    expect(await screen.findByRole("button", { name: /Connect my mailbox/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Add Mailbox$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Connect my mailbox/i }));
    await screen.findByRole("button", { name: ZOHO_CARD });
    expect(screen.queryByRole("checkbox", { name: /Make this my default/i })).not.toBeInTheDocument();
  });

  it("Add Mailbox opens the chooser, with the tick box OFF", async () => {
    const user = userEvent.setup();
    renderScreen(<MyMailboxTab />, { routes: { "/mail/mailboxes/mine": TWO, "/mail/connect-methods": METHODS } });

    await user.click(await screen.findByRole("button", { name: /^Add Mailbox$/ }));
    expect(await screen.findByRole("button", { name: ZOHO_CARD })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sign in with Microsoft/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Make this my default/i })).not.toBeChecked();
  });

  it("unticked, a third mailbox is sent with make_default false", async () => {
    const user = userEvent.setup();
    const tenant = vi.spyOn(apiClient, "tenant");
    renderScreen(<MyMailboxTab />, {
      routes: { "/mail/mailboxes/mine": TWO, "/mail/connect-methods": METHODS, "/mail/connections": CONNECTED },
    });

    await user.click(await screen.findByRole("button", { name: /^Add Mailbox$/ }));
    await user.click(await screen.findByRole("button", { name: ZOHO_CARD }));
    await user.type(await screen.findByLabelText(/^Email Address/i), "tom@smartlsgroup.com");
    await user.type(screen.getByLabelText(/^Password/i), "pw");
    await user.click(screen.getByRole("button", { name: /Connect and Test/i }));

    await screen.findByText(/Connected:/);
    expect(bodyOf(tenant, "/mail/connections", "POST")).toMatchObject({ make_default: false });
  });

  it("ticked in the chooser, it travels to the form and is sent as make_default true", async () => {
    const user = userEvent.setup();
    const tenant = vi.spyOn(apiClient, "tenant");
    renderScreen(<MyMailboxTab />, {
      routes: { "/mail/mailboxes/mine": TWO, "/mail/connect-methods": METHODS, "/mail/connections": CONNECTED },
    });

    await user.click(await screen.findByRole("button", { name: /^Add Mailbox$/ }));
    await user.click(await screen.findByRole("checkbox", { name: /Make this my default/i }));
    await user.click(screen.getByRole("button", { name: ZOHO_CARD }));
    // Still ticked on the form, where it can be changed.
    expect(await screen.findByRole("checkbox", { name: /Make this my default/i })).toBeChecked();
    await user.type(screen.getByLabelText(/^Email Address/i), "tom@smartlsgroup.com");
    await user.type(screen.getByLabelText(/^Password/i), "pw");
    await user.click(screen.getByRole("button", { name: /Connect and Test/i }));

    await screen.findByText(/Connected:/);
    expect(bodyOf(tenant, "/mail/connections", "POST")).toMatchObject({ make_default: true });
  });

  it("ticked before Microsoft, it rides to consent in the start request", async () => {
    const user = userEvent.setup();
    const tenant = vi.spyOn(apiClient, "tenant");
    const realLocation = window.location;
    let href = "";
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, set href(v: string) { href = v; }, get href() { return href; } },
    });
    try {
      renderScreen(<MyMailboxTab />, {
        routes: {
          "/mail/mailboxes/mine": TWO,
          "/mail/connect-methods": METHODS,
          "/mail/oauth/microsoft/start": { url: "https://login.microsoftonline.com/x" },
        },
      });
      await user.click(await screen.findByRole("button", { name: /^Add Mailbox$/ }));
      await user.click(await screen.findByRole("checkbox", { name: /Make this my default/i }));
      await user.click(screen.getByRole("button", { name: /Sign in with Microsoft/i }));
      await waitFor(() => expect(href).toBe("https://login.microsoftonline.com/x"));
      const start = tenant.mock.calls.map((c) => String(c[0])).find((u) => u.startsWith("/mail/oauth/microsoft/start"));
      expect(start).toContain("make_default=true");
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    }
  });

  it("Make Default works on the mailbox that is not the default", async () => {
    const user = userEvent.setup();
    const tenant = vi.spyOn(apiClient, "tenant");
    renderScreen(<MyMailboxTab />, { routes: { "/mail/mailboxes/mine": TWO, "/mail/connect-methods": METHODS } });

    await screen.findByText("t.forghab@smartlsgroup.com");
    const menus = screen.getAllByRole("button", { name: /Mailbox actions/i });
    // Default first, so the second card is the one that is not.
    await user.click(menus[1]);
    await user.click(await screen.findByRole("menuitem", { name: /^Make Default$/ }));

    await waitFor(() => expect(tenant.mock.calls.some((c) => String(c[0]) === "/mail/connections/c2/default")).toBe(true));
  });
});
