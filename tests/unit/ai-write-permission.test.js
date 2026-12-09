/**
 * Praxis AI prepares only a change the person's role may make (audit A28).
 *
 * The chapter promises "Praxis prepares only a change your role may make. When it may not,
 * it says so." Until 09/12/2026 a write was turned into a card whatever the role held, and
 * the refusal came only after the person had checked every field and pressed Confirm, worded
 * as `You do not have permission to run "create_purchase_request" (requires MOD-62 create).`
 */
const mockGrants = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: (...a) => mockGrants(...a),
}));

const orchestrator = require("../../src/services/ai/orchestrator.service");
const authz = require("../../src/services/ai/action-authz");

const def = { action_key: "create_purchase_request", is_write: true, required_permission: "MOD-62:create" };
const ctxFor = (user) => ({
  client: {},
  user,
  registry: {},
  data: {},
  seenReads: new Map(),
  readTrace: [],
  writeCalls: [],
  maskedKeys: [],
  analysed: 0,
  duplicates: 0,
  visuals: { run: jest.fn() },
  canOpen: async () => true,
  defFor: () => def,
});
const round = { toolCalls: [{ id: "c1", type: "function", function: { name: "create_purchase_request", arguments: "{}" } }] };

describe("a change is prepared only for a role that may make it", () => {
  beforeEach(() => mockGrants.mockReset());

  it("is not turned into a card when the role lacks the grant, and the model is told to say so", async () => {
    mockGrants.mockResolvedValue([{ can_read: true, can_create: false }]);
    const ctx = ctxFor({ user_id: "u1", role_ids: ["r1"] });
    const done = await orchestrator.executeRound(ctx, round);
    expect(ctx.writeCalls).toHaveLength(0);
    expect(done.toolMsgs[0].content).toMatch(/Not prepared: this person's role does not allow this change/);
  });

  it("is prepared when the role holds it", async () => {
    mockGrants.mockResolvedValue([{ can_read: true, can_create: true }]);
    const ctx = ctxFor({ user_id: "u1", role_ids: ["r1"] });
    await orchestrator.executeRound(ctx, round);
    expect(ctx.writeCalls).toHaveLength(1);
  });

  it("asks quietly, and refuses at Confirm in the person's words, not with a key or a module code", async () => {
    mockGrants.mockResolvedValue([]);
    await expect(authz.allows({}, { user_id: "u1", role_ids: [] }, def)).resolves.toBe(false);
    const err = await authz.assertAllowed({}, { user_id: "u1", role_ids: [] }, def).catch((e) => e);
    expect(err.code).toBe("AI_ACTION_FORBIDDEN");
    expect(err.message).toBe("Your role does not allow this. Ask your administrator if you need it.");
    expect(err.message).not.toMatch(/create_purchase_request|MOD-62/);
  });
});
