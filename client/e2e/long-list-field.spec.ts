/**
 * A field that finds one record of a long register, where there is little room.
 *
 * Every such field shows 50 names, brings 50 more on Load More and finds any
 * other as you type (owner, 30/12/2026). jsdom lays nothing out: a list 40px wide
 * on a phone, and a row pushed past its window by the name just chosen, both
 * passed every unit test. This is where they are measured.
 */
import { test, expect, type Page } from "@playwright/test";
import { seedSession, fakeApi } from "./fixtures";

const LONG = "Société de Transport, de Transit et de Manutention des Conteneurs du Golfe de Guinée SARL";
const nth = (i: number) => String(i + 1).padStart(3, "0");

const LISTS: Record<string, Record<string, unknown>[]> = {
  "/api/tenant/clients": Array.from({ length: 130 }, (_, i) => ({ client_id: `c-${nth(i)}`, name: `${nth(i)} ${LONG}`, registration_status: "ACTIVE", is_active: true })),
  "/api/tenant/inventory": Array.from({ length: 130 }, (_, i) => ({ inventory_item_id: `i-${nth(i)}`, sku: `SKU-${nth(i)}`, description: `${nth(i)} ${LONG}`, qty_on_hand: i })),
};

const PHONE = { width: 390, height: 844 };
const COMPUTER = { width: 1440, height: 900 };

async function open(page: Page, path: string, size: { width: number; height: number }, lang = "en") {
  await page.setViewportSize(size);
  await seedSession(page);
  await page.addInitScript((l) => {
    for (const k of ["praxis.lang.u-1", "praxis.lang.here"]) localStorage.setItem(k, l);
  }, lang);
  await fakeApi(page);
  // As the server answers: `q` finds, `limit` and `offset` turn the pages.
  await page.route(
    (url) => url.pathname in LISTS,
    (route) => {
      const { pathname, searchParams: ask } = new URL(route.request().url());
      const found = LISTS[pathname].filter((r) => JSON.stringify(r).includes(ask.get("q") ?? ""));
      const from = Number(ask.get("offset") ?? 0);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(found.slice(from, from + Number(ask.get("limit") ?? 50))) });
    },
  );
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

for (const [lang, opener, more] of [
  ["en", "New Receipt", "Load More"],
  ["fr", "Nouveau reçu", "Afficher plus"],
] as const)
  test(`a receipt reaches every client, 50 at a time or by typing (${lang})`, async ({ page }) => {
    await open(page, "/billing/invoices?view=ageing", PHONE, lang);
    // Above the list, and in the message of a list still empty.
    await page.getByRole("button", { name: opener }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Client", exact: true }).click();
    const names = page.getByRole("option");
    await expect(names).toHaveCount(50);

    await page.getByRole("button", { name: more }).click();
    await expect(names).toHaveCount(100);

    // The last one, which no page so far has shown.
    await page.keyboard.type("130");
    await expect(names).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog").getByRole("button", { name: "Client", exact: true })).toContainText(`130 ${LONG}`);
  });

for (const [where, size] of Object.entries({ phone: PHONE, computer: COMPUTER }))
  test(`a line of a warehouse receipt keeps to its window, and its list can be read (${where})`, async ({ page }) => {
    await open(page, "/wms/inbound", size);
    await page.getByRole("button", { name: "New receipt" }).first().click();
    const form = page.getByRole("dialog");
    await form.getByRole("button", { name: "Stock Item" }).click();
    const names = page.getByRole("option");
    await expect(names).toHaveCount(50);
    const list = (await page.getByRole("listbox").boundingBox())!;
    expect(list.width, "a name can be read").toBeGreaterThan(270);
    expect(list.x + list.width, "the list is on the screen").toBeLessThanOrEqual(size.width);

    await names.first().click();
    await expect(form.getByRole("button", { name: "Stock Item" })).toContainText(LONG);
    const edge = async (name: string) => {
      const box = (await form.getByRole("button", { name }).boundingBox())!;
      return box.x + box.width;
    };
    expect(await edge("Remove line 1"), "the chosen name pushed nothing out").toBeLessThanOrEqual((await edge("Open the Receipt")) + 0.5);
  });
