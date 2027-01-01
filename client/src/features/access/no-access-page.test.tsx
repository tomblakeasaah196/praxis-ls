/**
 * The page a person meets on a screen they may not open names the right thing.
 *
 * Control audit X-01, 15/12/2026: Finance, Operations and Sales can open
 * Control's Overview, so "Control is not part of your access" on the Audit Log
 * was untrue; AI Control read "Settings & Admin".
 *
 * Settings & Admin audit WS-10: a refusal for a website screen named "Settings
 * & Admin", printed the registry's engineering purpose and listed Operations
 * File 360 among what it covers, because the website rode MOD-29 with the
 * operations files. The website is MOD-80 now (D1), and a permission with a
 * name of its own is named.
 */
import { afterAll, afterEach, beforeAll, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/lib/i18n";

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: vi.fn() };
});

import { NoAccessPage } from "./no-access-page";

const mount = (moduleKey: string, pathname: string) =>
  render(
    <MemoryRouter>
      <NoAccessPage moduleKey={moduleKey} pathname={pathname} />
    </MemoryRouter>,
  );

const heading = (moduleKey: string, pathname: string) => {
  mount(moduleKey, pathname);
  return screen.getByRole("heading", { level: 1 }).textContent;
};

describe("the no-access page", () => {
  it("names the Audit Log, not the Control area the reader can partly open", () => {
    expect(heading("MOD-69", "/control/audit")).toMatch(/^Audit Log is not part of your access/);
  });

  it("names AI Control, not Settings & Admin, where most of its module lives", () => {
    expect(heading("MOD-70", "/control/ai")).toMatch(/^AI Control is not part of your access/);
  });

  it("still names the area for a module that gates most of it", () => {
    expect(heading("MOD-51", "/billing/invoices")).toMatch(/^Billing is not part of your access/);
  });

  it.each([["MOD-69", "/control/audit"], ["MOD-27", "/sales/quotations"]])("carries no em dash (%s)", (moduleKey, path) => {
    mount(moduleKey, path);
    expect(document.body.textContent).not.toContain("—");
  });

  it("names the page alone to a reader who opens another page of its module (APP-52)", () => {
    render(
      <MemoryRouter>
        <NoAccessPage moduleKey="MOD-67" pathname="/control/approval-chains" partly />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Approval Chains is not part of your access/);
    expect(document.body.textContent).not.toMatch(/It covers/);
  });

  it("says a page's figures are hidden from the role, not that the role lacks the module", () => {
    render(
      <MemoryRouter>
        <NoAccessPage moduleKey="MOD-27" pathname="/sales/margins" hiddenFigure />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Margins is not part of your access");
    expect(screen.getByText(/Your role does not see these figures/)).toBeInTheDocument();
    expect(screen.queryByText(/does not include/)).toBeNull();
  });
});

describe("in French, a page is called by its own French name", () => {
  beforeAll(() => i18n.changeLanguage("fr"));
  afterAll(() => i18n.changeLanguage("en"));

  it("lists every page the permission covers as the registry names it", () => {
    mount("MOD-80", "/settings/website/copy");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/«\s*Site web\s*» ne fait pas partie de vos accès/);
    const covers = screen.getByText(/^Cela couvre/).textContent;
    expect(covers).toContain("Textes du site web");
    expect(covers).not.toMatch(/Website|Insights|Trust Documents/);
  });

  it("names one page as the registry does, not by the dictionary's word for something else", () => {
    render(
      <MemoryRouter>
        <NoAccessPage moduleKey="MOD-27" pathname="/sales/margins" hiddenFigure />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Marges");
  });
});

describe("the refusal page speaks to the person refused", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("says what the module is for in plain words, never by its code", () => {
    mount("MOD-46", "/costing/costing");
    expect(document.body.textContent).toContain("Cost sheets for a file before it is billed.");
    expect(document.body.textContent).not.toMatch(/MOD-\d+|dossier/);
  });

  it("reads in French for a French reader, its pages included", async () => {
    await i18n.changeLanguage("fr");
    mount("MOD-46", "/costing/costing");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("ne fait pas partie de vos accès");
    expect(screen.getByRole("button", { name: "Demander l'accès" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Your role|It covers|Costing Requests/);
  });
});

describe("the refusal page names the right module", () => {
  it("names the Website, in plain words, without the operations files", () => {
    mount("MOD-80", "/settings/website");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Website is not part of your access");
    expect(screen.queryByText(/Operations File/)).toBeNull();
    expect(screen.queryByText(/slugs|MOD-29|registry/)).toBeNull();
  });
});
