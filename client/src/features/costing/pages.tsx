/**
 * Costing screens (Wave 3) — costing sheets, cost tracking (actuals), cash
 * requests, régie d'avance. Locked shared kit; line editors kept minimal.
 */
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import * as React from "react";
import { useNavigate, Link } from "react-router-dom";
import { HubTabs, HubCrumb } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { DocButton } from "@/components/doc-button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { useToast } from "@/components/ui/toast";
import { ErrorState, EmptyState } from "@/components/ui/states";
import { ApiError } from "@/lib/api-client";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill, type Tone } from "@/components/ui/pill";
import { Chips } from "@/components/ui/chips";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { exportCsv } from "@/lib/export-csv";
import { cn } from "@/lib/cn";
import { RowActions } from "@/components/ui/row-actions";
import { Panel } from "@/components/ui/panel";
import { RegieDetail, MyAdvances, WindowPill, regieTone } from "./regie-detail";
import {
  DisburseForm,
  JustifyForm,
  CashRequestActions,
} from "./cash-request-actions";
import {
  CASH_REQUEST_BASE,
  statusLabel as cashStatusLabel,
  statusTone as cashStatusTone,
} from "./cash-request-model";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useDossierRef, useDossierRefs, refOf } from "@/lib/use-dossier-refs";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { money, money0, num, dateFmt, todayISO } from "@/lib/format";
import { reportActionError } from "@/lib/action-error";
import type { Entity } from "@/lib/masterdata-api";
import { listCurrencies } from "@/lib/masterdata-api";
import { DictionaryFinder } from "@/components/dictionary-finder";
import * as api from "@/lib/costing-api";
import { useDebounced } from "@/lib/use-debounced";
// The worksheet owns the route and the status vocabulary; the register links
// into it rather than keeping a second copy of either.
import { COSTING_BASE, statusLabel } from "./costing-model";
import { CostingSheet360Modal } from "./costing-sheet-360";
import { CashRequest360Modal } from "./cash-request-360";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import type { SigningProof } from "@/lib/signing-proof";
import { useRecordOpener, recordPath, recordSheetPath } from "@/lib/record-360";
import { isDesktopNow } from "@/lib/use-media-query";
import { useCan } from "@/lib/route-access";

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
 * price against. This asks only what the sheet cannot derive: which file, in
 * which currency, and who validates it.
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
  // The picked file itself, for the rate-provider hint below — resolved from
  // the id rather than looked up in a clamped list of fifty (13930).
  const { rows: users } = useList<{
    user_id: string;
    full_name?: string | null;
    email?: string;
  }>("/costings/validators");
  const currencies = useResource(() => listCurrencies(), []);
  const [dossierId, setDossierId] = React.useState("");
  const [currency, setCurrency] = React.useState("XAF");
  const [validatorId, setValidatorId] = React.useState("");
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
        "What this operations file will cost us. Charges are added on the worksheet — Suggest loads the standard set for the file's service.",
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
              validator_id: validatorId || undefined,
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
        <Field label={tr("Operations File")} required>
          <OperationsFilePicker
            label={tr("Operations file")}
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
                "No carrier confirmed on this file yet — suggested charges will fall back to each item's default rate.",
              )}
            </p>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Currency")}
            hint={tr("The rate to XAF is taken from Currencies.")}
          >
            <Select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {(currencies.data || [])
                .filter((c) => c.is_active !== false)
                .map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name ? `${c.code} — ${c.name}` : c.code}
                  </option>
                ))}
            </Select>
          </Field>
          <Field
            label={tr("Validator")}
            hint={tr("Who this sheet is submitted to")}
          >
            <Select
              value={validatorId}
              onChange={(e) => setValidatorId(e.target.value)}
            >
              <option value="">—</option>
              {(users || []).map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.full_name || u.email || u.user_id.slice(0, 8)}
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
                {tr("Open existing costing")}
              </Button>
            }
          >
            <p>
              <span className="num font-medium text-foreground">
                {existing.doc_number || `${existing.costing_id.slice(0, 8)}…`}
              </span>
              {existing.status ? ` · ${statusLabel(existing.status)}` : ""}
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
            existing ? tr("Open existing costing") : tr("Open worksheet")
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

  const list = useResource(() => api.listCostings(query), [qs]);
  const kpis = useResource(() => api.costingKpis(query), [qs]);
  const rows = list.data;

  const navigate = useNavigate();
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
          {r.doc_number || tr("Draft — unnumbered")}
        </span>
      ),
    },
    {
      key: "file",
      label: tr("File"),
      // ENG-04: a sheet priced for a request before any file shows the request.
      render: (r) => <span className="num">{r.dossier_ref || r.request_ref || "—"}</span>,
    },
    {
      key: "client",
      label: tr("Client"),
      render: (r) => r.client_name || "—",
    },
    {
      key: "service",
      label: tr("Service"),
      render: (r) => r.service_name_en || r.service_type_key || "—",
    },
    {
      key: "date",
      label: tr("Raised"),
      render: (r) => (r.created_at ? dateFmt(r.created_at) : "—"),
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
          "—"
        ),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={tone(r.status)}>{statusLabel(r.status)}</Pill>,
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title={tr("Costing")}
        description={tr(
          "What each operations file will cost us — HT / VAT / TTC. Pricing lives in the margin simulator and the quotation.",
        )}
        action={
          can("create") && <Button onClick={() => setCreating(true)}>{tr("New costing")}</Button>
        }
      />
      <HubTabs />

      {/* Counts and money over the WHOLE filter, not the page. */}
      <KpiRow>
        <KpiTile label={tr("Costings")} value={num(kpis.data?.total ?? 0)} />
        <KpiTile
          label={tr("To validate")}
          value={num(kpis.data?.to_validate ?? 0)}
        />
        <KpiTile
          label={tr("To approve")}
          value={num(kpis.data?.to_approve ?? 0)}
        />
        <KpiTile
          label={tr("Approved total")}
          value={money0(kpis.data?.total_ttc_xaf ?? 0)}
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
            placeholder={tr("CST-2026-0043, SLAS-2026-0001, FMA…")}
          />
        </Field>
        <Chips
          label={tr("Status")}
          value={status}
          options={[
            { value: "", label: tr("All") },
            { value: "DRAFT", label: tr("Draft") },
            { value: "SUBMITTED_FOR_VALIDATION", label: tr("To validate") },
            { value: "SUBMITTED_FOR_APPROVAL", label: tr("To approve") },
            { value: "APPROVED_LOCKED", label: tr("Approved") },
            { value: "UNLOCK_REQUESTED", label: tr("Unlock requested") },
            { value: "REJECTED", label: tr("Rejected") },
          ]}
          onChange={setStatus}
        />
      </div>

      <DataList
        columns={columns}
        rows={rows}
        error={list.error}
        loading={list.loading}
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
                {tr("New costing")}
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
          reference={sheetRecord?.doc_number}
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
        title="Cost Tracking"
        description="Actual costs booked against each file, vs the plan — and the advances funding them."
      />
      <HubTabs />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Chips
          label="Cost tracking tabs"
          value={tab}
          onChange={setTab}
          options={[
            { value: "summary", label: tr("Summary & balance") },
            { value: "actuals", label: tr("Actual costs") },
            { value: "advances", label: tr("Advances received") },
          ]}
        />
        {tab !== "summary" && (
          <div className="max-w-xs">
            <OperationsFilePicker
              label="Filter by operations file"
              placeholder="Select an operations file…"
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
            hint="Actual costs are recorded against one file at a time."
          />
        ))}
      {tab === "advances" &&
        (dossierId ? (
          <AdvancesTab dossierId={dossierId} />
        ) : (
          <EmptyState
            title={tr("Pick an operations file")}
            hint="A client advances money against the file; earmarking part of it to a cost item is optional."
          />
        ))}
    </section>
  );
}

/**
 * §3.4 — the master-ledger matrix: one row per file, categories as COLUMNS
 * derived from the dictionary (the legacy hardcoded 15 in PHP and matched by
 * array index — add a category there and you edit code; here you add a
 * dictionary item). TOTAL SPEND / TOTAL BALANCE close the row; Export ships
 * exactly what is on screen.
 */
function MatrixPanel() {
  const m = useResource(() => api.costMatrix(), []);
  const items = m.data?.items || [];
  const rows = m.data?.rows || [];

  function exportMatrix() {
    exportCsv<api.MatrixRow>({
      filename: "cost-tracking-matrix",
      columns: [
        { header: "File", value: (r) => r.ref || r.dossier_id },
        { header: "Client", value: (r) => r.client_name || "" },
        ...items.map((it) => ({
          header: it.code,
          value: (r: api.MatrixRow) =>
            r.cells[it.dictionary_item_id ?? "OTHER"] ?? 0,
        })),
        { header: "TOTAL SPEND", value: (r) => r.total_spend },
        { header: "Advance received", value: (r) => r.advance_received },
        { header: "TOTAL BALANCE", value: (r) => r.total_balance },
      ],
      rows,
    });
  }

  return (
    <Panel
      title={tr("Master Ledger")}
      subtitle="Files × cost items — columns grow with the dictionary, not a fixed list"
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
          hint="Record an actual cost against a file and the grid grows."
        />
      ) : (
        <Table sticky maxHeight="480px" density="compact" freezeFirstColumn>
          <THead>
            <TR>
              <TH>File</TH>
              {items.map((it) => (
                <TH
                  key={it.dictionary_item_id ?? "OTHER"}
                  className="text-right"
                >
                  {it.code}
                </TH>
              ))}
              <TH className="text-right">TOTAL SPEND</TH>
              <TH className="text-right">Advance</TH>
              <TH className="text-right">TOTAL BALANCE</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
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
                      {v ? money0(v) : "—"}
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
      key: "label",
      label: "Item",
      render: (r) => r.label || r.category || "—",
    },
    { key: "category", label: "Category" },
    { key: "entry_date", label: "Date", render: (r) => dateFmt(r.entry_date) },
    {
      key: "amount",
      label: "Amount",
      className: "num text-right",
      render: (r) => money(r.amount),
    },
  ];

  return (
    <>
      <KpiRow>
        {/* `budget`, not `planned_cost` — reconcile() returns
            { budget, actual, variance, variance_percent, over_budget }
            and this tile read two keys that have never existed, so it
            rendered empty for every dossier ever selected. */}
        <KpiTile label={tr("Budget")} value={money(rc.budget)} />
        <KpiTile label={tr("Actual")} value={money(rc.actual)} />
        <KpiTile
          label={tr("Variance")}
          value={money(rc.variance)}
          tone={rc.over_budget ? "bad" : "ok"}
        />
        <KpiTile
          label={tr("Advance received")}
          value={money(rc.advance_received)}
        />
        <KpiTile
          label={tr("Coverage")}
          value={
            rc.coverage_percent == null ? "—" : `${num(rc.coverage_percent)}%`
          }
        />
      </KpiRow>
      {can("create") && (
        <div className="mb-3 flex justify-end">
          <Button onClick={() => setSheetOpen(true)}>
            {tr("Record costs (sheet)")}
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
          title: "No cost entries",
          hint: "No actuals booked to this file yet.",
          action: can("create") ? (
            <Button onClick={() => setSheetOpen(true)}>
              {tr("Record costs (sheet)")}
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
 * §3.4 — fast multi-line entry. The legacy saved every category in one
 * transaction; making a user issue 15 round trips (and explain 7 half-saved
 * lines when the 8th fails) is the defect this closes: the whole sheet posts
 * atomically via POST /cost-tracking/bulk.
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
  const { rows: entities } = useList<Entity>("/entities");
  const [entityId, setEntityId] = React.useState("");
  const [entryDate, setEntryDate] = React.useState(todayISO());
  const [docRef, setDocRef] = React.useState("");
  type SheetLine = {
    dictionary_item_id: string | null;
    label: string;
    amount: string;
    is_disbursement: boolean;
  };
  const BLANK: SheetLine = {
    dictionary_item_id: null,
    label: "",
    amount: "",
    is_disbursement: false,
  };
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
        entity_id: entityId,
        entry_date: entryDate,
        source_doc_ref: docRef,
        lines: valid.map((r) => ({
          dictionary_item_id: r.dictionary_item_id || undefined,
          category: r.label.trim() || undefined,
          amount: Number(r.amount),
          is_disbursement: r.is_disbursement,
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
      title={tr("Record costs — sheet")}
      description="Every line posts to the ledger in ONE transaction — all or nothing, like the legacy sheet."
      size="lg"
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr("Entity")} required>
            <Select
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
            >
              <option value="">—</option>
              {(entities || []).map((en) => (
                <option key={en.entity_id} value={en.entity_id}>
                  {en.legal_name || en.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Date")} required>
            <DateField value={entryDate} onChange={setEntryDate} />
          </Field>
          <Field label={tr("Source Doc Ref")} required>
            <Input value={docRef} onChange={(e) => setDocRef(e.target.value)} />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="micro">{tr("Lines")}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setRows((rs) => [...rs, { ...BLANK }])}
            >
              + {tr("Add line")}
            </Button>
          </div>
          {rows.map((r, i) => (
            <div
              key={i}
              className="grid items-end gap-2 sm:grid-cols-[minmax(10rem,1fr)_8rem_auto_auto]"
            >
              <DictionaryFinder
                id={`bulk-line-${i}`}
                value={r.dictionary_item_id}
                valueLabel={r.label || null}
                onPick={(id, label) =>
                  setRow(i, { dictionary_item_id: id, label })
                }
                label={tr("Cost item")}
              />
              <Field label={tr("Amount")}>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  className="num text-right"
                  value={r.amount}
                  onChange={(e) => setRow(i, { amount: e.target.value })}
                />
              </Field>
              <label className="flex h-9 items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={r.is_disbursement}
                  onChange={(e) =>
                    setRow(i, { is_disbursement: e.target.checked })
                  }
                />
                {tr("Débours")}
              </label>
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
          {tr("Sheet total")}: {money(total)}
        </p>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={!entityId || !docRef || valid.length === 0 || busy}
          onCancel={onClose}
          saveLabel={tr("Post sheet")}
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
      <KpiRow>
        <KpiTile label={tr("Advances received")} value={money(received)} />
        <KpiTile
          label={tr("Earmarked to items")}
          value={money(earmarked)}
          hint="Optional — an advance funds the file either way"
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
          hint="Client advances are recorded in Finance; they appear here against the file."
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
                      {tr("Earmark to item")}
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
                      <Pill tone="blue">{al.item_code || "—"}</Pill>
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
  const [amount, setAmount] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const already = advance.allocations.reduce(
    (a, al) => a + Number(al.amount || 0),
    0,
  );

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
      title={tr("Earmark advance to a cost item")}
      description={`${money(advance.amount)} received — ${money(already)} already earmarked. The advance itself stays on the file; this only records what the client said the money is for.`}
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
          label={tr("Cost item")}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Amount")} required>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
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
  const rows = useResource<api.CostPortfolioRow[]>(
    () => api.costPortfolio(),
    [],
  );
  const kpis = useResource<api.CostPortfolioKpis>(
    () => api.costPortfolioKpis(),
    [],
  );
  const k = kpis.data;

  const cols: Column<api.CostPortfolioRow>[] = [
    {
      key: "ref",
      label: "File",
      render: (r) => (
        <span className="num font-medium text-foreground">{r.ref || "—"}</span>
      ),
    },
    {
      key: "client_name",
      label: "Client",
      render: (r) => r.client_name || "—",
    },
    {
      key: "budget",
      label: "Budget",
      className: "num text-right",
      render: (r) => money(r.budget),
    },
    {
      key: "actual",
      label: "Actual",
      className: "num text-right",
      render: (r) => money(r.actual),
    },
    {
      key: "variance",
      label: "Variance",
      className: "num text-right",
      render: (r) => (
        <span className={r.over_budget ? "text-bad" : undefined}>
          {money(r.variance)}
        </span>
      ),
    },
    {
      key: "advance_received",
      label: "Advanced",
      className: "num text-right",
      render: (r) => money(r.advance_received),
    },
    {
      key: "coverage_percent",
      label: "Coverage",
      className: "num text-right",
      // null means nothing has been spent yet — "0%" would read as "nothing is
      // covered" when the true answer is "there is nothing to cover".
      render: (r) =>
        r.coverage_percent == null ? "—" : `${num(r.coverage_percent)}%`,
    },
  ];

  return (
    <>
      <KpiRow>
        <KpiTile label={tr("Files tracked")} value={num(k?.files_tracked)} />
        <KpiTile
          label={tr("Over budget")}
          value={num(k?.over_budget)}
          tone={k && k.over_budget > 0 ? "bad" : "ok"}
        />
        <KpiTile label={tr("Total actual")} value={money(k?.total_actual)} />
        <KpiTile
          label={tr("Variance")}
          value={money(k?.total_variance)}
          tone={k && k.total_variance > 0 ? "bad" : "ok"}
        />
        <KpiTile
          label={tr("Coverage")}
          value={
            k?.overall_coverage_percent == null
              ? "—"
              : `${num(k.overall_coverage_percent)}%`
          }
        />
      </KpiRow>
      <DataList
        columns={cols}
        rows={rows.data}
        error={rows.error || kpis.error}
        loading={rows.loading}
        rowKey={(r) => r.dossier_id}
        empty={{
          title: "Nothing tracked yet",
          hint: "Files appear here once they have an approved costing or a booked actual.",
        }}
      />
    </>
  );
}

/* ═══════════════════ Cash requests ═══════════════════ */

/* ── The costing gate, inside the cash-request dialog (12774) ───────────────
 *
 * WHY THIS EXISTS. A cash request cannot be funded until its file's costing is
 * APPROVED_LOCKED (owner decision Q4: no money leaves without a costing). So a
 * requester whose sheet is sitting in somebody's queue is blocked by a PERSON —
 * and the dialog used to say nothing about who, offer nothing to do about it,
 * and make them leave the screen to find out.
 *
 * The owner's rule for this panel, verbatim: *"So there is not a blocker. all
 * should be done from within the cash request modal not having to leave."*
 * Every state below therefore ends in an action, not an apology:
 *
 *   no costing        → create one (the one deep link, because a costing is a
 *                       worksheet and not something to conjure from a dialog)
 *   DRAFT             → name a validator and submit it, here
 *   awaiting someone  → remind them, here — three times a day, no more
 *   APPROVED_LOCKED   → nothing to do; say so and get out of the way
 */
function CostingGatePanel({
  dossierId,
  gate,
  busy,
  users,
  onChanged,
}: {
  dossierId: string;
  gate: api.CostingGate | null;
  busy: boolean;
  users: { user_id: string; full_name?: string | null; email?: string }[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const [working, setWorking] = React.useState(false);
  const [validatorId, setValidatorId] = React.useState("");
  // Held locally so the count drops the instant a reminder is sent, without
  // waiting for the gate to be re-read.
  const [remaining, setRemaining] = React.useState<number | null>(null);

  React.useEffect(() => {
    setRemaining(null);
    setValidatorId("");
  }, [dossierId]);

  if (!dossierId) return null;
  if (busy && !gate) {
    return <p className="micro">{tr("Reading this file's budget…")}</p>;
  }

  const left = remaining ?? gate?.nudges_remaining ?? 0;
  const limit = gate?.nudge_limit ?? 3;

  async function run(what: () => Promise<unknown>, done: string) {
    setWorking(true);
    try {
      await what();
      toast.success(done);
      onChanged();
    } catch (err) {
      // Named where it happened rather than through the global banner: this is
      // a panel with three buttons on it, and "which one failed" is the whole
      // question.
      toast.error(errMsg(err));
    } finally {
      setWorking(false);
    }
  }

  /* ── 1. No costing on this file at all ──────────────────────────────── */
  if (!gate?.costing) {
    return (
      <Callout tone="warn" title={tr("This file has no costing yet")}>
        <p className="mb-2">
          {tr(
            "A cash request draws on an approved costing, so the file needs one before money can be released.",
          )}
        </p>
        <Link
          className="underline underline-offset-2"
          to={`${COSTING_BASE}?dossier_id=${dossierId}`}
        >
          {tr("Create the costing for this file")}
        </Link>
      </Callout>
    );
  }

  const c = gate.costing;
  const ref = c.doc_number || c.costing_id.slice(0, 8);

  /* ── 2. Approved: nothing to do ─────────────────────────────────────── */
  if (gate.can_fund) {
    return (
      <Callout tone="ok" title={`${tr("Budget approved")} · ${ref}`}>
        {c.total_ttc !== null
          ? `${tr("This file's costing is approved for")} ${money(c.total_ttc)}. ${tr("Its lines load into the worksheet.")}`
          : tr("Its lines load into the worksheet.")}
      </Callout>
    );
  }

  /* ── 3. A draft nobody has submitted ────────────────────────────────── */
  if (c.status === "DRAFT") {
    return (
      <Callout
        tone="warn"
        title={`${tr("The costing is still a draft")} · ${ref}`}
      >
        <p className="mb-2">
          {tr(
            "It has to be validated and approved before this request can be funded. You can send it on its way from here.",
          )}
        </p>
        {gate.needs_validator && (
          <Field label={tr("Validator")} hint={tr("Who the sheet goes to")}>
            <Select
              value={validatorId}
              onChange={(e) => setValidatorId(e.target.value)}
            >
              <option value="">—</option>
              {users.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.full_name || u.email || u.user_id.slice(0, 8)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Button
          type="button"
          size="sm"
          className="mt-2"
          loading={working}
          disabled={gate.needs_validator && !validatorId}
          onClick={() =>
            run(async () => {
              // Name the validator first when the sheet has none: the server
              // refuses SUBMIT_VALIDATION without one (NO_VALIDATOR), and a
              // button that fails for a reason we could have fixed is a bad one.
              if (gate.needs_validator && validatorId) {
                await api.updateCosting(c.costing_id, {
                  validator_id: validatorId,
                });
              }
              await api.setCostingStatus(c.costing_id, "SUBMIT_VALIDATION");
            }, tr("Costing submitted for validation"))
          }
        >
          {tr("Submit for validation")}
        </Button>
      </Callout>
    );
  }

  /* ── 4. Sitting in somebody's queue ─────────────────────────────────── */
  const who =
    gate.awaiting?.name ||
    gate.awaiting?.role_name ||
    (gate.stage === "VALIDATION" ? tr("the validator") : tr("the approver"));
  return (
    <Callout tone="warn" title={`${tr("Waiting on")} ${who} · ${ref}`}>
      <p className="mb-2">
        {gate.stage === "VALIDATION"
          ? tr("The costing has been submitted and is waiting to be validated.")
          : tr("The costing has been validated and is waiting for approval.")}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          loading={working}
          disabled={left <= 0}
          onClick={() =>
            run(async () => {
              const r = await api.nudgeCosting(c.costing_id);
              setRemaining(r.nudges_remaining);
            }, tr("Reminder sent"))
          }
        >
          {tr("Send a reminder")}
        </Button>
        {/* The owner's ceiling, stated before the press and not only after it:
            "Show how many more times they have please." */}
        <span className="micro">
          {left > 0
            ? `${left} ${left === 1 ? tr("reminder") : tr("reminders")} ${tr("left today")} (${tr("max")} ${limit})`
            : tr("No reminders left today — the count resets tomorrow.")}
        </span>
      </div>
    </Callout>
  );
}

/**
 * START a cash request — the CONTEXT only, never its money.
 *
 * ── WHY THERE IS NO LINE EDITOR HERE ANY MORE ──────────────────────────────
 *
 * There was one, and it was the pre-revamp shape: a "Budget line" dropdown
 * over the whole financial dictionary, a free Budget box, a VAT box and a
 * justification tick. On an OPS request every one of those is a line the
 * server will refuse — 12771's `assertFundable` demands that each line name a
 * `costing_line_id` (owner decision Q4: no money leaves without a costing), so
 * a hand-typed line can be saved as a draft and can never be submitted. The
 * dialog was inviting people to fill in a form whose contents were unusable.
 *
 * The lines come from the BUDGET now, on the worksheet, where the Budget /
 * Claimed / Remaining columns can show what each claim does to the file. This
 * dialog names the file, the costing, the beneficiary and how the money leaves
 * — and then gets out of the way.
 */
function CashRequestForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string, loadFailed: string | null) => void;
}) {
  const { rows: validatorUsers } = useList<{
    user_id: string;
    full_name?: string | null;
    email?: string;
  }>("/costings/validators");
  const [dossierId, setDossierId] = React.useState("");
  // 10720: the legacy cash request carried beneficiary + an OPS/OVH context —
  // OPS requires an operations file, OVH requires a cost centre + justification.
  const [category, setCategory] = React.useState<"OPS" | "OVH">("OPS");
  /*
   * THE FILE DECIDES THE COSTING. There is no picker (12774).
   *
   * There was one, and it listed every costing in the tenant — unfiltered, so a
   * request against file A could be pointed at file B's budget, and the user
   * was asked to choose from a list in which almost every entry was wrong. A
   * file has one live costing; resolving it is the software's job.
   *
   * The same call answers what the sheet's STATE is and who is holding it, so
   * the panel below can offer the way forward instead of a dead end.
   */
  const [gate, setGate] = React.useState<api.CostingGate | null>(null);
  const [gateBusy, setGateBusy] = React.useState(false);
  const loadGate = React.useCallback(async () => {
    if (!dossierId) {
      setGate(null);
      return;
    }
    setGateBusy(true);
    try {
      setGate(await api.costingGate(dossierId));
    } catch (err) {
      // The gate is advisory on this screen — the server re-checks every rule
      // it describes. A file whose gate cannot be read must still be pickable.
      setGate(null);
      reportActionError(err);
    } finally {
      setGateBusy(false);
    }
  }, [dossierId]);
  React.useEffect(() => {
    void loadGate();
  }, [loadGate]);
  // The resolved costing IS the request's costing; nothing else can set it.
  const costingId = gate?.costing?.costing_id || "";
  const [beneficiary, setBeneficiary] = React.useState("");
  const [costCenter, setCostCenter] = React.useState("");
  const [overheadJustification, setOverheadJustification] = React.useState("");
  const [remarks, setRemarks] = React.useState("");
  // §3.5 — how the money leaves (legacy :499). Each method carries its own
  // required fields (:505-514); the server refuses submission without one.
  const [method, setMethod] = React.useState<"" | api.DisbursementMethod>("");
  const [details, setDetails] = React.useState<Record<string, string>>({});
  const setDetail = (k: string, v: string) =>
    setDetails((d) => ({ ...d, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.createCashRequest({
        dossier_id: category === "OPS" ? dossierId || undefined : undefined,
        costing_id: costingId || undefined,
        category,
        beneficiary: beneficiary || undefined,
        cost_center: category === "OVH" ? costCenter || undefined : undefined,
        overhead_justification:
          category === "OVH" ? overheadJustification || undefined : undefined,
        remarks: remarks || undefined,
        disbursement_method: method || undefined,
        disbursement_details: method ? details : undefined,
      });
      /*
       * The budget, pulled in immediately (owner decision Q10: "lines arrive on
       * file pick"). So the worksheet opens POPULATED — the three costing lines
       * already there, defaulted to what each has left — rather than empty with
       * a button on it.
       *
       * A failure here is reported, never swallowed, but it does not undo the
       * request: an unapproved or fully-claimed costing is a real answer the
       * requester needs to read, and the worksheet is where they read it, next
       * to the "Load from budget" button that retries.
       */
      let loadFailed: string | null = null;
      if (created.cash_request_id && costingId && category === "OPS") {
        try {
          await api.importCostingLines(created.cash_request_id);
        } catch (err) {
          loadFailed = errMsg(err);
        }
      }
      onCreated(created.cash_request_id, loadFailed);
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
      size="lg"
      title="New Cash Request"
      description="Request an advance against an operations file budget."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Category")}>
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value as "OPS" | "OVH")}
            >
              <option value="OPS">Operations</option>
              <option value="OVH">Overhead</option>
            </Select>
          </Field>
          <Field label={tr("Beneficiary")}>
            <Input
              value={beneficiary}
              onChange={(e) => setBeneficiary(e.target.value)}
              placeholder="Who is paid"
            />
          </Field>
          {category === "OPS" ? (
            <>
              <OperationsFilePicker
                label={tr("Operations file")}
                value={dossierId || null}
                onSelect={(picked) => setDossierId(picked.dossier_id)}
                onClear={() => setDossierId("")}
              />
              {/* The costing is RESOLVED from the file, never picked from a
                  list — see CostingGatePanel. */}
              <CostingGatePanel
                dossierId={dossierId}
                gate={gate}
                busy={gateBusy}
                users={validatorUsers || []}
                onChanged={loadGate}
              />
            </>
          ) : (
            <>
              <Field label={tr("Cost Centre")}>
                <Input
                  value={costCenter}
                  onChange={(e) => setCostCenter(e.target.value)}
                />
              </Field>
              <Field label={tr("Justification")}>
                <Input
                  value={overheadJustification}
                  onChange={(e) => setOverheadJustification(e.target.value)}
                />
              </Field>
            </>
          )}
        </div>
        <Field label={tr("Remarks")}>
          <Input
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Instructions that print on the request"
          />
        </Field>
        {/* §3.5 — the disbursement method and its conditional fields (legacy
            :499, :505-514). The server refuses submission without a method. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Disbursement Method")}
            hint="Required before the request can be submitted"
          >
            <Select
              value={method}
              onChange={(e) => {
                setMethod(e.target.value as "" | api.DisbursementMethod);
                setDetails({});
              }}
            >
              <option value="">—</option>
              <option value="CASH">Cash</option>
              <option value="BANK">Bank transfer</option>
              <option value="CHEQUE">Cheque</option>
              <option value="MOMO">Mobile money</option>
            </Select>
          </Field>
          {method === "BANK" && (
            <>
              <Field label={tr("Bank Name")} required>
                <Input
                  value={details.bank_name || ""}
                  onChange={(e) => setDetail("bank_name", e.target.value)}
                />
              </Field>
              <Field label={tr("Account Number")} required>
                <Input
                  value={details.account_number || ""}
                  onChange={(e) => setDetail("account_number", e.target.value)}
                />
              </Field>
              <Field label={tr("Account Name")} required>
                <Input
                  value={details.account_name || ""}
                  onChange={(e) => setDetail("account_name", e.target.value)}
                />
              </Field>
            </>
          )}
          {method === "MOMO" && (
            <>
              <Field label={tr("MoMo Number")} required>
                <Input
                  value={details.momo_number || ""}
                  onChange={(e) => setDetail("momo_number", e.target.value)}
                />
              </Field>
              <Field label={tr("Network")} required>
                <Select
                  value={details.network || ""}
                  onChange={(e) => setDetail("network", e.target.value)}
                >
                  <option value="">—</option>
                  <option value="MTN">MTN</option>
                  <option value="ORANGE">ORANGE</option>
                </Select>
              </Field>
            </>
          )}
          {method === "CHEQUE" && (
            <Field label={tr("Cheque Number")} required>
              <Input
                value={details.cheque_number || ""}
                onChange={(e) => setDetail("cheque_number", e.target.value)}
              />
            </Field>
          )}
        </div>

        {/* Where the money comes from is decided on the WORKSHEET, against the
            budget — see the note on this component. This dialog ends here. */}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy}
          onCancel={onClose}
          saveLabel="Create & open worksheet"
        />
      </form>
    </Modal>
  );
}

export function CashRequestsPage() {
  const can = useCan("MOD-49");
  const navigate = useNavigate();
  const { rows, error, loading, reload } =
    useList<api.CashRequest>("/cash-requests");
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
      label: "Ref",
      // The reference is a LINK. A request awaiting a decision has to be
      // openable from the row it is read on — the same fix 12766 made for the
      // costing, whose reference was shown everywhere and clickable nowhere.
      render: (r) => (
        <Link
          className="num font-medium text-foreground underline-offset-2 hover:underline"
          to={`${CASH_REQUEST_BASE}/${r.cash_request_id}`}
        >
          {r.doc_number || r.ref || r.cash_request_id?.slice(0, 8) || "—"}
        </Link>
      ),
    },
    {
      key: "dossier_id",
      label: "File",
      render: (r) => refOf(r.dossier_id ? dossierById.get(r.dossier_id) : null),
    },
    {
      key: "beneficiary",
      label: "Beneficiary",
      render: (r) => r.beneficiary || "—",
    },
    {
      key: "category",
      label: "Type",
      render: (r) => (r.category ? <Pill tone="mute">{r.category}</Pill> : "—"),
    },
    {
      key: "total_budget",
      label: "Budget",
      className: "num text-right",
      render: (r) => money(r.total_budget),
    },
    {
      key: "status",
      label: "Status",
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
            title={r.ref || `Cash request ${r.cash_request_id.slice(0, 8)}`}
            label={tr("View")}
          />
          {r.status === "DRAFT" && can("edit") && (
            <Button
              size="sm"
              variant="outline"
              loading={busyId === r.cash_request_id}
              onClick={() => importCosting(r)}
              title="Import Budget Lines from the Approved Costing"
            >
              Import costing
            </Button>
          )}
          <CashRequestActions
            request={r}
            busy={busyId === r.cash_request_id}
            onTransition={(to) => moveCr(r, to)}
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
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title="Cash Requests"
        description="Advances requested against operations file budgets."
        action={
          can("create") && <Button onClick={() => setOpen(true)}>{tr("New request")}</Button>
        }
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Requests")} value={num(kpis.data?.total)} />
        <KpiTile
          label={tr("To validate")}
          value={num(kpis.data?.to_validate)}
        />
        <KpiTile label={tr("To approve")} value={num(kpis.data?.to_approve)} />
        <KpiTile
          label={tr("To disburse")}
          value={num(kpis.data?.to_disburse)}
        />
        {/* The one figure a count cannot give: approved money not yet paid. */}
        <KpiTile
          label={tr("Outstanding")}
          value={money(kpis.data?.outstanding_xaf)}
          tone={Number(kpis.data?.outstanding_xaf) > 0 ? "warn" : undefined}
        />
      </KpiRow>
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.cash_request_id}
        // The whole row opens the worksheet, exactly as the costing register
        // above does. The reference cell has been a link since 12771, but a
        // register whose rows are inert while its neighbour's are clickable
        // teaches people the detail screen does not exist — which is precisely
        // what happened.
        onRowClick={openCashRequest}
        empty={{
          title: "No cash requests",
          hint: "Request an advance for an operations file.",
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
          onSaved={reload}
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

function RegieForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const { rows: entities } = useList<Entity>("/entities");
  const [f, setF] = React.useState({
    entity_id: "",
    amount: "",
    source_doc_ref: "",
    entry_date: todayISO(),
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.issueRegie({
        entity_id: f.entity_id,
        amount: Number(f.amount),
        source_doc_ref: f.source_doc_ref,
        entry_date: f.entry_date,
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
      title="Issue régie advance"
      description="Cash float issued to a holder; ages back to the client if unjustified."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select
              value={f.entity_id}
              onChange={(e) => set("entity_id", e.target.value)}
            >
              <option value="">—</option>
              {(entities || []).map((en) => (
                <option key={en.entity_id} value={en.entity_id}>
                  {en.legal_name || en.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Amount")} required>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.amount}
              onChange={(e) => set("amount", e.target.value)}
            />
          </Field>
          <Field label={tr("Source Doc Ref")} required>
            <Input
              value={f.source_doc_ref}
              onChange={(e) => set("source_doc_ref", e.target.value)}
            />
          </Field>
          <Field label={tr("Date")} required>
            <DateField
              value={f.entry_date}
              onChange={(iso) => set("entry_date", iso)}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={
            !f.entity_id || f.amount === "" || !f.source_doc_ref || busy
          }
          onCancel={onClose}
          saveLabel="Issue advance"
        />
      </form>
    </Modal>
  );
}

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
  const { rows, error, loading, reload } = useList<api.Regie>("/regie");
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
  const [open, setOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<string | null>(null);
  const list = rows || [];
  const watchRows = watch || [];
  const aged = watchRows.filter((w) => w.is_aged);

  const refreshAll = () => {
    reload();
    reloadWatch();
  };

  const columns: Column<api.Regie>[] = [
    {
      key: "ref",
      label: "Ref",
      render: (r) => (
        <span className="num font-medium text-foreground">
          {r.doc_number || r.ref || r.regie_advance_id?.slice(0, 8) || "—"}
        </span>
      ),
    },
    {
      key: "amount",
      label: "Amount",
      className: "num text-right",
      render: (r) => money(r.amount, r.currency),
    },
    {
      key: "status",
      label: "Status",
      render: (r) => {
        const st = r.state ?? r.status;
        return st ? <Pill tone={regieTone(st)}>{st}</Pill> : "—";
      },
    },
    {
      key: "issued_on",
      label: "Issued",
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
            title={`Régie ${r.regie_advance_id.slice(0, 8)}`}
            label={tr("View")}
          />
        </div>
      ),
    },
  ];

  const watchColumns: Column<api.RegieWatch>[] = [
    {
      key: "ref",
      label: "Ref",
      render: (r) => (
        <span className="num font-medium text-foreground">
          {r.doc_number || r.ref || r.regie_advance_id?.slice(0, 8) || "—"}
        </span>
      ),
    },
    {
      key: "open_balance",
      label: "Open",
      className: "num text-right",
      render: (r) => money(r.open_balance, r.currency),
    },
    {
      key: "days_to_window",
      label: "Window",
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
      {/* The OHADA name for the instrument, used verbatim as the page name.
          §3.18 does not title-case French, and "Régie D'avance" is not a
          spelling of it that exists. The marker goes on the line ABOVE the
          component: exempt() reads that line and the one it is on, nothing
          further up. */}
      {/* @prose:keep french-term */}
      <PageHeader
        eyebrow={<HubCrumb area="Costing" to="/costing" />}
        title="Régie d'avance"
        description="Cash advances (floats), their justification and their ageing."
        action={can("create") && <Button onClick={() => setOpen(true)}>Issue advance</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Advances")} value={num(list.length)} />
        <KpiTile
          label="Total float"
          value={money(list.reduce((s, r) => s + (Number(r.amount) || 0), 0))}
        />
        <KpiTile
          label={tr("Open (watchlist)")}
          value={money(
            watchRows.reduce((s, r) => s + (Number(r.open_balance) || 0), 0),
          )}
        />
        <KpiTile
          label={tr("Aged")}
          value={num(aged.length)}
          tone={aged.length > 0 ? "bad" : "accent"}
        />
      </KpiRow>

      <MyAdvances onManage={(id) => setSelected(id)} />

      {watchRows.length > 0 && (
        <Panel
          title={tr("Ageing Watchlist")}
          subtitle={tr(
            "Open advances at or near their own policy window — chase these before they reclassify to 4211.",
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
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.regie_advance_id}
        onRowClick={(r) => setSelected(r.regie_advance_id)}
        highlightRowKey={selected || undefined}
        empty={{
          title: "No advances",
          hint: "Issue a cash advance to a holder.",
        }}
      />

      {open && (
        <RegieForm onClose={() => setOpen(false)} onSaved={refreshAll} />
      )}
      {selected && (
        <Modal
          open
          size="wide"
          onClose={() => setSelected(null)}
          title={tr("Régie advance")}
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
