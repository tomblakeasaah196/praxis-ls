import { describe, it, expect } from "vitest";
import { HERO_FIGURE_COUNT, WEBSITE_PAGES, isCardKey, isOwnedCopyKey, storesPage } from "./website-registry";
import { sectionOf, WEBSITE_SECTIONS } from "./website-nav-model";

/** The fixed structure of the website editor (D8, D10). */
describe("the website pages", () => {
  it("is one card per public page, in the site's order", () => {
    expect(WEBSITE_PAGES.map((p) => p.key)).toEqual([
      "home", "about", "services", "partners", "trust", "careers", "insights",
      "contact", "track", "quote", "portfolio", "verify", "legal",
    ]);
  });

  it("gives Legal no row of its own to publish", () => {
    expect(storesPage(WEBSITE_PAGES.find((p) => p.key === "legal")!)).toBe(false);
    expect(storesPage(WEBSITE_PAGES.find((p) => p.key === "verify")!)).toBe(true);
  });

  it("knows the two whole-site cards and nothing else", () => {
    expect(isCardKey("site")).toBe(true);
    expect(isCardKey("seo-ai")).toBe(true);
    expect(isCardKey("8f0c2a4e-0000-4000-8000-000000000000")).toBe(false);
  });

  it("mirrors the public site's hero figure count", () => {
    expect(HERO_FIGURE_COUNT).toBe(3);
  });
});

describe("one home per fact (D10)", () => {
  it.each([
    "site.hero.titleMain",
    "site.how.steps.0.t",
    "site.partnersPage.title",
    "site.trust.sub",
    "site.aboutPage.storyTitle",
    "site.share.homeTitle",
    "site.share.verifyDescription",
  ])("a card owns %s", (key) => expect(isOwnedCopyKey(key)).toBe(true));

  it.each(["site.hero.cta", "site.footer.legal", "site.share.siteName", "site.nav.about", "site.quote.title"])(
    "Wording keeps %s",
    (key) => expect(isOwnedCopyKey(key)).toBe(false),
  );
});

describe("the eight sections", () => {
  it("are Pages, About, Proof, Insights, Documents, Social, Theme, Wording", () => {
    expect(WEBSITE_SECTIONS.map((s) => s.label())).toEqual([
      "Pages", "About", "Proof", "Insights", "Documents", "Social", "Theme", "Wording",
    ]);
  });

  it.each([
    ["/settings/website", "/settings/website"],
    ["/settings/website/pages/home", "/settings/website"],
    ["/settings/website/articles/a1", "/settings/website/articles"],
    ["/settings/website/partners/", "/settings/website/partners"],
  ])("%s belongs to %s", (path, section) => expect(sectionOf(path)).toBe(section));
});
