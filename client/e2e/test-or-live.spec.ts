/**
 * TEST or LIVE belongs to the window (APP-23).
 *
 * jsdom has no second window and no reload, and those two are the fault: a
 * window on TEST came back on LIVE after an update, because a reload read the
 * setting every window shares. `seedSession` writes LIVE in that shared setting
 * each time a page loads, which is what another window on LIVE does to it.
 */
import { expect, test } from "@playwright/test";
import { fakeApi, openScreen, seedSession } from "./fixtures";

const HEADING = { level: 1, name: /Analytics/i } as const;

test("a window on TEST is still on TEST after a reload; a new window opens in the last one chosen", async ({ page, context }) => {
  await openScreen(page, "/workspace/analytics", /Analytics/i);
  await expect(page.getByText(/TEST MODE/)).toHaveCount(0);

  await page.getByRole("button", { name: "TEST", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Switch to TEST" }).click();
  await expect(page.getByText(/TEST MODE/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("praxis.env"))).toBe("live");

  // What every update ends in. What it SENDS must say TEST too, not only the banner.
  const asked = page.waitForRequest((r) => r.headers()["x-praxis-env"] !== undefined);
  await page.reload();
  expect((await asked).headers()["x-praxis-env"]).toBe("sandbox");
  await page.getByRole("heading", HEADING).waitFor();
  await expect(page.getByText(/TEST MODE/)).toBeVisible();

  const other = await context.newPage();
  await seedSession(other);
  await fakeApi(other);
  await other.goto("/workspace/analytics");
  await other.getByRole("heading", HEADING).waitFor();
  await expect(other.getByText(/TEST MODE/)).toHaveCount(0);
  await expect(page.getByText(/TEST MODE/)).toBeVisible();
});
