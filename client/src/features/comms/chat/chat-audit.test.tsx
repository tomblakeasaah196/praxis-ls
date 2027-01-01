/**
 * The Chat tab audit of 09/12/2026, the smaller findings.
 *
 *   K1   a chat document downloads through CHAT, and a refusal is shown in
 *        the server's own words.
 *   K7   Forward offers every conversation, not the page: found by its name on
 *        the server, or fifty more at a time (30/12/2026).
 *   K8   a conversation's kind is a word, not a stored value.
 *   K10  a record's status is in words, through the one enum rule.
 *   K12  a time is 24-hour, whatever the workstation is set to.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "@/lib/api-client";
import type { CommAttachment, CommMessage } from "@/lib/smartcomm-api";
import { fixtures, many, registerOf } from "@/test/screen-harness";

const fx = vi.hoisted(() => ({ errors: [] as string[] }));

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: (m: string) => fx.errors.push(m), info: vi.fn() }),
}));
vi.mock("@/lib/smartcomm-api", () => ({
  downloadChatFile: vi.fn(async () => undefined),
  mediaObjectUrl: vi.fn(async () => "blob:x"),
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
  const asked: string[] = [];
  function forward(rows: Record<string, unknown>[]) {
    asked.length = 0;
    fixtures.current = { routes: { "/smartcomm/channels": registerOf(rows, asked) } };
    const onForwarded = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ForwardDialog message={message} currentChannelId="here" onClose={() => undefined} onForwarded={onForwarded} />
      </QueryClientProvider>,
    );
    return onForwarded;
  }
  const HERE = { group_id: "here", name: "Here", kind: "DEPARTMENT" };
  const OPS = { group_id: "g2", name: "Douala ops", kind: "DEPARTMENT" };
  const YARD = { group_id: "g9", name: "Kribi yard", kind: "DIRECT", partner_name: "Kribi yard" };
  const groups = many(58, (n) => ({ group_id: `g-${n}`, name: `Group ${n}`, kind: "DEPARTMENT" }));

  it("names kinds in words, and never offers the conversation it is in", async () => {
    forward([HERE, OPS, YARD]);
    expect(await screen.findByRole("button", { name: /Douala ops/ })).toHaveTextContent("Group");
    const direct = screen.getByRole("button", { name: /Kribi yard/ });
    expect(direct).toHaveTextContent("Direct");
    expect(direct).not.toHaveTextContent("direct");
    expect(screen.queryByRole("button", { name: /Here/ })).toBeNull();
  });

  it("finds a conversation past the first fifty by its name, on the server", async () => {
    forward([...groups, OPS]);
    await screen.findByRole("button", { name: /Group 050/ });
    expect(screen.queryByRole("button", { name: /Douala ops/ })).toBeNull();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search conversations" }), "douala");
    expect(await screen.findByRole("button", { name: /Douala ops/ }, { timeout: 2000 })).toBeInTheDocument();
    expect(asked.at(-1)).toBe("/smartcomm/channels?q=douala&limit=51");
  });

  it("brings the others fifty at a time, and names the one it could not forward to", async () => {
    const onForwarded = forward([...groups, OPS]);
    await userEvent.click(await screen.findByRole("button", { name: "Load More" }));
    await userEvent.click(await screen.findByRole("button", { name: /Douala ops/ }));
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
    // Chosen, then searched away: it is still one of the two.
    await userEvent.type(screen.getByRole("searchbox", { name: "Search conversations" }), "Group 003");
    await waitFor(() => expect(screen.queryByRole("button", { name: /Douala ops/ })).toBeNull(), { timeout: 2000 });
    await userEvent.click(await screen.findByRole("button", { name: /Group 003/ }));
    vi.mocked(api.postMessage).mockImplementation(async (to: string) => {
      if (to === "g2") throw new ApiError("FORBIDDEN", "You are not in it.", 403);
      return {} as never;
    });
    await userEvent.click(screen.getByRole("button", { name: "Forward to 2 conversations" }));
    await waitFor(() => expect(fx.errors).toEqual(["Couldn't forward to Douala ops."]));
    expect(vi.mocked(api.postMessage).mock.calls.map(([to]) => to)).toEqual(["g2", "g-003"]);
    expect(onForwarded).toHaveBeenCalledTimes(1);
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
