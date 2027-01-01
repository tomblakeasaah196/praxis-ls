/**
 * General Enquiries (MOD-25, F9): the messages left on the website's contact form.
 * The LIST (APP-51): a row opens the message on its own page (`enquiry-360.tsx`),
 * with everything done to it. A partnership offer is an enquiry of type
 * Partnership (Sales lean revamp, D10).
 *
 * THE TOTALS ADD UP: one per status and All, counted over every message that
 * answers the other filters. Read has one of its own: a message opened and not yet
 * answered was counted in the total and shown nowhere.
 */
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Pill, StatusPill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { Select } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { tenantDownload } from "@/lib/api-client";
import type { Enquiry } from "@/lib/enquiry-api";
import { dateFmt, todayISO } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { useRecordOpener } from "@/lib/record-360";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { errMsg } from "@/lib/use-resource";
import { Enquiry360Modal } from "./enquiry-360";
import { ENQUIRIES_PATH, ENQUIRY_TYPES, enquiryTitle, enquiryType } from "./enquiry-words";

const COLUMNS = (): Column<Enquiry>[] => [
  {
    key: "subject",
    label: tr("Subject"),
    render: (e) => <span className={e.status === "NEW" ? "font-semibold text-foreground" : "font-medium text-foreground"}>{enquiryTitle(e)}</span>,
  },
  { key: "name", label: tr("From"), render: (e) => [e.name, e.company_name].filter(Boolean).join(" · ") || e.email || tr("Anonymous") },
  { key: "enquiry_type", label: tr("Type"), render: (e) => enquiryType(e.enquiry_type) },
  { key: "created_at", label: tr("Received"), sort: "created_at", render: (e) => dateFmt(e.created_at) },
  {
    key: "status",
    label: tr("Status"),
    render: (e) => (
      <span className="flex flex-wrap items-center gap-1">
        <StatusPill status={e.status} />
        {e.lead_id ? <Pill tone="blue">{tr("Lead Raised")}</Pill> : null}
      </span>
    ),
  },
];

export function EnquiriesPage() {
  const toast = useToast();
  const find = useListFilters(["status", "enquiry_type"]);
  // `?focus=` is the message open over the list, so it stays where it is in it.
  const messages = useRegister<Enquiry>("/intake/enquiries", find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true, pageSize: 25 });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(ENQUIRIES_PATH, messages.rows, (e) => e.contact_enquiry_id);
  useTrailTitle(sheetRecord ? enquiryTitle(sheetRecord) : null);

  function exportCsv() {
    const asked = new URLSearchParams(Object.entries(find.asked).filter(([, v]) => v));
    void tenantDownload(`/intake/enquiries/export.csv?${asked}`, `contact_enquiries_${todayISO()}.csv`).catch((e) => toast.error(errMsg(e)));
  }

  const tile = (value: string, label: string) => ({ value, label, count: messages.figure(value ? value.toLowerCase() : "all") });
  return (
    <ListPage<Enquiry>
      eyebrow={<HubCrumb area="Sales & CRM" to="/sales" />}
      title={tr("General Enquiries")}
      description={tr("Messages from the website contact form. Open one to answer it, raise a lead from it or close it.")}
      action={
        <Button variant="outline" onClick={exportCsv} disabled={!messages.rows?.length}>
          {tr("Export CSV")}
        </Button>
      }
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            tile("", tr("All Messages")),
            tile("NEW", tr("New (Unread)")),
            tile("READ", tr("Read")),
            tile("RESPONDED", tr("Responded")),
            tile("CLOSED", tr("Closed")),
          ]}
        />
      }
      toolbar={
        <>
          <SearchField {...find.search} label={tr("Search enquiries")} placeholder={tr("Search by name, company, email, subject or text…")} className="sm:max-w-sm" />
          <Select aria-label={tr("Filter by Enquiry Type")} value={find.asked.enquiry_type} onChange={(e) => find.set("enquiry_type", e.target.value)} className="sm:w-52">
            <option value="">{tr("All Types")}</option>
            {ENQUIRY_TYPES.map((t) => (
              <option key={t} value={t}>
                {enquiryType(t)}
              </option>
            ))}
          </Select>
        </>
      }
      {...messages.table}
      columns={COLUMNS()}
      rowKey={(e) => e.contact_enquiry_id}
      onRowClick={openRecord}
      empty={{ title: tr("No enquiries"), hint: tr("Messages from the website contact form land here to be classified, answered and routed.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Enquiries"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <Enquiry360Modal key={sheetId} id={sheetId} row={sheetRecord} onClose={closeSheet} onChanged={messages.reload} /> : null}
    </ListPage>
  );
}
