/**
 * Edit Client: emptying a field and saving clears it.
 *
 * The form's schema turns a blank box into `undefined`, so the PATCH used to go
 * out without the key and the server kept the old value: a deleted email or a
 * removed NIU was back on the next open. The edit now sends `null` for what the
 * operator emptied, and only for what the record held.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

const sent = vi.hoisted(() => [] as { path: string; method?: string; body?: unknown }[]);

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (opts?.method === "PATCH") {
        sent.push({ path, method: opts.method, body: opts.body });
        return {};
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ClientForm } from "./clients";
import type * as api from "@/lib/masterdata-api";

const ROW = {
  client_id: "c1",
  name: "Acme Trading SARL",
  legal_name: "Acme Trading SARL",
  trading_name: "Acme",
  email: "billing@acme.cm",
  phone: "+237690000000",
  country_code: "CM",
  niu: "M012345678901A",
  rccm: null,
  payment_terms_days: 30,
  credit_limit: null,
  is_withholding_agent: false,
  is_active: true,
} as unknown as api.Client;

beforeEach(() => {
  sent.length = 0;
});

describe("Edit Client", () => {
  it("sends null for the email, trading name and NIU the operator emptied", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientForm row={ROW} onClose={() => {}} onSaved={() => {}} />);

    await user.clear(await screen.findByDisplayValue("billing@acme.cm"));
    await user.clear(screen.getByDisplayValue("Acme"));
    await user.clear(screen.getByDisplayValue("M012345678901A"));
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(sent).toHaveLength(1));
    const body = sent[0].body as Record<string, unknown>;
    expect(sent[0].path).toBe("/clients/c1");
    expect(body.email).toBeNull();
    expect(body.trading_name).toBeNull();
    expect(body.niu).toBeNull();
    // Never held, so never sent: a column redacted for the role is not wiped.
    expect("credit_limit" in body && body.credit_limit === null).toBe(false);
    expect("rccm" in body && body.rccm === null).toBe(false);
    // F-04 (14/12/2026): what did not change is not sent. In LIVE an
    // unchanged legal name went out on every save and opened an approval.
    expect("payment_terms_days" in body).toBe(false);
    expect("phone" in body).toBe(false);
    expect("legal_name" in body).toBe(false);
    expect("is_active" in body).toBe(false);
  });

  it("a phone change sends the phone and nothing else (F-04)", async () => {
    const user = userEvent.setup();
    renderScreen(<ClientForm row={ROW} onClose={() => {}} onSaved={() => {}} />);
    const phone = await screen.findByDisplayValue("+237690000000");
    await user.clear(phone);
    await user.type(phone, "+237677000000");
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ phone: "+237677000000" });
  });

  it("the language their papers go out in is chosen here, and can be taken back (SIG-24)", async () => {
    const user = userEvent.setup();
    const open = (row: object) => renderScreen(<ClientForm row={{ ...ROW, ...row } as api.Client} onClose={() => {}} onSaved={() => {}} />);
    const first = open({});
    const box = await screen.findByRole("combobox", { name: /^Language/ });
    expect(box).toHaveTextContent("Not Chosen (English)");
    await user.click(box);
    await user.click(await screen.findByRole("option", { name: "French" }));
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(sent.map((s) => s.body)).toEqual([{ preferred_language: "fr" }]));
    first.unmount();

    open({ preferred_language: "fr" });
    await user.click(await screen.findByRole("combobox", { name: /^Language/ }));
    await user.click(await screen.findByRole("option", { name: "Not Chosen (English)" }));
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(sent[1]?.body).toEqual({ preferred_language: null }));
  });

  it("has no Active tick: status belongs to Activate and Deactivate (F-03)", async () => {
    renderScreen(<ClientForm row={ROW} onClose={() => {}} onSaved={() => {}} />);
    await screen.findByDisplayValue("Acme");
    expect(screen.queryByRole("checkbox", { name: /^Active$/ })).toBeNull();
  });
});

describe("Edit Client on a record with no legal name stored", () => {
  // Filming 15/12/2026: a draft held only its display name. The form showed that name under Legal Name,
  // and compared the save against the same borrowed value, so nothing was sent and Activate kept saying
  // "Legal name not set" however often the operator saved.
  it("sends the legal name the box shows, so Legal name not set can be cleared", async () => {
    const user = userEvent.setup();
    renderScreen(
      <ClientForm row={{ ...ROW, legal_name: null } as unknown as api.Client} onClose={() => {}} onSaved={() => {}} />,
    );
    await screen.findByDisplayValue("Acme");
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect((sent[0].body as Record<string, unknown>).legal_name).toBe("Acme Trading SARL");
  });
});
