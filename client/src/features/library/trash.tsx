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
import { useRegister } from "@/lib/use-register";
import { errMsg, useResource } from "@/lib/use-resource";
import { useListFilters } from "@/lib/use-list-filters";
import { useCan } from "@/lib/route-access";
import {
  deleteDocumentForGood,
  restoreDocument,
  rowName,
  type LibraryRow,
} from "@/lib/document-library-api";
import { nameOf, referenceApi, topicName, type RemovedReference } from "@/lib/reference-api";
import { DataList, PageHeader, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { SearchField } from "@/components/ui/search-field";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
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

/** Restore on the row; the one that cannot be undone is behind the dots. */
function TrashAction({ name, busy, blocked, onRestore, onPurge }: { name: string; busy: boolean; blocked: boolean; onRestore?: () => void; onPurge?: () => void }) {
  return (
    <>
      {onRestore && (
        <Button size="sm" variant="outline" loading={busy} disabled={blocked} onClick={onRestore}>
          {tr("Restore")}
        </Button>
      )}
      {onPurge && (
        <MoreMenu label={tv("Actions for {{name}}", { name })} disabled={blocked}>
          <DropdownItem destructive onSelect={onPurge}>
            {tr("Delete for Good")}
          </DropdownItem>
        </MoreMenu>
      )}
    </>
  );
}

const DaysLeft = ({ left }: { left: number }) => (
  <Pill tone={left <= 3 ? "bad" : left <= 7 ? "warn" : "mute"}>{left === 0 ? tr("Today") : tn(left, "{{n}} day", "{{n}} days")}</Pill>
);

/** Asked only by whoever may add one: the route is theirs. */
const useRemoved = (canAdd: boolean) => useResource(() => (canAdd ? referenceApi.removed() : Promise.resolve([])), [canAdd]);

/**
 * The company's own reference documents that were removed (doc §12). A list of
 * their own: they are not on the Library's documents table, they are a handful,
 * and whoever may change one may put it back. Nothing to show, nothing drawn.
 */
function RemovedReferences({ list, canPurge }: { list: ReturnType<typeof useRemoved>; canPurge: boolean }) {
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState<string | null>(null);
  const toast = useToast();
  if (list.error) return <ErrorState message={list.error} />;
  if (!list.data?.length) return null;

  const act = async (d: RemovedReference, work: () => Promise<unknown>, said: string) => {
    setBusy(d.document_id);
    try {
      await work();
      toast.success(said);
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const deleteForGood = async (d: RemovedReference) => {
    const agreed = await confirm({
      title: tr("Delete this document for good?"),
      body: (
        <div className="space-y-2">
          <p>{nameOf(d)}</p>
          <p>{tr("All its editions and files are deleted now. It cannot be restored afterwards.")}</p>
        </div>
      ),
      confirmLabel: tr("Delete for Good"),
      destructive: true,
    });
    if (agreed) await act(d, () => referenceApi.deleteForGood(d.document_id), tv("{{name}} is deleted for good.", { name: nameOf(d) }));
  };

  const columns: Column<RemovedReference>[] = [
    { key: "name", label: tr("Document"), render: (d) => <span className="font-medium text-foreground">{nameOf(d)}</span> },
    { key: "topic", label: tr("Topic"), render: (d) => topicName(d.topic) },
    { key: "removed_by_name", label: tr("Removed By"), render: (d) => d.removed_by_name || tr("Someone") },
    { key: "removed_at", label: tr("Removed"), render: (d) => <span className="num">{dateFmt(d.removed_at)}</span> },
    { key: "days", label: tr("Days Left"), render: (d) => <DaysLeft left={daysLeft({ trashed_at: d.removed_at, trash_days_left: d.days_left })} /> },
  ];
  const rowAction = (d: RemovedReference) =>
    (d.can_change || canPurge) && (
      <TrashAction
        name={nameOf(d)}
        busy={busy === d.document_id}
        blocked={!!busy}
        onRestore={d.can_change ? () => void act(d, () => referenceApi.restore(d.document_id), tv("{{name}} is back in Learning.", { name: nameOf(d) })) : undefined}
        onPurge={canPurge ? () => void deleteForGood(d) : undefined}
      />
    );
  return (
    <section className="mb-6 space-y-2">
      <h2 className="text-sm font-semibold">{tr("Learning")}</h2>
      <DataList columns={columns} rows={list.data} error={null} loading={false} rowKey={(d) => d.document_id} rowAction={rowAction} />
      {confirmDialog}
    </section>
  );
}

export function TrashPage() {
  const find = useListFilters();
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
  const canAdd = useCan("MOD-64")("create");
  const removed = useRemoved(canAdd);
  const besideOthers = Boolean(removed.data?.length);

  const list = useRegister<LibraryRow>(
    "/documents",
    { tab: "documents", trash: "1", q: find.asked.q },
    { opensBy: "-trashed_at", pageSize: PAGE_SIZE, bringForward: false, pageInAddress: true, keptAs: "/documents (Trash)" },
  );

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
    { key: "trashed_at", label: tr("Removed"), sort: "trashed_at", render: (r) => <span className="num">{dateFmt(r.trashed_at)}</span> },
    {
      key: "days",
      label: tr("Days Left"),
      render: (r) => <DaysLeft left={daysLeft(r)} />,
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
      <RemovedReferences list={removed} canPurge={canPurge} />

      <SearchField {...find.search} label={tr("Search the Trash")} placeholder={tr("Search name, number or party")} className="mb-3 sm:max-w-sm" />

      <DataList
        {...list.table}
        columns={columns}
        rowKey={(r) => r.doc_id}
        rowAction={(r) =>
          (mayRestore(r) || canPurge) && (
            <TrashAction
              name={rowName(r, tr("Document"))}
              busy={busy === r.doc_id}
              blocked={!!busy}
              onRestore={mayRestore(r) ? () => void restore(r) : undefined}
              onPurge={canPurge ? () => void deleteForGood(r) : undefined}
            />
          )
        }
        empty={{ title: find.narrowed ? tr("Nothing in the Trash matches") : besideOthers ? tr("No other document in the Trash") : tr("The Trash is empty") }}
      />
    </section>
  );
}

export default TrashPage;
