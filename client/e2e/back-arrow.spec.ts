/**
 * The Back and Forward arrows of the left rail, over the browser's own history.
 *
 * jsdom has a history but no page whose code takes its time, and that is where
 * the arrow lost pages: React drops the render it was doing while the next
 * page's code loads. So the code of the next areas is held back here, as a slow
 * line holds it, and the arrow must still name every page and every tab, and
 * open what it names.
 */
import { expect, test, type Page } from "@playwright/test";
import { openScreen } from "./fixtures";

const back = (page: Page) => page.getByRole("button", { name: /^Back[ :]/ });
const forward = (page: Page) => page.getByRole("button", { name: /^Forward[ :]/ });
const at = (page: Page) => {
  const { pathname, search } = new URL(page.url());
  return pathname + search;
};

test("every page and every tab is a step, also when a page arrives late", async ({ page }) => {
  const { errors } = await openScreen(page, "/workspace/analytics", /Analytics/i);
  await expect(back(page)).toHaveAccessibleName("Back (nothing behind)");

  await page.getByRole("link", { name: "Notifications", exact: true }).click();
  await page.getByRole("radio", { name: "Preferences", exact: true }).click();
  await expect(back(page)).toHaveAccessibleName(/Notifications · Inbox$/);

  // Nothing the next areas need arrives before the line "comes back".
  let comeBack = () => {};
  const line = new Promise<void>((done) => (comeBack = done));
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await line;
    await route.fallback();
  });
  // The second press comes while the first page is still on its way.
  await page.locator('a[href="/sales"]').first().click();
  await page.locator('a[href="/operations"]').first().click();
  await page.waitForTimeout(500);
  comeBack();
  await page.getByRole("heading", { level: 1, name: /Operations/i }).waitFor({ timeout: 30_000 });

  // Back names each step, then opens it.
  const steps: [name: string, url: string][] = [
    ["Sales & CRM", "/sales"],
    ["My Workspace · Notifications · Preferences", "/workspace/notifications?tab=preferences"],
    ["My Workspace · Notifications · Inbox", "/workspace/notifications"],
    ["My Workspace · Analytics", "/workspace/analytics"],
  ];
  for (const [name, url] of steps) {
    await expect(back(page)).toHaveAccessibleName(`Back: ${name}`);
    await back(page).click();
    await expect.poll(() => at(page)).toBe(url);
  }
  await expect(back(page)).toHaveAccessibleName("Back (nothing behind)");

  await expect(forward(page)).toHaveAccessibleName("Forward: My Workspace · Notifications · Inbox");
  await forward(page).click();
  await expect.poll(() => at(page)).toBe("/workspace/notifications");
  expect(errors).toEqual([]);
});
