/**
 * Credit notes: what is taken back of posted invoices. The LIST (APP-51).
 *
 * A row opens the note on its own page (`credit-note-360.tsx`), where everything
 * that can be done to it is done; one just begun opens there too. The tiles say
 * how many stand at each stage, and press to show only those.
 */
import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import type { CreditNote } from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { CreditNote360Modal } from "./credit-note-360";
import { CreditNoteCreateForm } from "./credit-note-forms";
import { CREDIT_NOTES_PATH, creditNoteTitle, paperPill } from "./invoice-words";

const PAGE_SIZE = 25;

const COLUMNS = (): Column<CreditNote>[] => [
  { key: "ref", label: tr("Number"), render: (r) => <span className="num font-medium text-foreground">{r.doc_number || tr("Draft")}</span> },
  {
    key: "client",
    label: tr("Client"),
    render: (r) => (
      <>
        {r.client_name || ""}
        {r.dossier_ref ? <span className="micro block">{r.dossier_ref}</span> : null}
      </>
    ),
  },
  { key: "original", label: tr("Invoice"), render: (r) => <span className="num">{r.original_number || ""}</span> },
  {
    key: "date",
    label: tr("Date"),
    sort: "invoice_date",
    render: (r) => (
      <>
        {dateFmt(r.invoice_date)}
        {r.status === "DRAFT" ? <span className="micro block">{tr("draft saved")}</span> : null}
      </>
    ),
  },
  {
    key: "total",
    label: tr("Total TTC"),
    className: "num text-right",
    // As on the invoices: a draft has no VAT yet, so its lines' amount is shown, and says so.
    render: (r) =>
      r.lines_ht !== null && r.lines_ht !== undefined ? (
        <>
          {money(r.lines_ht)}
          <span className="micro block">{tr("before VAT")}</span>
        </>
      ) : (
        money(r.total_ttc)
      ),
  },
  {
    key: "status",
    label: tr("Status"),
    render: (r) => {
      const { tone, word } = paperPill(r.status);
      return <Pill tone={tone}>{word}</Pill>;
    },
  },
];

export function CreditNotesPage() {
  const can = useCan("MOD-51");
  const find = useListFilters(["status"]);
  const [creating, setCreating] = React.useState(false);

  // `?focus=` is the note open over the list, so it stays where it is in it.
  const list = useRegister<CreditNote>("/credit-notes", find.asked, { opensBy: "-invoice_date", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(CREDIT_NOTES_PATH, list.rows, (r) => r.invoice_id);
  useTrailTitle(sheetRecord ? creditNoteTitle(sheetRecord) : null);

  const newNote = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Credit Note")}</Button> : undefined;

  return (
    <ListPage<CreditNote>
      eyebrow={<HubCrumb area="Billing" to="/billing" />}
      title={tr("Credit Notes")}
      description={tr("Take back all or part of a posted invoice.")}
      action={newNote}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: tr("All Credit Notes"), count: list.figure("all") },
            { value: "DRAFT", label: tr("Drafts"), count: list.figure("draft") },
            { value: "SUBMITTED_FOR_APPROVAL", label: tr("To Approve"), count: list.figure("submitted_for_approval") },
            { value: "POSTED_LOCKED", label: trc("Posted", "credits"), count: list.figure("posted_locked") },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search credit notes")} placeholder={tr("Search by number, client, file or invoice…")} className="sm:max-w-sm" />}
      {...list.table}
      columns={COLUMNS()}
      rowKey={(r) => r.invoice_id}
      onRowClick={openRecord}
      empty={{ title: tr("No credit notes yet"), hint: tr("Create one to take back all or part of a posted invoice."), action: newNote }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Credit Notes"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      <CreditNoteCreateForm
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(saved) => {
          list.reload();
          openRecord(saved);
        }}
      />
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <CreditNote360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={list.reload} /> : null}
    </ListPage>
  );
}
