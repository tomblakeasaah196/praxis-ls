/**
 * A document on screen, in a real browser: its picture, and the words over it.
 *
 * ── THE REPORT THIS GATE EXISTS FOR (APP-56, 01/01/2027) ────────────────────
 *
 * A page that shows a document froze for several seconds after it opened, and
 * again after each pause in the typing beside it. For each word laid over the
 * page the browser restyled the whole app: pdf.js writes a word and measures,
 * and three rules in `index.css` began with `:root:has(…)`, which is asked again
 * at every change anywhere.
 *
 * WHY COUNT RESTYLES and not milliseconds: a second here is three on the CI
 * runner, and a limit both pass is a limit nothing fails. How many times the
 * browser works its styles out is the same number on every machine. Before, it
 * was once for each word and more.
 *
 * The words must still be there to select, to copy, to search for and to read
 * aloud: the other half of this file.
 */
import { test, expect, type Page } from "@playwright/test";
import { seedSession, fakeApi } from "./fixtures";

// The whole browser, not the "headless shell" Playwright runs by default: that
// one cannot search. `window.find` answers no in it on a page of one sentence,
// so the search below said that no word could be found (01/01/2027). Both come
// with `playwright install chromium`.
test.use({ channel: "chromium" });

const PAGES = 6;
const LINES = 30;
const ACROSS = 10;
const word = (page: number, line: number, at: number) => `p${page}l${line}w${at}`;

/** A paper of six pages, 300 words each, every second one in bold: as many pieces as a contract has. */
const PDF = (() => {
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", ""];
  const kids: string[] = [];
  const font = (name: string) => `<</Type/Font/Subtype/Type1/BaseFont/${name}/Encoding/WinAnsiEncoding>>`;
  objects.push(font("Helvetica"), font("Helvetica-Bold"));
  for (let p = 1; p <= PAGES; p += 1) {
    let text = "";
    for (let l = 1; l <= LINES; l += 1) {
      for (let w = 1; w <= ACROSS; w += 1) text += `BT /F${1 + (w % 2)} 10 Tf ${40 + (w - 1) * 52} ${800 - l * 25} Td (${word(p, l, w)}) Tj ET\n`;
    }
    objects.push(`<</Length ${text.length}>>\nstream\n${text}\nendstream`);
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${objects.length} 0 R>>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<</Type/Pages/Kids[${kids.join(" ")}]/Count ${PAGES}>>`;
  return `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj${o}endobj`).join("\n")}\ntrailer<</Root 1 0 R>>\n%%EOF`;
})();

const VIEW = {
  doc_type: "COSTING",
  record_id: "c-1",
  ref: "costing:c-1",
  title: { en: "Costing sheet", fr: "Cotation" },
  number: null,
  status: "DRAFT",
  language: "en",
  language_fixed: false,
  party: "Example Client",
  facts: [],
  filename: "Costing.pdf",
  signed_copy_id: null,
  module_key: "MOD-41",
  signing: null,
  history: [],
};

const sheet = (page: Page, n: number) => page.locator(`[data-pdf-page="${n}"]`);
const wordsOn = (page: Page, n: number) => sheet(page, n).locator("span[role=presentation]");

async function open(page: Page) {
  await seedSession(page);
  await fakeApi(page);
  await page.route("**/api/tenant/document-templates/**", (route) =>
    new URL(route.request().url()).pathname.endsWith("/pdf")
      ? route.fulfill({ status: 200, contentType: "application/pdf", body: PDF })
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: VIEW }) }),
  );
  await page.goto("/documents/COSTING/c-1", { waitUntil: "domcontentloaded" });
  await sheet(page, 1).waitFor();
}

test.describe("the words of a document on screen", () => {
  test.use({ viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });

  test("are laid near the screen only, and the app is not restyled for each of them", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const restyles = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "RecalcStyleCount")!.value;

    await open(page);
    await expect(wordsOn(page, 1).getByText(word(1, LINES, ACROSS), { exact: true })).toBeAttached();
    await expect(wordsOn(page, PAGES)).toHaveCount(0);

    // Further down: the next sheets get theirs while we count.
    const before = await restyles();
    await sheet(page, 4).scrollIntoViewIfNeeded();
    await expect(wordsOn(page, 4).getByText(word(4, LINES, ACROSS), { exact: true })).toBeAttached();
    const laid = (await wordsOn(page, 3).count()) + (await wordsOn(page, 4).count());
    expect(laid).toBeGreaterThan(LINES * ACROSS);
    expect(await restyles() - before).toBeLessThan(laid / 2);
  });

  test("can be searched for, selected and copied, where they are printed", async ({ page }) => {
    await open(page);
    const first = wordsOn(page, 1).getByText(word(1, 3, 1), { exact: true });
    const last = wordsOn(page, 1).getByText(word(1, 3, 4), { exact: true });
    await expect(last).toBeAttached();

    // Ctrl+F is the browser's own; this is the same search. A word that is on no page says that it can answer no.
    const find = (what: string) => page.evaluate((w) => (window as unknown as { find: (s: string) => boolean }).find(w), what);
    expect(await find("no such word")).toBe(false);
    expect(await find(word(1, 7, 2))).toBe(true);
    expect(await page.evaluate(() => String(getSelection()))).toBe(word(1, 7, 2));

    const from = (await first.boundingBox())!;
    const to = (await last.boundingBox())!;
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.press("ControlOrMeta+C");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    for (let w = 1; w <= 4; w += 1) expect(copied).toContain(word(1, 3, w));

    // Over the picture of the word: 40 points from the left of a page 595 wide.
    const paper = (await sheet(page, 1).boundingBox())!;
    expect((from.x - paper.x) / paper.width).toBeCloseTo(40 / 595, 2);
  });

  test("stay on their picture through a zoom", async ({ page }) => {
    await open(page);
    const one = wordsOn(page, 1).getByText(word(1, 5, 6), { exact: true });
    await expect(one).toBeAttached();
    const place = async () => {
      const paper = (await sheet(page, 1).boundingBox())!;
      const at = (await one.boundingBox())!;
      return { wide: paper.width, x: (at.x - paper.x) / paper.width, y: (at.y - paper.y) / paper.height, w: at.width / paper.width };
    };
    const was = await place();
    await page.getByRole("button", { name: "Zoom Out" }).click();
    await expect.poll(async () => (await place()).wide).toBeLessThan(was.wide);
    const now = await place();
    expect(now.x).toBeCloseTo(was.x, 2);
    expect(now.y).toBeCloseTo(was.y, 2);
    expect(now.w).toBeCloseTo(was.w, 2);
  });
});
