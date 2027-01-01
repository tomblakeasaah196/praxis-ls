/**
 * Procurement: purchase requests, the internal ask before a supplier exists:
 * their list. What writes one is `purchase-request-form.tsx`.
 *
 * Split out of `features/procurement/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { dateFmt, money } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { recordPath, useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { PURCHASE_ORDERS_PATH } from "./order-words";
import { PurchaseRequest360Modal } from "./purchase-request-360";
import { PrForm } from "./purchase-request-form";
import { prStanding, PURCHASE_REQUESTS_PATH, requestTitle, requestTone } from "./purchase-request-model";

const PAGE_SIZE = 25;

/**
 * The LIST (APP-51). A row opens the request on its own page
 * (`purchase-request-360.tsx`), where everything that can be done to it is done;
 * one just written opens there too. The tiles say how many stand at each stage,
 * and press to show only those.
 */
export function PurchaseRequestsPage() {
  const can = useCan("MOD-62");
  const find = useListFilters(["status"]);
  const [creating, setCreating] = React.useState(false);

  // `?focus=` is the request open over the list, so it stays where it is in it.
  const list = useRegister<api.PurchaseRequest>("/purchase-requests", find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true, pageSize: PAGE_SIZE });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener<{ pr_id: string }>(PURCHASE_REQUESTS_PATH, list.rows, (r) => r.pr_id);
  const row = list.rows?.find((r) => r.pr_id === sheetRecord?.pr_id) ?? null;
  useTrailTitle(row ? requestTitle(row) : null);

  const columns: Column<api.PurchaseRequest>[] = [
    {
      key: "ref",
      label: tr("Number"),
      render: (r) => (r.ref ? <span className="num font-medium text-foreground">{r.ref}</span> : <span className="text-muted-foreground">{tr("No number yet")}</span>),
    },
    {
      key: "asked_by",
      label: tr("Asked By"),
      render: (r) => (
        <>
          {r.asked_by || ""}
          {r.department ? <span className="micro block">{r.department}</span> : null}
        </>
      ),
    },
    { key: "justification", label: tr("Justification"), className: "max-w-80 whitespace-normal" },
    { key: "total", label: tr("Total"), className: "num text-right", render: (r) => money(r.total) },
    { key: "created_at", label: tr("Date"), sort: "created_at", render: (r) => (r.created_at ? dateFmt(r.created_at) : "") },
    { key: "status", label: tr("Status"), render: (r) => <Pill tone={requestTone(r)}>{prStanding(r)}</Pill> },
    {
      key: "orders",
      label: tr("Purchase Orders"),
      render: (r) => (
        <span className="flex flex-wrap gap-x-2">
          {(r.orders ?? []).map((o) => (
            <AccessLink key={o.po_id} whenDenied="text" className="num font-medium text-primary-ink underline underline-offset-2" to={recordPath(PURCHASE_ORDERS_PATH, o.po_id)}>
              {o.ref || tr("No number yet")}
            </AccessLink>
          ))}
        </span>
      ),
    },
  ];

  // A refused one goes back to draft now. The ones refused before that still stand so, where there are any.
  const rejected = list.figure("rejected");
  const refusedForGood = rejected || find.asked.status === "REJECTED" ? [{ value: "REJECTED", label: trc("Rejected", "requests"), count: rejected }] : [];

  const newRequest = can("create") ? <Button onClick={() => setCreating(true)}>{tr("New Request")}</Button> : undefined;

  return (
    <ListPage<api.PurchaseRequest>
      eyebrow={<HubCrumb area="Procurement" to="/procurement" />}
      title={tr("Purchase Requests")}
      description={tr("What people ask to buy, before it is ordered.")}
      action={newRequest}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: trc("All Requests", "purchase"), count: list.figure("all") },
            { value: "DRAFT", label: tr("Drafts"), count: list.figure("draft") },
            { value: "SUBMITTED", label: tr("To Approve"), count: list.figure("submitted") },
            { value: "APPROVED", label: trc("Approved", "requests"), count: list.figure("approved") },
            { value: "ORDERED", label: trc("Ordered", "requests"), count: list.figure("ordered") },
            ...refusedForGood,
          ]}
        />
      }
      toolbar={
        <SearchField {...find.search} label={tr("Search purchase requests")} placeholder={tr("Search by number, person, reason or item…")} className="sm:max-w-sm" />
      }
      {...list.table}
      columns={columns}
      rowKey={(r) => r.pr_id}
      onRowClick={openRecord}
      empty={{ title: tr("No purchase requests"), hint: tr("Raise a request to start procurement."), action: newRequest }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Purchase Requests"),
        action: (
          <Button variant="outline" onClick={find.clear}>
            {tr("Clear Filters")}
          </Button>
        ),
      }}
    >
      {creating ? (
        <PrForm
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            list.reload();
            if (id) openRecord({ pr_id: id });
          }}
        />
      ) : null}
      {/* Phone only: a desktop `?focus=` was exchanged for the route. */}
      {sheetId ? <PurchaseRequest360Modal key={sheetId} id={sheetId} row={row} onClose={closeSheet} onChanged={list.reload} /> : null}
    </ListPage>
  );
}
