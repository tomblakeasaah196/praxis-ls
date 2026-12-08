import { test, expect, type Page } from "@playwright/test";
import { fakeApi, seedSession } from "./fixtures";

async function openChat(page: Page) {
  await seedSession(page);
  await fakeApi(page);
  const messages = Array.from({ length: 35 }, (_, i) => ({
    message_id: `m-${i}`,
    group_id: "group",
    sender_user_id: i % 2 ? "peer" : "u-1",
    body: `Message ${i}`,
    created_at: "2026-09-14T10:00:00Z",
    attachments: [],
  }));
  const requests: {
    method: string;
    path: string;
    body: Record<string, unknown>;
  }[] = [];
  const phrases: { quick_reply_id: string; label: string; body: string }[] = [];
  let draft = "";
  let failNextSend = false;
  await page.route("**/api/tenant/smartcomm/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(
      "/api/tenant/smartcomm",
      "",
    );
    const method = req.method();
    const body = ["POST", "PUT", "PATCH"].includes(method)
      ? req.postDataJSON() || {}
      : {};
    requests.push({ method, path, body });
    let data: unknown = [];
    if (path === "/channels")
      data = [
        {
          group_id: "group",
          name: "Operations",
          kind: "DIRECT",
          member_count: 2,
        },
      ];
    else if (path === "/channels/group")
      data = { group_id: "group", name: "Operations", kind: "DIRECT" };
    else if (path === "/colleagues")
      data = [
        { user_id: "u-1", full_name: "Ops Lead" },
        { user_id: "peer", full_name: "Colleague" },
      ];
    else if (path === "/channels/group/messages") {
      if (method === "POST") {
        if (failNextSend) {
          failNextSend = false;
          await route.fulfill({
            status: 503,
            json: { error: { code: "UNAVAILABLE", message: "Try again" } },
          });
          return;
        }
        const sent = {
          ...messages[0],
          message_id: `m-${messages.length}`,
          sender_user_id: "u-1",
          body: body.body,
          // The real server stores and returns the send's own reference: it
          // is how the thread knows the bubble it drew is now stored.
          client_ref: body.client_ref,
          attachments: body.attachments || [],
        };
        messages.push(sent);
        data = sent;
      } else data = { group_id: "group", messages };
    } else if (path.startsWith("/messages/") && method === "PATCH") {
      const message = messages.find(
        (m) => m.message_id === path.split("/").pop(),
      );
      if (message)
        Object.assign(message, {
          body: body.body,
          edited_at: new Date().toISOString(),
        });
      data = message;
    } else if (path.endsWith("/draft")) {
      if (method === "PUT") draft = body.body;
      if (method === "DELETE") draft = "";
      data = { body: draft };
    } else if (path === "/quick-replies") {
      if (method === "POST") {
        const phrase = { quick_reply_id: "phrase", ...body };
        phrases.push(phrase);
        data = phrase;
      } else data = phrases;
    } else if (path.endsWith("/scheduled"))
      data =
        method === "POST"
          ? { schedule_id: "s-1", ...body, status: "PENDING" }
          : [];
    await route.fulfill({ status: 200, json: { data } });
  });
  await page.goto("/comms?channel=group");
  await expect(
    page.getByRole("textbox", { name: "Write a message", exact: true }),
  ).toBeVisible();
  return {
    requests,
    failSend: () => {
      failNextSend = true;
    },
  };
}

for (const width of [320, 390, 1440]) {
  test(`chat composer fits and tools open above it at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 833 });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openChat(page);
    const editor = page.getByRole("textbox", {
      name: "Write a message",
      exact: true,
    });
    const box = await editor.boundingBox();
    expect(box!.y + box!.height).toBeLessThan(833);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      ),
    ).toBe(false);
    if (width < 768) {
      /*
       * A CONVERSATION ON A PHONE TAKES THE WHOLE SCREEN (27 Nov 2026).
       *
       * This used to assert that the floating cluster was here and cleared the
       * composer through `--fab-floor`. The owner asked for the WhatsApp
       * shape instead: an open conversation hides the shell (title bar, Comms
       * tabs, bottom nav, the cluster) and its back arrow is the way out, to a
       * list that has all of them (lib/immersive.ts).
       *
       * Asserted as REAL GEOMETRY: the conversation's header at the top edge
       * and its composer at the bottom edge, with nothing drawn over either.
       * jsdom lays nothing out, so a class check could not tell whether the
       * shell actually let go of the space.
       */
      await expect(page.getByRole("button", { name: /Quick actions/ })).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Comms sections" })).toBeHidden();
      await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();
      const back = page.getByRole("button", { name: "Back to chats" });
      await expect(back).toBeVisible();
      expect((await back.boundingBox())!.y).toBeLessThan(24);
      const composerBox = (await page.locator("[data-composer]").boundingBox())!;
      expect(composerBox.y + composerBox.height).toBeGreaterThan(833 - 2);
      expect(composerBox.x).toBeLessThanOrEqual(0.5);
      expect(composerBox.width).toBeGreaterThanOrEqual(width - 1);
    }
    expect(
      await page
        .locator("#main-content")
        .evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(1);
    const plus = page.getByRole("button", { name: "Add to message" });
    await plus.click();
    const menu = page.getByRole("dialog", { name: "Message tools" });
    await expect(menu).toBeVisible();
    const popup = await menu.boundingBox();
    expect(popup!.y + popup!.height).toBeLessThanOrEqual(
      (await plus.boundingBox())!.y + 1,
    );
    for (const name of ["Insert Emoji", "Attach File", "Attach Record"])
      await expect(
        menu.getByRole("button", { name, exact: true }),
      ).toBeVisible();
    // Three tools, not five. Quick phrases and scheduling left the chat
    // composer with the clean-up of 17 Nov 2026.
    await expect(menu.getByRole("button")).toHaveCount(3);
    await page.screenshot({
      path: test.info().outputPath("composer-tools.png"),
    });
    await page.keyboard.press("Escape");
    await expect(menu).not.toBeVisible();
    await editor.click();
    await editor.pressSequentially("Discard this");
    await editor.press("ControlOrMeta+A");
    await editor.press("Backspace");
    await editor.pressSequentially("1. First");
    await expect(editor.locator("ol li")).toHaveCount(1);
    await editor.press("Shift+Enter");
    await editor.pressSequentially("Second");
    await expect(editor.locator("ol li")).toHaveCount(2);
    await editor.press("Shift+Enter");
    await editor.press("Shift+Enter");
    await editor.pressSequentially("After list");
    await expect(editor.locator("ol li")).toHaveCount(2);
    await expect(editor).toContainText("After list");
    expect(errors).toEqual([]);
  });
}

test("send, up-arrow edit, edited marker, and failure keep the words", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { requests, failSend } = await openChat(page);
  const editor = page.getByRole("textbox", {
    name: "Write a message",
    exact: true,
  });
  await editor.pressSequentially("- First");
  await editor.press("Shift+Enter");
  await editor.pressSequentially("Second");
  await expect(editor.locator("ul li")).toHaveCount(2);
  await editor.press("Enter");
  await expect(editor).toHaveText("");
  expect(
    requests.find((r) => r.method === "POST" && r.path.endsWith("/messages"))
      ?.body.body,
  ).toBe("- First\n- Second");
  await editor.press("ArrowUp");
  await expect(
    page.getByText("Editing message", { exact: true }),
  ).toBeVisible();
  await editor.fill("Revised message");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("(edited)", { exact: true })).toBeVisible();
  await expect(editor).toHaveText("");
  // A failed send (owner decision, 8 Dec 2026): the composer is free at once,
  // and the words wait on the bubble, "Not sent", until Retry sends them as
  // the SAME message (one client_ref), so nothing is lost and nothing doubles.
  failSend();
  await editor.fill("Keep me after network failure");
  await editor.press("Enter");
  await expect(editor).toHaveText("");
  await expect(editor).toBeFocused();
  await expect(page.getByRole("status").getByText("Not sent", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Keep me after network failure", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("status").getByText("Not sent", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Keep me after network failure", { exact: true }),
  ).toHaveCount(1);
  const posts = requests.filter(
    (r) => r.method === "POST" && r.path.endsWith("/messages"),
  );
  expect(posts.at(-1)?.body.client_ref).toBeTruthy();
  expect(posts.at(-1)?.body.client_ref).toBe(posts.at(-2)?.body.client_ref);
});

/**
 * THE CHAT PAGE IS A LIST AND A CONVERSATION (tenant clean-up, 17 Nov 2026).
 *
 * Two tests stood here and below: creating a quick phrase and scheduling a
 * message, then rescheduling and cancelling one. Both tools were removed from
 * the chat composer on the tenant's choice, with the info panel, the list's
 * filter pills, the appearance control and the two hint lines under the box.
 * This asserts the absence in a real browser at desktop width, which is where
 * the third pane used to be drawn and where jsdom cannot say whether it is.
 */
test("the chat page is two panes with no standing hints", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openChat(page);
  const shell = page.locator(".chat-shell");
  await expect(shell).toBeVisible();
  // Two grid columns: the list and the conversation. Three was the info panel.
  const columns = await shell.evaluate(
    (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
  );
  expect(columns).toBe(2);
  await expect(page.locator("#chat-info-panel")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Conversation menu" }),
  ).toHaveCount(0);
  // The list: search and New, and nothing between them and the rows.
  await expect(page.getByPlaceholder("Search conversations…")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New conversation" }),
  ).toBeVisible();
  for (const name of ["Unread", "In-house", "Groups"])
    await expect(
      page.getByRole("button", { name, exact: true }),
    ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /appearance/i })).toHaveCount(0);
  // Nothing printed under the composer.
  await expect(page.getByText("Enter to send")).toHaveCount(0);
  await expect(page.getByText("Drop a file here")).toHaveCount(0);
});

test("editing from a bubble preserves an existing draft, IME Enter never sends", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { requests } = await openChat(page);
  const editor = page.getByRole("textbox", {
    name: "Write a message",
    exact: true,
  });
  await editor.fill("Unsent draft to restore");
  const actions = page.getByRole("button", { name: "Message actions" }).last();
  await page.getByText("Message 34", { exact: true }).hover();
  await actions.click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(editor).toHaveText("Message 34");
  await editor.fill("Changed my mind");
  await editor.press("Escape");
  await expect(editor).toHaveText("Unsent draft to restore");
  await editor.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    isComposing: true,
  });
  await expect(editor).toHaveText("Unsent draft to restore");
  expect(
    requests.filter((r) => r.method === "POST" && r.path.endsWith("/messages")),
  ).toHaveLength(0);
});

test("file tool opens the native picker and a failed send preserves uploaded files", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { requests, failSend } = await openChat(page);
  await page.route("**/api/tenant/smartcomm/channels/group/media", (route) =>
    route.fulfill({
      json: {
        data: {
          attachment_kind: "VAULT",
          vault_id: "doc",
          filename: "instruction.txt",
          content_type: "text/plain",
          size_bytes: 12,
        },
      },
    }),
  );
  await page.getByRole("button", { name: "Add to message" }).click();
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach File", exact: true }).click();
  await (
    await picker
  ).setFiles({
    name: "instruction.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Instructions"),
  });
  await expect(
    page.getByText("instruction.txt", { exact: true }),
  ).toBeVisible();
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeEnabled();
  // The upload is done, so a failed send keeps the FILE on the failed
  // bubble, and Retry sends the same attachment as the same message.
  failSend();
  await send.click();
  await expect(page.getByRole("status").getByText("Not sent", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("status").getByText("Not sent", { exact: true })).toHaveCount(0);
  const posts = requests.filter(
    (r) => r.method === "POST" && r.path.endsWith("/messages"),
  );
  expect(posts).toHaveLength(2);
  expect(posts[0].body.attachments).toEqual(posts[1].body.attachments);
  expect(posts[0].body.attachments).toHaveLength(1);
  expect(posts[1].body.client_ref).toBe(posts[0].body.client_ref);
});
