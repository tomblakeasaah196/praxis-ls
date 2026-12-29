/**
 * New and Edit Supplier after the parties audit (14/12/2026).
 *
 * F-03: no Active tick; status moves through the header's Activate and
 * Deactivate, where LIVE asks for approval. F-04: an edit sends only what
 * changed and says when it waits for approval. F-01/F-05: what Settings makes
 * required is said at its box before anything is sent. D6: Industry, Website,
 * Currency, Withholding Rate and the Mobile Money network and number have a
 * box. F-12: the form links a corporate entity.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

const sent = vi.hoisted(() => [] as { path: string; method?: string; body?: unknown }[]);
const answer = vi.hoisted(() => ({ patch: {} as Record<string, unknown> }));

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: async (path: string, opts?: { method?: string; body?: unknown }) => {
      // The duplicate check is a read sent as POST, on a debounce: on a slow
      // runner it fires while the test is still typing. It writes nothing.
      if (path.endsWith("/dedupe-check")) return { candidates: [] };
      if (opts?.method === "PATCH" || opts?.method === "POST") {
        sent.push({ path, method: opts.method, body: opts.body });
        return opts.method === "PATCH" ? answer.patch : { supplier_id: "s9", name: "x" };
      }
      if (path === "/master-config/SUPPLIER") {
        return {
          applies_to: "SUPPLIER",
          fields: [
            { applies_to: "SUPPLIER", field_key: "name", is_required: true },
            { applies_to: "SUPPLIER", field_key: "contacts.operations", is_required: true },
            { applies_to: "SUPPLIER", field_key: "industry", is_required: true },
          ],
        };
      }
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SupplierForm } from "./suppliers";
import type * as api from "@/lib/masterdata-api";

/** The full suite runs in parallel; a form with three fetches can take a while. */
const SLOW = { timeout: 12000 };
/** Every write the form sent, by method and path, so a failure names it. */
const writes = () => sent.map((w) => `${w.method} ${w.path}`);
vi.setConfig({ testTimeout: 20000 });

const ROW = {
  supplier_id: "s1",
  name: "Total Energies SA",
  legal_name: "Total Energies SA",
  trading_name: "Total",
  email: "ap@total.cm",
  country_code: "CM",
  niu: "M012345678901A",
  rccm: null,
  payment_methods: ["BANK"],
  rating: 4,
  industry: "Fuel",
  is_non_resident: false,
  is_active: false,
  registration_status: "DRAFT",
} as unknown as api.Supplier;

beforeEach(() => {
  sent.length = 0;
  answer.patch = {};
});

describe("Edit Supplier", () => {
  it("has no Active tick (F-03)", async () => {
    renderScreen(<SupplierForm row={ROW} onClose={() => {}} onSaved={() => {}} />);
    await screen.findByDisplayValue("Total Energies SA", {}, SLOW);
    expect(screen.queryByRole("checkbox", { name: /^Active$/ })).toBeNull();
  });

  it("sends only the email when only the email changed, and never is_active (F-04)", async () => {
    const user = userEvent.setup();
    renderScreen(<SupplierForm row={ROW} onClose={() => {}} onSaved={() => {}} />);
    const email = await screen.findByDisplayValue("ap@total.cm", {}, SLOW);
    await user.clear(email);
    await user.type(email, "pay@total.cm");
    await user.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(writes()).toEqual(["PATCH /suppliers/s1"]), SLOW);
    expect(sent[0].path).toBe("/suppliers/s1");
    expect(sent[0].body).toEqual({ email: "pay@total.cm" });
  });

  it("sends null for an emptied industry, and nothing at all when nothing changed", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { unmount } = renderScreen(<SupplierForm row={ROW} onClose={onClose} onSaved={() => {}} />);
    await user.click(await screen.findByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toHaveLength(0);
    unmount();

    renderScreen(<SupplierForm row={ROW} onClose={() => {}} onSaved={() => {}} />);
    await user.clear(await screen.findByDisplayValue("Fuel", {}, SLOW));
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(writes()).toEqual(["PATCH /suppliers/s1"]), SLOW);
    expect(sent[0].body).toEqual({ industry: null });
  });

  it("says Sent for approval when the change waits on the chain (A-02, F-04)", async () => {
    answer.patch = { supplier_id: "s1", pending_changes: [{ change_request_id: "cr1" }] };
    const user = userEvent.setup();
    renderScreen(<SupplierForm row={ROW} onClose={() => {}} onSaved={() => {}} />);
    const legal = await screen.findByDisplayValue("Total Energies SA", {}, SLOW);
    await user.clear(legal);
    await user.type(legal, "TotalEnergies Marketing Cameroun SA");
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    expect(await screen.findByText("Sent for approval", {}, SLOW)).toBeInTheDocument();
    expect(sent[0].body).toMatchObject({
      legal_name: "TotalEnergies Marketing Cameroun SA",
      name: "TotalEnergies Marketing Cameroun SA",
    });
  });

  it("asks for the Mobile Money network and number once Mobile Money is ticked (D6)", async () => {
    const user = userEvent.setup();
    renderScreen(<SupplierForm row={ROW} onClose={() => {}} onSaved={() => {}} />);
    await screen.findByDisplayValue("Total Energies SA", {}, SLOW);
    expect(screen.queryByLabelText(/Mobile Money Number/)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Mobile Money" }));
    choose(screen.getByRole("combobox", { name: "Mobile Money Network" }), "MTN");
    await user.type(screen.getByLabelText(/Mobile Money Number/), "+237670000000");
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(writes()).toEqual(["PATCH /suppliers/s1"]), SLOW);
    expect(sent[0].body).toEqual({
      momo_network: "MTN",
      momo_number: "+237670000000",
      payment_methods: ["BANK", "MOBILE_MONEY"],
    });
  });
});

describe("New Supplier", () => {
  it("offers the D6 boxes and the corporate entity link (F-12)", async () => {
    renderScreen(<SupplierForm row={null} onClose={() => {}} onSaved={() => {}} />);
    for (const name of [/^Industry/, /^Website/, /^Withholding Rate/]) {
      expect(await screen.findByLabelText(name, {}, SLOW)).toBeInTheDocument();
    }
    expect(screen.getByRole("combobox", { name: "Currency" })).toBeInTheDocument();
    expect(screen.getAllByRole("combobox", { name: /Corporate Entity/ }).length).toBeGreaterThan(0);
  });

  it("says what Settings requires at its box, by its label, and sends nothing (F-01, F-05)", async () => {
    const user = userEvent.setup();
    renderScreen(<SupplierForm row={null} onClose={() => {}} onSaved={() => {}} />);
    await user.type(await screen.findByPlaceholderText("Bolloré Transport SA", {}, SLOW), "Kribi Fuel SARL");
    // The config answers after the first render; wait for its star.
    await waitFor(
      () => expect(screen.getByText("Industry").closest("label")?.textContent).toMatch(/\*/),
      SLOW,
    );
    await user.click(screen.getByRole("button", { name: /create supplier/i }));
    expect(await screen.findByText("Industry is required.", {}, SLOW)).toBeInTheDocument();
    expect(screen.getByText("Operations Contact is required.")).toBeInTheDocument();
    expect(sent).toHaveLength(0);

    await user.type(screen.getByLabelText(/^Industry/), "Fuel");
    await user.type(screen.getByLabelText(/^Contact Name/), "Jean Fotso");
    await user.click(screen.getByRole("button", { name: /create supplier/i }));
    await waitFor(() => expect(writes()).toEqual(["POST /suppliers"]), SLOW);
    expect(sent[0].body).toMatchObject({
      name: "Kribi Fuel SARL",
      industry: "Fuel",
      primary_contact: { name: "Jean Fotso" },
    });
  });

  it("says at its own box what is wrong with the first contact, and drops nothing typed there (PPL-23)", async () => {
    const user = userEvent.setup();
    renderScreen(<SupplierForm row={null} onClose={() => {}} onSaved={() => {}} />);
    await user.type(await screen.findByPlaceholderText("Bolloré Transport SA", {}, SLOW), "Kribi Fuel SARL");
    await user.type(screen.getByLabelText(/^Industry/), "Fuel");
    const email = screen.getByLabelText(/^Contact Email/);
    const phone = screen.getByLabelText(/^Contact Phone/);
    await user.type(email, "jean.fotso");
    await user.type(phone, "699");
    await user.click(screen.getByRole("button", { name: /create supplier/i }));
    expect(await screen.findByText("Enter the contact's name, or empty the email and the phone.", {}, SLOW)).toBeInTheDocument();
    expect(email).toHaveAccessibleDescription("Enter a valid email address.");
    expect(phone).toHaveAccessibleDescription("Enter a phone number in international format, e.g. +237690000000.");
    // The form is long and the button at its foot: the first mistake comes to the person.
    await waitFor(() => expect(screen.getByLabelText(/^Contact Name/)).toHaveFocus());
    expect(sent).toHaveLength(0);

    await user.type(screen.getByLabelText(/^Contact Name/), "Jean Fotso");
    await user.type(email, "@supplier.cm");
    await user.clear(phone);
    await user.type(phone, "+237 6 99 00 00 00");
    await user.click(screen.getByRole("button", { name: /create supplier/i }));
    await waitFor(() => expect(writes()).toEqual(["POST /suppliers"]), SLOW);
    expect(sent[0].body).toMatchObject({ primary_contact: { name: "Jean Fotso", email: "jean.fotso@supplier.cm", phone: "+237 6 99 00 00 00" } });
  });
});

describe("Edit Supplier on a record with no legal name stored", () => {
  // Filming 15/12/2026, as on Edit Client: the box showed the display name and the save compared
  // against it, so the legal name was never sent and the draft could not be activated.
  it("sends the legal name the box shows", async () => {
    const user = userEvent.setup();
    renderScreen(
      <SupplierForm row={{ ...ROW, legal_name: null } as unknown as api.Supplier} onClose={() => {}} onSaved={() => {}} />,
    );
    await screen.findByDisplayValue("Total Energies SA", {}, SLOW);
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(writes()).toEqual(["PATCH /suppliers/s1"]), SLOW);
    expect((sent[0].body as Record<string, unknown>).legal_name).toBe("Total Energies SA");
  });
});
