/**
 * The public signing page, opened by a stranger with a link (SIG-05).
 *
 * "I uploaded a picture of my signature and the page went blank." The picture
 * was fine. The upload box is visually hidden (`sr-only`, so `position:
 * absolute`), nothing around it was positioned, and so it was laid out against
 * the document instead of the page's own scroll area. Choosing a picture
 * focuses it, the browser scrolls the DOCUMENT to bring it into view, and the
 * whole page leaves the screen. `html, body, #root` hide their overflow, so
 * there is no scrollbar to come back with. scroll-escape.spec.ts holds the
 * signed-in app to the same rule.
 *
 * A real browser only: jsdom has no layout, so every number here would be 0.
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { fakeApi } from "./fixtures";

const TOKEN = "test-signing-link-0000000000000000";

const card = (preset_code: string, label: string, visual_mark: string, assurance_level = "AES_OTP") => ({
  preset_code, label, blurb: "A way to sign.", tier: "1", assurance_level, assurance_words: "", visual_mark,
});

const PAYLOAD = {
  language: "en",
  company: "Test Company",
  status: "SENT",
  request: {
    doc_type: "TRANSIT_ORDER", doc_type_label: "Transit order", message: null,
    expires_at: null, sequence_no: 1, party_count: 1,
  },
  signer: { full_name: "Test Signer", party_role: null, email_masked: "t••••@example.test", party_kind: "COUNTERPARTY" },
  as_requested: {
    title: "Transit order",
    fields: [
      { key: "number", label: "Reference", value: "TST-TRO-2026-0001" },
      { key: "party", label: "Counterparty", value: "Test Client" },
    ],
    detail: null,
  },
  menu: {
    cards: [
      card("STAMP", "Digital stamp", "STAMP"),
      card("DRAWN", "Draw your signature", "DRAWN"),
      card("PRINT_SIGN", "Print and sign by hand", "INK", "WET"),
    ],
    blocked: [],
    default: "DRAWN",
  },
  decline_reasons: [],
  otp: null,
};

/** A small black stroke on white: a picture of a signature. */
async function picture(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 600;
    canvas.height = 240;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 600, 240);
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(60, 180);
    ctx.bezierCurveTo(200, 20, 320, 220, 540, 60);
    ctx.stroke();
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(url.split(",")[1], "base64");
}

async function openSignPage(page: Page) {
  await fakeApi(page);
  await page.route("**/api/tenant/public/sign/**", async (route: Route) => {
    if (route.request().url().includes("/document")) {
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "NOT_READY", message: "Not ready" } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: PAYLOAD }) });
  });
  await page.goto(`/sign/${TOKEN}`, { waitUntil: "domcontentloaded" });
  await page.getByText("Upload a picture of my signature").waitFor({ timeout: 15_000 });
}

/** Where the page stands in the window. Both numbers are 0 while it is on screen. */
const position = (page: Page) =>
  page.evaluate(() => ({
    documentScroll: Math.round(
      Math.max(document.scrollingElement!.scrollTop, document.body.scrollTop, document.getElementById("root")!.scrollTop),
    ),
    top: Math.round(document.querySelector('[data-testid="public-scroll"]')!.getBoundingClientRect().top),
  }));

for (const [name, viewport] of [
  ["a computer", { width: 1366, height: 768 }],
  ["a phone", { width: 390, height: 844 }],
] as const) {
  test.describe(`signing on ${name}`, () => {
    test.use({ viewport });

    test("an uploaded picture is shown and the page stays on the screen", async ({ page }) => {
      await openSignPage(page);
      const file = { name: "signature.png", mimeType: "image/png", buffer: await picture(page) };

      const chooser = page.waitForEvent("filechooser");
      await page.getByText("Upload a picture of my signature").click();
      await (await chooser).setFiles(file);

      await expect(page.getByAltText("Your signature")).toBeInViewport();
      await expect(page.getByText("Picture ready. It is sent when you sign.")).toBeVisible();
      expect(await position(page)).toEqual({ documentScroll: 0, top: 0 });
    });

    test("closing the file window without a choice leaves the page where it was", async ({ page }) => {
      await openSignPage(page);
      page.on("filechooser", () => {});
      await page.getByText("Upload a picture of my signature").click();
      await page.waitForTimeout(300);
      expect(await position(page)).toEqual({ documentScroll: 0, top: 0 });
    });

    test("no hidden control adds room to scroll the document", async ({ page }) => {
      await openSignPage(page);
      const overflow = await page.evaluate(() => {
        const el = document.scrollingElement as HTMLElement;
        return el.scrollHeight - el.clientHeight;
      });
      expect(overflow).toBe(0);
    });
  });
}
