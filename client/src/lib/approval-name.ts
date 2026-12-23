/**
 * What a record waiting for a decision is called, in the reader's language: its
 * own number, or whose draft it is while it has none, never a piece of its id
 * (E2E-24). Said the same way on Approvals and in My Workspace.
 */
import { humanizeRef } from "./format";
import { tr, trc, tv } from "./i18n";

export type NamedRecord = {
  entity_ref?: string | null;
  /** The record's number, when the server read one ("SLAS-CST-2026-0004"). */
  entity_label?: string | null;
  /** Whose draft it is, while a quotation or a costing has no number yet. */
  entity_draft_for?: string | null;
};

/** The kind of record alone: "Costing", "Purchase request". */
export function recordKind(ref?: string | null): string {
  const type = String(ref || "").split(":")[0].replace(/[._]+/g, " ").trim();
  return type ? trc(type.charAt(0).toUpperCase() + type.slice(1), "sheet") : "";
}

/** The record's own number or draft; null when the server named neither. */
export function recordName(r: NamedRecord): string | null {
  if (r.entity_draft_for) {
    const costing = String(r.entity_ref || "").startsWith("costing:");
    return tv(costing ? "Draft costing for {{name}}" : "Draft quotation for {{name}}", { name: r.entity_draft_for });
  }
  return r.entity_label ? tr(r.entity_label) : null;
}

/**
 * The last resort, a kind with the reference it carries. A number or code
 * ("dossier:SLAS-OPS-2026-0001") is kept; an id is not, and the row's link
 * opens the record itself.
 */
export function refTitle(ref?: string | null): string {
  const id = String(ref || "").split(":").slice(1).join(":");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id) ? recordKind(ref) : humanizeRef(ref);
}
