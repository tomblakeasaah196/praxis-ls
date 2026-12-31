/**
 * Smart Mail: the three-pane workstation, measured.
 *
 * ── WHY THIS SPEC EXISTS ────────────────────────────────────────────────────
 *
 * The mailbox was written as a three-pane layout and shipped as a document that
 * scrolls, for two years, with every test green. Nothing caught it because
 * nothing could: `ThreadList`'s `overflow-y-auto` was present and correct in the
 * source, the class names a reviewer looks for were all there, and jsdom has no
 * layout engine, so a unit test cannot tell a pane that scrolls from one that
 * grew to its content. The defect only exists in a browser, and only as a
 * NUMBER: a ~100px row, four strips of chrome, and a page that scrolls instead
 * of three panes that do.
 *
 * That is the same argument `layout.spec.ts` opens with, so this is the same
 * kind of gate: numbers, not screenshots. Each assertion is one of the
 * complaints the restructure answered, in the form that would show it coming
 * back.
 */
import { expect, test } from "@playwright/test";
import { hasHorizontalScroll, openScreen, seedSession } from "./fixtures";

/** The conversation rows. SCOPED to the list: the shell's own navigation
 *  contributes four more `<li>`s, and an unscoped `getByRole("listitem")`
 *  measured one of those at 16px and reported it as the row height. */
const ROWS = 'ul[aria-label="Conversations"] > li';
/** The row's own button, which is also the roving tabindex's target. */
const ROW_BUTTON = '[aria-keyshortcuts="Enter x s"]';

/** The list pane's scroller, the reading pane's, and the document. */
async function scrollers(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const list = document.querySelector('ul[aria-label="Conversations"]');
    const read = document.querySelector("main article")?.closest("div.overflow-y-auto");
    const el = (n: Element | null | undefined) =>
      n
        ? {
            scrollH: Math.round(n.scrollHeight),
            clientH: Math.round(n.clientHeight),
            scrolls: n.scrollHeight > n.clientHeight + 1,
          }
        : null;
    return {
      list: el(list),
      read: el(read),
      doc: {
        scrollH: Math.round(document.documentElement.scrollHeight),
        clientH: Math.round(document.documentElement.clientHeight),
      },
      // The app's one scroll container. It must not scroll here EITHER: the
      // chain sizes the content to exactly its box, which is why <main> needed
      // no `overflow-hidden` of its own (see hub.tsx). If a future strip of
      // chrome pushes past it, this is the assertion that says so, rather than
      // the list quietly going back to travelling with the page.
      main: el(document.querySelector("main")),
    };
  });
}

test.describe("Smart Mail as a workstation", () => {
  test("THE LIST PANE SCROLLS, NOT THE PAGE", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { errors } = await openScreen(page, "/comms/mail", /^Mail$/);
    await page.locator(ROWS).first().waitFor();

    const s = await scrollers(page);
    // Forty conversations against a 900px viewport: the pane has to overflow,
    // or the fixture is too small to be measuring anything.
    expect(s.list, "the conversation list has no scroller").not.toBeNull();
    expect(s.list!.scrolls, `list pane ${s.list!.scrollH}px in ${s.list!.clientH}px`).toBe(true);

    // And the DOCUMENT does not. This is the assertion the whole change is
    // about: before it, the forty rows were in the page's flow, so reading a
    // conversation carried the list and the chrome off the top of the screen.
    expect(s.doc.scrollH).toBeLessThanOrEqual(s.doc.clientH + 1);
    expect(s.main, "no <main>").not.toBeNull();
    expect(
      s.main!.scrolls,
      `<main> scrolls: ${s.main!.scrollH}px in ${s.main!.clientH}px`,
    ).toBe(false);
    expect(await hasHorizontalScroll(page)).toBe(false);
    expect(errors, "page errors").toEqual([]);
  });

  test("the reading pane scrolls itself, with the list still in place", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openScreen(page, "/comms/mail", /^Mail$/);
    const first = page.locator(ROWS).first();
    await first.waitFor();
    const before = await first.boundingBox();

    await page.locator(ROW_BUTTON).first().click();
    await page.getByRole("heading", { name: "Demurrage on MSKU1234567" }).waitFor();

    // Reading does not move the list. It did: both were in one page scroller.
    const after = await first.boundingBox();
    expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2);
    const s = await scrollers(page);
    expect(s.doc.scrollH).toBeLessThanOrEqual(s.doc.clientH + 1);
  });

  /**
   * The row, at each density.
   *
   * Two lines plus 2 × `--row-py` (4 / 6 / 10px) and a 1px bottom border.
   *
   * THE PREVIOUS ROW MEASURED 101px, in this stylesheet, at every density: the
   * old markup was rebuilt inside the real page and measured rather than
   * reasoned about. `py-2.5` fixed 20px of padding, and four stacked lines
   * (counterparty + time, subject, preview, a row of pills with `mt-1`) filled
   * 80px of it. Against the 574px list pane this viewport gives, that is five
   * conversations where there are now ten.
   */
  for (const [density, height] of Object.entries({
    compact: 49,
    default: 53,
    comfortable: 61,
  } as const)) {
    test(`${density} conversation rows measure ${height}px`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await seedSession(page, density as "compact" | "default" | "comfortable");
      await openScreen(page, "/comms/mail", /^Mail$/, density as "compact" | "default" | "comfortable");
      const row = page.locator(ROWS).first();
      await row.waitFor();
      const box = await row.boundingBox();
      const measured = Math.round(box?.height ?? 0);
      expect(
        Math.abs(measured - height),
        `${density} row was ${measured}px, not ${height}px`,
      ).toBeLessThanOrEqual(2);
    });
  }

  test("SPENDS ONE STRIP OF CHROME above the first conversation", async ({ page }) => {
    /*
     * Four strips stood here: the hub's tab bar, an in-page COPY of the hub's
     * tab bar, a right-aligned Compose button alone on a row, and the search
     * form. Three remain and only one of them is this page's: the Comms tab bar
     * (the hub's, and the only way to reach the other Comms surfaces), the one
     * command strip, and the list's own selection header, which is a header on
     * the list rather than chrome above it — Outlook has one too.
     *
     * MEASURED FROM <main>, not from the viewport. The shell's own chrome has
     * its own gate (`layout.spec.ts` pins it at 94px for this density) and this
     * spec must not fail because that number moved. 162px measured, of which 24
     * is <main>'s own padding.
     */
    await page.setViewportSize({ width: 1440, height: 900 });
    await openScreen(page, "/comms/mail", /^Mail$/);
    const row = page.locator(ROWS).first();
    await row.waitFor();
    const spent = await page.evaluate((sel) => {
      const li = document.querySelector(sel)!;
      const main = document.querySelector("main")!;
      return Math.round(
        li.getBoundingClientRect().y - main.getBoundingClientRect().y,
      );
    }, ROWS);
    expect(spent, `${spent}px of chrome above the first conversation`).toBeLessThan(180);

    // And exactly ONE Mailbox link. The in-page strip was a second copy of the
    // six links the hub's own bar already carries, which is what TabbedHub
    // documents the strip as being a fallback for — and `areas.ts` defines no
    // sections for Comms, so here it was never a fallback for anything.
    // The hub's tab is "Mail" since 08/12/2026: each Smart Comms tab carries the
    // name its permission row has (packages/shared/data/modules.js).
    await expect(page.getByRole("link", { name: "Mail", exact: true })).toHaveCount(1);
  });

  test("REPLY AND ARCHIVE ARE AT THE TOP OF THE READING PANE", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openScreen(page, "/comms/mail", /^Mail$/);
    await page.locator(ROW_BUTTON).first().click();
    const subject = page.getByRole("heading", { name: "Demurrage on MSKU1234567" });
    await subject.waitFor();

    /* SCOPED to the reading pane. The folder rail has an Archive button of its
     * own — it is a folder — so an unscoped lookup matches two and this spec
     * would be asserting about the rail half the time. */
    const pane = page.locator("header", { has: subject });
    const reply = pane.getByRole("button", { name: "Reply", exact: true });
    const archive = pane.getByRole("button", { name: "Archive", exact: true });
    await expect(reply).toBeVisible();
    await expect(archive).toBeVisible();

    // Above the first message, not below the last. Reply used to be the
    // footer's only contents, which was fine while the footer was pinned and it
    // never was: nothing on this screen had a height.
    const replyBox = await reply.boundingBox();
    const firstMessage = await page.locator("main article").first().boundingBox();
    expect(replyBox!.y).toBeLessThan(firstMessage!.y);

    // Archive is the point of the strip: it could not be reached from the open
    // conversation at all, only by closing it, finding its row and ticking a
    // checkbox.
    await archive.click();
    await expect(page.getByRole("heading", { name: "Demurrage on MSKU1234567" })).toBeVisible();
  });

  test("the keyboard walks the list: one tab stop, then the arrow keys", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openScreen(page, "/comms/mail", /^Mail$/);
    await page.locator(ROWS).first().waitFor();

    const rows = page.locator(ROW_BUTTON);
    await expect(rows).toHaveCount(40);
    await rows.first().focus();

    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("j");
    await expect(rows.nth(2)).toBeFocused();
    await page.keyboard.press("k");
    await expect(rows.nth(1)).toBeFocused();

    // `x` reaches the checkbox the roving tabindex took out of the tab order.
    await page.keyboard.press("x");
    await expect(page.getByText("1 selected")).toBeVisible();

    // And Enter opens the row under the cursor, scrolled into view by the pane
    // rather than by the page.
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: /Demurrage on MSKU/ })).toBeVisible();
    expect(await hasHorizontalScroll(page)).toBe(false);
  });
});

/*
 * ── ON A PHONE ──────────────────────────────────────────────────────────────
 *
 * The owner's screenshot of 27 Nov 2026: on a phone the first conversation
 * started three quarters of the way down the screen. A Compose button and a
 * search form with its own Search button took two rows, the mailbox picker a
 * third, and the folder rail eight more, all stacked over the list. These are
 * the numbers that would show any of it coming back.
 */
test.describe("Smart Mail on a phone", () => {
  test("THE FIRST CONVERSATION IS NEAR THE TOP: two rows of chrome, not thirteen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openScreen(page, "/comms/mail", /^Mail$/);
    const row = page.locator(ROWS).first();
    await row.waitFor();

    // Folders are a dropdown, not a column of buttons.
    await expect(page.getByLabel("Folder", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Mail folders" }).getByRole("button"),
    ).toHaveCount(0);
    // And the search box has no button of its own: it searches as you pause.
    // Scoped to <main>: the app bar's magnifier is also called "Search".
    await expect(
      page.locator("main").getByRole("button", { name: "Search", exact: true }),
    ).toHaveCount(0);

    const spent = await page.evaluate((sel) => {
      const li = document.querySelector(sel)!;
      const main = document.querySelector("main")!;
      return Math.round(li.getBoundingClientRect().y - main.getBoundingClientRect().y);
    }, ROWS);
    // Measured from <main>, so the shell's own bars are not counted. The
    // stacked rail put this past 1,100px.
    expect(spent, `${spent}px of chrome above the first conversation`).toBeLessThan(260);
    expect(await hasHorizontalScroll(page)).toBe(false);
  });

  test("Compose is a pen at the end of the search row, lined up with the folder dropdown", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openScreen(page, "/comms/mail", /^Mail$/);
    await page.locator(ROWS).first().waitFor();

    const pen = await page.getByRole("button", { name: "Compose" }).boundingBox();
    const search = await page.getByRole("searchbox", { name: "Search mail" }).boundingBox();
    const folder = await page.getByLabel("Folder", { exact: true }).boundingBox();
    // Same row as the search box, after it, the same height.
    expect(Math.abs(pen!.y - search!.y)).toBeLessThanOrEqual(1);
    expect(pen!.x).toBeGreaterThan(search!.x);
    expect(Math.abs(pen!.height - search!.height)).toBeLessThanOrEqual(1);
    // And its right edge is the dropdown's right edge.
    expect(Math.abs(pen!.x + pen!.width - (folder!.x + folder!.width))).toBeLessThanOrEqual(1);
  });

  test("the conversation's strip is ONE row, with Forward behind Reply's ▾", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openScreen(page, "/comms/mail", /^Mail$/);
    await page.locator(ROW_BUTTON).first().click();
    const dialog = page.getByRole("dialog");
    const reply = dialog.getByRole("button", { name: "Reply", exact: true });
    await reply.waitFor();

    // Summarise is drawn only when Mail's AI is on (decision of 09/12/2026); the fake API has it off.
    const tops = await Promise.all(
      ["Reply", "More reply options", "Archive", "Conversation actions"].map(
        async (name) => (await dialog.getByRole("button", { name, exact: true }).boundingBox())!.y,
      ),
    );
    expect(Math.max(...tops) - Math.min(...tops), `strip rows at ${tops.join(", ")}`).toBeLessThanOrEqual(2);

    await dialog.getByRole("button", { name: "More reply options" }).click();
    await expect(page.getByRole("menuitem", { name: "Forward" })).toBeVisible();
    expect(await hasHorizontalScroll(page)).toBe(false);
  });
});

/**
 * AN ALERT OPENS ITS EMAIL WHERE THE EMAIL IS (owner, 31/12/2026).
 *
 * Pressed in the real bell with Mail already open, for an email far down the
 * Inbox of a mailbox further down the column. That both are then IN SIGHT is a
 * number only a browser has.
 */
test("an alert pressed in the bell goes to its email: mailbox, folder, row and reading pane", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 620 });
  await openScreen(page, "/comms/mail", /^Mail$/);
  const boxes = ["ops", "support", "claims", "billing", "info"].map((name) => ({
    email_connection_id: `c-${name}`, email_address: `${name}@smartls.test`, status: "CONNECTED", kind: "SHARED",
  }));
  const at = (n: number) => new Date(Date.UTC(2026, 9, 7, 9, 0) - n * 3_600_000).toISOString();
  const mail = (id: string, box: string, n: number) => ({
    email_thread_id: id, email_connection_id: `c-${box}`, mailbox_address: `${box}@smartls.test`, thread_key: `<${id}>`,
    subject: id === "wanted" ? "Website message MSG-7E9KNTH3" : `${box} email ${n}`, participants: ["client@example.com"],
    message_count: 1, has_attachment: false, stream: "HUMAN", is_vip: false, entity_ref: null, last_message_at: at(n),
    unread_count: 1, is_starred: false, preview: "Please confirm.", last_from: "client@example.com",
  });
  const store = [
    ...Array.from({ length: 30 }, (_, n) => mail(`o${n}`, "ops", n)),
    ...Array.from({ length: 30 }, (_, n) => mail(n === 24 ? "wanted" : `i${n}`, "info", n)),
  ];
  const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/tenant/mail/mailboxes/mine", (r) => r.fulfill(json(boxes)));
  await page.route("**/api/tenant/mail/threads**", (r) => {
    const url = new URL(r.request().url());
    const id = url.pathname.split("/threads/")[1]?.split("/")[0];
    if (r.request().method() !== "GET") return r.fulfill(json({ email_thread_id: id, messages: 1, is_read: true, alerts: 1 }));
    if (!id) return r.fulfill(json(store.filter((t) => t.email_connection_id === url.searchParams.get("connection_id"))));
    const t = store.find((x) => x.email_thread_id === id)!;
    return r.fulfill(json({
      ...t,
      messages: [{
        email_message_id: `m-${id}`, direction: "IN", from_address: "client@example.com", to_address: [t.mailbox_address], cc_address: [],
        folder: "INBOX", is_read: false, has_attachment: false, received_at: t.last_message_at, body_text: "Please confirm.", body_html: null,
      }],
    }));
  });
  await page.route("**/api/tenant/notifications", (r) => r.fulfill(json([{
    notification_id: "n-1", title: "New email from client@example.com", body: "Website message MSG-7E9KNTH3",
    link_url: "/comms/mail?thread=wanted", category: "comms", is_read: false, created_at: at(0),
  }])));
  await page.reload();
  await page.locator(ROWS).first().waitFor();

  await page.getByRole("button", { name: /^Notifications/ }).first().click();
  await page.getByText("Website message MSG-7E9KNTH3").first().click();

  const row = page.locator(ROWS).filter({ hasText: "MSG-7E9KNTH3" });
  await expect(row).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("article").getByText("Please confirm.").first()).toBeVisible();
  const folder = page.getByRole("navigation", { name: "Mail folders" }).locator('[aria-current="true"]');
  await expect(folder).toHaveCount(1);
  await expect(folder).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "info@smartls.test" })).toHaveAttribute("aria-expanded", "true");
  expect(new URL(page.url()).search).toBe("");
});
