/**
 * The signer's confirmation — fingerprint / face, or an emailed code — for one
 * document. Server: src/modules/vault/document_signature/signing-proof.service.
 * The UI that asks for it is `useSigningProof()` (components/signing).
 */
import { ApiError, tenant } from "@/lib/api-client";

/** What a signing route takes as `proof`. */
export type SigningProof =
  | { passkey: { assertion: Record<string, unknown>; challenge_token: string } }
  | { otp_code: string }
  // The login password (14800): ranked below the passkey and the emailed code,
  // and verified server-side. Repeated wrong passwords pause signing.
  | { password: string }
  // This session's 5-minute signing window (meeting 6, F6): one confirmation
  // covers the same person's further signatures here for 5 minutes.
  | { window: true };

export type SigningTarget = { entityRef: string; docType: string };

/** The paper a decision would sign, when the server refused it to ask who is signing (SIGNING_PROOF_REQUIRED). */
export function paperToSign(e: unknown): SigningTarget | null {
  if (!(e instanceof ApiError) || e.code !== "SIGNING_PROOF_REQUIRED") return null;
  const d = (e.details || {}) as { doc_type?: string; entity_ref?: string };
  return d.doc_type && d.entity_ref ? { docType: d.doc_type, entityRef: d.entity_ref } : null;
}

/**
 * Send a decision that may sign a paper. Only the server knows whether it does:
 * it answers with the paper, the person confirms it is them, and the decision is
 * sent again. `null`: they backed out, and nothing was decided.
 */
export async function sendSigning<T>(
  send: (proof?: SigningProof) => Promise<T>,
  confirmSign: (target: SigningTarget, opts?: { fresh?: boolean }) => Promise<SigningProof | null>,
): Promise<{ done: T; proof: SigningProof | null } | null> {
  let proof: SigningProof | null = null;
  for (;;) {
    try {
      return { done: await send(proof || undefined), proof };
    } catch (e) {
      const paper = paperToSign(e);
      // The five minutes ran out between the two: ask afresh, once.
      if (!paper || (proof && !("window" in proof))) throw e;
      proof = await confirmSign(paper, { fresh: Boolean(proof) });
      if (!proof) return null;
    }
  }
}

export const proofOptions = (t: SigningTarget) =>
  tenant<{ has_passkey: boolean; options: Record<string, unknown> | null }>(
    "/signatures/proof/options",
    {
      method: "POST",
      body: { entity_ref: t.entityRef, doc_type: t.docType },
    },
  );

export const sendSigningCode = (t: SigningTarget) =>
  tenant<{ sent_to?: string | null; expires_at?: string | null }>(
    "/signatures/proof/otp",
    {
      method: "POST",
      body: { entity_ref: t.entityRef, doc_type: t.docType },
    },
  );

/** The 5-minute signing window on THIS session (server: signing-window.service). */
export type SigningWindowState = {
  open: boolean;
  window_id: string | null;
  opened_at: string | null;
  expires_at: string | null;
  proof_method: "PASSKEY" | "OTP" | "PASSWORD" | null;
  signature_count: number;
};

export const getSigningWindow = () =>
  tenant<SigningWindowState>("/signatures/proof/window");

export const endSigningWindow = () =>
  tenant<SigningWindowState>("/signatures/proof/window/end", { method: "POST" });
