/**
 * Chart of accounts (MOD-58) — SYSCOHADA/OHADA statutory chart. Class filter chips,
 * search, and sub-account create/edit. Read-heavy master screen on the locked kit;
 * accents resolve to --primary (settings-driven).
 *
 * PHASE 5 — this is the reference screen for the wide-table work, because it is
 * the shape the whole thing was built for: the seeded statutory chart is ~800
 * rows across seven columns, and the code in column 0 is the only thing that
 * identifies a row. So it gets all four affordances — a sticky heading, a frozen
 * code column, a column-visibility menu, and a selection that exports.
 */
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { RowActions } from "@/components/ui/row-actions";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { withClears } from "@/lib/clear-on-edit";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill } from "@/components/ui/pill";
import { ColumnsMenu, BulkBar } from "@/components/ui/table-controls";
import { useColumnVisibility } from "@/lib/use-column-visibility";
import { useRowSelection } from "@/lib/use-row-selection";
import { exportCsv } from "@/lib/export-csv";
import { useListOrder } from "@/lib/list-order";
import { useList, errMsg } from "@/lib/use-resource";
import { num } from "@/lib/format";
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
  const isNew = row === null;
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
      title={isNew ? "New Account" : `Edit ${row!.code}`}
      description="Only leaf/detail accounts are postable; 4731 / 706 / 707 require an operations file."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Code")} required>
            <Input
              value={f.code}
              onChange={(e) => set("code", e.target.value)}
              disabled={!isNew}
              className="num"
              placeholder="706100"
            />
          </Field>
          <Field label="Parent Code">
            <Input
              value={f.parent_code}
              onChange={(e) => set("parent_code", e.target.value)}
              className="num"
              placeholder="706"
            />
          </Field>
          <Field label={tr("Label (FR)")} required className="sm:col-span-2">
            <Input
              value={f.label_fr}
              onChange={(e) => set("label_fr", e.target.value)}
            />
          </Field>
          <Field label="Label (EN)" className="sm:col-span-2">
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
                  {k} — {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Normal Balance" required>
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
            Postable (leaf account)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.requires_analytic}
              onChange={(e) => set("requires_analytic", e.target.checked)}
            />{" "}
            Requires analytic (dossier)
          </label>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !(f.code && f.label_fr)}
          onCancel={onClose}
          saveLabel={isNew ? "Create account" : "Save changes"}
        />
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
  const [q, setQ] = React.useState("");
  const [klass, setKlass] = React.useState<number | "ALL">("ALL");
  const accounts = React.useMemo(() => rows || [], [rows]);

  const classCounts = React.useMemo(() => {
    const m: Record<string, number> = {};
    accounts.forEach((a) => {
      m[a.class] = (m[a.class] || 0) + 1;
    });
    return m;
  }, [accounts]);

  const filtered = React.useMemo(
    () =>
      accounts.filter((a) => {
        if (klass !== "ALL" && a.class !== klass) return false;
        if (!q.trim()) return true;
        const hay = `${a.code} ${a.label_fr} ${a.label_en || ""}`.toLowerCase();
        return hay.includes(q.trim().toLowerCase());
      }),
    [accounts, klass, q],
  );

  // Selection is scoped to `filtered`, so narrowing to Class 6 narrows what
  // "Export selected" acts on — see useRowSelection for why that matters.
  const selection = useRowSelection(filtered, (a) => a.code);

  const allColumns: Column<api.Account>[] = [
    {
      key: "code",
      label: "Code",
      sort: "code",
      sortAs: "name",
      render: (a) => (
        <span className="num font-medium text-foreground">{a.code}</span>
      ),
    },
    { key: "label", label: "Label", render: (a) => a.label_fr },
    {
      key: "class",
      label: "Class",
      render: (a) => (
        <Pill tone="mute">
          {a.class} · {CLASS_NAMES[a.class] || ""}
        </Pill>
      ),
    },
    {
      key: "normal_balance",
      label: "Bal",
      render: (a) => <span className="num">{a.normal_balance}</span>,
    },
    {
      key: "is_postable",
      label: "Postable",
      render: (a) =>
        a.is_postable ? (
          <Pill tone="ok">{tr("Postable")}</Pill>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "requires_analytic",
      label: "Analytic",
      render: (a) =>
        a.requires_analytic ? (
          <Pill tone="warn">{tr("File")}</Pill>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "_a",
      label: "",
      // PATCH /chart-of-accounts/:code is MOD-06 `edit`.
      render: (a) =>
        can("edit") ? (
          // <RowActions> rather than the hand-rolled click shield these five
          // screens carried: it is the same six lines, and it is also where the
          // row-action button height is bounded so the row honours the density
          // preference (Phase 5).
          <RowActions>
            <Button size="sm" variant="ghost" onClick={() => setEditing(a)}>
              Edit
            </Button>
          </RowActions>
        ) : null,
    },
  ];

  // Code (column 0) and the actions cell are locked; the other five can be
  // hidden, and the choice is remembered for this browser under this key.
  const cols = useColumnVisibility("finance.chart-of-accounts", allColumns);

  const chips: (number | "ALL")[] = [
    "ALL",
    ...Object.keys(CLASS_NAMES)
      .map(Number)
      .filter((c) => (classCounts[c] || 0) > 0),
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Accounting" to="/accounting" />}
        title={tr("Chart of Accounts")}
        description="SYSCOHADA/OHADA statutory chart — postable leaves and analytic accounts."
        action={can("create") && <Button onClick={() => setEditing("new")}>{tr("New Account")}</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Accounts")} value={num(accounts.length)} />
        <KpiTile
          label={tr("Postable")}
          value={num(accounts.filter((a) => a.is_postable).length)}
        />
        <KpiTile
          label="Analytic"
          value={num(accounts.filter((a) => a.requires_analytic).length)}
        />
      </KpiRow>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="chips">
          {chips.map((c) => {
            const on = klass === c;
            return (
              <button
                key={String(c)}
                onClick={() => setKlass(c)}
                className={`chip ${on ? "on" : ""}`}
              >
                {c === "ALL" ? "All" : `Class ${c}`}{" "}
                <span className="ct num">
                  {c === "ALL" ? accounts.length : (classCounts[c] ?? 0)}
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <ColumnsMenu state={cols} />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search code or label…"
            className="w-full max-w-xs"
          />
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
        empty={{
          title: "No accounts",
          hint: "The statutory chart seeds on tenant bootstrap; add sub-accounts here.",
        }}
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
            Export selected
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
