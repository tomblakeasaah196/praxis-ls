import type { VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { employeePaperBase, type EmployeeDocument } from "@/lib/hr-api";
import { tr } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import { useCan, useCanUseModule } from "@/lib/route-access";

/**
 * How this reader opens a staff paper, or null when they cannot. Whoever may
 * accept papers reads them from the person's own record, with no right on the
 * Library; anybody else needs that right, as for every other stored file. A
 * paper that states a pay their role does not see opens for neither.
 */
export function useEmployeePaperFile(employeeId: string): (d: EmployeeDocument | null | undefined) => VaultPreviewDocument | null {
  const mayDecide = useCan("MOD-02")("edit");
  const mayLibrary = useCanUseModule("MOD-64");
  return (d) => {
    if (!d?.vault_id || d.has_file === false || d.pay_hidden || !(mayDecide || mayLibrary)) return null;
    return {
      doc_id: d.vault_id,
      title: documentTypeName(d.document_type_name) || d.title || tr("Document"),
      filename: d.original_name,
      base: mayDecide ? employeePaperBase(employeeId, d.document_id) : undefined,
    };
  };
}
