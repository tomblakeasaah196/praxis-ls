/**
 * Help Center audit, 09/12/2026: a change Praxis prepared vanished when its
 * author reopened the conversation, so it could never be confirmed. History now
 * carries the waiting changes, and the reopened answer shows its card again.
 */
import { renderHook, waitFor, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { fetchAiHistory } = vi.hoisted(() => ({ fetchAiHistory: vi.fn() }));
vi.mock("@/lib/ai-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai-api")>()),
  fetchAiHistory,
}));

import { useAiThread } from "./thread";

describe("reopening a conversation", () => {
  it("brings back the change still waiting to be confirmed, on the answer that proposed it", async () => {
    const run = { action_run_id: "run-1", action_key: "create_purchase_request", payload: { department: "Warehouse" } };
    fetchAiHistory.mockResolvedValue({
      conversation_id: "conv-1",
      messages: [
        { ai_message_id: "q1", role: "user", content: "Raise a purchase request", created_at: "2026-12-09T08:19:00Z" },
        { ai_message_id: "a1", role: "assistant", content: "I have prepared it.", actions: [run], batch_id: "b-1", created_at: "2026-12-09T08:19:01Z" },
      ],
    });
    const { result } = renderHook(() => useAiThread("fresh"));
    act(() => result.current.openConversation("conv-1"));
    await waitFor(() => expect(result.current.turns).toHaveLength(2));
    const answer = result.current.turns[1];
    expect(answer.actions).toEqual([run]);
    expect(answer.batchId).toBe("b-1");
    expect(result.current.turns[0].actions).toBeUndefined();
  });
});
