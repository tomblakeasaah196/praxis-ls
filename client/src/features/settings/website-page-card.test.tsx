import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/**
 * A website page card (D8): only what that page shows, one Save at its foot,
 * nothing to write without the website module's `edit` (rule seven), and one
 * search set written to the row's meta AND its Link Previews lines (D10).
 */

type Call = { path: string; opts?: { method?: string; body?: unknown } };
const calls: Call[] = [];
let pages: Record<string, unknown>[] = [];
let tab: unknown = null;
let mayEdit = true;

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    tenant: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
      calls.push({ path, opts });
      const method = opts?.method;
      if (path === "/site/meta") return { website_enabled: true, metrics: [], languages: ["en"], required_language: "en" };
      if (path === "/site/copy/catalogue") {
        return {
          sections: [],
          entries: [{ key: "site.share.homeTitle", section: "share", label: "Home title", default_en: "Freight you can follow", default_fr: "" }],
        };
      }
      if (path === "/site/pages" && !method) return pages;
      if (path === "/site/pages" && method === "POST") {
        const row = { page_id: "p-home", is_published: false, ...(opts!.body as object) };
        pages = [row];
        tab = { page: row, blocks: [] };
        return row;
      }
      if (path.endsWith("/blocks") && method === "POST") return { block_id: "b-new", ...(opts!.body as object) };
      if (path.startsWith("/site/pages/") && !method) return tab;
      if (path === "/site-settings/switches") return { languages: ["en"], case_notes: false, corridors: false };
      return method ? {} : [];
    }),
  };
});

vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return {
    ...actual,
    useCan: () => () => mayEdit,
    useCanOpenRoute: () => () => true,
  };
});

import { WebsitePageCardPage } from "./website-page-card";
import { __resetSiteMeta } from "@/lib/site-content-api";

beforeEach(() => {
  calls.length = 0;
  pages = [];
  tab = null;
  mayEdit = true;
  __resetSiteMeta();
});

const mount = (key: string) =>
  render(
    <MemoryRouter initialEntries={[`/settings/website/pages/${key}`]}>
      <Routes>
        <Route path="/settings/website/pages/:pageKey" element={<WebsitePageCardPage />} />
        <Route path="/settings/website" element={<p>The list</p>} />
      </Routes>
    </MemoryRouter>,
  );

const bands = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("a card holds only what its page shows", () => {
  it("Home: hero, figures, steps, closing call, its switches and one search set", async () => {
    mount("home");
    await screen.findByText("Closing Call");
    expect(bands()).toEqual(["Hero", "Figures", "How It Works", "Closing Call", "Sections", "Search and Sharing"]);
    expect(screen.getByText("Case Notes Band")).toBeInTheDocument();
    for (const gone of [/New page/i, /Delete/i, /^Key$/, /Address/i, /Add Block/i]) {
      expect(screen.queryByText(gone)).toBeNull();
    }
  });

  it("Trust: the hero and the search set, nothing of Home's", async () => {
    mount("trust");
    await screen.findByText("Search and Sharing");
    expect(bands()).toEqual(["Hero", "Search and Sharing"]);
  });

  it("Partners: the hero and its two lists", async () => {
    mount("partners");
    await screen.findByText("How to Nominate");
    expect(bands()).toEqual(["Hero", "What We Handle", "How to Nominate", "Search and Sharing"]);
  });

  it("Careers: the looking-for list, the applications switches and a way to recruitment", async () => {
    mount("careers");
    await screen.findByText("Who We Are Looking For");
    expect(screen.getByText("Accept Open Applications")).toBeInTheDocument();
    expect(screen.getByText("Careers in the Header")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Recruitment" })).toHaveAttribute("href", "/hr/recruitment");
  });

  it("Legal: no search set and nothing to publish", async () => {
    mount("legal");
    await screen.findByRole("link", { name: "Open Documents" });
    expect(screen.queryByText("Search and Sharing")).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });

  it("sends an unknown key back to the list", async () => {
    mount("8f0c2a4e-0000-4000-8000-000000000000");
    expect(await screen.findByText("The list")).toBeInTheDocument();
  });
});

describe("rule seven", () => {
  it("offers no Save, Discard or Publish without the website's edit", async () => {
    mayEdit = false;
    mount("home");
    await screen.findByText("Closing Call");
    for (const name of ["Save", "Discard Changes", "Publish", "Add a Figure", "Add a Step"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });
});

describe("one search set per page (D10)", () => {
  it("creates the row under its fixed key and writes the meta and the share line together", async () => {
    mount("home");
    const title = await screen.findByLabelText("Search Title");
    expect(title).toHaveAttribute("placeholder", "Freight you can follow");
    await userEvent.type(title, "Douala freight");
    const foot = screen.getByRole("button", { name: "Save" }).parentElement!;
    await userEvent.click(within(foot).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(calls.some((c) => c.path === "/site/pages" && c.opts?.method === "POST")).toBe(true));
    const created = calls.find((c) => c.path === "/site/pages" && c.opts?.method === "POST")!.opts!.body as Record<string, unknown>;
    expect(created).toMatchObject({ key: "home", title_en: "Home", meta_title_en: "Douala freight" });
    expect(created).not.toHaveProperty("slug_en");

    const share = calls.find(
      (c) => c.path.endsWith("/blocks") && (c.opts?.body as { type?: string })?.type === "copy_overrides",
    );
    expect(share?.path).toBe("/site/pages/p-home/blocks");
    expect((share!.opts!.body as { content: { items: unknown[] } }).content.items).toEqual([
      { key: "site.share.homeTitle", value: { fr: null, en: "Douala freight" } },
    ]);
  });
});
