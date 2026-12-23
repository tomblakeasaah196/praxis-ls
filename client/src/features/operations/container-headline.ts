/**
 * The one-line count of a file's containers, by size (live QA 08/12/2026,
 * OUT-5). Its own module so the component file exports components only.
 */
import { localName, tv } from "@/lib/i18n";
import type * as api from "@/lib/operations-api";

const typeLabel = (l: api.ContainerLine) =>
  localName(l.container_type_en, l.container_type_fr) || l.container_type_code || "";

/** "3 containers: 2 × 40' High Cube, 1 × 20' Dry". Lines of the same size are
 *  added up; sizes keep the order they were entered in. Empty when none. */
export function containerHeadline(block: api.ContainerBlock): string {
  const bySize = new Map<string, number>();
  for (const l of Array.isArray(block?.lines) ? block.lines : []) {
    const label = typeLabel(l);
    bySize.set(label, (bySize.get(label) ?? 0) + (Number(l.qty) || 0));
  }
  const total = [...bySize.values()].reduce((a, b) => a + b, 0);
  if (!total) return "";
  const sizes = [...bySize].map(([label, n]) => `${n} × ${label}`).join(", ");
  return total === 1 ? tv("1 container: {{size}}", { size: sizes }) : tv("{{n}} containers: {{sizes}}", { n: total, sizes });
}
