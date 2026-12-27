import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { platform } from "@/lib/api";
import { ToastProvider } from "@/components/Toast";
import type { TenantLanguages } from "@/lib/types";
import { LanguagesCard } from "./TenantLanguages";

/** LAN-01, LAN-03: one choice per family of papers and one for the website and portal; only what changed is sent. */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, platform: { ...real.platform, languages: vi.fn(), setLanguages: vi.fn() } };
});

const both: TenantLanguages = {
  website: { languages: ["en", "fr"] },
  papers: (["OFFICIAL", "STAFF", "BUSINESS", "INTERNAL"] as const).map((family) => ({ family, languages: ["en", "fr"], updated_at: null })),
};

const show = (onSaved = () => {}) => render(<ToastProvider><LanguagesCard slug="demo" onSaved={onSaved} /></ToastProvider>);

beforeEach(() => vi.mocked(platform.languages).mockResolvedValue(both));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the languages of an organisation's papers", () => {
  it("shows both languages for a company nobody has set up, and nothing to save", async () => {
    show();
    for (const name of ["Official papers", "Staff papers", "Business papers", "Internal papers", "Website and client portal"]) {
      expect((await screen.findByLabelText(name)).textContent).toContain("English and French");
    }
    expect((screen.getByRole("button", { name: "Save Languages" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends only the family that changed", async () => {
    const after: TenantLanguages = { ...both, papers: both.papers.map((p) => (p.family === "BUSINESS" ? { ...p, languages: ["en"] } : p)) };
    vi.mocked(platform.setLanguages).mockResolvedValue(after);
    const onSaved = vi.fn();
    show(onSaved);
    fireEvent.click(await screen.findByLabelText("Business papers"));
    fireEvent.click(await screen.findByRole("option", { name: "English only" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Languages" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(platform.setLanguages).toHaveBeenCalledWith("demo", { papers: { BUSINESS: ["en"] } });
    expect(screen.getByLabelText("Business papers").textContent).toContain("English only");
  });

  it("sends the website's choice on its own, apart from the papers", async () => {
    vi.mocked(platform.setLanguages).mockResolvedValue({ ...both, website: { languages: ["fr"] } });
    show();
    fireEvent.click(await screen.findByLabelText("Website and client portal"));
    fireEvent.click(await screen.findByRole("option", { name: "French only" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Languages" }));
    await waitFor(() => expect(platform.setLanguages).toHaveBeenCalledWith("demo", { papers: {}, website: ["fr"] }));
    await waitFor(() => expect(screen.getByLabelText("Website and client portal").textContent).toContain("French only"));
  });
});
