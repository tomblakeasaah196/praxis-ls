import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

/**
 * Settings › Website › Wording lists only text with no other home (D10, WP-04,
 * WP-08): a line a page card writes is not offered here a second time, two
 * catalogue sections with one label are one group, and the screen never names
 * the vendor. A line it hides is still KEPT when the screen saves.
 */

const CATALOGUE = {
  sections: [
    { key: "about", label: "About", pages: ["About"] },
    { key: "aboutPage", label: "About", pages: ["About"] },
    { key: "hero", label: "Calls to Action", pages: ["Home"] },
  ],
  entries: [
    { key: "site.about.titleMain", section: "about", label: "Headline", default_en: "Who we are", default_fr: "Qui nous sommes" },
    { key: "site.about.founded", section: "about", label: "Founded label", default_en: "Founded", default_fr: "Fondée" },
    { key: "site.aboutPage.storyTitle", section: "aboutPage", label: "Story title", default_en: "Our story", default_fr: "Notre histoire" },
    { key: "site.aboutPage.timelineTitle", section: "aboutPage", label: "Timeline title", default_en: "Milestones", default_fr: "Étapes" },
    { key: "site.hero.titleMain", section: "hero", label: "Hero headline", default_en: "Freight", default_fr: "Fret" },
    { key: "site.hero.cta", section: "hero", label: "Hero button", default_en: "Request a quote", default_fr: "Demander un devis" },
  ],
};

let pageTab: unknown = null;
const calls: { path: string; opts?: { method?: string; body?: unknown } }[] = [];

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    tenant: vi.fn(async (path: string, opts?: { method?: string; body?: unknown }) => {
      calls.push({ path, opts });
      if (path === "/site/copy/catalogue") return CATALOGUE;
      if (path === "/site/meta") return { website_enabled: true, metrics: [], languages: ["en"], required_language: "en" };
      if (path === "/site/pages" && !opts?.method) return [{ page_id: "p-copy", key: "site-copy", is_published: true }];
      if (path.startsWith("/site/pages/") && !opts?.method) return pageTab;
      if (path.startsWith("/site/blocks/")) return { block_id: "b-1", type: "copy_overrides", content: (opts?.body as { content: unknown })?.content };
      return [];
    }),
  };
});

import { WebsiteCopyPage } from "./website-copy";
import { __resetSiteMeta } from "@/lib/site-content-api";

beforeEach(() => {
  calls.length = 0;
  __resetSiteMeta();
  // A legacy override of a card-owned line, written before the cards existed.
  pageTab = {
    page: { page_id: "p-copy", key: "site-copy", is_published: true },
    blocks: [
      {
        block_id: "b-1",
        type: "copy_overrides",
        sort_order: 0,
        is_visible: true,
        content: { items: [{ key: "site.hero.titleMain", value: { fr: null, en: "Our freight" } }] },
      },
    ],
  };
});

/** A group's own button. Not by name: the ⓘ buttons are named "About …". */
const groups = (label: string) => screen.getAllByRole("button").filter((b) => b.textContent?.startsWith(label));
const openGroup = async (label: string) => {
  await screen.findByText("Calls to Action");
  await userEvent.click(groups(label)[0]);
};

const mount = () =>
  render(
    <MemoryRouter>
      <WebsiteCopyPage />
    </MemoryRouter>,
  );

describe("the wording screen lists only what no card edits", () => {
  it("hides the lines a page card owns and keeps the rest", async () => {
    mount();
    await openGroup("About");
    expect(screen.getByText("Founded label")).toBeInTheDocument();
    expect(screen.getByText("Timeline title")).toBeInTheDocument();
    expect(screen.queryByText("Headline")).toBeNull();
    expect(screen.queryByText("Story title")).toBeNull();
    await openGroup("Calls to Action");
    expect(screen.getByText("Hero button")).toBeInTheDocument();
    expect(screen.queryByText("Hero headline")).toBeNull();
  });

  it("shows one group per label, however many catalogue sections carry it", async () => {
    mount();
    await screen.findByText("Calls to Action");
    expect(groups("About")).toHaveLength(1);
  });

  it("never names the vendor", async () => {
    const { container } = mount();
    await screen.findByText("Calls to Action");
    expect(container.textContent).not.toMatch(/Praxis/);
  });

  it("keeps a hidden owned line when it saves", async () => {
    mount();
    await openGroup("About");
    await userEvent.type(screen.getAllByRole("textbox").find((el) => el.getAttribute("placeholder") === "Founded")!, "Since");
    await userEvent.click(screen.getByRole("button", { name: "Save Wording" }));
    const write = [...calls].reverse().find((c) => c.path.startsWith("/site/blocks/"));
    const items = (write?.opts?.body as { content: { items: { key: string }[] } }).content.items;
    expect(items.map((i) => i.key).sort()).toEqual(["site.about.founded", "site.hero.titleMain"]);
  });
});
