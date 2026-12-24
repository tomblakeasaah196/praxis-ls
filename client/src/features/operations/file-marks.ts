/**
 * What a file's Marks & Numbers says, while the form is still open.
 *
 * The server works the same answer out, with the same rule, when the file is
 * saved (`@praxis/shared` rules/marks): the containers, or the packages where
 * there is no container. Nobody types it (OPS-02), so the screen shows what the
 * documents will print the moment the answers around it change.
 */
import { marks } from "@praxis/shared";
import type { ContainerLine } from "@/lib/operations-api";

/** Whether the file's service records containers, and those already on the file. */
export type FileEquipment = {
  enabled: boolean;
  lines?: ContainerLine[] | null;
};

export function fileMarks(
  equipment: FileEquipment | undefined,
  packages: unknown,
): string {
  const lines =
    equipment?.enabled && Array.isArray(equipment.lines) ? equipment.lines : [];
  return marks.marksForFile({
    lines,
    typesById: new Map(
      lines.map((l) => [
        l.container_type_ref_id,
        { code: l.container_type_code, extra: l.container_type_extra },
      ]),
    ),
    packages: packages as number | string | null | undefined,
  });
}
