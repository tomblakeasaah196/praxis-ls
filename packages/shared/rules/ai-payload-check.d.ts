/** One check of an AI action card's payload, shared by the server and the card. See ai-payload-check.js. */
export interface PayloadSchemaProp {
  type?: string;
  enum?: unknown[];
  format?: string;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minItems?: number;
  maxItems?: number;
  [k: string]: unknown;
}
export interface PayloadSchema {
  properties?: Record<string, PayloadSchemaProp>;
  required?: string[];
  [k: string]: unknown;
}
/** `message` names the key (stored, read by the model); `note` is printed under the field. */
export interface PayloadProblem {
  field: string;
  message: string;
  note: string;
}
export const FORMAT_RE: Record<string, RegExp>;
export function fieldProblem(key: string, prop: PayloadSchemaProp | undefined, value: unknown, required: boolean): PayloadProblem | null;
export function payloadProblems(schema: PayloadSchema | null | undefined, payload: unknown): PayloadProblem[];
export function validatePayload(schema: PayloadSchema | null | undefined, payload: unknown): string[];
/** Stored sentences back to `{ field: note }`, for a card restored from history. */
export function notesFromMessages(messages: string[] | null | undefined): Record<string, string>;
