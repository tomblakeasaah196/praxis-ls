/** "Ask the Client" is an email, with the window of every other (MAI-40). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const posts = vi.hoisted(() => [] as { path: string; body: unknown }[]);
const answer = vi.hoisted(() => ({ fails: null as Error | null }));
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method !== "POST") return base.tenant(path);
      posts.push({ path, body: opts.body });
      if (answer.fails) throw answer.fails;
      return { emailed_to: (opts.body as { to: string }).to, test_mode: false };
    },
  };
});

import { AskModal } from "./client-ask";

const CLIENT = "22222222-2222-4222-8222-222222222222";
const BOX = "11111111-1111-4111-8111-111111111111";
const contact = { name: "Ama", email: "ama@client.test", role: null };
const onClose = vi.fn();
const onSaved = vi.fn();
const show = (contacts = [contact]) =>
  renderScreen(<AskModal open clientId={CLIENT} dossiers={[]} onClose={onClose} onSaved={onSaved} />, {
    routes: {
      [`/portal/clients/${CLIENT}/ask-options`]: {
        contacts,
        email: { subject: "We are waiting for something from you", conversation: { suggested: null }, from: { mailboxes: [{ id: BOX, address: "me@forwarder.test" }], company: null, selected: BOX } },
      },
      "/portal/client-requests/document-types": [],
    },
  });

beforeEach(() => {
  posts.splice(0);
  answer.fails = null;
  vi.clearAllMocks();
});

describe("Ask the client", () => {
  it("is an email to the client's contact, from the mailbox chosen, and says to whom it went", async () => {
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole("textbox", { name: /^To/ })).toHaveValue("ama@client.test");
    await user.type(screen.getByRole("textbox", { name: /^Title/ }), "Packing list");
    await user.type(screen.getByRole("combobox", { name: /^Cc/ }), "boss@client.test,");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      path: "/portal/client-requests",
      body: { client_id: CLIENT, kind: "DOCUMENT", title: "Packing list", to: "ama@client.test", mail: { from_connection_id: BOX, cc: ["boss@client.test"] } },
    });
    expect(await screen.findByText("Request sent to ama@client.test.")).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
  });

  it("nobody on file: it asks for an address, and sends nothing without one", async () => {
    const user = userEvent.setup();
    show([]);
    await user.type(await screen.findByRole("textbox", { name: /^Title/ }), "Packing list");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Enter an email address to send it to.")).toBeInTheDocument();
    expect(posts).toHaveLength(0);
  });

  it("a send that fails stays open and says so", async () => {
    const { ApiError } = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
    answer.fails = new ApiError("MAILBOX_REFUSED", "The mailbox did not accept it.", 422);
    const user = userEvent.setup();
    show();
    await user.type(await screen.findByRole("textbox", { name: /^Title/ }), "Packing list");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("The mailbox did not accept it.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
