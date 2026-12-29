/**
 * A decision that may sign a paper: the server says when it does, the person
 * confirms it is them, and the decision is sent again (SIG-08).
 */
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { paperToSign, sendSigning, type SigningProof } from "./signing-proof";

const asks = () => new ApiError("SIGNING_PROOF_REQUIRED", "Confirm with your fingerprint or face to sign.", 428, { doc_type: "PURCHASE_ORDER", entity_ref: "purchase_order:o-1" });
const PAPER = { docType: "PURCHASE_ORDER", entityRef: "purchase_order:o-1" };

describe("sendSigning", () => {
  it("asks nothing when the decision signs nothing", async () => {
    const confirm = vi.fn();
    expect(await sendSigning(async () => "done", confirm)).toEqual({ done: "done", proof: null });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks who is signing, then sends the decision again with their proof", async () => {
    const proof: SigningProof = { password: "x" };
    const send = vi.fn().mockRejectedValueOnce(asks()).mockResolvedValueOnce("approved");
    const confirm = vi.fn().mockResolvedValue(proof);
    expect(await sendSigning(send, confirm)).toEqual({ done: "approved", proof });
    expect(confirm).toHaveBeenCalledWith(PAPER, { fresh: false });
    expect(send.mock.calls).toEqual([[undefined], [proof]]);
  });

  it("decides nothing when they back out", async () => {
    const send = vi.fn().mockRejectedValue(asks());
    expect(await sendSigning(send, async () => null)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks afresh when the five minutes ended in between, and only then", async () => {
    const send = vi.fn().mockRejectedValueOnce(asks()).mockRejectedValueOnce(asks()).mockResolvedValueOnce("approved");
    const confirm = vi.fn().mockResolvedValueOnce({ window: true }).mockResolvedValueOnce({ password: "x" });
    expect(await sendSigning(send, confirm)).toMatchObject({ done: "approved" });
    expect(confirm).toHaveBeenLastCalledWith(PAPER, { fresh: true });

    const refused = vi.fn().mockRejectedValue(asks());
    await expect(sendSigning(refused, async () => ({ password: "x" }))).rejects.toMatchObject({ code: "SIGNING_PROOF_REQUIRED" });
    expect(refused).toHaveBeenCalledTimes(2);
  });

  it("lets any other refusal through", async () => {
    await expect(sendSigning(async () => { throw new ApiError("BAD_STATE", "No.", 422); }, vi.fn())).rejects.toMatchObject({ code: "BAD_STATE" });
    expect(paperToSign(new Error("no"))).toBeNull();
  });
});
