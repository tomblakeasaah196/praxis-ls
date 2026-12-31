/**
 * What a form holds for a record it points to: the id it saves, and the name its
 * field says before anything is read (`components/record-select.tsx`).
 */
export type Picked = { id: string; name: string } | null;

/** The one a record already points to, or null. Without its name, the start of its id stands in. */
export const pickedOf = (id?: string | null, name?: string | null): Picked =>
  id ? { id: String(id), name: name || String(id).slice(0, 8) } : null;
