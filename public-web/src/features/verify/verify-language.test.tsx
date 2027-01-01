import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
      <Routes>
        <Route path="/v" element={<VerifyPage />} />
        <Route path="/v/:code" element={<VerifyPage />} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  setSiteSwitches({ languages: ["en", "fr"] });
});

describe("the page that checks a document", () => {
  it("with both languages allowed: English unless the link says French, and a switch (SIG-24)", async () => {
    setSiteSwitches({ languages: ["fr"], languages_allowed: ["en", "fr"] });
    show("/v");
    expect(await screen.findByRole("heading", { level: 1, name: verify.en.title })).toBeTruthy();
    expect(screen.getByRole("button", { name: verify.en.langSwitch })).toBeTruthy();
    cleanup();
    show("/v?lang=fr");
    expect(await screen.findByRole("heading", { level: 1, name: verify.fr.title })).toBeTruthy();
  });

  it("a code that says no language: the paper's own, asked for once, and the switch still works (SIG-24)", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://x");
      asked.push(url.searchParams.get("lang") || "the paper's");
      return new Response(JSON.stringify({ data: { kind: "SOMETHING_NEW", language: url.searchParams.get("lang") || "fr" } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    show("/v/ABCDEFGHJKMN");
    expect(await screen.findByRole("heading", { level: 1, name: verify.fr.title })).toBeTruthy();
    expect(asked).toEqual(["the paper's"]);
    fireEvent.click(screen.getByRole("button", { name: verify.fr.langSwitch }));
    expect(await screen.findByRole("heading", { level: 1, name: verify.en.title })).toBeTruthy();
    await waitFor(() => expect(asked).toEqual(["the paper's", "en"]));
  });

  it.each([["en", "/v"], ["fr", "/v?lang=en"]] as const)("a site allowed %s only answers in it, with no switch", async (only, url) => {
    setSiteSwitches({ languages: [only], languages_allowed: [only] });
    show(url);
    expect(await screen.findByRole("heading", { level: 1, name: verify[only].title })).toBeTruthy();
    expect(screen.queryByRole("button", { name: verify[only].langSwitch })).toBeNull();
  });
});
