/**
 * An address no screen has says so, and shows the address (APP-53). It was Home,
 * without a word.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { setLang } from "@/lib/i18n";
import { PageNotFound } from "./page-not-found";

const at = (...history: string[]) =>
  render(
    <MemoryRouter initialEntries={history} initialIndex={history.length - 1}>
      <Routes>
        <Route path="/" element={<h1>Start</h1>} />
        <Route path="/sales/leads" element={<h1>Leads</h1>} />
        <Route path="*" element={<PageNotFound />} />
      </Routes>
    </MemoryRouter>,
  );

describe("an address no screen has", () => {
  afterEach(() => setLang("en"));

  it("says so, shows the address, and stays there", () => {
    at("/finance/no-such-page?x=1");
    expect(screen.getByRole("heading", { name: "Page Not Found" })).toBeInTheDocument();
    expect(screen.getByText("/finance/no-such-page")).toBeInTheDocument();
  });

  it("goes back to the page before, or to Home", async () => {
    const { unmount } = at("/sales/leads", "/nowhere");
    await userEvent.click(screen.getByRole("button", { name: "Go Back" }));
    expect(screen.getByRole("heading", { name: "Leads" })).toBeInTheDocument();
    unmount();
    at("/nowhere");
    await userEvent.click(screen.getByRole("link", { name: "Home" }));
    expect(screen.getByRole("heading", { name: "Start" })).toBeInTheDocument();
  });

  it("is said in French too", () => {
    setLang("fr");
    at("/nowhere");
    expect(screen.getByRole("heading", { name: "Page introuvable" })).toBeInTheDocument();
  });

  it("is what the app shows, inside the signed-in frame", () => {
    const app = readFileSync(path.resolve(process.cwd(), "src/app/app.tsx"), "utf8");
    const last = app.lastIndexOf('<Route path="*"');
    expect(app.slice(last, last + 60)).toContain("<PageNotFound />");
    expect(app.slice(last)).toMatch(/^[^\n]*\n\s*<\/Route>/);
  });
});
