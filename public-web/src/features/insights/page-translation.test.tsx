/**
 * An article keeps working when a visitor whose browser has translated it then
 * presses the site's own language switch. The two languages of one article do
 * not have the same bold words and links, so the page has to take pieces away.
 *
 * Why that crashed on a translated page: `lib/text-runs.tsx`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import i18n from "@/lib/i18n";
import { AppErrorBoundary } from "@/app/error-boundary";
import { BrandingProvider } from "@/app/branding";
import { InsightPage } from "@/features/insights/insight-page";
import { en, fr } from "@/lib/i18n-dict";
import { describeTranslated, translatePage } from "@/test/page-translator";

const ARTICLE = {
  slug_fr: "la-douane", slug_en: "customs", title_fr: "La douane en 2026", title_en: "Customs in 2026",
  excerpt_fr: "Ce qui change.", excerpt_en: "What changes.", tags: [], published_at: "2026-02-01T09:00:00.000Z",
  has_cover: false, cover_id: null, author: { name: "Joseph Moukoko", title: "Head of Operations", avatar_ref: null },
  gallery_ids: [], meta_title_fr: null, meta_title_en: null, meta_description_fr: null, meta_description_en: null, related: [],
  body_en: "Duties change on **1 March** for most goods.\n\n- Send the *invoice* early",
  body_fr: "Les droits changent.\n\n- Envoyez la facture",
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const hit = String(url).includes("/public/insights/");
      return new Response(JSON.stringify(hit ? { data: ARTICLE } : { error: { code: "NOT_FOUND", message: "no" } }), {
        status: hit ? 200 : 404,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
});

describeTranslated("an article on a translated page", () => {
  it("changes language with the site's own switch", async () => {
    const { container } = render(
      <AppErrorBoundary>
        <BrandingProvider>
          <MemoryRouter initialEntries={["/public/insights/customs"]}>
            <Routes>
              <Route path="/public/insights/:slug" element={<InsightPage />} />
            </Routes>
          </MemoryRouter>
        </BrandingProvider>
      </AppErrorBoundary>,
    );
    await waitFor(() => expect(container.textContent).toContain("Duties change on 1 March for most goods."));
    expect(translatePage()).toBeGreaterThan(10);

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: en.site.chrome.toFrench })[0]);
      await new Promise((r) => setTimeout(r, 0));
    });
    // The page is in French by now, so that is the title a crash would show.
    expect(screen.queryByText(fr.site.crash.title)).not.toBeInTheDocument();
    // Every word is the French one: nothing of the browser's version is left behind.
    await waitFor(() => expect(container.querySelector(".prose-site")).toHaveTextContent("Les droits changent.Envoyez la facture"));
    expect(container.textContent).not.toContain("Duties change");
  });
});
