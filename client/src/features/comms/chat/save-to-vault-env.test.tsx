/**
 * "Save to vault" from a chat says WHICH vault when you are in TEST.
 *
 * Chat is real in both modes (owner decision, 08/12/2026), so a chat file is
 * saved to the LIVE document vault even when the person is in TEST. Without
 * saying so, they would open the TEST vault, not find it, and save it again.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { MessageBubble } from "./message-bubble";
import { tokenStore } from "@/lib/token-store";
import type { CommMessage } from "@/lib/smartcomm-api";

const fixture = vi.hoisted(() => ({ toasts: [] as string[], already: false }));

vi.mock("@/lib/smartcomm-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/smartcomm-api")>()),
  mediaObjectUrl: vi.fn().mockResolvedValue("blob:image"),
  promoteMedia: vi.fn(async () => ({ already: fixture.already })),
}));
vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: (m: string) => fixture.toasts.push(m), error: vi.fn(), info: vi.fn() }),
}));

const message = {
  message_id: "m1",
  body: null,
  sender_type: "USER",
  sender_id: "u1",
  sender_name: "Aminata",
  created_at: "2026-12-08T08:00:00.000Z",
  edited_at: null,
  deleted_at: null,
  delivery_id: null,
  delivery_state: null,
  delivery_error: null,
  erp_card: null,
  source: "COMPOSED",
  link_urls: [],
  reactions: [],
  attachments: [{ attachment_id: "a1", attachment_kind: "MEDIA", media_id: "md1", media_kind: "IMAGE", promoted_vault_id: null }],
  reply_to: null,
  me: { read_at: null, starred: false, pinned: false, reaction: null, self: false },
} as unknown as CommMessage;

async function save() {
  render(
    <MemoryRouter>
      <MessageBubble message={message} mine={false} meId="u2" onReply={() => undefined} onForward={() => undefined} onChanged={() => undefined} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save to Vault" }));
  await waitFor(() => expect(fixture.toasts).toHaveLength(1));
  return fixture.toasts[0];
}

afterEach(() => {
  fixture.toasts = [];
  fixture.already = false;
  tokenStore.setEnv("live");
});

describe("saving a chat file to the vault", () => {
  it("in TEST says it went to the LIVE Vault", async () => {
    tokenStore.setEnv("sandbox");
    expect(await save()).toBe("Saved to the LIVE Vault.");
  });

  it("in TEST, a file already there is already in the LIVE Vault", async () => {
    tokenStore.setEnv("sandbox");
    fixture.already = true;
    expect(await save()).toBe("Already in the LIVE Vault.");
  });

  it("in LIVE says the Vault, one name for it (K19)", async () => {
    tokenStore.setEnv("live");
    expect(await save()).toBe("Saved to the Vault.");
  });
});
