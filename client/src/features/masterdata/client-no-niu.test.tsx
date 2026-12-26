/**
 * New Client: a "No NIU" tick (live QA 08/12/2026, OUT-4a).
 *
 * A client with no taxpayer number could not be entered: the NIU box refused
 * "NIL" and a tenant that requires NIU refused a blank. The owner's decision is
 * a "No NIU" tick beside the box: it empties and locks the box, and the client
 * is saved with `no_niu: true` and no NIU registration.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

const sent = vi.hoisted(() => [] as { path: string; body?: unknown }[]);

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method === "POST" && path === "/clients") {
        sent.push({ path, body: opts.body });
        return { client_id: "c-new", name: "Example Services SA" };
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ClientForm } from "./clients";

beforeEach(() => {
  sent.length = 0;
});

describe("New Client · No NIU", () => {
  it("locks the NIU box and saves the client with no_niu and no NIU registration", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientForm row={null} onClose={() => {}} onSaved={() => {}} />);

    await user.type(await screen.findByPlaceholderText("Acme SA"), "Example Services SA");
    const niu = document.getElementById("reg-NIU") as HTMLInputElement;
    await user.type(niu, "NIL");
    await user.click(screen.getByRole("checkbox", { name: "No NIU" }));

    expect(niu).toBeDisabled();
    expect(niu.value).toBe("");

    // The seeded policy requires the company phone (13900); the form now says
    // so at the box before it submits (F-01).
    await user.type(screen.getByLabelText(/^Phone/), "+237690000000");
    await user.click(screen.getByRole("button", { name: /create client/i }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const body = sent[0].body as {
      no_niu?: boolean;
      registrations?: { kind: string }[];
    };
    expect(body.no_niu).toBe(true);
    expect((body.registrations || []).some((r) => r.kind === "NIU")).toBe(false);
  });

  it("is not offered for a country with no NIU", async () => {
    renderScreen(
      <ClientForm
        row={{ client_id: "c1", name: "Acme GmbH", country_code: "DE" } as never}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    await screen.findByDisplayValue("Acme GmbH");
    expect(screen.queryByRole("checkbox", { name: "No NIU" })).toBeNull();
  });
});
