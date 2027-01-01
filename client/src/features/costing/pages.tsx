/**
 * Costing screens (Wave 3) — costing sheets, cost tracking (actuals), cash
 * requests, régie d'avance. Locked shared kit; line editors kept minimal.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import { costingName } from "@/lib/record-label";
import { readerName } from "@/lib/dict-label";
import * as React from "react";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { AmountInput } from "@/components/amount-input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { ApiError } from "@/lib/api-client";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { AccessLink } from "@/components/ui/access-link";
import { Pill, type Tone } from "@/components/ui/pill";
import { Chips } from "@/components/ui/chips";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { exportCsv } from "@/lib/export-csv";
import { cn } from "@/lib/cn";
import { Panel } from "@/components/ui/panel";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useDossierRef } from "@/lib/use-dossier-refs";
import { LoadMore } from "@/components/ui/load-more";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { PICKER_PAGE, pageUrl, useMorePages } from "@/lib/use-more-pages";
import { useRegister } from "@/lib/use-register";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { dateFmt, money, money0, num, todayISO } from "@/lib/format";
import { listCurrencies } from "@/lib/masterdata-api";
import { DictionaryFinder, FORM_BOX } from "@/components/dictionary-finder";
import * as api from "@/lib/costing-api";
import { useDebounced } from "@/lib/use-debounced";
// The worksheet owns the route and the status vocabulary; the register links
// into it rather than keeping a second copy of either.
import { COSTING_BASE, stateLabel, stateTone, statusLabel } from "./costing-model";
import { CostingSheet360Modal } from "./costing-sheet-360";
import { costName, costPaper, moneyWords, recordedBy } from "./cost-words";
import { FileMoney, MoneyTiles, ReceivedLine } from "./file-money";
import { useRecordOpener, recordPath, recordSheetPath } from "@/lib/record-360";
import { isDesktopNow } from "@/lib/use-media-query";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { costingRequestKpis } from "@/lib/costing-request-api";

const shell = pageShell.wide;
const TONES: Record<string, Tone> = {
  DRAFT: "mute",
  COMPUTED: "blue",
  APPROVED: "ok",
  APPROVED_LOCKED: "ok",
  SUBMITTED: "warn",
  SUBMITTED_FOR_VALIDATION: "warn",
  SUBMITTED_FOR_APPROVAL: "warn",
  REJECTED: "bad",
  VALIDATED: "blue",
  PARTIALLY_DISBURSED: "warn",
  DISBURSED: "ok",
  OPEN: "blue",
  SETTLED: "ok",
};
const tone = (s?: string | null): Tone =>
  TONES[String(s || "").toUpperCase()] || "mute";
/* ═══════════════════ Costing sheets ═══════════════════ */

/**
 * New costing — pick the file, and nothing else.
 *
 * The old dialog asked for the lines too, which is why it was 320 lines long
 * and why a costing could be created and then never edited. Lines belong on the
 * worksheet, where Suggest can fill them and the shipment strip is there to
 * price against. This asks only what the sheet cannot derive: which file, and
 * in which currency. (It used to ask who validates it: there is no validation
 * step any more, E2E-02, owner 17/12/2026.)
 */
/** What the server sends back when the one-live-costing-per-file guard fires
 *  (`assertNoLiveCosting`). Rides on `ApiError.fields` when `code` is
 *  `COSTING_EXISTS`, so the dialog can offer a real escape hatch rather than a
 *  wall of prose ending in a dead button. */
type ExistingCosting = {
  costing_id: string;
  status?: string | null;
  doc_number?: string | null;
};

function CostingForm({
  startWith = "",
  onClose,
  onCreated,
}: {
  /** The file it was asked for, by whoever sent the reader here. */
  startWith?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const navigate = useNavigate();
  const currencies = useResource(() => listCurrencies(), []);
  const [dossierId, setDossierId] = React.useState(startWith);
  const [currency, setCurrency] = React.useState("XAF");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /*
   * The one-live-costing-per-file collision (12766 — `uq_costing_one_live_per_dossier`).
   * The server refuses the create with `code: "COSTING_EXISTS"` and returns the
   * offending sheet's id and status in `fields`; that becomes the "Open existing
   * costing" primary action here. Without this the operator saw a wall of text
   * naming a sheet they had no button to open and pressed "Open worksheet" a
   * second time, which re-hit the same 409.
   */
  const [existing, setExisting] = React.useState<ExistingCosting | null>(null);

  const { file } = useDossierRef(dossierId || null);
  const openExisting = existing
    ? () => navigate(`${COSTING_BASE}/${existing.costing_id}`, { replace: Boolean(startWith) })
    : null;

  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Costing")}
      description={tr(
        "What this operations file will cost us. Charges are added on the worksheet: Suggest Charges loads the standard set for the file's service.",
      )}
    >
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          // A second submit while the "open existing" hand-off is already the
          // primary action must go where it says, not re-hit the 409.
          if (openExisting) {
            openExisting();
            return;
          }
          setBusy(true);
          setError(null);
          try {
            const made = await api.createCosting({
              dossier_id: dossierId,
              currency,
            });
            onCreated(made.costing_id);
          } catch (err) {
            if (
              err instanceof ApiError &&
              err.code === "COSTING_EXISTS" &&
              err.fields &&
              typeof (err.fields as ExistingCosting).costing_id === "string"
            ) {
              setExisting(err.fields as ExistingCosting);
            } else {
              setError(errMsg(err));
            }
          } finally {
            setBusy(false);
          }
        }}
      >
        {/* The picker has its own label: a Field around it said it twice. */}
        <div>
          <OperationsFilePicker
            label={tr("Operations File")}
            required
            value={dossierId || null}
            onSelect={(picked) => {
              setDossierId(picked.dossier_id);
              // A different file may or may not have its own live costing —
              // don't strand yesterday's answer on today's question.
              setExisting(null);
              setError(null);
            }}
            onClear={() => {
              setDossierId("");
              setExisting(null);
              setError(null);
            }}
          />
          {file && !file.rate_provider_id && (
            <p className="mt-1 micro">
              {tr(
                "No carrier confirmed on this file yet. Suggested charges fall back to each item's default rate.",
              )}
            </p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Currency")}
            about={tr("The rate to XAF is taken from Currencies.")}
          >
            <Select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {(currencies.data || [])
                .filter((c) => c.is_active !== false)
                .map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name ? `${c.code} · ${c.name}` : c.code}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
        {existing && openExisting ? (
          <Callout
            tone="warn"
            title={tr("This file already has a costing")}
            action={
              <Button type="button" variant="outline" onClick={openExisting}>
                {tr("Open Existing Costing")}
              </Button>
            }
          >
            <p className="num font-medium text-foreground">
              {[existing.doc_number, existing.status && statusLabel(existing.status)].filter(Boolean).join(" · ")}
            </p>
            <p className="mt-1">
              {tr(
                "A file has one costing. Open that one; if it is approved, request an unlock to amend it.",
              )}
            </p>
          </Callout>
        ) : error ? (
          <ErrorState message={error} />
        ) : null}
        <FormButtons
          busy={busy}
          disabled={!dossierId || busy}
          onCancel={onClose}
          saveLabel={
            existing ? tr("Open Existing Costing") : tr("Open Worksheet")
          }
        />
      </form>
    </Modal>
  );
}

/**
 * The costing register.
 *
 * ── WHAT CHANGED, AND WHY ──────────────────────────────────────────────────
 *
 * It filtered on nothing, showed a Total column against `r.total ?? r.total_cost`
 * — two fields that were never columns, so it was permanently blank — and its
 * KPI strip counted the rows it had been handed, which is the first fifty. So
 * "Approved: 3" meant three on this page.
 *
 * 12766 gave the row its money and the API a `/kpis` endpoint that aggregates
 * over the SAME filter, which is what legacy's "shadow query" did
 * (`api/costing/list.php:112-130`) and the one part of its registry worth
 * copying exactly.
 */
export function CostingPage() {
  const can = useCan("MOD-46");
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState<string>("");
  const debouncedQ = useDebounced(q, 300);

  const query = React.useMemo(
    () => ({ q: debouncedQ || undefined, status: status || undefined }),
    [debouncedQ, status],
  );
  const qs = React.useMemo(() => JSON.stringify(query), [query]);

  // `?focus=` is the record open over the list, so it stays where it is in it.
  const list = useRegister<api.Costing>("/costings", query, { opensBy: "-created_at", bringForward: false });
  const kpis = useResource(() => api.costingKpis(query), [qs]);
  const rows = list.rows;
  const navigate = useNavigate();
  // E2E-23: the requests Sales is waiting on, counted here so they are seen
  // from the Costing tab too; the tile opens Costing Requests.
  const canOpen = useCanOpenRoute();
  const mayOpenRequests = canOpen("/costing/requests");
  const asks = useResource(
    () => (mayOpenRequests ? costingRequestKpis() : Promise.resolve(null)),
    [mayOpenRequests],
  );
  const [creating, setCreating] = React.useState(false);
  // `?dossier_id=`: sent here because this file has no costing (a refused
  // invoice, a payment request), so its New Costing opens with the file chosen.
  const [params, setParams] = useSearchParams();
  const askedFor = params.get("dossier_id") || "";
  const closeForm = () => {
    setCreating(false);
    if (!askedFor) return;
    setParams((now) => {
      const next = new URLSearchParams(now);
      next.delete("dossier_id");
      return next;
    }, { replace: true });
  };

  /*
   * A row opens the worksheet: its own page on a desktop, a full-screen sheet
   * over this list on a phone. Navigating straight to the route on a phone was
   * the bug — the route hands a phone back to `?focus=` on this list, and this
   * list never read it, so a tap landed exactly where it started.
   */
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(
    COSTING_BASE,
    rows,
    (r) => r.costing_id,
  );

  const columns: Column<api.Costing>[] = [
    {
      key: "ref",
      label: tr("Reference"),
      render: (r) => (
        <span className="num font-medium text-foreground">
          {costingName(r.doc_number, r.client_name || r.request_ref || r.dossier_ref)}
        </span>
      ),
    },
    {
      key: "file",
      label: tr("File"),
      // ENG-04: a sheet priced for a request before any file shows the request.
      render: (r) => <span className="num">{r.dossier_ref || r.request_ref || ""}</span>,
    },
    {
      key: "client",
      label: tr("Client"),
      render: (r) => r.client_name || "",
    },
    {
      key: "service",
      label: tr("Service"),
      render: (r) => readerName(r.service_name_en, r.service_name_fr, r.service_type_key),
    },
    {
      key: "date",
      label: trc("Raised", "costing"),
      sort: "created_at",
      render: (r) => (r.created_at ? dateFmt(r.created_at) : ""),
    },
    {
      key: "total",
      label: tr("Total"),
      className: "num text-right",
      // 12766: a real column at last. `total_ttc` is in the sheet's own
      // currency, which is why the code rides beside it — the XAF-normalised
      // figure is what the KPI strip sums, never this one.
      render: (r) =>
        r.total_ttc != null ? (
          <span>{money(r.total_ttc, r.currency || "XAF")}</span>
        ) : (
          ""
        ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={stateTone(r, tone)}>{stateLabel(r)}</Pill>,
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title={trc("Costing", "list")}
        description={tr(
          "What each operations file will cost us. The price, and our VAT, are the quotation's.",
        )}
        action={
          can("create") && <Button onClick={() => setCreating(true)}>{tr("New Costing")}</Button>
        }
      />
      <HubTabs />

      {/* Counts and money over the WHOLE filter, not the page. */}
      <KpiRow stack>
        <KpiTile label={tr("Costings")} value={num(kpis.data?.total ?? 0)} />
        {mayOpenRequests && (
          <KpiTile
            label={tr("Costing Requests Waiting")}
            value={num(asks.data?.open ?? 0)}
            tone={(asks.data?.overdue ?? 0) > 0 ? "warn" : "accent"}
            hint={
              (asks.data?.overdue ?? 0) > 0
                ? `${num(asks.data?.overdue ?? 0)} ${tr("overdue")}`
                : undefined
            }
            ariaLabel={tr("Open Costing Requests")}
            onClick={() => navigate("/costing/requests")}
          />
        )}
        <KpiTile
          label={tr("Waiting for Approval")}
          value={num(kpis.data?.to_approve ?? 0)}
        />
        <KpiTile
          label={tr("Approved Total")}
          value={money0(kpis.data?.approved_ttc_xaf ?? 0)}
          hint={tr("XAF, at each sheet's own rate")}
        />
      </KpiRow>

      {/* `mb-4`: DataList (card stack on a phone, Table on desktop) adds no top
          margin of its own, so without it the first row sits flush against the
          last line of chips once they wrap. */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={tr("Search")} hint={tr("Reference, file or client")}>
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tr("Number, client or file…")}
          />
        </Field>
        <Chips
          label={tr("Status")}
          value={status}
          options={[
            { value: "", label: tr("All") },
            { value: "DRAFT", label: tr("Draft") },
            // A draft again, with what to correct: a rejection returns it.
            { value: "SENT_BACK", label: tr("Sent Back") },
            // No validation step since E2E-02: a costing the old flow left
            // waiting for a validator is still found under All.
            { value: "SUBMITTED_FOR_APPROVAL", label: tr("Waiting for Approval") },
            { value: "APPROVED_LOCKED", label: tr("Approved") },
            { value: "UNLOCK_REQUESTED", label: tr("Unlock Requested") },
          ]}
          onChange={setStatus}
        />
      </div>

      <DataList
        {...list.table}
        columns={columns}
        rowKey={(r) => r.costing_id}
        onRowClick={openRecord}
        empty={{
          title: q || status ? tr("No costings match") : tr("No costings yet"),
          hint:
            q || status
              ? tr("Clear the filters to see the rest.")
              : tr("Build a costing for an operations file."),
          action:
            q || status || !can("create") ? undefined : (
              <Button onClick={() => setCreating(true)}>
                {tr("New Costing")}
              </Button>
            ),
        }}
      />

      {(creating || askedFor) && can("create") && (
        <CostingForm
          key={askedFor}
          startWith={askedFor}
          onClose={closeForm}
          onCreated={(newId) => {
            setCreating(false);
            // Straight to the worksheet: an empty costing is not a destination.
            // The route on a desktop; `?focus=` (the sheet) on a phone.
            navigate(
              isDesktopNow()
                ? recordPath(COSTING_BASE, newId)
                : recordSheetPath(COSTING_BASE, newId),
              // Back is the list: the address that asked for this file's costing would ask again.
              { replace: Boolean(askedFor) },
            );
          }}
        />
      )}

      {sheetId && (
        <CostingSheet360Modal
          id={sheetId}
          reference={sheetRecord && costingName(sheetRecord.doc_number, sheetRecord.client_name || sheetRecord.request_ref || sheetRecord.dossier_ref)}
          onClose={closeSheet}
          onChanged={() => {
            list.reload();
            kpis.reload();
          }}
        />
      )}
    </section>
  );
}

export function CostTrackingPage() {
  // The file is in the address, so a row, a link and the Back button all open it.
  const [params, setParams] = useSearchParams();
  const dossierId = params.get("dossier") || "";
  const [tab, setTab] = React.useState("money");
  const [changed, setChanged] = React.useState(0);
  const openFile = (id: string) => {
    setTab("money");
    setParams(id ? { dossier: id } : {});
  };

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title={tr("Cost Tracking")}
        description={moneyWords()}
      />
      <HubTabs />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-full max-w-md">
          <OperationsFilePicker
            label={tr("Operations File")}
            placeholder={tr("All files. Choose one to see its money…")}
            value={dossierId || null}
            onSelect={(picked) => openFile(picked.dossier_id)}
            onClear={() => openFile("")}
          />
        </div>
        {dossierId && (
          <Chips
            label={tr("Cost Tracking Tabs")}
            value={tab}
            onChange={setTab}
            options={[
              { value: "money", label: tr("Line by Line") },
              { value: "costs", label: tr("Costs Recorded") },
              { value: "received", label: tr("Received from the Client") },
            ]}
          />
        )}
      </div>

      {dossierId ? (
        <FileMoney dossierId={dossierId} changed={changed}>
          {tab === "costs" ? (
            <ActualCostsTab dossierId={dossierId} onChanged={() => setChanged((n) => n + 1)} />
          ) : tab === "received" ? (
            <ReceivedTab dossierId={dossierId} />
          ) : undefined}
        </FileMoney>
      ) : (
        <div className="space-y-4">
          <CostPortfolio onOpen={openFile} />
          <MatrixPanel />
        </div>
      )}
    </section>
  );
}

/**
 * §3.4 — the master-ledger matrix: one row per file, categories as COLUMNS
 * derived from the dictionary (the legacy hardcoded 15 in PHP and matched by
 * array index — add a category there and you edit code; here you add a
 * dictionary item). TOTAL SPEND / TOTAL BALANCE close the row.
 *
 * Export ships every file, as the subtitle says: both held the fifty newest
 * (30/12/2026). The grid draws them fifty at a time, because a file is a cell
 * for each cost item and a thousand files at once would hold the page up.
 */
function MatrixPanel() {
  const m = useResource(() => api.costMatrix(), []);
  const [shown, setShown] = React.useState(PICKER_PAGE);
  const items = m.data?.items || [];
  const rows = m.data?.rows || [];

  function exportMatrix() {
    exportCsv<api.MatrixRow>({
      filename: "cost-tracking-matrix",
      columns: [
        { header: tr("File"), value: (r) => r.ref || r.dossier_id },
        { header: tr("Client"), value: (r) => r.client_name || "" },
        ...items.map((it) => ({
          header: it.code,
          value: (r: api.MatrixRow) =>
            r.cells[it.dictionary_item_id ?? "OTHER"] ?? 0,
        })),
        { header: tr("TOTAL SPEND"), value: (r) => r.total_spend },
        { header: tr("Received from the Client"), value: (r) => r.advance_received },
        { header: tr("TOTAL BALANCE"), value: (r) => r.total_balance },
      ],
      rows,
    });
  }

  return (
    <Panel
      title={tr("Master Ledger")}
      subtitle={tr("Every file against every cost item. A column appears when a cost is recorded for it.")}
      action={
        <Button
          size="sm"
          variant="outline"
          onClick={exportMatrix}
          disabled={!rows.length}
        >
          {tr("Export")}
        </Button>
      }
    >
      {m.error ? (
        <ErrorState message={m.error} />
      ) : rows.length === 0 && !m.loading ? (
        <EmptyState
          title={tr("Nothing tracked yet")}
          hint={tr("Record an actual cost against a file and the grid grows.")}
        />
      ) : (
        <>
          <Table sticky maxHeight="480px" density="compact" freezeFirstColumn>
            <THead>
              <TR>
                <TH>{tr("File")}</TH>
                {items.map((it) => (
                  <TH
                    key={it.dictionary_item_id ?? "OTHER"}
                    className="text-right"
                  >
                    {it.code}
                  </TH>
                ))}
                <TH className="text-right">{tr("Total Spend")}</TH>
                <TH className="text-right">{tr("Received from the Client")}</TH>
                <TH className="text-right">{tr("Total Balance")}</TH>
              </TR>
            </THead>
            <TBody>
              {rows.slice(0, shown).map((r) => (
                <TR key={r.dossier_id}>
                  <TD>
                    <Link
                      to={{ search: `?dossier=${r.dossier_id}` }}
                      className="font-medium text-primary-ink underline"
                    >
                      {r.ref || tr("Open")}
                    </Link>
                    {r.client_name ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {r.client_name}
                      </span>
                    ) : null}
                  </TD>
                  {items.map((it) => {
                    const v = r.cells[it.dictionary_item_id ?? "OTHER"];
                    return (
                      <TD
                        key={it.dictionary_item_id ?? "OTHER"}
                        className="num text-right"
                      >
                        {v ? money0(v) : ""}
                      </TD>
                    );
                  })}
                  <TD className="num text-right font-semibold">
                    {money0(r.total_spend)}
                  </TD>
                  <TD className="num text-right">{money0(r.advance_received)}</TD>
                  <TD
                    className={cn(
                      "num text-right font-semibold",
                      r.total_balance > 0 && "text-[rgb(var(--warn))]",
                    )}
                  >
                    {money0(r.total_balance)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <LoadMore
            pages={{ more: rows.length > shown, loading: false, error: null, loadMore: () => setShown((n) => n + PICKER_PAGE) }}
          />
        </>
      )}
    </Panel>
  );
}

/** §3.4 — per-file actuals + the fast multi-line sheet (one transaction). */
function ActualCostsTab({ dossierId, onChanged }: { dossierId: string; onChanged: () => void }) {
  const entries = useResource(
    () => api.costEntriesByDossier(dossierId),
    [dossierId],
  );
  const [sheetOpen, setSheetOpen] = React.useState(false);
  // POST /cost-tracking/bulk is `create` on MOD-47.
  const can = useCan("MOD-47");

  const cols: Column<api.CostEntry>[] = [
    {
      key: "spent_on",
      label: tr("Date"),
      render: (r) => dateFmt(r.spent_on || r.created_at),
    },
    {
      key: "item",
      label: tr("Charge"),
      render: (r) => {
        const name = costName(r);
        const by = recordedBy(r);
        return (
          <>
            <span className="block">{name}</span>
            {by && by !== name && (
              <span className="block text-xs text-muted-foreground">{by}</span>
            )}
          </>
        );
      },
    },
    {
      key: "document",
      label: tr("Document"),
      render: (r) =>
        r.supplier_invoice_id ? (
          <AccessLink
            to={`/payments/payables?focus=${encodeURIComponent(r.supplier_invoice_id)}`}
            whenDenied="text"
            className="text-primary-ink underline"
          >
            {costPaper(r)}
          </AccessLink>
        ) : (
          costPaper(r)
        ),
    },
    {
      key: "amount",
      label: tr("Amount"),
      className: "num text-right",
      render: (r) => money(r.amount),
    },
  ];

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1 text-sm text-muted-foreground">
          {tr("Costs in the books")}
          <InfoHint label={tr("Costs in the books")}>
            {tr("What is paid for the client counts with the supplier's VAT, as the client pays it back. Our own costs count before VAT.")}
          </InfoHint>
        </span>
        {can("create") && (
          <Button onClick={() => setSheetOpen(true)}>
            {tr("Record Costs")}
          </Button>
        )}
      </div>
      <DataList
        columns={cols}
        rows={entries.data}
        error={entries.error}
        loading={entries.loading}
        rowKey={(r, i) => r.cost_entry_id || String(i)}
        empty={{
          title: tr("No cost entries"),
          hint: tr("No actuals booked to this file yet."),
          action: can("create") ? (
            <Button onClick={() => setSheetOpen(true)}>
              {tr("Record Costs")}
            </Button>
          ) : undefined,
        }}
      />
      {sheetOpen && (
        <BulkCostSheet
          dossierId={dossierId}
          onClose={() => setSheetOpen(false)}
          onSaved={() => {
            entries.reload();
            onChanged();
          }}
        />
      )}
    </>
  );
}

/**
 * §3.4: fast multi-line entry. The legacy saved every category in one
 * transaction; making a user issue 15 round trips (and explain 7 half-saved
 * lines when the 8th fails) is the defect this closes: the whole sheet is saved
 * at once via POST /cost-tracking/bulk. It counts on the file only: the money
 * itself leaves, and reaches the ledger, through a payment request.
 */
function BulkCostSheet({
  dossierId,
  onClose,
  onSaved,
}: {
  dossierId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [entryDate, setEntryDate] = React.useState(todayISO());
  const [docRef, setDocRef] = React.useState("");
  const francs = useDecimalsOf()("XAF");
  type SheetLine = {
    dictionary_item_id: string | null;
    label: string;
    amount: string;
  };
  const BLANK: SheetLine = { dictionary_item_id: null, label: "", amount: "" };
  const [rows, setRows] = React.useState<SheetLine[]>([{ ...BLANK }]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const setRow = (i: number, p: Partial<SheetLine>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const total = rows.reduce((a, r) => a + (Number(r.amount) || 0), 0);
  const valid = rows.filter(
    (r) => Number(r.amount) > 0 && (r.dictionary_item_id || r.label.trim()),
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.bulkRecordCosts({
        dossier_id: dossierId,
        entry_date: entryDate,
        source_doc_ref: docRef,
        lines: valid.map((r) => ({
          dictionary_item_id: r.dictionary_item_id || undefined,
          category: r.label.trim() || undefined,
          amount: Number(r.amount),
        })),
      });
      onSaved();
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
      title={tr("Record Costs")}
      description={tr("All the lines are saved together, or none of them is.")}
      size="lg"
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Date")} required>
            <DateField value={entryDate} onChange={setEntryDate} />
          </Field>
          <Field
            label={tr("Document Number")}
            about={tr("The number on the invoice, receipt or ticket these costs come from.")}
            required
          >
            <Input value={docRef} onChange={(e) => setDocRef(e.target.value)} />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1">
              <span className="micro">{tr("Lines")}</span>
              <InfoHint label={tr("About the amounts")}>
                {tr("Type what the company really paid. For a charge paid for the client, include the supplier's VAT. For one of our own, leave the VAT out.")}
              </InfoHint>
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setRows((rs) => [...rs, { ...BLANK }])}
            >
              + {tr("Add Line")}
            </Button>
          </div>
          {rows.map((r, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_auto] items-end gap-2 sm:grid-cols-[minmax(10rem,1fr)_10rem_auto]"
            >
              <Field label={tr("Charge")} className="col-span-2 min-w-0 sm:col-span-1">
                <DictionaryFinder
                  id={`bulk-line-${i}`}
                  className={FORM_BOX}
                  value={r.dictionary_item_id}
                  valueLabel={r.label || null}
                  onPick={(id, label) =>
                    setRow(i, { dictionary_item_id: id, label })
                  }
                  label={tr("Charge")}
                />
              </Field>
              <Field label={tr("Amount")}>
                <AmountInput
                  className="num text-right"
                  value={r.amount}
                  onChange={(amount) => setRow(i, { amount })}
                  decimals={francs}
                />
              </Field>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={tr("Remove line")}
                onClick={() =>
                  setRows((rs) =>
                    rs.length > 1 ? rs.filter((_, j) => j !== i) : rs,
                  )
                }
              >
                ✕
              </Button>
            </div>
          ))}
        </div>
        <p className="num text-right text-sm font-semibold">
          {tv("Total: {{amount}}", { amount: money(total) })}
        </p>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={!docRef || valid.length === 0 || busy}
          onCancel={onClose}
          saveLabel={tr("Save Costs")}
        />
      </form>
    </Modal>
  );
}

/** §3.4 — what the client gave, per FILE, with the optional per-item earmark the owner
 *  asked for ("this money is for demurrage"). */
function ReceivedTab({ dossierId }: { dossierId: string }) {
  const adv = useResource(() => api.dossierAdvances(dossierId), [dossierId]);
  const [allocFor, setAllocFor] = React.useState<api.DossierAdvance | null>(
    null,
  );
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Earmarking and un-earmarking are both `edit` on MOD-47 (cost tracking).
  const can = useCan("MOD-47");

  async function removeAlloc(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await api.removeAdvanceAllocation(id);
      adv.reload();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  const list = adv.data || [];
  const received = list.reduce((a, r) => a + Number(r.amount || 0), 0);
  const earmarked = list.reduce(
    (a, r) =>
      a + r.allocations.reduce((x, al) => x + Number(al.amount || 0), 0),
    0,
  );

  return (
    <div className="space-y-4">
      <KpiRow stack>
        <KpiTile label={tr("Received from the Client")} value={money(received)} />
        <KpiTile
          label={tr("Earmarked to Items")}
          value={money(earmarked)}
          hint={tr("Optional: it funds the file either way")}
        />
        <KpiTile
          label={tr("Unallocated")}
          value={money(received - earmarked)}
        />
      </KpiRow>
      {error && <ErrorState message={error} />}
      {adv.error ? (
        <ErrorState message={adv.error} />
      ) : list.length === 0 && !adv.loading ? (
        <EmptyState
          title={tr("Nothing received from the client yet")}
          hint={tr("Finance records what a client pays before its invoice.")}
        />
      ) : (
        <div className="space-y-2">
          {list.map((a) => (
            <div key={a.advance_id} className="lux-card space-y-2 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="num text-sm font-semibold">
                  {money(a.amount)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {tr("received")} {dateFmt(a.received_on)} ·{" "}
                  {tr("applied to invoices")} {money(a.applied_amount)}
                </span>
                {can("edit") && (
                  <span className="ml-auto">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setAllocFor(a)}
                    >
                      {tr("Earmark to Item")}
                    </Button>
                  </span>
                )}
              </div>
              {a.allocations.length > 0 && (
                <ul className="space-y-1">
                  {a.allocations.map((al) => (
                    <li
                      key={al.advance_allocation_id}
                      className="flex items-center gap-2 text-sm"
                    >
                      {al.item_code ? <Pill tone="blue">{al.item_code}</Pill> : null}
                      <span className="num">{money(al.amount)}</span>
                      {al.note && (
                        <span className="text-xs text-muted-foreground">
                          {al.note}
                        </span>
                      )}
                      {can("edit") && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="ml-auto"
                          loading={busyId === al.advance_allocation_id}
                          onClick={() =>
                            void removeAlloc(al.advance_allocation_id)
                          }
                        >
                          {tr("Remove")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      {allocFor && (
        <AllocateModal
          advance={allocFor}
          onClose={() => setAllocFor(null)}
          onSaved={() => adv.reload()}
        />
      )}
    </div>
  );
}

function AllocateModal({
  advance,
  onClose,
  onSaved,
}: {
  advance: api.DossierAdvance;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [itemId, setItemId] = React.useState<string | null>(null);
  const [itemLabel, setItemLabel] = React.useState<string | null>(null);
  const already = advance.allocations.reduce(
    (a, al) => a + Number(al.amount || 0),
    0,
  );
  const decimals = useDecimalsOf()("XAF");
  // What no item has yet, ready to be sent; less is typed over it.
  const left = Math.round((Number(advance.amount || 0) - already) * 100) / 100;
  const [amount, setAmount] = React.useState(left > 0 ? String(left) : "");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!itemId) return;
    setBusy(true);
    setError(null);
    try {
      await api.allocateAdvance(advance.advance_id, {
        dictionary_item_id: itemId,
        amount: Number(amount),
        note: note.trim() || undefined,
      });
      onSaved();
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
      title={tr("Earmark This Money to a Cost Item")}
      description={tv("{{received}} received, {{earmarked}} already earmarked. The money stays on the file: this only records what the client said the money is for.", { received: money(advance.amount), earmarked: money(already) })}
    >
      <form className="space-y-4" onSubmit={submit}>
        <DictionaryFinder
          value={itemId}
          valueLabel={itemLabel}
          onPick={(id, label) => {
            setItemId(id);
            setItemLabel(label);
          }}
          // The client's own money earmarked: what it pays for is billed to
          // them at cost (meeting 6, F2).
          fulfilment="billed"
          label={tr("Cost Item")}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Amount")} required>
            <AmountInput className="num text-right" decimals={decimals} value={amount} onChange={setAmount} />
          </Field>
          <Field label={tr("Note")}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={!itemId || !(Number(amount) > 0) || busy}
          onCancel={onClose}
          saveLabel={tr("Earmark")}
        />
      </form>
    </Modal>
  );
}

/**
 * The portfolio sheet — every dossier with a budget or an actual.
 *
 * The legacy had a master sheet and a KPI view across all files; this module
 * had only `/dossier/:dossierId/…`, so "which files are over budget" could not
 * be asked without one round-trip per dossier. Shown when no file is chosen;
 * a row opens its file.
 *
 * Every figure is worked out by the SAME rules as the page of one file, never a
 * second time here. The legacy computed its status in a view AND again in PHP and
 * the two disagreed; see doc/COST_TRACKING_LEGACY_COMPARISON.md §5.
 */
function CostPortfolio({ onOpen }: { onOpen: (dossierId: string) => void }) {
  // The newest fifty files, then fifty more on each press: the tiles above count every one.
  const url = pageUrl("/cost-tracking/portfolio");
  const rows = useList<api.CostPortfolioRow>(url);
  const files = useMorePages(url, rows.rows, { keyOf: (r) => r.dossier_id });
  const kpis = useResource<api.CostPortfolioKpis>(
    () => api.costPortfolioKpis(),
    [],
  );
  const k = kpis.data;
  const totals = k?.money;

  const cols: Column<api.CostPortfolioRow>[] = [
    {
      key: "ref",
      label: tr("File"),
      render: (r) => (
        <span className="num font-medium text-foreground">{r.ref || ""}</span>
      ),
    },
    {
      key: "client_name",
      label: tr("Client"),
      render: (r) => r.client_name || "",
    },
    {
      key: "budget",
      label: tr("Budget"),
      className: "num text-right",
      // No approved costing is no budget, which is not a budget of nothing.
      render: (r) => (r.money.budget === null ? "" : money(r.money.budget)),
    },
    {
      key: "paid_out",
      label: trc("Paid Out", "filemoney"),
      className: "num text-right",
      render: (r) => money(r.money.paid_out),
    },
    {
      key: "spent",
      label: tr("Spent"),
      className: "num text-right",
      render: (r) => <span className={r.money.over_budget ? "text-bad" : undefined}>{money(r.money.spent)}</span>,
    },
    {
      key: "left",
      label: trc("Left", "filemoney"),
      className: "num text-right",
      render: (r) =>
        r.money.left === null ? "" : <span className={r.money.left < 0 ? "text-bad" : undefined}>{money(r.money.left)}</span>,
    },
    {
      key: "advance_received",
      label: tr("Received from the Client"),
      className: "num text-right",
      render: (r) => money(r.advance_received),
    },
  ];

  return (
    <>
      <div className="mb-4 space-y-3">
        <ReceivedLine received={k?.total_advance_received} spent={totals?.spent} />
        <MoneyTiles of={totals}>
          <KpiTile
            label={tr("Files Tracked")}
            value={num(k?.files_tracked)}
            hint={totals?.over_budget ? tv("{{n}} over budget", { n: totals.over_budget }) : undefined}
            tone={totals?.over_budget ? "bad" : "ok"}
          />
        </MoneyTiles>
      </div>
      <DataList
        columns={cols}
        rows={rows.rows && files.rows}
        error={rows.error || kpis.error}
        loading={rows.loading}
        rowKey={(r) => r.dossier_id}
        onRowClick={(r) => onOpen(r.dossier_id)}
        empty={{
          title: tr("Nothing tracked yet"),
          hint: tr("Files appear here once they have an approved costing or a cost."),
        }}
      />
      <LoadMore pages={files} />
    </>
  );
}

/* The two lists of Payments, each in its own file. */
export { CashRequestsPage } from "./cash-requests";
export { RegiePage } from "./cash-advances";
