/**
 * The Library Trash (Configure review 09/12/2026, tracker row DOC-15).
 *
 * A client's or a supplier's document that was removed stays here for 30 days
 * with its file. Restore puts it back on its record; Delete for Good removes
 * the file now; the daily purge does that to everything 30 days old.
 *
 * Who sees what (owner answers 5 and 6, 10/12/2026): the tab is offered to
 * whoever may remove a document (areas.ts SECTION_NEEDS), and the server lists
 * only what that person could open and may remove. Restore is for whoever may
 * remove that kind of document; Delete for Good is Full on the vault.
 */
import * as React from "react";
import { pageShell } from "@/lib/layout";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { dateFmt } from "@/lib/format";
import { errMsg, useListPaged } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { useCan } from "@/lib/route-access";
import {
  deleteDocumentForGood,
  restoreDocument,
  rowName,
  type LibraryRow,
} from "@/lib/document-library-api";
import { DataList, PageHeader, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Pagination } from "@/components/ui/pagination";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";

const PAGE_SIZE = 25;

/** How long a file stays in the Trash (document_vault.trash.js TRASH_DAYS). */
const TRASH_DAYS = 30;

/**
 * Whole days before the nightly purge, counted from the Removed date beside it
 * on the reader's own clock, so the two columns cannot disagree; the server's
 * count is the fallback for a row with no date.
 */
export function daysLeft(r: Pick<LibraryRow, "trashed_at" | "trash_days_left">, now = Date.now()): number {
  if (!r.trashed_at) return r.trash_days_left ?? 0;
  return Math.max(0, TRASH_DAYS - Math.floor((now - new Date(r.trashed_at).getTime()) / 86400000));
}

export function TrashPage() {
  const [q, setQ] = React.useState("");
  const search = useDebounced(q, 300);
  const [page, setPage] = React.useState(0);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const canClient = useCan("MOD-03")("delete");
  const canSupplier = useCan("MOD-04")("delete");
  // A corporate entity's documents come here too (audit E-01).
  const canEntity = useCan("MOD-01")("delete");
  // A staff paper comes here too, removed on its employee or in the Library (audit D6).
  const canStaff = useCan("MOD-12")("delete");
  const canPurge = useCan("MOD-64")("delete");

  React.useEffect(() => setPage(0), [search]);

  const list = useListPaged<LibraryRow>("/documents", {
    page,
    pageSize: PAGE_SIZE,
    tab: "documents",
    trash: "1",
    q: search,
  });

  const mayRestore = (row: LibraryRow) =>
    row.trash_kind === "client"
      ? canClient || canPurge
      : row.trash_kind === "supplier"
        ? canSupplier || canPurge
        : row.trash_kind === "entity"
          ? canEntity || canPurge
          : row.trash_kind === "employee"
          ? canStaff || canPurge
          : row.trash_kind === "library"
          ? canPurge
          : false;

  async function restore(row: LibraryRow) {
    setBusy(row.doc_id);
    try {
      await restoreDocument(row.doc_id);
      toast.success(
        row.trash_kind === "library"
          ? tv("{{name}} is back in the Library.", { name: rowName(row, tr("Document")) })
          : tv("{{name}} is back on its record.", { name: rowName(row, tr("Document")) }),
      );
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function deleteForGood(row: LibraryRow) {
    const agreed = await confirm({
      // A short question, and the document named in the body as Remove names it: a long name in the title
      // was cut to "Delete Business Licence / RCCM PA..." and lost both the document and "for good"
      // (found filming the Library video, 15/12/2026).
      title: tr("Delete this document for good?"),
      body: (
        <div className="space-y-2">
          <p>{rowName(row, tr("Document"))}</p>
          <p>{tr("The file and its record in the Library are deleted now. It cannot be restored afterwards.")}</p>
        </div>
      ),
      confirmLabel: tr("Delete for Good"),
      destructive: true,
    });
    if (!agreed) return;
    setBusy(row.doc_id);
    try {
      await deleteDocumentForGood(row.doc_id);
      toast.success(tv("{{name}} is deleted for good.", { name: rowName(row, tr("Document")) }));
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const columns: Column<LibraryRow>[] = [
    { key: "name", label: tr("Document"), render: (r) => <span className="font-medium text-foreground">{rowName(r, tr("Document"))}</span> },
    { key: "belongs_to", label: trc("From", "record"), render: (r) => r.belongs_to || "-" },
    { key: "trashed_by_name", label: tr("Removed By"), render: (r) => r.trashed_by_name || tr("Someone") },
    { key: "trashed_at", label: tr("Removed"), render: (r) => <span className="num">{dateFmt(r.trashed_at)}</span> },
    {
      key: "days",
      label: tr("Days Left"),
      render: (r) => {
        const left = daysLeft(r);
        return (
          <Pill tone={left <= 3 ? "bad" : left <= 7 ? "warn" : "mute"}>
            {left === 0 ? tr("Today") : tn(left, "{{n}} day", "{{n}} days")}
          </Pill>
        );
      },
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end gap-2 whitespace-nowrap">
          {mayRestore(r) && (
            <Button size="sm" variant="outline" loading={busy === r.doc_id} disabled={!!busy} onClick={() => void restore(r)}>
              {tr("Restore")}
            </Button>
          )}
          {canPurge && (
            <Button size="sm" variant="ghost" className="shrink-0" disabled={!!busy} onClick={() => void deleteForGood(r)}>
              {tr("Delete for Good")}
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Library" to="/library" />}
        title={tr("Trash")}
        description={tr(
          "A removed document stays here for 30 days. Restore puts it back where it was; after 30 days it is deleted for good.",
        )}
      />
      <HubTabs />
      {confirmDialog}

      <div className="mb-3 flex justify-end">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr("Search name, number or party")}
          aria-label={tr("Search the Trash")}
          className="lg:w-80"
        />
      </div>

      <DataList
        columns={columns}
        rows={list.rows}
        error={list.error}
        loading={list.loading}
        rowKey={(r) => r.doc_id}
        empty={{ title: search.trim() ? tr("Nothing in the Trash matches") : tr("The Trash is empty") }}
      />
      {list.total > PAGE_SIZE && (
        <div className="mt-3">
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.total} onPageChange={setPage} />
        </div>
      )}
    </section>
  );
}

export default TrashPage;
