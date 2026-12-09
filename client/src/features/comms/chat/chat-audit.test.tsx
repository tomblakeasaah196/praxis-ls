/**
 * The Chat tab audit of 09/12/2026, the smaller findings.
 *
 *   K1   a chat document downloads through CHAT, and a refusal is shown in
 *        the server's own words.
 *   K7   Forward searches every conversation on the server, not the page.
 *   K8   a conversation's kind is a word, not a stored value.
 *   K10  a record's status is in words, through the one enum rule.
 *   K12  a time is 24-hour, whatever the workstation is set to.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ApiError } from "@/lib/api-client";
import type { Channel, CommAttachment, CommMessage } from "@/lib/smartcomm-api";

const fx = vi.hoisted(() => ({ errors: [] as string[] }));

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: (m: string) => fx.errors.push(m), info: vi.fn() }),
}));
vi.mock("@/lib/smartcomm-api", () => ({
  downloadChatFile: vi.fn(async () => undefined),
  mediaObjectUrl: vi.fn(async () => "blob:x"),
  listChannels: vi.fn(async () => []),
  postMessage: vi.fn(async () => ({})),
}));

import * as api from "@/lib/smartcomm-api";
import { Attachments } from "./attachments";
import { ForwardDialog } from "./forward-dialog";
import { ErpCardView } from "./erp-card";
import { timeShort } from "./timeline";

beforeEach(() => {
  fx.errors = [];
  vi.clearAllMocks();
});

const doc = { attachment_id: "a1", attachment_kind: "VAULT", vault_id: "v1", original_name: "BL 114.pdf" } as unknown as CommAttachment;

describe("K1: a chat document downloads through chat", () => {
  it("asks the chat route, not the Vault's", async () => {
    render(<Attachments attachments={[doc]} />);
    await userEvent.click(screen.getByRole("button", { name: /BL 114\.pdf/ }));
    await waitFor(() => expect(api.downloadChatFile).toHaveBeenCalledWith("v1", "BL 114.pdf"));
  });

  it("says what the server said when it refuses", async () => {
    vi.mocked(api.downloadChatFile).mockRejectedValueOnce(
      new ApiError("NOT_FOUND", "That file is not in a conversation you are in.", 404),
    );
    render(<Attachments attachments={[doc]} />);
    await userEvent.click(screen.getByRole("button", { name: /BL 114\.pdf/ }));
    await waitFor(() => expect(fx.errors).toEqual(["That file is not in a conversation you are in."]));
  });
});

describe("K7/K8: forwarding", () => {
  const message = { message_id: "m1", body: "Ship it", attachments: [] } as unknown as CommMessage;
  const here = { group_id: "here", name: "Here", kind: "DEPARTMENT" } as Channel;
  const loaded = { group_id: "g2", name: "Douala ops", kind: "DEPARTMENT" } as Channel;

  it("finds a conversation the list has not loaded, and names kinds in words", async () => {
    const far = { group_id: "g9", name: "Kribi yard", kind: "DIRECT" } as Channel;
    vi.mocked(api.listChannels).mockResolvedValue([far] as never);
    render(
      <ForwardDialog message={message} channels={[here, loaded]} currentChannelId="here" onClose={() => undefined} onForwarded={() => undefined} />,
    );
    expect(screen.getByRole("button", { name: /Douala ops/ })).toHaveTextContent("Group");
    await userEvent.type(screen.getByRole("textbox", { name: "Search conversations" }), "kribi");
    const found = await screen.findByRole("button", { name: /Kribi yard/ }, { timeout: 2000 });
    expect(api.listChannels).toHaveBeenCalledWith({ q: "kribi" });
    expect(found).toHaveTextContent("Direct");
    expect(found).not.toHaveTextContent("direct");
  });
});

describe("K10: a record's status is in words", () => {
  it("reads Partially paid, through the one enum rule", () => {
    render(
      <MemoryRouter>
        <ErpCardView card={{ kind: "INVOICE", id: "i1", ref: "INV-1", title: "INV-1", status: "PARTIALLY_PAID", amount: null, date: null, url: null, redacted: false } as never} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Partially paid")).toBeInTheDocument();
  });
});

describe("K12: times are 24-hour", () => {
  it("reads 15:05, never 3:05 PM", () => {
    const iso = new Date(2026, 11, 9, 15, 5).toISOString();
    expect(timeShort(iso)).toBe("15:05");
  });
  it("says nothing for a missing or broken time", () => {
    expect(timeShort(null)).toBe("");
    expect(timeShort("not a date")).toBe("");
  });
});
