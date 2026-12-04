/**
 * A stand-in for `src/services/ai/claude.provider` that speaks to the SAME
 * mocked HTTP layer (`axios`) as every other vendor in the chain.
 *
 * WHY. Claude has been the head of the default chat chain since 3 Dec 2026
 * (`chat-vendors.js`). The suites that pin the chain's behaviour (fallback,
 * health signals, budgets, timeouts) drive every vendor through a mocked
 * `axios.post`, and were written when the head of the chain was DeepSeek. With
 * this stand-in they keep testing exactly what they tested: the vendor at the
 * head is called first, a failure moves to the next, and each call's body and
 * outcome are visible on the mock. Claude's own request shape is pinned
 * separately, against the real adapter, in `ai-claude-provider.test.js`.
 *
 * Use it with:
 *   jest.mock("../../src/services/ai/claude.provider", () => require("../helpers/claude-as-openai"));
 */
"use strict";

const asOpenAi = (vendor) => ({ ...vendor, vendor: "anthropic-test-transport" });
const back = (out) => (out && out.provider === "anthropic-test-transport" ? { ...out, provider: "anthropic" } : out);
const llm = () => require("../../src/services/ai/llm.service");

module.exports = {
  async call(vendor, opts) {
    return back(await llm()._callVendor(asOpenAi(vendor), opts));
  },
  async *stream(vendor, opts) {
    for await (const chunk of llm()._callVendorStream(asOpenAi(vendor), opts)) yield back(chunk);
  },
  async check() {
    return { models: 1, hasModel: true };
  },
  statusOf(err) {
    if (!err) return null;
    if (err.response && typeof err.response.status === "number") return err.response.status;
    return typeof err.status === "number" ? err.status : null;
  },
  isTimeout() {
    return false;
  },
  baseUrlOf: (u) => u,
  DEFAULT_MODEL: "claude-haiku-5-5",
};
