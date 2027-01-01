/** Is a name typed one of the people who may sign (SIG-23)? See signatory-name.js. */
export function findByName<P extends { full_name: string }>(list: readonly P[], typed: string | null | undefined): P | null;
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean;
export function keyOf(name: string | null | undefined): string;
