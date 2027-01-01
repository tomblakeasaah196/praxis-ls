/**
 * A message that pops up, and the buttons of the window that is open.
 *
 * ── THE REPORT THIS GATE EXISTS FOR (APP-57, 01/01/2027) ────────────────────
 *
 * On a phone the message that says why a save failed lay over the Save button
 * for eight seconds, and the one that says it worked for four. jsdom lays
 * nothing out, so every unit test passed. Here the buttons are pressed where
 * they stand.
 *
 * Two forms, because there are two kinds: the buttons in a row of their own at
 * the foot of the window, and the buttons at the end of the form itself.
 */
import { test, expect, type Page } from "@playwright/test";
import { seedSession, fakeApi } from "./fixtures";

const SIZES = {
  "a phone": { width: 390, height: 844 },
  "a small phone": { width: 360, height: 640 },
  "a small computer": { width: 1024, height: 700 },
  "a computer": { width: 1440, height: 900 },
};
const REFUSED = "The server refused this on purpose, with a sentence long enough to take two lines on a phone.";

async function open(page: Page, path: string, size: { width: number; height: number }, theme: string) {
  await page.setViewportSize(size);
  await seedSession(page);
  await page.addInitScript((t) => localStorage.setItem("praxis.theme", t), theme);
  await fakeApi(page);
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) =>
      route.request().method() === "POST" && /tasks|goods|grn|inbound/.test(route.request().url())
        ? route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: { code: "REFUSED", message: REFUSED } }) })
        : route.fallback(),
  );
  await page.goto(path, { waitUntil: "domcontentloaded" });
  expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(theme === "dark");
}

/** What can be pressed in the window in front, where it is shown, and is under a pop-up instead. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const win = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)!;
    const wrong: string[] = [];
    for (const el of win.querySelectorAll<HTMLElement>("button, a[href], input, textarea")) {
      const { left, top, width, height } = el.getBoundingClientRect();
      // Scrolled out of sight is not covered: what scrolls shows a part of itself.
      let box = el.parentElement!;
      while (box !== win && getComputedStyle(box).overflowY === "visible") box = box.parentElement!;
      const shown = box.getBoundingClientRect();
      for (const [x, y] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1]]) {
        const at = { x: left + width * x, y: top + height * y };
        if (!width || at.y < shown.top || at.y > shown.bottom) continue;
        if (document.elementFromPoint(at.x, at.y)?.closest("[data-transient]")) {
          wrong.push(el.getAttribute("aria-label") ?? el.textContent ?? el.tagName);
          break;
        }
      }
    }
    return wrong;
  });

const message = (page: Page) => page.locator("[data-transient] [role=alert], [data-transient] [role=status]").filter({ hasText: REFUSED }).first();

for (const theme of ["light", "dark"])
  for (const [where, size] of Object.entries(SIZES)) {
    test(`a message leaves the buttons of a form free (${where}, ${theme})`, async ({ page }) => {
      await open(page, "/workspace?tab=tasks", size, theme);
      await page.getByRole("button", { name: "New Task" }).first().click();
      const form = page.getByRole("dialog");
      await form.getByRole("textbox").first().fill("Call the shipping line");
      const save = form.locator("footer").getByRole("button").last();
      const before = (await save.boundingBox())!;
      await save.click();

      await expect(message(page)).toBeVisible();
      await expect.poll(() => covered(page)).toEqual([]);
      await expect(message(page)).toBeInViewport({ ratio: 1 });
      // Save stays under the thumb that pressed it.
      const after = (await save.boundingBox())!;
      if (size.width < 640) expect(Math.abs(after.y - before.y)).toBeLessThan(1);
      await save.click({ timeout: 2000 });

      // The messages are closed, and the window is as it was.
      const close = page.locator("[data-transient] [role=alert] button").last();
      while (await close.count()) await close.click();
      await expect.poll(() => form.locator("footer").evaluate((el) => el.style.marginTop)).toBe("");
      await expect(form).toBeVisible();
    });
  }

/** A change the server refused while the person was offline: it stays at the foot of the screen until somebody deals with it. */
const REJECTED = [{ id: "r-1", path: "/wms/inbound", method: "POST", body: {}, label: "Goods received", queuedAt: 1, env: "live", state: "rejected", attempts: 1, lastError: "That period is closed." }];

for (const [where, size] of Object.entries(SIZES))
  test(`a form whose buttons are its last line leaves room for what stays there (${where})`, async ({ page }) => {
    await page.addInitScript((kept) => localStorage.setItem("praxis.outbox.v1", kept), JSON.stringify(REJECTED));
    await open(page, "/wms/inbound", size, "light");
    const card = page.locator("[data-transient]").filter({ hasText: "Goods received" });
    await expect(card).toBeVisible();

    await page.getByRole("button", { name: "New Receipt" }).first().click();
    const form = page.getByRole("dialog");
    for (let i = 0; i < 6; i += 1) await form.getByRole("button", { name: "Add Item" }).click();
    await form.getByRole("button", { name: "Open the Receipt" }).scrollIntoViewIfNeeded();
    await expect.poll(() => covered(page)).toEqual([]);
    await expect(card).toBeInViewport({ ratio: 1 });
    // The buttons at the end of the form were on the screen, and still are.
    await expect(form.getByRole("button", { name: "Open the Receipt" })).toBeInViewport({ ratio: 1 });

    // It can be answered from here, and the form is then as it was.
    await card.getByText("Discard").click();
    await expect(card).toHaveCount(0);
    expect(await form.evaluate((el) => el.style.cssText)).not.toContain("padding");
    await expect(form).toBeVisible();
  });
