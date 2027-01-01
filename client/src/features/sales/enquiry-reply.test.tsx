/**
 * The reply to a website message has the email window every other email has
 * (MAI-40, 31/12/2026): From, the conversation, the people in copy, the subject.
 */
import { beforeEach, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const h = vi.hoisted(() => ({ bodies: {} as Record<string, unknown> }));
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method) h.bodies[path] = opts.body;
      return mock.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ManageEnquiryModal } from "./enquiry-forms";

const BOX = "11111111-1111-4111-8111-111111111111";
const open = (status = "READ") =>
  renderScreen(<ManageEnquiryModal enquiry={{ contact_enquiry_id: "e1", status }} onClose={() => {}} onDone={() => {}} />, {
    routes: {
      "/intake/enquiries/e1": { contact_enquiry_id: "e1", status, name: "Visitor", email: "visitor@example.test", message: "Two containers.", responses: [] },
      "/intake/enquiries/e1/reply-window": {
        subject: "Re: your message MSG-1", conversation: { suggested: null },
        from: { mailboxes: [{ id: BOX, address: "me@forwarder.test" }], company: "support@forwarder.test", selected: null },
      },
      "/intake/enquiries/e1/respond": { enquiry: {} },
    },
  });

beforeEach(() => {
  h.bodies = {};
});

it("opens on the company's address and the subject it leaves under", async () => {
  open();
  expect(await screen.findByRole("combobox", { name: "From" })).toHaveTextContent("support@forwarder.test");
  expect(screen.getByRole("textbox", { name: "Subject" })).toHaveValue("Re: your message MSG-1");
});

it("sends from the mailbox chosen, with the people in copy", async () => {
  const user = userEvent.setup();
  open();
  await user.click(await screen.findByRole("combobox", { name: "From" }));
  await user.click(await screen.findByRole("option", { name: /me@forwarder\.test/ }));
  await user.type(screen.getByRole("combobox", { name: /^Cc/ }), "boss@example.test,");
  await user.type(screen.getByRole("textbox", { name: /^Message/ }), "Here are our rates.");
  await user.click(screen.getByRole("button", { name: "Send Reply" }));
  await waitFor(() => expect(h.bodies["/intake/enquiries/e1/respond"]).toEqual({ body: "Here are our rates.", mail: { from_connection_id: BOX, cc: ["boss@example.test"] } }));
});

it("is not asked for on a closed message", async () => {
  open("CLOSED");
  expect(await screen.findByDisplayValue("visitor@example.test")).toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "From" })).toBeNull();
});
