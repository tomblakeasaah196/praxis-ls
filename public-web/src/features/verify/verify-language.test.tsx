import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setSiteSwitches } from "@/lib/site-switches";
import { en, fr } from "./verify-copy";
import { VerifyPage } from "./verify-page";

const verify = { en, fr };

/** LAN-03: the page a printed code opens is a page of the website, and follows its one language. */
vi.mock("@/components/site/page-shell", () => ({
  PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
  PageContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/site/page-hero", () => ({ PageHero: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const show = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/v" element={<VerifyPage />} /></Routes>
    </MemoryRouter>,
  );

afterEach(() => setSiteSwitches({ languages: ["en", "fr"] }));

describe("the page that checks a document", () => {
  it("with both languages allowed: French unless the link says English, and a switch", async () => {
    setSiteSwitches({ languages: ["en"], languages_allowed: ["en", "fr"] });
    show("/v");
    expect(await screen.findByRole("heading", { level: 1, name: verify.fr.title })).toBeTruthy();
    expect(screen.getByRole("button", { name: verify.fr.langSwitch })).toBeTruthy();
  });

  it.each([["en", "/v"], ["fr", "/v?lang=en"]] as const)("a site allowed %s only answers in it, with no switch", async (only, url) => {
    setSiteSwitches({ languages: [only], languages_allowed: [only] });
    show(url);
    expect(await screen.findByRole("heading", { level: 1, name: verify[only].title })).toBeTruthy();
    expect(screen.queryByRole("button", { name: verify[only].langSwitch })).toBeNull();
  });
});
