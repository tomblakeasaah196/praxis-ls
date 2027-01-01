import { serverWords } from "./server-words";

/** What a form shows beside each field: the first message per field of a Zod error, under the field's top-level name. */
export type FieldErrors = Record<string, string>;

export function fieldErrors({ issues }: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }): FieldErrors {
  const out: FieldErrors = {};
  for (const i of issues) out[String(i.path[0] ?? "")] ||= serverWords(i.message);
  return out;
}
