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
    // Kept values still go out as they were.
    expect(body.payment_terms_days).toBe(30);
    expect(body.phone).toBe("+237690000000");
  });
});
