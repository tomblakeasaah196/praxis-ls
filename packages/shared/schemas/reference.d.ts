/** What is sent to the Reference library, with its rules (rules/reference.js) handed on. See reference.js. */
import type { z } from "zod";
import type { ReferenceLanguage, ReferenceRight } from "../rules/reference";

export * from "../rules/reference";

export type ReferenceDetails = { title_en?: string | null; title_fr?: string | null; topic: string; region: string };
export type ReferenceEditionInput = { label?: string | null; text_date?: string | null };
export type ReferenceFileInput = {
  language?: ReferenceLanguage;
  source_name?: string | null;
  source_url?: string | null;
  right_to_share?: ReferenceRight | null;
  permission_note?: string | null;
};
export const create: z.ZodType<ReferenceDetails, ReferenceDetails>;
export const change: z.ZodType<Partial<ReferenceDetails>, Partial<ReferenceDetails>>;
export const edition: z.ZodType<ReferenceEditionInput, ReferenceEditionInput>;
export const startUpload: z.ZodType<{ name: string; bytes: number }, { name: string; bytes: number }>;
export const file: z.ZodType<ReferenceFileInput, ReferenceFileInput>;
export const fromDocument: z.ZodType<{ doc_id: string }, { doc_id: string }>;
