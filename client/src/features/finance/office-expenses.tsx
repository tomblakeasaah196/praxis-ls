/**
 * Office expenses (MOD-77) — review 16 Sep 2026 #37.
 *
 * ONE EXIT FOR MONEY (15530, BUILD_CONVENTIONS §1.1). This screen no longer
 * creates or posts an expense: posting one credited a treasury account
 * without a payment request, so the money left by a side door. New office
 * spend is an administrative payment request (Payments › Requests), paid by
 * Finance from a chosen account. What remains here is the history, and the
 * drafts recorded before the change, which can still be corrected or deleted.
 *
 * The office's own running costs: rent, electricity, internet, stationery,
 * cleaning. Recorded as DRAFT rows by whoever holds the bill, then POSTED to
 * the GL as a separate act (Dr the row's expense account / Cr treasury or
 * cash) by someone with the approve grant — the same maker-checker split cash
 * requests carry. A draft is editable and deletable; a posted row is history
 * and is corrected by reversing its journal entry.
 *
 * The expense ACCOUNT is picked per row from the tenant's postable chart
 * rather than derived from the category — the category is an analytics label,
 * and no hardcoded category→account map survives a tenant renumbering its
 * chart (the '521' lesson, documented in finance-accounts.js).
 */
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { RowActions } from "@/components/ui/row-actions";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Pill, type Tone } from "@/components/ui/pill";
import { useConfirm } from "@/components/ui/use-confirm";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { money, dateFmt, num, todayISO } from "@/lib/format";
import { enumLabel } from "@/lib/format";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/finance-api";
import { useOptions, optionLabel } from "./shared";
import { officeExpenseNotesPatch } from "./edit-patch";
import { useCan } from "@/lib/route-access";
import { AccessLink } from "@/components/ui/access-link";

const shell = pageShell.wide;
const tone = (s?: string | null): Tone =>
  String(s).toUpperCase() === "POSTED" ? "ok" : "mute";

/* ── create / edit (drafts only — the service refuses edits after posting) ── */
function ExpenseForm({
  row,
  onClose,
  onSaved,
}: {
  row: api.OfficeExpense;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { rows: entities } = useList<Entity>("/entities");
  const { opts: accounts } = useOptions(api.loadPostableAccounts, true);
  const [f, setF] = React.useState({
    entity_id: row?.entity_id ?? "",
    category: row?.category ?? "RENT",
    label: row?.label ?? "",
    expense_date: row?.expense_date?.slice(0, 10) ?? todayISO(),
    amount: row?.amount != null ? String(row.amount) : "",
    expense_coa: row?.expense_coa ?? "",
    notes: row?.notes ?? "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        category: f.category as api.OfficeExpenseCategory,
        label: f.label.trim(),
        expense_date: f.expense_date || undefined,
        amount: Number(f.amount),
        expense_coa: f.expense_coa,
        notes: f.notes.trim() || undefined,
      };
      // Emptied notes are sent as null so they clear.
      await api.updateOfficeExpense(row.office_expense_id, {
        ...body,
        ...officeExpenseNotesPatch(row, f.notes),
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
      title={tr("Edit Office Expense")}
      description="A running cost of the office itself — never attached to a client file."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select
              value={f.entity_id}
              onChange={(e) => set("entity_id", e.target.value)}
              disabled
            >
              <option value="">—</option>
              {(entities || []).map((en) => (
                <option key={en.entity_id} value={en.entity_id}>
                  {en.legal_name || en.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Category")} required>
            <Select
              value={f.category}
              onChange={(e) => set("category", e.target.value)}
            >
              {api.OFFICE_EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {enumLabel(c)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Label")} required className="sm:col-span-2">
            <Input
              value={f.label}
              onChange={(e) => set("label", e.target.value)}
              placeholder="Electricity — August, Akwa office"
            />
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
          <Field label={tr("Expense Date")}>
            <DateField
              value={f.expense_date}
              onChange={(iso) => set("expense_date", iso)}
            />
          </Field>
          <Field
            label={tr("Expense Account")}
            required
            className="sm:col-span-2"
            hint={tr("The postable account this cost debits when posted — from your own chart, because categories are labels, not accounting decisions.")}
          >
            <Select
              value={f.expense_coa}
              onChange={(e) => set("expense_coa", e.target.value)}
            >
              <option value="">—</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {optionLabel(a)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Notes")} className="sm:col-span-2">
            <Input
              value={f.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Invoice ref, meter number…"
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={
            busy ||
            !(
              f.label.trim() &&
              Number(f.amount) > 0 &&
              f.expense_coa
            )
          }
          onCancel={onClose}
          saveLabel={tr("Save changes")}
        />
      </form>
    </Modal>
  );
}

export function OfficeExpensesPage() {
  const can = useCan("MOD-77");
  const { rows, error, loading, reload } =
    useList<api.OfficeExpense>("/office-expenses");
  const totals = useResource(() => api.officeExpenseTotals(), []);
  const [editing, setEditing] = React.useState<api.OfficeExpense | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function removeDraft(r: api.OfficeExpense) {
    const ok = await confirm({
      title: tr("Delete this draft expense?"),
      body: `“${r.label}” — ${money(r.amount)}. Nothing has been posted, so deleting leaves no trace in the ledger.`,
      confirmLabel: tr("Delete draft"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteOfficeExpense(r.office_expense_id);
      reload();
      totals.reload();
    } catch {
      // A 409 here means it was posted since the list loaded — reload shows why.
      reload();
    }
  }

  const afterChange = () => {
    reload();
    totals.reload();
  };

  const columns: Column<api.OfficeExpense>[] = [
    {
      key: "label",
      label: "Expense",
      render: (r) => (
        <div>
          <span className="font-medium text-foreground">{r.label}</span>
          <span className="micro block">{enumLabel(r.category)}</span>
        </div>
      ),
    },
    {
      key: "expense_date",
      label: "Date",
      render: (r) => dateFmt(r.expense_date),
    },
    {
      key: "amount",
      label: "Amount",
      className: "num text-right",
      render: (r) => money(r.amount),
    },
    {
      key: "expense_coa",
      label: "Account",
      render: (r) => <span className="num">{r.expense_coa}</span>,
    },
    {
      key: "status",
      label: "Status",
      render: (r) => (
        <Pill tone={tone(r.status)}>
          {r.status === "POSTED" ? tr("Posted") : tr("Draft")}
        </Pill>
      ),
    },
    {
      key: "_a",
      label: "",
      // PATCH /office-expenses/:id is MOD-77 `edit`, DELETE is `delete`.
      // Posting is gone (15530): a draft is paid by a payment request.
      render: (r) =>
        r.status === "DRAFT" && (can("edit") || can("delete")) ? (
          <RowActions>
            {can("edit") && (
              <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                Edit
              </Button>
            )}
            {can("delete") && (
              <Button size="sm" variant="ghost" onClick={() => removeDraft(r)}>
                Delete
              </Button>
            )}
          </RowActions>
        ) : null,
    },
  ];

  return (
    <section className={shell}>
      {confirmDialog}
      <PageHeader
        eyebrow={<HubCrumb area="Payments" to="/payments" />}
        title="Office Expenses"
        description="Rent, utilities, supplies and the other costs of running the office itself — recorded here, never hung off a client file."
        action={
          <AccessLink
            to="/payments/requests"
            className="text-sm font-medium text-primary-ink underline-offset-2 hover:underline"
          >
            {tr("New Payment Request")}
          </AccessLink>
        }
      />
      <HubTabs />
      <KpiRow>
        <KpiTile
          label={tr("This month")}
          value={money(totals.data?.mtd ?? 0)}
        />
        <KpiTile label={tr("This Year")} value={money(totals.data?.ytd ?? 0)} />
        <KpiTile
          label={tr("Drafts")}
          value={num(totals.data?.draft_count ?? 0)}
        />
      </KpiRow>
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.office_expense_id}
        empty={{
          title: "No office expenses yet",
          hint: "New office spend is raised as a payment request and paid by Finance.",
        }}
      />
      {editing !== null && (
        <ExpenseForm
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={afterChange}
        />
      )}
    </section>
  );
}
