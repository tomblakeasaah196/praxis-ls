/**
 * Chart of accounts (MOD-58) — SYSCOHADA/OHADA statutory chart. Class filter chips,
 * search, and sub-account create/edit. Read-heavy master screen on the locked kit;
 * accents resolve to --primary (settings-driven).
 *
 * The row carries no button (APP-51): pressing it opens the account, to change for
 * whoever may (MOD-06 `edit`), to read for everybody else. The totals above the
 * list, the classes and the search narrow it, and are kept in the address. The
 * chart is read whole, because choosing and exporting work on all of it.
 *
 * PHASE 5 — this is the reference screen for the wide-table work, because it is
 * the shape the whole thing was built for: the seeded statutory chart is ~800
 * rows across seven columns, and the code in column 0 is the only thing that
 * identifies a row. So it gets all four affordances — a sticky heading, a frozen
 * code column, a column-visibility menu, and a selection that exports.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { withClears } from "@/lib/clear-on-edit";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { Pill } from "@/components/ui/pill";
import { ColumnsMenu, BulkBar } from "@/components/ui/table-controls";
import { useColumnVisibility } from "@/lib/use-column-visibility";
import { useRowSelection } from "@/lib/use-row-selection";
import { exportCsv } from "@/lib/export-csv";
import { useListOrder } from "@/lib/list-order";
import { useList, errMsg } from "@/lib/use-resource";
import { useListFilters } from "@/lib/use-list-filters";
import * as api from "@/lib/finance-api";
import { useCan } from "@/lib/route-access";

const shell = pageShell.wide;
const CLASS_NAMES: Record<number, string> = {
  1: "Equity & liabilities",
  2: "Fixed assets",
  3: "Inventory",
  4: "Third parties",
  5: "Treasury",
  6: "Expenses",
  7: "Revenue",
  8: "Special",
  9: "Analytic",
};

function AccountForm({
  row,
  onClose,
  onSaved,
}: {
  row: api.Account | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const can = useCan("MOD-06");
  const isNew = row === null;
  // PATCH /chart-of-accounts/:code is MOD-06 `edit`; a new one is `create`.
  const mayWrite = can(isNew ? "create" : "edit");
  const [f, setF] = React.useState({
    code: row?.code ?? "",
    parent_code: row?.parent_code ?? "",
    label_fr: row?.label_fr ?? "",
    label_en: row?.label_en ?? "",
    klass: row?.class != null ? String(row.class) : "6",
    normal_balance: row?.normal_balance ?? "D",
    is_postable: row?.is_postable ?? true,
    requires_analytic: row?.requires_analytic ?? false,
  });
  const set = (k: string, v: string | boolean) =>
    setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (isNew) {
        await api.createAccount({
          code: f.code,
          parent_code: f.parent_code || undefined,
          label_fr: f.label_fr,
          label_en: f.label_en || undefined,
          class: Number(f.klass),
          normal_balance: f.normal_balance as "D" | "C",
          is_postable: f.is_postable,
          requires_analytic: f.requires_analytic,
        });
      } else {
        // An emptied English label or parent is sent as null (never "",
        // which is not an account), or the PATCH would keep the old value.
        await api.updateAccount(
          row!.code,
          withClears(
            {
              label_fr: f.label_fr,
              label_en: f.label_en.trim() || undefined,
              normal_balance: f.normal_balance as "D" | "C",
              is_postable: f.is_postable,
              requires_analytic: f.requires_analytic,
              parent_code: f.parent_code.trim() || undefined,
            },
            row,
            ["label_en", "parent_code"],
          ),
        );
      }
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
      title={isNew ? tr("New Account") : tv("Account {{code}}", { code: row!.code })}
      description={tr("Entries are written on detail accounts only. 4731, 706 and 707 ask for an operations file.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        {/* To read, for a reader who may not change it. */}
        <fieldset disabled={!mayWrite} className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Code")} required>
            <Input
              value={f.code}
              onChange={(e) => set("code", e.target.value)}
              disabled={!isNew}
              className="num"
              placeholder="706100"
            />
          </Field>
          <Field label={tr("Parent Code")}>
            <Input
              value={f.parent_code}
              onChange={(e) => set("parent_code", e.target.value)}
              className="num"
              placeholder={isNew ? "706" : undefined}
            />
          </Field>
          <Field label={tr("Label (FR)")} required className="sm:col-span-2">
            <Input
              value={f.label_fr}
              onChange={(e) => set("label_fr", e.target.value)}
            />
          </Field>
          <Field label={tr("Label (EN)")} className="sm:col-span-2">
            <Input
              value={f.label_en}
              onChange={(e) => set("label_en", e.target.value)}
            />
          </Field>
          <Field label={tr("Class")} required>
            <Select
              value={f.klass}
              onChange={(e) => set("klass", e.target.value)}
              disabled={!isNew}
            >
              {Object.entries(CLASS_NAMES).map(([k, v]) => (
                <option key={k} value={k}>
                  {k} · {tr(v)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Normal Balance")} required>
            <Select
              value={f.normal_balance}
              onChange={(e) => set("normal_balance", e.target.value)}
            >
              <option value="D">{tr("Debit")}</option>
              <option value="C">{tr("Credit")}</option>
            </Select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.is_postable}
              onChange={(e) => set("is_postable", e.target.checked)}
            />{" "}
            {tr("Entries can be written on it")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.requires_analytic}
              onChange={(e) => set("requires_analytic", e.target.checked)}
            />{" "}
            {tr("It asks for an operations file")}
          </label>
        </fieldset>
        {error && <ErrorState message={error} />}
        {mayWrite ? (
          <FormButtons busy={busy} disabled={busy || !(f.code && f.label_fr)} onCancel={onClose} saveLabel={isNew ? tr("Create Account") : tr("Save Changes")} />
        ) : (
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              {tr("Close")}
            </Button>
          </div>
        )}
      </form>
    </Modal>
  );
}

export function ChartOfAccountsPage() {
  const can = useCan("MOD-06");
  const { sort, ...order } = useListOrder("/chart-of-accounts", "code");
  const { rows, error, loading, reload } =
    useList<api.Account>("/chart-of-accounts", { sort });
  const [editing, setEditing] = React.useState<api.Account | "new" | null>(
    null,
  );
  const find = useListFilters(["class", "show"]);
  const { q, class: klass, show } = find.asked;
  const accounts = React.useMemo(() => rows || [], [rows]);

  const found = React.useMemo(() => {
    const word = q.toLowerCase();
    return accounts.filter((a) => `${a.code} ${a.label_fr} ${a.label_en || ""}`.toLowerCase().includes(word));
  }, [accounts, q]);
  const inClass = (a: api.Account) => !klass || String(a.class) === klass;
  const kept = (a: api.Account, what: string) => (what === "postable" ? a.is_postable : what === "file" ? a.requires_analytic : true);
  const filtered = found.filter((a) => inClass(a) && kept(a, show));
  /** Each counts what the other filters keep, so one can be exchanged for the next. */
  const count = (what: string) => found.filter((a) => inClass(a) && kept(a, what)).length;
  const perClass = (c: string) => found.filter((a) => kept(a, show) && (!c || String(a.class) === c)).length;

  // Selection is scoped to `filtered`, so narrowing to Class 6 narrows what
  // "Export selected" acts on — see useRowSelection for why that matters.
  const selection = useRowSelection(filtered, (a) => a.code);

  const allColumns: Column<api.Account>[] = [
    {
      key: "code",
      label: tr("Code"),
      sort: "code",
      sortAs: "name",
      render: (a) => (
        <span className="num font-medium text-foreground">{a.code}</span>
      ),
    },
    { key: "label", label: tr("Label"), render: (a) => a.label_fr },
    {
      key: "class",
      label: tr("Class"),
      render: (a) => (
        <Pill tone="mute">
          {a.class} · {CLASS_NAMES[a.class] ? tr(CLASS_NAMES[a.class]) : ""}
        </Pill>
      ),
    },
    {
      key: "normal_balance",
      label: tr("Normal Balance"),
      render: (a) => <span className="num">{a.normal_balance}</span>,
    },
    {
      key: "is_postable",
      label: tr("Postable"),
      render: (a) =>
        a.is_postable ? (
          <Pill tone="ok">{tr("Postable")}</Pill>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "requires_analytic",
      label: tr("Operations File"),
      render: (a) =>
        a.requires_analytic ? (
          <Pill tone="warn">{tr("File")}</Pill>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ];

  // Code (column 0) is locked; the other five can be
  // hidden, and the choice is remembered for this browser under this key.
  const cols = useColumnVisibility("finance.chart-of-accounts", allColumns);

  const classes = ["", ...Object.keys(CLASS_NAMES).filter((c) => accounts.some((a) => String(a.class) === c))];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Accounting" to="/accounting" />}
        title={tr("Chart of Accounts")}
        description={tr("The accounts of the SYSCOHADA chart, and those opened under them.")}
        action={can("create") && <Button onClick={() => setEditing("new")}>{tr("New Account")}</Button>}
      />
      <HubTabs />
      <StateTiles
        value={show}
        onPick={(what) => find.set("show", what)}
        tiles={[
          { value: "", label: tr("All Accounts"), count: count("") },
          { value: "postable", label: trc("Postable", "accounts"), count: count("postable") },
          { value: "file", label: tr("Ask for a File"), count: count("file") },
        ]}
      />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="chips" role="group" aria-label={tr("Class")}>
          {classes.map((c) => (
            <button key={c} type="button" aria-pressed={klass === c} onClick={() => find.set("class", c)} className={`chip ${klass === c ? "on" : ""}`}>
              {c ? tv("Class {{n}}", { n: c }) : tr("All Classes")} <span className="ct num">{perClass(c)}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <ColumnsMenu state={cols} />
          <SearchField {...find.search} label={tr("Search accounts")} placeholder={tr("Search by code or label…")} className="w-full max-w-xs" />
        </div>
      </div>
      <DataList
        columns={cols.columns}
        rows={filtered}
        error={error}
        loading={loading}
        order={order}
        rowKey={(a) => a.code}
        onRowClick={(a) => setEditing(a)}
        selection={selection}
        selectionLabel={(a) => `${a.code} ${a.label_fr}`}
        // The chart is the longest table in the product and the code is the only
        // thing that identifies a row, so both affordances earn their keep here.
        sticky
        freezeFirstColumn
        empty={
          find.narrowed
            ? {
                title: tr("No Matching Accounts"),
                action: (
                  <Button variant="outline" onClick={find.clear}>
                    {tr("Clear Filters")}
                  </Button>
                ),
              }
            : { title: tr("No accounts yet"), hint: tr("The chart comes with the company. Open your own accounts under it here.") }
        }
      />
      <BulkBar
        count={selection.count}
        noun="account"
        onClear={selection.clear}
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              exportCsv({
                filename: "chart-of-accounts",
                // Exports what the account IS, not what the table happens to be
                // showing: a hidden column is a reading preference, and silently
                // dropping it from a file the user will open in Excel is the
                // kind of surprise that makes people distrust exports.
                columns: [
                  { header: "Code", value: (a) => a.code },
                  { header: "Parent", value: (a) => a.parent_code ?? "" },
                  { header: "Label (FR)", value: (a) => a.label_fr },
                  { header: "Label (EN)", value: (a) => a.label_en ?? "" },
                  { header: "Class", value: (a) => a.class },
                  { header: "Normal balance", value: (a) => a.normal_balance },
                  {
                    header: "Postable",
                    value: (a) => (a.is_postable ? "yes" : "no"),
                  },
                  {
                    header: "Requires analytic",
                    value: (a) => (a.requires_analytic ? "yes" : "no"),
                  },
                ],
                rows: selection.selectedRows,
              })
            }
          >
            {tr("Export Selected")}
          </Button>
        }
      />
      {editing !== null && (
        <AccountForm
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
    </section>
  );
}
