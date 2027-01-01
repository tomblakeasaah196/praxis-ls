/**
 * A pick-list that cannot be read says so (08/12/2026).
 *
 * Every reference list a form picks from (currencies, the dictionary, the
 * corporate entities, the colleagues) is readable by anyone signed in since
 * src/middleware/pick-list.js. If a read still fails, the control must not
 * fall back to looking empty: an empty currency dropdown reads as "this company
 * has no currencies", an empty dictionary search as "that line does not exist".
 * Both are wrong, and the person has no way to tell.
 *
 * SearchSelect's half of this is in ui/search-select.test.tsx.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { untilOffered, valuesOf } from "@/test/choose";

import { apiClientMock, authContextMock, fixtures, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CurrencySelect } from "./currency-select";
import { DictionaryFinder } from "./dictionary-finder";

const REFUSED = { __error: { status: 403, code: "PERMISSION_DENIED", message: "No permission for MOD-08.view" } };

beforeEach(() => {
  fixtures.current = {};
});

describe("CurrencySelect", () => {
  it("lists the tenant's currencies, base first", async () => {
    renderScreen(<CurrencySelect value="" onChange={() => {}} aria-label="Currency" />, {
      routes: {
        "/currencies": [
          { code: "USD", name: "US Dollar", is_active: true },
          { code: "XAF", name: "CFA Franc BEAC", is_active: true, is_base: true },
        ],
      },
    });
    const select = screen.getByRole("combobox", { name: "Currency" });
    await untilOffered(select, /XAF/);
    expect(valuesOf(select)).toEqual(["", "XAF", "USD"]);
    expect(select).not.toHaveAttribute("aria-invalid");
  });

  it("says it could not load the currencies instead of offering an empty list", async () => {
    renderScreen(<CurrencySelect value="" onChange={() => {}} aria-label="Currency" />, {
      routes: { "/currencies": REFUSED },
    });
    const select = screen.getByRole("combobox", { name: "Currency" });
    await untilOffered(select, "Couldn't load currencies");
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAttribute("title", "You do not have the right to do this in Master Data: Currencies. Ask an administrator.");
  });

  it("keeps a saved currency on screen when the list could not be read", async () => {
    renderScreen(<CurrencySelect value="EUR" onChange={() => {}} allowEmpty={false} aria-label="Currency" />, {
      routes: { "/currencies": REFUSED },
    });
    const select = screen.getByRole("combobox", { name: "Currency" });
    await untilOffered(select, "Couldn't load currencies");
    expect(select).toHaveAttribute("value", "EUR");
    expect(select).toHaveTextContent("EUR");
  });
});

describe("DictionaryFinder", () => {
  async function search() {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Item" }));
    await user.type(screen.getByRole("textbox", { name: "Item" }), "gate");
  }

  it("says it could not load the dictionary, and why, rather than 'No line matches'", async () => {
    renderScreen(<DictionaryFinder label="Item" onPick={() => {}} />, {
      routes: { "/financial-dictionary/search": REFUSED },
    });
    await search();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the dictionary.");
    expect(screen.getByRole("alert")).toHaveTextContent("You do not have the right to do this in Master Data: Currencies. Ask an administrator.");
    expect(screen.queryByText(/No line matches/)).toBeNull();
  });

  it("still says 'No line matches' when the dictionary really has nothing", async () => {
    renderScreen(<DictionaryFinder label="Item" onPick={() => {}} />, {
      routes: { "/financial-dictionary/search": [] },
    });
    await search();
    expect(await screen.findByText(/No line matches/)).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the dictionary.")).toBeNull();
  });
});
