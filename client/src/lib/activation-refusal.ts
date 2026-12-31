/** Reading an Activate refusal (D16): drawn by features/masterdata/activation-refusal.tsx. */
import { ApiError } from "@/lib/api-client";

export type ToPutRight = { message: string; paper: boolean };

/** What an Activate refusal lists, or null when it was refused for another reason. */
export function activationRefusal(e: unknown): ToPutRight[] | null {
  if (!(e instanceof ApiError) || e.code !== "ACTIVATION_REQUIREMENTS_MISSING") return null;
  const said = (e.fields ?? {}) as { registration_status?: unknown; papers?: unknown };
  const papers = new Set((Array.isArray(said.papers) ? said.papers : []).map((p: { message?: string }) => p?.message));
  const items = (Array.isArray(said.registration_status) ? said.registration_status : [])
    .filter((m): m is string => typeof m === "string" && !!m)
    .map((message) => ({ message, paper: papers.has(message) }));
  return items.length ? items : null;
}
