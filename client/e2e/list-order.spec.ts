/**
 * The grey "Updated" line and the Sort menu, where there is little room.
 *
 * Every list says under each record when a person last changed it (owner,
 * 30/12/2026). The line takes a row of its own in a side list and the width of a
 * date in a table, and jsdom lays nothing out: a status drawn over the end of
 * the date, a pager cut at "Nex" and a table wider than the page all passed
 * every unit test. This is where they are measured.
 */
import { test, expect, type Page } from "@playwright/test";
import { seedSession, fakeApi } from "./fixtures";

const NAMES = ["Example Freight and Supply Chain Limited", "Brasseries du Cameroun", "Kribi Freight SARL", "Port Autonome de Douala"];

const CLIENTS = NAMES.map((name, i) => ({
  client_id: `c-${i + 1}`,
  name,
  is_active: true,
  // The longest word a client's status has.
  registration_status: i % 2 ? "PENDING_REVIEW" : "ACTIVE",
  changed_at: `2026-12-2${i}T09:00:00Z`,
}));

// The first is a draft: its four buttons are what crowds the row.
const INVOICES = NAMES.map((client_name, i) => ({
  invoice_id: `i-${i + 1}`,
  doc_number: i ? `FAC-2026-004${i}` : null,
  client_name,
  status: i ? "ISSUED" : "DRAFT",
  type: "FINAL",
  total_ttc: 1_607_900 + i,
  invoice_date: `2026-12-1${i}`,
  issued_on: i ? `2026-12-1${i}` : null,
  payment_due_on: `2027-01-1${i}`,
  owed: 250_000,
  changed_at: `2026-12-2${i}T09:00:00Z`,
}));

async function open(page: Page, path: string, lang: "en" | "fr") {
  await seedSession(page);
  await page.addInitScript((l) => {
    for (const k of ["praxis.lang.u-1", "praxis.lang.here"]) localStorage.setItem(k, l);
  }, lang);
  await fakeApi(page);
  for (const [url, rows] of [["clients", CLIENTS], ["final-invoices", INVOICES]] as const)
    await page.route(new RegExp(`/api/tenant/${url}(\\?|$)`), (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "X-Total-Count": "57", "Access-Control-Expose-Headers": "X-Total-Count" },
        body: JSON.stringify(rows),
      }),
    );
  // Only the list is measured: the record beside it is not there.
  await page.route(/\/api\/tenant\/clients\/[^/]+\/360/, (route) =>
    route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }) }),
  );
  await page.goto(path, { waitUntil: "domcontentloaded" });
}

for (const lang of ["en", "fr"] as const) {
  const updated = lang === "fr" ? /^Mise à jour le/ : /^Updated/;

  test(`a side list shows each day whole, and a whole pager (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "/master/clients", lang);
    const rows = page.getByRole("button", { name: /Freight|Brasseries|Douala/ });
    await expect(rows).toHaveCount(NAMES.length);

    for (const row of await rows.all()) {
      const line = await row.getByText(updated).boundingBox();
      const pill = await row.locator("span", { hasText: /^(Active|Pending review|Actif|À vérifier)$/ }).first().boundingBox();
      expect(line && pill, "a row has its day and its status").toBeTruthy();
      expect(line!.y, "the day starts under the status").toBeGreaterThanOrEqual(pill!.y + pill!.height - 1);
    }

    const pager = page.getByRole("navigation", { name: /^Pagination$/ });
    const edge = await pager.boundingBox();
    for (const button of await pager.getByRole("button").all()) {
      const b = await button.boundingBox();
      expect(b!.x + b!.width).toBeLessThanOrEqual(edge!.x + edge!.width + 0.5);
      expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth), "its word is not cut").toBe(true);
    }
  });

  test(`a register keeps days and amounts on one line on a computer (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "/billing/invoices", lang);
    await expect(page.locator("tbody tr")).toHaveCount(NAMES.length);
    const broken = await page.locator("tbody td").evaluateAll((cells) =>
      cells
        .filter((td) => /\d{4}$|XAF$/.test((td.textContent ?? "").trim()))
        .filter((td) => {
          // One line box per text node: a second one is a date or an amount cut in two.
          const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
          while (walk.nextNode()) {
            const range = document.createRange();
            range.selectNodeContents(walk.currentNode);
            if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) return true;
          }
          return false;
        })
        .map((td) => td.textContent),
    );
    expect(broken).toEqual([]);
  });

  test(`a register is no wider than a small screen (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await open(page, "/billing/invoices", lang);
    await expect(page.locator("tbody tr")).toHaveCount(NAMES.length);
    await expect(page.locator("tbody").getByText(updated).first()).toBeVisible();
    const past = await page.locator("table").evaluate((table) => {
      let box: HTMLElement | null = table.parentElement;
      while (box && getComputedStyle(box).overflowX === "visible") box = box.parentElement;
      return box ? box.scrollWidth - box.clientWidth : 0;
    });
    expect(past).toBeLessThanOrEqual(0);
  });
}
