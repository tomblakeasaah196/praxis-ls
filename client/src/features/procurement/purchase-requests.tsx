/**
 * Procurement: purchase requests, the internal ask before a supplier exists. The
 * form that writes one, and their list.
 *
 * Split out of `features/procurement/pages.tsx` in Phase 4 (audit F7).
 */

import * as React from "react";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { DictionaryItemSelect } from "@/components/catalogue-select";
import type { Column } from "@/components/data-list";
import { DepartmentSelect, type DepartmentValue } from "@/components/department-select";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { ErrorState } from "@/components/ui/states";
import { dateFmt, money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/procurement-api";
import { recordPath, useRecordOpener } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { errMsg } from "@/lib/use-resource";
import { PURCHASE_ORDERS_PATH } from "./order-words";
import { PurchaseRequest360Modal } from "./purchase-request-360";
import { prStanding, PURCHASE_REQUESTS_PATH, requestTitle, requestTone } from "./purchase-request-model";

type PrLine = {
  dictionary_item_id: string;
  label: string;
  qty: string;
  unit_price: string;
};
/** A line somebody started: anything typed on it, so nothing they wrote is
 *  dropped in silence when they save. The quantity opens at 1 and says nothing. */
const started = (l: PrLine) => !!l.dictionary_item_id || l.unit_price !== "" || (l.qty !== "1" && l.qty !== "");
const blankPrLine = (): PrLine => ({
  dictionary_item_id: "",
  label: "",
  qty: "1",
  unit_price: "",
});

export function PrForm({
  onClose,
  onSaved,
  initial,
  create = api.createPurchaseRequest,
}: {
  onClose: () => void;
  /** Receives the created request's id, so callers can link back to it. */
  onSaved: (id?: string | null) => void;
  /** Seed for the justification (mail conversion). */
  initial?: { justification?: string | null } | null;
  /** Where the request goes: Procurement's register (the default), or My
   *  Requests, which raises it in the signed-in person's own name (TRX-70). */
  create?: (body: api.PurchaseRequestInput) => Promise<api.PurchaseRequest>;
}) {
  // Department is a scope (0490) — carries both the reference and the display
  // snapshot the API stores beside it.
  const [dept, setDept] = React.useState<DepartmentValue>({
    scope_id: null,
    department: null,
  });
  // The form mounts fresh on every open, so initial state is the seed.
  const [justification, setJustification] = React.useState(initial?.justification || "");
  const [lines, setLines] = React.useState<PrLine[]>([blankPrLine()]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // What is missing is said on the form, once the person has tried to save: a
  // request for nothing, or with no reason, leaves its approver nothing to
  // decide on.
  const [tried, setTried] = React.useState(false);
  const noReason = !justification.trim();
  const itemsProblem = !lines.some((l) => l.dictionary_item_id)
    ? tr("Choose at least one item to buy.")
    : lines.some((l) => started(l) && !l.dictionary_item_id)
      ? tr("Choose the item on every line, or remove the line.")
      : lines.some((l) => l.dictionary_item_id && !(Number(l.qty) > 0))
        ? tr("Enter a quantity above zero on every line.")
        : null;
  const setLine = (i: number, patch: Partial<PrLine>) =>
    setLines((s) => s.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (noReason || itemsProblem) return;
    setBusy(true);
    setError(null);
    try {
      const cleaned = lines
        .filter((l) => l.dictionary_item_id)
        .map((l) => ({
          dictionary_item_id: l.dictionary_item_id,
          label: l.label,
          qty: Number(l.qty) || 1,
          unit_price: Number(l.unit_price) || 0,
        }));
      const created = await create({
        scope_id: dept.scope_id || undefined,
        department: dept.department || undefined,
        justification: justification.trim(),
        lines: cleaned,
      });
      onSaved(created?.pr_id || null);
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Purchase Request")}
      description={tr("Say what to buy and why. Your approvers decide, then Procurement orders it.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label={tr("Department")}
          hint={tr("From your organisation chart: People & HR › Organisation.")}
          htmlFor="pr-department"
        >
          <DepartmentSelect id="pr-department" value={dept} onChange={setDept} />
        </Field>
        <Field
          label={tr("Justification")}
          required
          error={tried && noReason ? tr("Say why this is needed.") : undefined}
        >
          <Input
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            placeholder={tr("Why this is needed")}
          />
        </Field>
        <div className="space-y-2">
          <div className="micro">{trc("Items", "purchase")}</div>
          {lines.map((l, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_70px_110px_auto] items-center gap-2"
            >
              <DictionaryItemSelect
                value={l.dictionary_item_id}
                valueLabel={l.label}
                onPick={(id, label) =>
                  setLine(i, { dictionary_item_id: id, label })
                }
              />
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.qty}
                onChange={(e) => setLine(i, { qty: e.target.value })}
                placeholder={tr("Qty")}
                aria-label={tv("Quantity, line {{n}}", { n: i + 1 })}
              />
              <Input
                type="number"
                min="0"
                step="any"
                className="num text-right"
                value={l.unit_price}
                onChange={(e) => setLine(i, { unit_price: e.target.value })}
                placeholder={tr("Unit (XAF)")}
                aria-label={tv("Unit price in XAF, line {{n}}", { n: i + 1 })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={tv("Remove line {{n}}", { n: i + 1 })}
                onClick={() =>
                  setLines((s) =>
                    s.length > 1 ? s.filter((_, idx) => idx !== i) : s,
                  )
                }
              >
                ✕
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLines((s) => [...s, blankPrLine()])}
          >
            {tr("Add item")}
          </Button>
          {tried && itemsProblem && (
            <p role="alert" className="text-sm text-[rgb(var(--bad))]">
              {itemsProblem}
            </p>
          )}
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy}
          onCancel={onClose}
          saveLabel={tr("Create request")}
        />
      </form>
    </Modal>
  );
}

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
            { value: "REJECTED", label: trc("Rejected", "requests"), count: list.figure("rejected") },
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
