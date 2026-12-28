/**
 * Treasury › Financing (MOD-53, Transact restructure §7.4): loan engagements,
 * their drawdown, and repayments asked for as payment requests (TRX-33).
 *
 * Above the list, the four figures a treasurer reads first: what the company
 * owes, what is owed to it (loans it granted, the ledger's 27), repayments
 * waiting for approval, and the next instalment across every loan. Each loan's
 * drawer shows its repayment schedule, computed from its terms and what has
 * been repaid; "Request Payment" asks for the next instalment by default.
 */
import { pageShell } from "@/lib/layout";
import { menuName, tr, tv } from "@/lib/i18n";
import * as React from "react";
import { loan as rules } from "@praxis/shared";
import * as costingApi from "@/lib/costing-api";
import { useToast } from "@/components/ui/toast";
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
import { Callout } from "@/components/ui/callout";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { money, num, dateFmt } from "@/lib/format";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/finance-api";
import { useCan } from "@/lib/route-access";
import { debtPatch } from "./edit-patch";

const shell = pageShell.wide;
const TONES: Record<string, Tone> = {
  ACTIVE: "blue",
  SETTLED: "ok",
  DEFAULTED: "bad",
};
const tone = (s?: string | null): Tone =>
  TONES[String(s || "").toUpperCase()] || "mute";
const LENDERS = ["BANK", "THIRD_PARTY", "DIRECTOR"];

/**
 * What these terms cost, before anything is saved: equal monthly payments, as
 * the schedule shows them once the loan is recorded, from the same arithmetic.
 */
function totalToRepay(f: { principal: string; interest_rate: string; started_on: string; due_on: string }) {
  const plan = rules.schedule(
    { principal: Number(f.principal), rate: Number(f.interest_rate) || 0, start: f.started_on || null, end: f.due_on || null },
    { decimals: 0 },
  );
  return plan.lines.length ? plan : null;
}

/* ── create / edit engagement ── */
function DebtForm({
  row,
  onClose,
  onSaved,
}: {
  row: api.DebtEngagement | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = row === null;
  const { rows: entities } = useList<Entity>("/entities");
  const [f, setF] = React.useState({
    entity_id: row?.entity_id ?? "",
    lender_kind: row?.lender_kind ?? "BANK",
    lender_name: row?.lender_name ?? "",
    principal: row?.principal != null ? String(row.principal) : "",
    interest_rate: row?.interest_rate != null ? String(row.interest_rate) : "",
    started_on: row?.started_on ?? "",
    due_on: row?.due_on ?? "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const plan = totalToRepay(f);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (isNew) {
        await api.createDebt({
          entity_id: f.entity_id,
          lender_kind: f.lender_kind,
          lender_name: f.lender_name || undefined,
          principal: Number(f.principal),
          interest_rate:
            f.interest_rate === "" ? undefined : Number(f.interest_rate),
          started_on: f.started_on || undefined,
          due_on: f.due_on || undefined,
        });
      } else {
        // An emptied term is sent as null so it clears (see debtPatch).
        await api.updateDebt(row!.debt_engagement_id, debtPatch(row!, f));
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
      title={isNew ? "New Financing" : "Edit Financing"}
      description="A loan or credit facility the business draws down and repays."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select
              value={f.entity_id}
              onChange={(e) => set("entity_id", e.target.value)}
              disabled={!isNew}
            >
              <option value="">—</option>
              {(entities || []).map((en) => (
                <option key={en.entity_id} value={en.entity_id}>
                  {en.legal_name || en.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Lender Kind" required>
            <Select
              value={f.lender_kind}
              onChange={(e) => set("lender_kind", e.target.value)}
              disabled={!isNew}
            >
              {LENDERS.map((l) => (
                <option key={l} value={l}>
                  {l.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Lender Name" className="sm:col-span-2">
            <Input
              value={f.lender_name}
              onChange={(e) => set("lender_name", e.target.value)}
              placeholder="Ecobank / director name"
            />
          </Field>
          <Field label="Principal" required>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.principal}
              onChange={(e) => set("principal", e.target.value)}
              disabled={!isNew}
            />
          </Field>
          <Field label="Interest Rate %">
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.interest_rate}
              onChange={(e) => set("interest_rate", e.target.value)}
            />
          </Field>
          <Field label="Started On">
            <DateField
              value={f.started_on}
              onChange={(iso) => set("started_on", iso)}
            />
          </Field>
          <Field label={tr("Due On")}>
            <DateField
              value={f.due_on}
              onChange={(iso) => set("due_on", iso)}
            />
          </Field>
        </div>
        {plan && (
          <Callout tone="info" title={tv("Total to repay: {{amount}}", { amount: money(plan.total, row?.currency || "XAF") })}>
            {tv("Interest: {{interest}}. First payment: {{payment}} on {{date}}.", {
              interest: money(plan.interest, row?.currency || "XAF"),
              payment: money(plan.lines[0].payment, row?.currency || "XAF"),
              date: dateFmt(plan.lines[0].due_on),
            })}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={
            busy || (isNew && !(f.entity_id && Number(f.principal) > 0))
          }
          onCancel={onClose}
          saveLabel={isNew ? "Create facility" : "Save changes"}
        />
      </form>
    </Modal>
  );
}

/* ── repay ── */
/**
 * Ask Finance to pay a loan instalment (TRX-33). Nothing is posted here: the
 * payment request carries the principal (Dr 162) and interest (Dr 671) lines,
 * and the repayment is recorded when Finance disburses it from a paying
 * account (BUILD_CONVENTIONS §1.1).
 */
function RepayForm({
  debt,
  next = null,
  onClose,
  onSaved,
}: {
  debt: api.DebtEngagement;
  /** The first instalment not yet repaid, to start from. */
  next?: api.DebtInstalment | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [f, setF] = React.useState({
    principal_part: next ? String(next.principal) : "",
    interest_part: next ? String(next.interest) : "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const cr = await costingApi.requestPayment({
        source_kind: "LOAN_REPAYMENT",
        source_id: debt.debt_engagement_id,
        principal_part: f.principal_part === "" ? 0 : Number(f.principal_part),
        interest_part: f.interest_part === "" ? 0 : Number(f.interest_part),
      });
      toast.success(`${tr("Payment request")} ${cr.doc_number || ""} ${tr("sent to Finance")}`.replace(/\s+/g, " ").trim());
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
      title={tr("Request repayment")}
      description={tr("Finance pays the instalment from a paying account; the repayment is recorded when it is paid.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        {next && (
          <p className="micro">
            {`${tr("Instalment")} ${next.no} · ${dateFmt(next.due_on)} · ${money(next.payment, debt.currency || "XAF")}`}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Principal Part")}>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.principal_part}
              onChange={(e) => set("principal_part", e.target.value)}
            />
          </Field>
          <Field label={tr("Interest Part")}>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.interest_part}
              onChange={(e) => set("interest_part", e.target.value)}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={
            busy ||
            !(Number(f.principal_part) > 0 || Number(f.interest_part) > 0)
          }
          onCancel={onClose}
          saveLabel={tr("Request Payment")}
        />
      </form>
    </Modal>
  );
}

/* ── detail drawer ── */
const INSTALMENT_TONES: Record<api.DebtInstalment["status"], Tone> = { PAID: "ok", OVERDUE: "bad", DUE: "mute" };
const INSTALMENT_WORDS: Record<api.DebtInstalment["status"], string> = { PAID: "Paid", OVERDUE: "Overdue", DUE: "Due" };

/** The loan's repayment schedule: computed from its terms, never stored. */
function Schedule({ x }: { x: api.DebtDetail }) {
  const lines = x.schedule || [];
  const ccy = x.currency || "XAF";
  if (!lines.length) {
    return (
      <span className="micro">
        {x.schedule_reason === "NO_TERM"
          ? tr("Give the loan a start and a due date to see its schedule.")
          : tr("No schedule for this loan.")}
      </span>
    );
  }
  return (
    <div className="max-h-72 overflow-auto rounded-lg border border-border">
      <Table>
        <THead>
          <TR>
            <TH>{tr("No.")}</TH>
            <TH>{tr("Due")}</TH>
            <TH className="text-right">{tr("Principal")}</TH>
            <TH className="text-right">{tr("Interest")}</TH>
            <TH className="text-right">{tr("Instalment")}</TH>
            <TH className="text-right">{tr("Left After")}</TH>
            <TH>{tr("Status")}</TH>
          </TR>
        </THead>
        <TBody>
          {lines.map((l) => (
            <TR key={l.no}>
              <TD className="num">{l.no}</TD>
              <TD>{dateFmt(l.due_on)}</TD>
              <TD className="num text-right">{money(l.principal, ccy)}</TD>
              <TD className="num text-right">{money(l.interest, ccy)}</TD>
              <TD className="num text-right">{money(l.payment, ccy)}</TD>
              <TD className="num text-right">{money(l.balance_after, ccy)}</TD>
              <TD>
                <Pill tone={INSTALMENT_TONES[l.status]}>{tr(INSTALMENT_WORDS[l.status])}</Pill>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}

function DebtDrawer({
  debt,
  onClose,
  onRepay,
}: {
  debt: api.DebtEngagement;
  onClose: () => void;
  onRepay: (next: api.DebtInstalment | null) => void;
}) {
  const can = useCan("MOD-53");
  const d = useResource(
    () => api.getDebt(debt.debt_engagement_id),
    [debt.debt_engagement_id],
  );
  const x = d.data;
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`${debt.lender_name || debt.lender_kind || "Facility"} · ${money(debt.principal, debt.currency || "XAF")}`}
      description={debt.due_on ? `Due ${dateFmt(debt.due_on)}` : undefined}
    >
      {d.loading ? (
        <div className="py-8 text-center micro">{tr("Loading…")}</div>
      ) : d.error ? (
        <ErrorState message={d.error} />
      ) : x ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-card/40 px-3.5 py-2.5">
              <div className="micro mb-1">Principal</div>
              <div className="num text-lg font-medium">
                {money(x.principal, x.currency || "XAF")}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card/40 px-3.5 py-2.5">
              <div className="micro mb-1">Repaid</div>
              <div className="num text-lg font-medium">
                {money(x.repaid?.principal, x.currency || "XAF")}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card/40 px-3.5 py-2.5">
              <div className="micro mb-1">{tr("Outstanding")}</div>
              <div className="num text-lg font-medium text-primary-ink">
                {money(x.outstanding_principal, x.currency || "XAF")}
              </div>
            </div>
          </div>
          {/* A repayment is asked for, and paid by Finance (TRX-33):
              POST /cash-requests/from-source asks MOD-53 `edit`. */}
          {x.status === "ACTIVE" && can("edit") && (
            <div className="flex justify-end">
              <Button
                size="sm"
                onClick={() => onRepay((x.schedule || []).find((l) => l.status !== "PAID") || null)}
              >
                {tr("Request Payment")}
              </Button>
            </div>
          )}
          <div>
            <div className="micro mb-2">{tr("Repayment Schedule")}</div>
            <Schedule x={x} />
          </div>
          <div>
            <div className="micro mb-2">{tr("Repayment History")}</div>
            {(x.repayments || []).length ? (
              <ol className="space-y-1.5">
                {(x.repayments || []).map((rp) => (
                  <li
                    key={rp.debt_repayment_id}
                    className="flex items-center justify-between rounded-md border border-border px-3 py-1.5 text-sm"
                  >
                    <span className="num">{dateFmt(rp.paid_on)}</span>
                    <span className="flex items-center gap-4">
                      <span className="micro">
                        int {money(rp.interest_part, x.currency || "XAF")}
                      </span>
                      <span className="num text-primary-ink">
                        {money(rp.principal_part, x.currency || "XAF")}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <span className="micro">No repayments recorded yet.</span>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function DebtPage() {
  const can = useCan("MOD-53");
  const { rows, error, loading, reload } =
    useList<api.DebtEngagement>("/financing");
  const [editing, setEditing] = React.useState<
    api.DebtEngagement | "new" | null
  >(null);
  const [repay, setRepay] = React.useState<{ debt: api.DebtEngagement; next: api.DebtInstalment | null } | null>(null);
  const [view, setView] = React.useState<api.DebtEngagement | null>(null);
  const summary = useResource(() => api.financingSummary(), []);
  const k = summary.data;
  const list = rows || [];
  const refresh = () => {
    reload();
    summary.reload();
  };

  const columns: Column<api.DebtEngagement>[] = [
    {
      key: "lender",
      label: "Lender",
      render: (r) => (
        <span className="font-medium text-foreground">
          {r.lender_name || r.lender_kind || "—"}
        </span>
      ),
    },
    {
      key: "lender_kind",
      label: "Kind",
      render: (r) => (
        <Pill tone="mute">{(r.lender_kind || "—").replace(/_/g, " ")}</Pill>
      ),
    },
    {
      key: "principal",
      label: "Principal",
      className: "num text-right",
      render: (r) => money(r.principal, r.currency || "XAF"),
    },
    {
      key: "interest_rate",
      label: "Rate",
      className: "num text-right",
      render: (r) =>
        r.interest_rate != null ? `${num(r.interest_rate)}%` : "—",
    },
    { key: "due_on", label: "Due", render: (r) => dateFmt(r.due_on) },
    {
      key: "status",
      label: "Status",
      render: (r) => <Pill tone={tone(r.status)}>{r.status}</Pill>,
    },
    {
      key: "_a",
      label: "",
      // PATCH /debt/:id and asking for a repayment are both MOD-53 `edit`.
      render: (r) => {
        const mayEdit = can("edit");
        const mayRepay = r.status === "ACTIVE" && can("edit");
        if (!mayEdit && !mayRepay) return null;
        return (
          // <RowActions> rather than the hand-rolled click shield these five
          // screens carried: it is the same six lines, and it is also where the
          // row-action button height is bounded so the row honours the density
          // preference (Phase 5).
          <RowActions>
            {mayEdit && (
              <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                Edit
              </Button>
            )}
            {mayRepay && (
              <Button size="sm" variant="outline" onClick={() => setRepay({ debt: r, next: null })}>
                {tr("Request Payment")}
              </Button>
            )}
          </RowActions>
        );
      },
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Treasury" to="/treasury" />}
        title={menuName("Financing")}
        description={tr("Loans the company has taken: what it owes, what is due next, and repayments asked for.")}
        action={can("create") && <Button onClick={() => setEditing("new")}>New facility</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile
          label={tr("We Owe")}
          value={money(k?.we_owe ?? 0)}
          hint={`${num(k?.active_count ?? 0)} ${tr("active loans")}`}
        />
        <KpiTile label={tr("Owed to Us")} value={money(k?.owed_to_us ?? 0)} />
        <KpiTile
          label={tr("Waiting Approval")}
          value={money(k?.awaiting_approval.amount ?? 0)}
          hint={`${num(k?.awaiting_approval.count ?? 0)} ${tr("repayment requests")}`}
        />
        <KpiTile
          label={tr("Next Instalment")}
          value={k?.next_instalment ? money(k.next_instalment.payment, k.next_instalment.currency) : "0"}
          hint={
            k?.next_instalment
              ? `${dateFmt(k.next_instalment.due_on)} · ${k.next_instalment.lender_name || k.next_instalment.lender_kind || ""}`
              : tr("Nothing due")
          }
          tone={k?.next_instalment?.overdue ? "bad" : undefined}
          onClick={
            k?.next_instalment
              ? () => {
                  const d = list.find((r) => r.debt_engagement_id === k.next_instalment!.debt_engagement_id);
                  if (d) setView(d);
                }
              : undefined
          }
        />
      </KpiRow>
      {k && k.unconverted.length > 0 && (
        <Callout tone="warn">
          {`${tr("Loans in these currencies have no rate today and are left out of We Owe")}: ${k.unconverted.join(", ")}`}
        </Callout>
      )}
      <DataList
        columns={columns}
        rows={rows}
        error={error}
        loading={loading}
        rowKey={(r) => r.debt_engagement_id}
        onRowClick={(r) => setView(r)}
        empty={{
          title: "No financing yet",
          hint: "Register a loan or credit facility to track drawdowns and repayments.",
        }}
      />
      {editing !== null && (
        <DebtForm
          row={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {repay && (
        <RepayForm
          debt={repay.debt}
          next={repay.next}
          onClose={() => setRepay(null)}
          onSaved={refresh}
        />
      )}
      {view && (
        <DebtDrawer
          debt={view}
          onClose={() => setView(null)}
          onRepay={(next) => {
            setRepay({ debt: view, next });
            setView(null);
          }}
        />
      )}
    </section>
  );
}
