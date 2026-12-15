/**
 * WS-10: a refusal for a website screen named "Settings & Admin", printed the
 * registry's engineering purpose and listed Operations File 360 among what it
 * covers, because the website rode MOD-29 with the operations files. The
 * website is MOD-80 now (D1), and a permission with a name of its own is named.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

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

describe("the refusal page names the right module", () => {
  it("names the Website, in plain words, without the operations files", () => {
    mount("MOD-80", "/settings/website");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Website is not part of your access");
    expect(screen.queryByText(/Operations File/)).toBeNull();
    expect(screen.queryByText(/slugs|MOD-29|registry/)).toBeNull();
  });

  it("still names the area for a permission filed under one (Finance)", () => {
    mount("MOD-51", "/finance/invoices");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Finance is not part of your access");
  });
});
