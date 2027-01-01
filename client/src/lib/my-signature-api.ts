/**
 * My Signature (14800). Server: src/modules/vault/my_signature.
 *
 * Every write to your own marks carries a FRESH proof (`useSigningProof` with
 * `{ fresh: true }`): the 5-minute signing window is refused for them.
 */
import { tenant, uploadFile } from "@/lib/api-client";
import type { SigningProof } from "@/lib/signing-proof";

export type MarkKind = "signature" | "name-stamp";

export type Mark = {
  mark_id: string;
  kind: "SIGNATURE" | "NAME_STAMP";
  source: "DRAWN" | "UPLOADED";
  image: string;
  set_at: string;
  proof_method: "PASSKEY" | "PASSWORD" | "OTP";
};

export type HeldSeal = { entity_id: string; legal_name: string | null; image: string | null };

export type MySignature = {
  signature: Mark | null;
  name_stamp: Mark | null;
  seals: HeldSeal[];
  can_manage_seals: boolean;
};

export type ApplyOptions = {
  has_signature: boolean;
  has_name_stamp: boolean;
  seals: { entity_id: string; legal_name: string | null }[];
  defaults: { require_seal: boolean; name_stamp: boolean; company_seal: boolean };
};

export type HistoryRow = {
  signature_id: string;
  entity_ref: string;
  doc_type: string;
  document_number: string | null;
  status: string;
  signed_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
  disowned_at: string | null;
  ip: string | null;
  user_agent: string | null;
  device: string | null;
  assurance_words: string | null;
};

export type SealBoard = {
  companies: {
    entity_id: string;
    legal_name: string;
    code: string | null;
    seal: { seal_id: string; image: string | null; source: string; uploaded_at: string } | null;
    holders: { user_id: string; full_name: string }[];
  }[];
  people: { user_id: string; full_name: string }[];
};

/** The proof target for a change to your own marks: never a document. */
export const markTarget = (userId: string) => ({
  entityRef: `signature_mark:${userId}`,
  docType: "SIGNATURE_MARK",
});

export const getMySignature = () => tenant<MySignature>("/my-signature");

export const getApplyOptions = (docType: string) =>
  tenant<ApplyOptions>(`/my-signature/apply-options?doc_type=${encodeURIComponent(docType)}`);

/**
 * One page of your signing history, newest first. The server takes `limit`
 * (at most 200) and `offset` and sends no total, so a caller that wants to
 * know whether there is more asks for one row beyond its page.
 */
export const getHistory = (lang: "fr" | "en", page: { limit?: number; offset?: number } = {}) =>
  tenant<HistoryRow[]>(
    `/my-signature/history?lang=${lang}&limit=${page.limit ?? 25}&offset=${page.offset ?? 0}`,
  );

export const setMark = (
  kind: MarkKind,
  file: File,
  proof: SigningProof,
  source: "DRAWN" | "UPLOADED",
  onProgress?: (p: number) => void,
  signal?: AbortSignal,
) =>
  uploadFile<Mark>(`/tenant/my-signature/marks/${kind}`, file, {
    fields: kind === "signature" ? { proof, source } : { proof },
    onProgress,
    signal,
  });

export const removeMark = (kind: MarkKind, proof: SigningProof) =>
  tenant<{ removed: boolean }>(`/my-signature/marks/${kind}/remove`, {
    method: "POST",
    body: { proof },
  });

export const disown = (signatureId: string) =>
  tenant<{ signature_id: string }>(`/my-signature/history/${signatureId}/disown`, {
    method: "POST",
    body: {},
  });

export const getSealBoard = () => tenant<SealBoard>("/my-signature/seals");

export const setSeal = (
  entityId: string,
  file: File,
  proof: SigningProof,
  onProgress?: (p: number) => void,
  signal?: AbortSignal,
) =>
  uploadFile<unknown>(`/tenant/my-signature/seals/${entityId}`, file, {
    fields: { proof },
    onProgress,
    signal,
  });

/** What a seal will look like once saved: its background removed (SIG-01). */
export type SealPreview = { image: string; background_removed: boolean };

/**
 * The seal as it will be saved, without saving it: the server runs the same
 * background removal it runs on Save and returns the result. No proof, nothing
 * stored. Sent through the upload path like the save, so the bytes previewed
 * are the bytes that will be sent. `uploadFile` has already opened the server's
 * `{ data }`, as `tenant` does.
 */
export const previewSeal = (entityId: string, file: File, signal?: AbortSignal) =>
  uploadFile<SealPreview>(`/tenant/my-signature/seals/${entityId}/preview`, file, { signal });

/**
 * Seal rules (`signature_policy.stamp_defaults`): per document type, whether it
 * must carry the company seal and which of the two ticks start ticked. Read
 * and written through Settings (MOD-70), the permission that manages seals.
 * Moved here from the Document Signatures settings page when that page went
 * (SET-02, 10/12/2026).
 */
export type SealRule = { require_seal?: boolean; name_stamp?: boolean; company_seal?: boolean };
export type SealRules = Record<string, SealRule>;

const SEAL_RULES = "/settings/signature_policy/stamp_defaults";

export const getSealRules = async (): Promise<SealRules> => {
  const row = await tenant<{ value?: unknown } | null>(SEAL_RULES);
  const v = row && row.value;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as SealRules) : {};
};

export const setSealRules = (value: SealRules) =>
  tenant<unknown>(SEAL_RULES, { method: "PUT", body: { value } });

export const setSealHolders = (entityId: string, userIds: string[]) =>
  tenant<{ added: string[]; removed: string[] }>(`/my-signature/seals/${entityId}/holders`, {
    method: "PUT",
    body: { user_ids: userIds },
  });
