/** "Send by Email" on a team message has the email window of every other (MAI-40). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const posts = vi.hoisted(() => [] as { path: string; body: unknown }[]);
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method !== "POST") return base.tenant(path);
      posts.push({ path, body: opts.body });
      return { emailed: ["ama@client.test"], already: [] };
    },
  };
});

import { SendByEmailDialog } from "./client-message-email";

const MSG = { message_id: "m1", body: "It left this morning.", created_at: "2026-12-31T10:00:00Z" };
const BOX = "11111111-1111-4111-8111-111111111111";
const WINDOW = {
  recipients: [
    { email: "ama@client.test", full_name: "Ama", signed_in: true, emails_off: false },
    { email: "ben@client.test", full_name: null, signed_in: false, emails_off: false },
  ],
  email: {
    refs: ["client:c1"], subject: "Client · F-1", conversation: { suggested: null },
    from: { mailboxes: [{ id: BOX, address: "me@forwarder.test" }], company: "hello@forwarder.test", selected: BOX },
  },
};
const show = (answer: unknown) =>
  renderScreen(<SendByEmailDialog message={MSG} onClose={() => {}} onSent={() => {}} />, { routes: { "/portal/chat/messages/m1/recipients": answer } });

beforeEach(() => posts.splice(0));

describe("Send by Email", () => {
  it("leaves from the mailbox chosen, with the people in copy, to whoever is ticked", async () => {
    const user = userEvent.setup();
    show(WINDOW);
    expect(await screen.findByRole("combobox", { name: "From" })).toHaveTextContent("me@forwarder.test");
    expect(screen.getByRole("textbox", { name: "Subject" })).toHaveValue("Client · F-1");
    const people = screen.getByRole("list", { name: "Recipients" });
    await user.click(within(people).getByRole("checkbox", { name: /ben@client\.test/ }));
    await user.type(screen.getByRole("combobox", { name: /^Cc/ }), "boss@client.test,");
    await user.click(screen.getByRole("button", { name: "Send Email" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      path: "/portal/chat/messages/m1/email",
      body: { recipients: ["ama@client.test"], mail: { from_connection_id: BOX, cc: ["boss@client.test"] } },
    });
    expect((posts[0].body as { mail: object }).mail).not.toHaveProperty("subject");
  });

  it("nobody ticked, nothing to send; nobody at the client, it says so", async () => {
    const user = userEvent.setup();
    const first = show(WINDOW);
    for (const box of within(await screen.findByRole("list", { name: "Recipients" })).getAllByRole("checkbox")) await user.click(box);
    expect(screen.getByRole("button", { name: "Send Email" })).toBeDisabled();
    first.unmount();
    show({ ...WINDOW, recipients: [] });
    expect(await screen.findByText(/Nobody at the client can see this conversation yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send Email" })).toBeNull();
  });
});
