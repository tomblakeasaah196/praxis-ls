"use strict";

/**
 * Help Center audit, 09/12/2026: a change Praxis prepared vanished when its
 * author reopened the conversation, because history read the messages alone,
 * and so it could never be confirmed. The waiting changes now come back on the
 * answer that proposed them, in the shape the live answer streamed.
 */

const mockPending = jest.fn();
const mockTools = jest.fn();
jest.mock("../../src/modules/ai/assistant/assistant.repo", () => ({
  conversationBelongsToUser: async () => true,
  currentConversation: async () => "conv-1",
  listMessages: async () => [
    { ai_message_id: "q1", role: "user", content: "Raise a purchase request", created_at: "2026-12-09T08:19:00.000Z" },
    { ai_message_id: "a1", role: "assistant", content: "I have prepared it.", created_at: "2026-12-09T08:19:00.500Z" },
    { ai_message_id: "q2", role: "user", content: "Thanks", created_at: "2026-12-09T08:20:00.000Z" },
    { ai_message_id: "a2", role: "assistant", content: "You are welcome.", created_at: "2026-12-09T08:20:01.000Z" },
  ],
  listPendingActions: (...a) => mockPending(...a),
}));
jest.mock("../../src/services/ai/orchestrator.service", () => ({ loadTools: (...a) => mockTools(...a) }));

const service = require("../../src/modules/ai/assistant/assistant.service");
const user = { user_id: "u-1" };

beforeEach(() => {
  mockPending.mockReset();
  mockTools.mockReset();
  mockTools.mockResolvedValue([
    { action_key: "create_purchase_request", is_write: true, requires_confirmation: true, payload_schema: { type: "object", properties: { department: { type: "string" } }, required: [] } },
    { action_key: "list_departments", is_write: false },
  ]);
});

test("a waiting change comes back on the answer that proposed it, with its form", async () => {
  mockPending.mockResolvedValue([
    { action_run_id: "run-1", action_key: "create_purchase_request", proposed_payload: { department: "Warehouse" }, status: "AWAITING_CONFIRM", validation_error: null, batch_id: "b-1", created_at: "2026-12-09T08:19:00.400Z" },
  ]);
  const h = await service.history({}, { user, conversationId: "conv-1" });
  expect(mockPending).toHaveBeenCalledWith({}, "conv-1", "u-1");
  const a1 = h.messages.find((m) => m.ai_message_id === "a1");
  expect(a1.actions).toEqual([
    expect.objectContaining({ action_run_id: "run-1", action_key: "create_purchase_request", payload: { department: "Warehouse" }, validation_errors: [], requires_confirmation: true }),
  ]);
  expect(a1.actions[0].schema).toBeTruthy();
  expect(a1.actions[0].field_meta).toBeTruthy();
  expect(a1.batch_id).toBe("b-1");
  expect(h.messages.find((m) => m.ai_message_id === "a2").actions).toBeUndefined();
});

test("a change whose action is switched off since is not offered", async () => {
  mockPending.mockResolvedValue([
    { action_run_id: "run-2", action_key: "delete_everything", proposed_payload: {}, status: "AWAITING_CONFIRM", validation_error: null, batch_id: null, created_at: "2026-12-09T08:19:00.400Z" },
  ]);
  const h = await service.history({}, { user, conversationId: "conv-1" });
  expect(h.messages.some((m) => m.actions)).toBe(false);
});

test("nothing waiting: the catalogue is not even read", async () => {
  mockPending.mockResolvedValue([]);
  await service.history({}, { user, conversationId: "conv-1" });
  expect(mockTools).not.toHaveBeenCalled();
});
