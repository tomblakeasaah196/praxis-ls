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
import { fakeApi, openScreen, seedSession } from "./fixtures";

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

/* ── a list gone back to, and a worksheet not saved yet ──────────────────── */

const COSTINGS = Array.from({ length: 50 }, (_, i) => ({
  costing_id: `c-${i + 1}`,
  doc_number: `CST-2026-${String(i + 1).padStart(4, "0")}`,
  dossier_id: "d-1",
  dossier_ref: "SL-2026-0002",
  client_name: "Example Freight",
  service_name_en: "Sea Freight Import",
  created_at: "2026-09-21T09:00:00Z",
  status: "DRAFT",
  currency: "XAF",
  total_ttc: 0,
}));

/** The costings, and how long the list takes to answer. */
async function openCostings(page: Page, list = { delay: 0 }) {
  await seedSession(page);
  await fakeApi(page);
  await page.route("**/api/tenant/costings**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const one = COSTINGS.find((c) => path.endsWith(`/costings/${c.costing_id}`));
    const isList = path.endsWith("/costings");
    if (isList) await new Promise((done) => setTimeout(done, list.delay));
    const body = one
      ? { ...one, exchange_rate_to_xaf: 1, remarks: null, validator_id: null, lines: [], containers: [], shipment_details: null, amendment: null,
          totals: { total_ht: 0, vat_total: 0, total_ttc: 0 }, file: { dossier_id: "d-1", ref: one.dossier_ref, client_name: one.client_name } }
      : isList ? COSTINGS : path.endsWith("/kpis") ? { total: 50, to_validate: 0, to_approve: 0, total_ttc_xaf: 0 } : [];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "X-Total-Count": "50", "Access-Control-Expose-Headers": "X-Total-Count" },
      body: JSON.stringify(body),
    });
  });
  await page.goto("/costing/costing", { waitUntil: "domcontentloaded" });
  await page.getByText("CST-2026-0050").locator("visible=true").waitFor();
  return list;
}

const top = (page: Page) => page.evaluate(() => Math.round(document.getElementById("main-content")!.scrollTop));

/** Down the list as a person goes, then into a costing that is in sight. */
async function openFromFarDown(page: Page) {
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, 900);
  await expect.poll(() => top(page)).toBeGreaterThan(800);
  await page.waitForTimeout(200);
  const left = await top(page);
  await page.mouse.click(700, 500);
  await page.waitForURL(/\/costing\/costing\/c-\d+/);
  await expect(page.getByLabel("Remarks", { exact: true })).toBeVisible();
  expect(await top(page), "a record opens at its top").toBe(0);
  return left;
}

test("a list stands where it was left, whichever way back is taken", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const list = await openCostings(page);
  const ways: [name: string, go: () => Promise<unknown>][] = [
    ["the browser's arrow", () => page.goBack()],
    ["the app's arrow", () => back(page).click()],
    ["the link at the top", () => page.locator("#main-content").getByRole("link", { name: /Costing$/ }).first().click()],
  ];
  for (const [name, go] of ways) {
    const left = await openFromFarDown(page);
    // The rows come late, as on a slow line.
    list.delay = 400;
    await go();
    await expect.poll(() => at(page), name).toBe("/costing/costing");
    await expect.poll(() => top(page), name).toBe(left);
    // Read again, or not: it stays there.
    await page.waitForTimeout(800);
    expect(await top(page), name).toBe(left);
    list.delay = 0;
    // And it is theirs to move again.
    await page.mouse.move(700, 500);
    await page.mouse.wheel(0, -3000);
    await expect.poll(() => top(page)).toBe(0);
  }

  // A new look at the list, from the menu, starts at its top.
  await openFromFarDown(page);
  await page.locator('nav a[href="/costing/costing"]').first().click();
  await expect.poll(() => at(page)).toBe("/costing/costing");
  await page.waitForTimeout(500);
  expect(await top(page)).toBe(0);
});

test("the arrow asks before it drops what was typed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openCostings(page);
  const left = await openFromFarDown(page);
  const record = at(page);
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  // The browser's arrow: `page.goBack()` would wait for a page that never comes.
  const arrow = () => page.evaluate(() => window.history.back());

  await page.getByLabel("Remarks", { exact: true }).fill("Gate 2");
  await arrow();
  await expect(question).toBeVisible();
  await page.waitForTimeout(300);
  expect(at(page), "the page stays while it asks").toBe(record);
  await question.getByRole("button", { name: "Keep Editing" }).click();
  await expect(question).toBeHidden();
  await expect(page.getByLabel("Remarks", { exact: true })).toHaveValue("Gate 2");

  await arrow();
  await question.getByRole("button", { name: "Leave Without Saving" }).click();
  await expect.poll(() => at(page)).toBe("/costing/costing");
  await expect.poll(() => top(page)).toBe(left);
  await expect(question).toBeHidden();
});
