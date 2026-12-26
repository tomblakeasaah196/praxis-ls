/**
 * The languages the account opening form is offered in (LAN-01, LAN-02).
 *
 * The page is where the paper is written and signed, so a company that writes
 * its business papers in one language opens the form in it, whatever this
 * visitor read last, and offers no other. With both allowed the visitor has
 * English, French and German, as always.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/lib/i18n";
import { BrandingProvider } from "@/app/branding";
import type { AoLang } from "@/lib/account-opening-api";
import { AccountOpeningIndex } from "./account-opening-page";

const COMPANIES = ["Atlas Freight", "Atlas Customs"].map((name, i) => ({ token: `t${i}`, name, legal_name: name, country_code: "CM" }));

function open(languages?: AoLang[]) {
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const path = new URL(String(input), "http://localhost").pathname;
    const found = path.endsWith("/public/account-opening/companies");
    return new Response(JSON.stringify(found ? { data: COMPANIES.map((c) => ({ ...c, languages })) } : { error: { code: "NOT_FOUND", message: "no" } }), {
      status: found ? 200 : 404, headers: { "content-type": "application/json" },
    });
  }));
  render(
    <BrandingProvider>
      <MemoryRouter initialEntries={["/open-account"]}>
        <Routes>
          <Route path="/open-account" element={<AccountOpeningIndex />} />
        </Routes>
      </MemoryRouter>
    </BrandingProvider>,
  );
}
const choices = () => screen.queryAllByRole("button", { name: /^(en|fr|de)$/ }).map((b) => b.textContent);

beforeEach(() => sessionStorage.setItem("praxis.ao.lang", "de"));
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

describe("the form's languages", () => {
  it("one: the page is in it, with nothing to choose", async () => {
    open(["fr"]);
    await screen.findByText("Atlas Customs");
    await waitFor(() => expect(choices()).toEqual([]));
    await waitFor(() => expect(document.title).toContain("Ouvrir un Compte Client"));
  });

  it("the three otherwise, on the one this visitor picked", async () => {
    open(["en", "fr", "de"]);
    await screen.findByText("Atlas Customs");
    expect(choices()).toEqual(["en", "fr", "de"]);
    expect(screen.getByRole("button", { name: "de" })).toHaveAttribute("aria-pressed", "true");
    expect(document.title).toContain("Kundenkonto eröffnen");
  });

  it("the three when the server does not say (an older one)", async () => {
    open(undefined);
    await screen.findByText("Atlas Customs");
    expect(choices()).toHaveLength(3);
  });
});
