/**
 * The list a `<Select>` opens, in a real browser.
 *
 * jsdom has no layout and no viewport, so it cannot say what the component
 * exists for: that the open list is ours, attached to its own field and on
 * screen, on a computer and on a phone, where its rows are big enough for a
 * thumb. The report was a phone's (24/12/2026): the list of a native select is
 * the system's, in none of the tenant's colours.
 *
 * Document Type on Numbering & Signatures is the subject: grouped, long enough for a
 * search box, and it changes what the page shows.
 */
import { test, expect, devices, type Locator } from "@playwright/test";
import { openScreen } from "./fixtures";

const { defaultBrowserType: _browser, ...PHONE } = devices["Pixel 7"];
const NAME = /Document Type/i;

/** The list hangs from its field: same left edge, at least as wide, just under it, on screen. */
async function expectAttached(field: Locator, list: Locator, windowHeight: number) {
  const at = await field.boundingBox();
  const box = await list.boundingBox();
  if (!at || !box) throw new Error("nothing on screen to measure");
  expect(Math.abs(box.x - at.x)).toBeLessThanOrEqual(2);
  expect(box.width).toBeGreaterThanOrEqual(at.width - 4);
  expect(box.y).toBeGreaterThanOrEqual(at.y + at.height);
  expect(box.y + box.height).toBeLessThanOrEqual(windowHeight);
}

test("no screen draws the browser's own select", async ({ page }) => {
  await openScreen(page, "/settings/numbering", /Numbering & Signatures/i);
  await expect(page.getByRole("combobox", { name: NAME })).toBeVisible();
  await expect(page.locator("select")).toHaveCount(0);
});

test("on a computer: a dropdown under its field, inside the window, that finds as you type", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openScreen(page, "/settings/numbering", /Numbering & Signatures/i);
  const field = page.getByRole("combobox", { name: NAME });
  await field.click();
  const list = page.getByRole("listbox", { name: NAME });
  await expect(list).toBeVisible();
  await expectAttached(field, list, 720);

  await page.keyboard.type("credit");
  const first = page.getByRole("option").first();
  await expect(first).toContainText(/credit/i);
  const words = (await first.textContent()) ?? "";
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(field).toHaveText(words);
  await expect(field).toBeFocused();
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("the same dropdown, with rows for a thumb and no keyboard over it", async ({ page }) => {
    await openScreen(page, "/settings/numbering", /Numbering & Signatures/i);
    // Under a finger the page behind an open list is held still and hidden from
    // assistive technology, the field with it: it is still there to be measured.
    const field = page.getByRole("combobox", { name: NAME, includeHidden: true });
    await field.tap();
    const list = page.getByRole("listbox", { name: NAME });
    await expect(list).toBeVisible();
    await expectAttached(field, list, page.viewportSize()?.height ?? 0);

    const rows = await list.getByRole("option").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(rows.length).toBeGreaterThan(10);
    expect(Math.min(...rows)).toBeGreaterThanOrEqual(44);
    // The list has the focus and not the search box, which would raise it.
    await expect(list).toBeFocused();

    const second = list.getByRole("option").nth(1);
    const words = (await second.textContent()) ?? "";
    await second.tap();
    await expect(list).toBeHidden();
    await expect(field).toHaveText(words);
  });
});
