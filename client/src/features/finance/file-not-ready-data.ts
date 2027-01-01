/** Why a file cannot be invoiced yet, asked before the invoice or read from its refusal (INV-52). */
import { ApiError } from "@/lib/api-client";
import { fileReadyToInvoice, type FileReady } from "@/lib/finance-api";
import { useResource } from "@/lib/use-resource";

export type FileHeldUp = Pick<FileReady, "cause" | "costing_id"> & { dossier_id: string; why_not: string };

/** Asked as soon as the file is chosen, before anybody types a line. Null while nothing stands in the way. */
export function useFileNotReady(dossierId: string): FileHeldUp | null {
  const { data } = useResource(() => (dossierId ? fileReadyToInvoice(dossierId) : Promise.resolve(null)), [dossierId], { fresh: true });
  return dossierId && data?.why_not ? { ...data, dossier_id: dossierId, why_not: data.why_not } : null;
}

/** The same, from the refusal of a window that could not ask first. */
export function fileRefused(e: unknown): FileHeldUp | null {
  if (!(e instanceof ApiError) || e.code !== "RECONCILIATION_UNSETTLED") return null;
  const at = (e.fields || {}) as unknown as Partial<FileHeldUp>;
  return at.dossier_id ? { cause: at.cause ?? "RECONCILIATION", costing_id: at.costing_id ?? null, dossier_id: at.dossier_id, why_not: e.message } : null;
}
