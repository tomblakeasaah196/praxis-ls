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
import { DocButton } from "@/components/doc-button";
import { Input } from "@/components/ui/input";
import { InfoHint } from "@/components/ui/info-hint";
import { AmountInput } from "@/components/amount-input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { ApiError } from "@/lib/api-client";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Segmented } from "@/components/ui/segmented";
import { AccessLink } from "@/components/ui/access-link";
import { Pill, type Tone } from "@/components/ui/pill";
import { Chips } from "@/components/ui/chips";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { exportCsv } from "@/lib/export-csv";
import { cn } from "@/lib/cn";
import { RowActions } from "@/components/ui/row-actions";
import { Panel } from "@/components/ui/panel";
import { RegieDetail, MyAdvances, WindowPill } from "./regie-detail";
import { regieStateLabel, regieTone } from "./regie-model";
import {
  DisburseForm,
  JustifyForm,
  CashRequestActions,
} from "./cash-request-actions";
import {
  CASH_REQUEST_BASE,
  categoryLabel,
  requestName,
  statusLabel as cashStatusLabel,
  statusTone as cashStatusTone,
} from "./cash-request-model";
import { budgetWord, signed, varianceRule } from "./budget-words";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useDossierRef, useDossierRefs, refOf } from "@/lib/use-dossier-refs";
import { LoadMore } from "@/components/ui/load-more";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { PICKER_PAGE, pageUrl, useMorePages } from "@/lib/use-more-pages";
import { useRegister } from "@/lib/use-register";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { dateFmt, money, money0, num, percentFmt, todayISO } from "@/lib/format";
import { reportActionError } from "@/lib/action-error";
import { listCurrencies } from "@/lib/masterdata-api";
import { DictionaryFinder, FORM_BOX } from "@/components/dictionary-finder";
import * as api from "@/lib/costing-api";
import { useDebounced } from "@/lib/use-debounced";
// The worksheet owns the route and the status vocabulary; the register links
// into it rather than keeping a second copy of either.
import { COSTING_BASE, stateLabel, stateTone, statusLabel } from "./costing-model";
import { CostingSheet360Modal } from "./costing-sheet-360";
import { CashRequest360Modal } from "./cash-request-360";
import { CashRequestForm } from "./cash-request-form";
import { costName, costPaper, recordedBy } from "./cost-words";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import type { SigningProof } from "@/lib/signing-proof";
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
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const navigate = useNavigate();
  const currencies = useResource(() => listCurrencies(), []);
  const [dossierId, setDossierId] = React.useState("");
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
    ? () => navigate(`${COSTING_BASE}/${existing.costing_id}`)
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

      {creating && (
        <CostingForm
          onClose={() => setCreating(false)}
          onCreated={(newId) => {
            setCreating(false);
            // Straight to the worksheet: an empty costing is not a destination.
            // The route on a desktop; `?focus=` (the sheet) on a phone.
            navigate(
              isDesktopNow()
                ? recordPath(COSTING_BASE, newId)
                : recordSheetPath(COSTING_BASE, newId),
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
  const [tab, setTab] = React.useState("summary");
  const [dossierId, setDossierId] = React.useState("");

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title={tr("Cost Tracking")}
        description={[
          tr("What each file has really cost, against its plan, and the advances that fund it."),
          tr("What is paid for the client counts with the supplier's VAT, as the client pays it back. Our own costs count before VAT."),
          varianceRule(),
        ].join(" ")}
      />
      <HubTabs />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Chips
          label={tr("Cost Tracking Tabs")}
          value={tab}
          onChange={setTab}
          options={[
            { value: "summary", label: tr("Summary & Balance") },
            { value: "actuals", label: tr("Actual Costs") },
            { value: "advances", label: tr("Advances Received") },
          ]}
        />
        {tab !== "summary" && (
          <div className="max-w-xs">
            <OperationsFilePicker
              label={tr("Filter by Operations File")}
              placeholder={tr("Select an operations file…")}
              value={dossierId || null}
              onSelect={(picked) => setDossierId(picked.dossier_id)}
              onClear={() => setDossierId("")}
            />
          </div>
        )}
      </div>

      {tab === "summary" && (
        <div className="space-y-4">
          <CostPortfolio />
          <MatrixPanel />
        </div>
      )}
      {tab === "actuals" &&
        (dossierId ? (
          <ActualCostsTab dossierId={dossierId} />
        ) : (
          <EmptyState
            title={tr("Pick an operations file")}
            hint={tr("Actual costs are recorded against one file at a time.")}
          />
        ))}
      {tab === "advances" &&
        (dossierId ? (
          <AdvancesTab dossierId={dossierId} />
        ) : (
          <EmptyState
            title={tr("Pick an operations file")}
            hint={tr("A client advances money against the file; earmarking part of it to a cost item is optional.")}
          />
        ))}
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
        { header: tr("Advance Received"), value: (r) => r.advance_received },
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
                <TH className="text-right">{tr("Advance")}</TH>
                <TH className="text-right">{tr("Total Balance")}</TH>
              </TR>
            </THead>
            <TBody>
              {rows.slice(0, shown).map((r) => (
                <TR key={r.dossier_id}>
                  <TD>
                    <span className="font-medium text-foreground">
                      {r.ref || r.dossier_id.slice(0, 8)}
                    </span>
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
function ActualCostsTab({ dossierId }: { dossierId: string }) {
  const entries = useResource(
    () => api.costEntriesByDossier(dossierId),
    [dossierId],
  );
  const recon = useResource<Record<string, unknown>>(
    () => api.reconcileDossier(dossierId),
    [dossierId],
  );
  const [sheetOpen, setSheetOpen] = React.useState(false);
  // POST /cost-tracking/bulk is `create` on MOD-47.
  const can = useCan("MOD-47");
  const rc = (recon.data || {}) as Record<string, number>;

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
      <KpiRow stack>
        {/* `budget`, not `planned_cost` — reconcile() returns
            { budget, actual, variance, variance_percent, over_budget }
            and this tile read two keys that have never existed, so it
            rendered empty for every dossier ever selected. */}
        <KpiTile label={tr("Budget")} value={money(rc.budget)} />
        <KpiTile label={tr("Actual")} value={money(rc.actual)} />
        <KpiTile
          label={tr("Variance")}
          value={signed(rc.variance)}
          hint={budgetWord(rc.variance)}
          tone={rc.over_budget ? "bad" : "ok"}
        />
        <KpiTile
          label={tr("Advance Received")}
          value={money(rc.advance_received)}
        />
        <KpiTile
          label={tr("Coverage")}
          value={
            rc.coverage_percent == null ? tr("Nothing spent yet") : percentFmt(rc.coverage_percent)
          }
        />
      </KpiRow>
      {can("create") && (
        <div className="mb-3 flex justify-end">
          <Button onClick={() => setSheetOpen(true)}>
            {tr("Record Costs")}
          </Button>
        </div>
      )}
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
            recon.reload();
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

/** §3.4 — advances per FILE, with the optional per-item earmark the owner
 *  asked for ("this money is for demurrage"). */
function AdvancesTab({ dossierId }: { dossierId: string }) {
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
        <KpiTile label={tr("Advances Received")} value={money(received)} />
        <KpiTile
          label={tr("Earmarked to Items")}
          value={money(earmarked)}
          hint={tr("Optional: an advance funds the file either way")}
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
          title={tr("No advances on this file")}
          hint={tr("Client advances are recorded in Finance; they appear here against the file.")}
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
      title={tr("Earmark Advance to a Cost Item")}
      description={tv("{{received}} received, {{earmarked}} already earmarked. The advance stays on the file: this only records what the client said the money is for.", { received: money(advance.amount), earmarked: money(already) })}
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
 * be asked without one round-trip per dossier. Shown when no single dossier is
 * selected, so the page opens on the overview and narrows on demand.
 *
 * Every figure here is computed by the SAME `reconcile` and `coverage`
 * functions the single-dossier read uses — not a second implementation in SQL.
 * The legacy computed its status in a view AND again in PHP and the two
 * disagreed; see doc/COST_TRACKING_LEGACY_COMPARISON.md §5.
 */
function CostPortfolio() {
  // The newest fifty files, then fifty more on each press: the tiles above count every one.
  const url = pageUrl("/cost-tracking/portfolio");
  const rows = useList<api.CostPortfolioRow>(url);
  const files = useMorePages(url, rows.rows, { keyOf: (r) => r.dossier_id });
  const kpis = useResource<api.CostPortfolioKpis>(
    () => api.costPortfolioKpis(),
    [],
  );
  const k = kpis.data;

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
      render: (r) => money(r.budget),
    },
    {
      key: "actual",
      label: tr("Actual"),
      className: "num text-right",
      render: (r) => money(r.actual),
    },
    {
      key: "variance",
      label: tr("Variance"),
      className: "num text-right",
      render: (r) => (
        <span className={r.over_budget ? "text-bad" : undefined}>
          {signed(r.variance)}
        </span>
      ),
    },
    {
      key: "advance_received",
      label: tr("Advanced"),
      className: "num text-right",
      render: (r) => money(r.advance_received),
    },
    {
      key: "coverage_percent",
      label: tr("Coverage"),
      className: "num text-right",
      // null means nothing has been spent yet — "0%" would read as "nothing is
      // covered" when the true answer is "there is nothing to cover".
      render: (r) =>
        r.coverage_percent == null ? "" : percentFmt(r.coverage_percent),
    },
  ];

  return (
    <>
      <KpiRow stack>
        <KpiTile label={tr("Files Tracked")} value={num(k?.files_tracked)} />
        <KpiTile
          label={tr("Over Budget")}
          value={num(k?.over_budget)}
          tone={k && k.over_budget > 0 ? "bad" : "ok"}
        />
        <KpiTile label={tr("Total Actual")} value={money(k?.total_actual)} />
        <KpiTile
          label={tr("Variance")}
          value={signed(k?.total_variance)}
          hint={budgetWord(k?.total_variance)}
          tone={k && k.total_variance < 0 ? "bad" : "ok"}
        />
        <KpiTile
          label={tr("Coverage")}
          value={
            k?.overall_coverage_percent == null
              ? tr("Nothing spent yet")
              : percentFmt(k.overall_coverage_percent)
          }
        />
      </KpiRow>
      <DataList
        columns={cols}
        rows={rows.rows && files.rows}
        error={rows.error || kpis.error}
        loading={rows.loading}
        rowKey={(r) => r.dossier_id}
        empty={{
          title: tr("Nothing tracked yet"),
          hint: tr("Files appear here once they have an approved costing or a booked actual."),
        }}
      />
      <LoadMore pages={files} />
    </>
  );
}

/* ═══════════════════ Cash requests ═══════════════════ */

export function CashRequestsPage() {
  const can = useCan("MOD-49");
  const navigate = useNavigate();
  // TRX-37: Finance works the queue by stage. Filtered on the server, so a
  // tab past the first page still shows every request at that stage.
  // A link can open the queue at a stage (Outflows' Disburse opens
  // ?stage=to-disburse, Transact restructure §6.1).
  const [params] = useSearchParams();
  const [stage, setStage] = React.useState<api.CashRequestStage>(() => {
    const asked = params.get("stage") as api.CashRequestStage | null;
    return asked && api.CASH_REQUEST_STAGES.includes(asked) ? asked : "all";
  });
  const list = useRegister<api.CashRequest>(
    "/cash-requests",
    { stage: stage === "all" ? undefined : stage },
    { opensBy: "-created_at", bringForward: false },
  );
  const { rows, reload } = list;
  // 12771 — the strip counted statuses in the browser, over whichever page it
  // had loaded, so "Approved: 3" meant three ON THIS PAGE and was simply wrong
  // past the first fifty rows. Its own endpoint now, over the same filter.
  const kpis = useResource(() => api.cashRequestKpis(), []);
  const [open, setOpen] = React.useState(false);
  // The costing register's rule: the page on a desktop, a sheet on a phone.
  const {
    openRecord: openCashRequest,
    sheetId,
    sheetRecord,
    closeSheet,
  } = useRecordOpener(CASH_REQUEST_BASE, rows, (r) => r.cash_request_id);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  /*
   * The file column, named from the ids ON THIS PAGE (13930).
   *
   * It used to build a map from `useList("/operations")` — the first fifty
   * files — so a cash request against the fifty-first showed "—" where a
   * reference belongs. That is the same defect the comment above records for
   * the KPI strip: counted in the browser, over whichever page had loaded.
   */
  const { byId: dossierById } = useDossierRefs(
    React.useMemo(() => (rows || []).map((r) => r.dossier_id), [rows]),
  );

  // The two money actions open a dialog; the three status moves are one call.
  const [disbursing, setDisbursing] = React.useState<api.CashRequest | null>(
    null,
  );
  const [justifying, setJustifying] = React.useState<api.CashRequest | null>(
    null,
  );

  const [confirmSign, signUi] = useSigningProof();
  const [decide, decideUi] = useDecideApproval();

  /** The step of its approval chain that waits is answered here as in Approvals. */
  async function decideCr(c: api.CashRequest, action: DecideAction) {
    if (!c.approval) return;
    setBusyId(c.cash_request_id);
    try {
      if (await decide(c.approval, action)) {
        reload();
        kpis.reload();
      }
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusyId(null);
    }
  }

  async function moveCr(
    c: api.CashRequest,
    to: "SUBMITTED" | "VALIDATED" | "APPROVED" | "REJECTED",
  ) {
    // Approving is signing: the approver's fingerprint or face first.
    let proof: SigningProof | null = null;
    if (to === "APPROVED") {
      proof = await confirmSign({
        entityRef: `cash_request:${c.cash_request_id}`,
        docType: "CASH_REQUEST",
      });
      if (!proof) return;
    }
    setBusyId(c.cash_request_id);
    try {
      await api.transitionCashRequest(
        c.cash_request_id,
        to,
        proof ? { proof } : {},
      );
      reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusyId(null);
    }
  }

  // The legacy cash request imported its lines from the APPROVED_LOCKED costing
  // (costing_lines_get); the route exists again and DRAFT rows get the button.
  async function importCosting(c: api.CashRequest) {
    setBusyId(c.cash_request_id);
    try {
      await api.importCostingLines(c.cash_request_id);
      reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusyId(null);
    }
  }

  const columns: Column<api.CashRequest>[] = [
    {
      key: "ref",
      label: tr("Ref"),
      // The reference is a LINK. A request awaiting a decision has to be
      // openable from the row it is read on — the same fix 12766 made for the
      // costing, whose reference was shown everywhere and clickable nowhere.
      render: (r) => (
        <Link
          className="num font-medium text-foreground underline-offset-2 hover:underline"
          to={`${CASH_REQUEST_BASE}/${r.cash_request_id}`}
        >
          {requestName(r)}
        </Link>
      ),
    },
    {
      key: "dossier_id",
      label: tr("File"),
      render: (r) => refOf(r.dossier_id ? dossierById.get(r.dossier_id) : null),
    },
    {
      key: "beneficiary",
      label: tr("Beneficiary"),
      render: (r) => r.beneficiary || "",
    },
    {
      key: "category",
      label: tr("Type"),
      render: (r) => (r.category ? <Pill tone="mute">{categoryLabel(r.category)}</Pill> : null),
    },
    {
      key: "total_budget",
      label: tr("Budget"),
      className: "num text-right",
      render: (r) => money(r.total_budget, r.currency || "XAF"),
    },
    // What is urgent, for whoever decides (BIL-09). Empty for a request a person typed.
    { key: "due_on", label: tr("Due"), sort: "due_on", sortAs: "due", render: (r) => dateFmt(r.due_on) },
    {
      key: "status",
      label: tr("Status"),
      // Said out loud, never raw: nobody outside the schema should read
      // PARTIALLY_DISBURSED on a screen (FRONTEND_GUIDE §5).
      render: (r) => (
        <Pill tone={cashStatusTone(r.status)}>{cashStatusLabel(r.status)}</Pill>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <RowActions>
          <DocButton
            docType="CASH_REQUEST"
            id={r.cash_request_id}
            title={r.ref || tr("Payment Request")}
            label={tr("View")}
          />
          {r.status === "DRAFT" && can("edit") && (
            <Button
              size="sm"
              variant="outline"
              loading={busyId === r.cash_request_id}
              onClick={() => importCosting(r)}
              title={tr("Import Budget Lines from the Approved Costing")}
            >
              {tr("Import Costing")}
            </Button>
          )}
          <CashRequestActions
            request={r}
            busy={busyId === r.cash_request_id}
            onTransition={(to) => moveCr(r, to)}
            onDecide={(action) => decideCr(r, action)}
            onDisburse={() => setDisbursing(r)}
            onJustify={() => setJustifying(r)}
          />
        </RowActions>
      ),
    },
  ];
  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Payments" to="/payments" />}
        title={tr("Payment Requests")}
        description={tr("Money asked for against an operations file budget or the office's running costs.")}
        action={
          can("create") && <Button onClick={() => setOpen(true)}>{tr("New Request")}</Button>
        }
      />
      <HubTabs />
      <KpiRow>
        {/* TRX-37: the three figures Finance works from. */}
        <KpiTile
          label={tr("Waiting Approval")}
          value={money(kpis.data?.waiting_approval_xaf)}
        />
        <KpiTile
          label={tr("Approved Not Paid")}
          value={money(kpis.data?.approved_not_paid_xaf)}
          tone={Number(kpis.data?.approved_not_paid_xaf) > 0 ? "warn" : undefined}
        />
        <KpiTile
          label={tr("Paid This Month")}
          value={money(kpis.data?.paid_this_month_xaf)}
        />
      </KpiRow>
      <Segmented<api.CashRequestStage>
        label={tr("Stage")}
        value={stage}
        onChange={setStage}
        options={[
          { value: "all", label: trc("All", "requests") },
          { value: "to-validate", label: `${tr("To Validate")} (${num(kpis.data?.to_validate)})` },
          { value: "to-approve", label: `${tr("To Approve")} (${num(kpis.data?.to_approve)})` },
          { value: "to-disburse", label: `${tr("To Disburse")} (${num(Number(kpis.data?.to_disburse || 0) + Number(kpis.data?.partially_disbursed || 0))})` },
          { value: "advances", label: tr("Cash Advances") },
          { value: "to-check", label: `${tr("To Check")} (${num(kpis.data?.to_check || 0)})` },
        ]}
      />
      <DataList
        {...list.table}
        columns={columns}
        rowKey={(r) => r.cash_request_id}
        // The whole row opens the worksheet, exactly as the costing register
        // above does. The reference cell has been a link since 12771, but a
        // register whose rows are inert while its neighbour's are clickable
        // teaches people the detail screen does not exist — which is precisely
        // what happened.
        onRowClick={openCashRequest}
        empty={{
          title: tr("No payment requests yet"),
          hint: tr("Request an advance for an operations file."),
        }}
      />
      {open && (
        <CashRequestForm
          onClose={() => setOpen(false)}
          onCreated={(newId, loadFailed) => {
            setOpen(false);
            // Straight to the worksheet — the rule the costing already follows
            // above: an empty request is not a destination. This is where the
            // budget lines are, with what each claim leaves behind, and it is
            // the screen the requester actually works on.
            navigate(
              isDesktopNow()
                ? recordPath(CASH_REQUEST_BASE, newId)
                : recordSheetPath(CASH_REQUEST_BASE, newId),
              {
                // Carried rather than shown here: the worksheet is where the
                // retry lives, so that is where the reason belongs.
                state: loadFailed ? { loadFailed } : undefined,
              },
            );
          }}
        />
      )}
      {signUi}
      {decideUi}
      {sheetId && (
        <CashRequest360Modal
          id={sheetId}
          reference={sheetRecord?.doc_number}
          onClose={closeSheet}
          onChanged={() => {
            reload();
            kpis.reload();
          }}
        />
      )}
      {disbursing && (
        <DisburseForm
          request={disbursing}
          onClose={() => setDisbursing(null)}
          onSaved={() => {
            reload();
            kpis.reload();
          }}
        />
      )}
      {justifying && (
        <JustifyForm
          request={justifying}
          onClose={() => setJustifying(null)}
          onSaved={reload}
        />
      )}
    </section>
  );
}

/* ═══════════════════ Régie d'avance ═══════════════════ */

/**
 * Régie list + the aging watchlist, with the detail view (retire / query /
 * write off / un-age) opening over the row.
 *
 * The watchlist is a SEPARATE endpoint (`/regie/watchlist`) rather than a
 * client-side filter, because "near its window" depends on each advance's own
 * frozen `policy_window_days` and on the tenant's `warn_before_window_days`
 * setting. Filtering here would mean shipping both to the browser and
 * reimplementing `isDueSoon` in TSX.
 */
export function RegiePage() {
  const can = useCan("MOD-49");
  const list = useRegister<api.Regie>("/regie", {}, { opensBy: "-issued_on" });
  // `error` and `loading` are destructured because DataList REQUIRES them —
  // they are not optional props. Passing the real ones (rather than nulls to
  // satisfy the compiler) means a failed watchlist fetch shows as an error
  // instead of silently rendering as "nothing due", which on an AGEING
  // watchlist would be the most misleading possible empty state.
  const {
    data: watch,
    error: watchError,
    loading: watchLoading,
    reload: reloadWatch,
  } = useResource(() => api.regieWatchlist(), []);
  // TRX-43: held, overdue and due this week, over every open advance.
  const advKpis = useResource(() => api.regieKpis(), []);
  const [selected, setSelected] = React.useState<string | null>(null);
  const watchRows = watch || [];

  const refreshAll = () => {
    list.reload();
    reloadWatch();
    advKpis.reload();
  };

  const columns: Column<api.Regie>[] = [
    {
      key: "ref",
      label: tr("Ref"),
      render: (r) => (
        <span className="num font-medium text-foreground">
          {r.doc_number || r.ref || tr("Not yet numbered")}
        </span>
      ),
    },
    {
      key: "amount",
      label: tr("Amount"),
      className: "num text-right",
      render: (r) => money(r.amount, r.currency),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => {
        const st = r.state ?? r.status;
        // 15570: the holder declared a receipt or returned cash that Finance
        // has not checked yet; it is posted only once confirmed.
        const waiting = Number(r.pending_claims) > 0;
        return (
          <span className="flex flex-wrap items-center gap-1.5">
            {st ? <Pill tone={regieTone(st)}>{regieStateLabel(st)}</Pill> : null}
            {waiting && <Pill tone="warn">{tr("To Check")}</Pill>}
          </span>
        );
      },
    },
    {
      key: "issued_on",
      label: trc("Issued", "advancedate"),
      sort: "issued_on",
      render: (r) => dateFmt(r.issued_on || r.created_at),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              setSelected(r.regie_advance_id);
            }}
          >
            {tr("Manage")}
          </Button>
          <DocButton
            docType="REGIE_ADVANCE"
            id={r.regie_advance_id}
            title={r.doc_number || r.ref || tr("Régie Advance")}
            label={tr("View")}
          />
        </div>
      ),
    },
  ];

  const watchColumns: Column<api.RegieWatch>[] = [
    {
      key: "ref",
      label: tr("Ref"),
      render: (r) => (
        <span className="num font-medium text-foreground">
          {r.doc_number || r.ref || tr("Not yet numbered")}
        </span>
      ),
    },
    {
      key: "open_balance",
      label: trc("Open", "amount"),
      className: "num text-right",
      render: (r) => money(r.open_balance, r.currency),
    },
    {
      key: "days_to_window",
      label: trc("Window", "advance"),
      render: (r) => <WindowPill days={r.days_to_window} aged={r.is_aged} />,
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setSelected(r.regie_advance_id)}
          >
            {tr("Manage")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className={shell}>
      {/* Cash Advances (Avances à justifier) since the Transact restructure
          (D11, TRX-23): "advance" means one thing, money handed to a person
          that receipts must justify. The table and API keep `regie`. */}
      <PageHeader
        eyebrow={<HubCrumb area="Payments" to="/payments" />}
        title={tr("Cash Advances")}
        description={tr("Cash paid out by a payment request marked as a cash advance, its justification and its ageing.")}
        action={
          can("create") && (
            <AccessLink
              to={CASH_REQUEST_BASE}
              className="text-sm font-medium text-primary-ink underline-offset-2 hover:underline"
            >
              {tr("New Payment Request")}
            </AccessLink>
          )
        }
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Held by Staff")} value={money(advKpis.data?.held)} />
        <KpiTile
          label={tr("Overdue")}
          value={money(advKpis.data?.overdue)}
          tone={Number(advKpis.data?.overdue_count) > 0 ? "bad" : undefined}
        />
        <KpiTile
          label={tr("Due This Week")}
          value={money(advKpis.data?.due_this_week)}
          tone={Number(advKpis.data?.due_this_week_count) > 0 ? "warn" : undefined}
        />
        <KpiTile
          label={tr("To Check")}
          value={num(advKpis.data?.claims_to_check ?? 0)}
          tone={Number(advKpis.data?.claims_to_check) > 0 ? "warn" : undefined}
        />
      </KpiRow>

      <MyAdvances onManage={(id) => setSelected(id)} />

      {watchRows.length > 0 && (
        <Panel
          title={tr("Ageing Watchlist")}
          subtitle={tr(
            "Open advances at or near the end of their own policy window. Chase these before they are reclassified to 4211.",
          )}
          className="mb-4"
        >
          <DataList
            columns={watchColumns}
            rows={watchRows}
            error={watchError}
            loading={watchLoading}
            rowKey={(r) => r.regie_advance_id}
            empty={{ title: tr("Nothing due") }}
          />
        </Panel>
      )}

      <DataList
        {...list.table}
        columns={columns}
        rowKey={(r) => r.regie_advance_id}
        onRowClick={(r) => setSelected(r.regie_advance_id)}
        highlightRowKey={selected || list.focusId}
        empty={{
          title: tr("No advances"),
          hint: tr("A cash advance is paid out by disbursing a payment request marked as one."),
        }}
      />

      {selected && (
        <Modal
          open
          size="wide"
          onClose={() => setSelected(null)}
          title={tr("Régie Advance")}
          description={tr(
            "Balance, retirement ledger, and the actions this advance's state allows.",
          )}
        >
          <RegieDetail advanceId={selected} onChanged={refreshAll} />
        </Modal>
      )}
    </section>
  );
}
