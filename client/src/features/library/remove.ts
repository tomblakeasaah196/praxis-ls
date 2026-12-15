/**
 * The words of the Library's Remove confirm (owner answers of 10/12/2026).
 *
 * Anything may be removed, legal records included, and everything goes to the
 * 30-day Trash. What the confirm must do is SAY when a document is one the law
 * asks a company to keep, so nobody removes an invoice or a payslip without
 * being told. A confirm that names a legal record is destructive-styled.
 *
 * The server decides which documents are legal records (`legal_record`, from
 * the record a file belongs to and its type); this file only words it.
 */
import { tr, tv } from "@/lib/i18n";
import type { LibraryRow } from "@/lib/document-library-api";
import { rowName } from "@/lib/document-library-api";

export type LegalRecord = NonNullable<LibraryRow["legal_record"]>;

/** Why the law asks for this document to be kept, in one plain sentence. */
export function legalSentence(kind: LegalRecord | null | undefined): string | null {
  switch (kind) {
    case "accounting":
      return tr("This is an accounting record. OHADA asks you to keep accounting records for 10 years.");
    case "payroll":
      return tr("This is a payroll record, which employment law asks you to keep.");
    case "employment":
      return tr("This is an employment record, which employment law asks you to keep.");
    case "signed":
      return tr("This document is signed and may be needed as evidence.");
    default:
      return null;
  }
}

/**
 * What else goes when a record's paper is removed: it leaves that record's
 * Documents tab, and a client's or supplier's compliance is read again. Said
 * here, before the commit, not discovered from the toast after (Library audit
 * D-04). Restore puts it back on the record.
 */
export function recordSentence(kind: LibraryRow["remove_kind"]): string | null {
  switch (kind) {
    case "client":
      return tr("It leaves the client's Documents tab too, and the client's compliance is checked again.");
    case "supplier":
      return tr("It leaves the supplier's Documents tab too, and the supplier's compliance is checked again.");
    case "entity":
      return tr("It leaves the corporate entity's Documents tab too.");
    case "employee":
      return tr("It leaves the employee's Documents tab too.");
    default:
      return null;
  }
}

export type RemoveConfirm = {
  title: string;
  /** The body, one paragraph each: what it is, why the law keeps it, what happens next. */
  paragraphs: string[];
  confirmLabel: string;
  destructive: boolean;
};

/** What the confirm reads of a row. */
export type RemovableRow = Pick<
  LibraryRow,
  "doc_id" | "name" | "original_name" | "file_name" | "category" | "legal_record" | "remove_kind"
>;

/** The confirm for removing these rows: one, or several with how many are legal records. */
export function removeConfirm(rows: RemovableRow[]): RemoveConfirm {
  const legal = rows.filter((r) => r.legal_record);
  const fromMail = rows.some((r) => r.category === "mail");
  const after = tr("Each one waits 30 days in the Trash, where it can be restored, then it is deleted for good.");
  const mailNote = fromMail ? tr("An email that carries one of these files keeps its attachment.") : null;

  if (rows.length === 1) {
    const r = rows[0];
    return {
      title: tr("Move this document to the Trash?"),
      paragraphs: [
        rowName(r, tr("Document")),
        legalSentence(r.legal_record),
        recordSentence(r.remove_kind),
        tr("It waits 30 days in the Trash, where it can be restored, then it is deleted for good."),
        fromMail ? tr("The email it came with keeps its attachment.") : null,
      ].filter((p): p is string => Boolean(p)),
      confirmLabel: tr("Remove"),
      destructive: legal.length > 0,
    };
  }

  const kinds = [...new Set(legal.map((r) => r.legal_record))];
  const legalLine =
    legal.length === 0
      ? null
      : [
          legal.length === 1
            ? tr("1 of them is a legal record.")
            : tv("{{n}} of them are legal records.", { n: legal.length }),
          ...kinds.map((k) => legalSentence(k)),
        ]
          .filter(Boolean)
          .join(" ");
  const onRecords = rows.filter((r) => recordSentence(r.remove_kind)).length;
  const recordLine =
    onRecords === 0
      ? null
      : onRecords === 1
        ? tr("1 of them belongs to a record and leaves its Documents tab too.")
        : tv("{{n}} of them belong to a record and leave its Documents tab too.", { n: onRecords });
  return {
    title: tv("Move {{n}} documents to the Trash?", { n: rows.length }),
    paragraphs: [legalLine, recordLine, after, mailNote].filter((p): p is string => Boolean(p)),
    confirmLabel: tv("Remove {{n}}", { n: rows.length }),
    destructive: legal.length > 0,
  };
}

/** What the server answered, said back in one line. */
export function removeOutcome(removed: number, refused: number): string {
  if (!refused) return removed === 1 ? tr("Moved to the Trash.") : tv("{{n}} documents moved to the Trash.", { n: removed });
  if (!removed) return refused === 1 ? tr("That document could not be removed.") : tv("None of the {{n}} documents could be removed.", { n: refused });
  return tv("{{n}} moved to the Trash. {{m}} could not be removed.", { n: removed, m: refused });
}
