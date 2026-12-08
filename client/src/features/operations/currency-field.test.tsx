/**
 * The currency field on an operations file (08/12/2026).
 *
 * The Operations Officer role holds Work on Operations Files and nothing on
 * Currencies. The CUSTOMS declaration's "Declared currency" loads the same
 * `/currencies` list as every other currency picker, which the server now
 * answers for anyone signed in (src/middleware/pick-list.js). If that read
 * still fails, the field must say so: an empty dropdown reads as "this company
 * has no currencies", and the person has no way to tell it was a refusal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";

import { apiClientMock, authContextMock, fixtures, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DetailFieldGroups, type DetailValues } from "./detail-fields";

const REFUSED = { __error: { status: 403, code: "PERMISSION_DENIED", message: "No permission for MOD-08.view" } };

function renderField(currencies: unknown, values: DetailValues = {}) {
  renderScreen(
    <DetailFieldGroups
      groups={[
        {
          code: "CUSTOMS",
          label: "Customs",
          seq: 10,
          fields: [
            {
              key: "declared_currency",
              label: "Declared currency",
              data_type: "CURRENCY",
              width: "HALF",
              is_required: false,
              is_client_visible: true,
            },
          ] as never,
        },
      ]}
      values={values}
      onChange={() => {}}
    />,
    { routes: { "/currencies": currencies } },
  );
}

beforeEach(() => {
  fixtures.current = {};
});

describe("the operations currency field", () => {
  it("offers the tenant's active currencies", async () => {
    renderField([
      { code: "XAF", name: "CFA Franc BEAC", is_active: true },
      { code: "GBP", name: "Pound", is_active: false },
    ]);
    expect(await screen.findByRole("option", { name: "XAF · CFA Franc BEAC" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /GBP/ })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Declared currency" })).not.toHaveAttribute("aria-invalid");
  });

  it("says it could not load the currencies instead of offering an empty list", async () => {
    renderField(REFUSED);
    expect(await screen.findByRole("option", { name: "Couldn't load currencies" })).toBeInTheDocument();
    const select = screen.getByRole("combobox", { name: "Declared currency" });
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAttribute("title", "No permission for MOD-08.view");
  });

  it("keeps a saved currency on screen when the list could not be read", async () => {
    renderField(REFUSED, { declared_currency: "USD" });
    await screen.findByRole("option", { name: "Couldn't load currencies" });
    expect(screen.getByRole("combobox", { name: "Declared currency" })).toHaveValue("USD");
  });
});
