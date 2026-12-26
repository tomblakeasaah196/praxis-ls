/**
 * An email with nothing in it says "No text" (MLB-08). It was drawn as a blank
 * box, and a reader took the conversation for one that had not loaded.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderScreen } from "@/test/screen-harness";
import type { ThreadDetail } from "@/lib/mail-api";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/lib/route-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/route-access")>()),
  useCan: () => () => false,
  useCanOpenRoute: () => () => false,
}));

import { ThreadView } from "./thread-view";

const open = (body: { body_html?: string; body_text?: string; body_preview?: string }) => {
  const at = new Date("2026-12-01").toISOString();
  const detail = {
    email_thread_id: "t1", email_connection_id: "c1", subject: "Order", participants: ["a@acme.test"], message_count: 1,
    has_attachment: false, stream: "HUMAN", last_message_at: at, unread_count: 0, is_starred: false,
    messages: [{
      email_message_id: "m1", email_thread_id: "t1", email_connection_id: "c1", direction: "OUT", folder: "SENT",
      from_address: "a@acme.test", to_address: ["b@acme.test"], cc_address: [], subject: "Order", has_attachment: false,
      received_at: at, is_read: true, is_starred: false, body_policy: "current", ...body,
    }],
  } as unknown as ThreadDetail;
  return renderScreen(
    <ThreadView thread={detail} loading={false} busy={false} onMove={vi.fn()} onStream={vi.fn()} onToggleRead={vi.fn()} />,
  );
};

describe("an email with nothing in it", () => {
  it("says so when only an empty HTML shell arrived", () => {
    const { container } = open({ body_html: "<html><body><p></p><p>&nbsp;</p></body></html>", body_text: "", body_preview: "" });
    expect(screen.getByText("No text")).toBeInTheDocument();
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("says so when no part arrived at all, or only spaces", () => {
    open({ body_text: " \n ", body_preview: "" });
    expect(screen.getByText("No text")).toBeInTheDocument();
  });

  it("never says it over an email that has words", () => {
    const { container } = open({ body_html: "<p>Please confirm.</p>", body_text: "Please confirm." });
    expect(screen.queryByText("No text")).toBeNull();
    expect(container.querySelector("iframe")).not.toBeNull();
  });
});
