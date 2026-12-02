/**
 * Clearing a field on an EDIT form, as opposed to leaving it alone.
 *
 * Most edit forms build their body by turning a blank box into `undefined`
 * (`x.trim() || undefined`), which is right on a create (there is nothing to
 * clear) and wrong on an edit: an absent key is "leave it unchanged" to a
 * PATCH, so a deleted NIU or CNPS number came back on the next open.
 *
 *   - a listed field the operator emptied is sent as an explicit `null`;
 *   - only when the record HELD a value, so a field the caller cannot see (a
 *     column redacted for their role arrives absent) is never wiped by a save;
 *   - only the keys a form lists, so a required field, a NOT NULL column or a
 *     select with no blank option is never cleared.
 *
 * Each form keeps its own list beside it; the backend validator for that
 * update must accept `null` for every key on it.
 */

/** Whether a stored value is something a person would call "filled in". */
export const held = (v: unknown): boolean => {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim() !== "";
  if (Array.isArray(v)) return v.length > 0;
  return true;
};

/**
 * `body` with `null` for every key in `clearable` that the form left blank
 * (`undefined`, `null`, `""` or an empty list) while `before` held a value.
 * A list is cleared to `[]`, since that is what an emptied set of ticks means.
 * With no `before` (a create) the body is returned as it was.
 */
export function withClears<T extends object>(
  body: T,
  before: object | null | undefined,
  clearable: readonly string[],
): T {
  if (!before) return body;
  const was = before as Record<string, unknown>;
  const out: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  for (const k of clearable) {
    const now = out[k];
    if (held(now) || !held(was[k])) continue;
    out[k] = Array.isArray(was[k]) ? [] : null;
  }
  return out as T;
}
