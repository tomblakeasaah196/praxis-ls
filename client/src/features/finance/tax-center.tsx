/**
 * Tax centre — computed returns, and the file → approve → submit workflow.
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7).
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { DataList, type Column } from "@/components/data-list";
import { RequestPaymentDialog } from "@/components/request-payment-dialog";
import { StateTiles } from "@/components/state-tiles";
import { StepDialog } from "@/components/step-dialog";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { MoreMenu } from "@/components/ui/more-menu";
import { Pill, StatusPill, type Tone } from "@/components/ui/pill";
import { RowActions } from "@/components/ui/row-actions";
import { SearchField } from "@/components/ui/search-field";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { CASH_REQUEST_BASE } from "@/features/costing/cash-request-model";
import { ApiError } from "@/lib/api-client";
import * as fin from "@/lib/finance-api";
import type { TaxKind, TaxDeclaration } from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { menuName, tr, trc, tv } from "@/lib/i18n";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { LIST_PARAMS, useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { errMsg } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { ReportTabs } from "./report-view";
import { useOptions, optionLabel } from "./shared";

type Status = "COMPUTED" | "APPROVED" | "FILED" | "PAID";
const STATUS: Record<Status, () => { tone: Tone; word: string }> = {
  COMPUTED: () => ({ tone: "warn", word: trc("Computed", "return") }),
  APPROVED: () => ({ tone: "ok", word: trc("Approved", "return") }),
  FILED: () => ({ tone: "blue", word: trc("Filed", "return") }),
  PAID: () => ({ tone: "ok", word: trc("Paid", "return") }),
};
const statusOf = (r: Pick<TaxDeclaration, "status">) => String(r.status ?? "").toUpperCase() as Status;
/** Whose return it is: one company's, or the one for every company. */
const companyOf = (r: Pick<TaxDeclaration, "entity_id" | "company_name">) => r.company_name || (r.entity_id ? "—" : tr("All Companies"));
const nameOf = (r: TaxDeclaration) => `${r.kind} ${r.period_code}, ${companyOf(r)}`;

const RETURNS = "/accounting/tax?tab=declarations";
type Covered = { tax_declaration_id: string; kind: string; period_code: string };
/** The return that has this tax and period already, when that is why a step was refused. */
const otherReturn = (e: unknown) => (e instanceof ApiError && e.code === "TAX_IN_ANOTHER_RETURN" ? (e.details as Covered | undefined) : undefined);

/** A return has no page: the list shows it, beside the others of its tax and period. */
function InAnotherReturn({ said, other, onLeave }: { said: string; other: Covered; onLeave: () => void }) {
  const navigate = useNavigate();
  const open = () => {
    onLeave();
    navigate(`${RETURNS}&q=${encodeURIComponent(`${other.kind} ${other.period_code}`)}&focus=${other.tax_declaration_id}`);
  };
  return (
    <Callout tone="warn" title={tr("A Tax Is Declared and Paid Once")}>
      <p>{said}</p>
      <Button type="button" size="sm" className="mt-2" onClick={open}>
        {tr("Open That Return")}
      </Button>
    </Callout>
  );
}

function FileDeclarationForm({
  open,
  onClose,
  onFiled,
}: {
  open: boolean;
  onClose: () => void;
  onFiled: () => void;
}) {
  const can = useCan("MOD-07");
  const { opts: entities } = useOptions(fin.loadEntities, open);
  const [entityId, setEntityId] = React.useState("");
  /** Where there is one company, it is that one, and the server takes it too. */
  const companies = entities.filter((o) => !o.closed);
  const only = companies.length === 1 ? companies[0].id : "";
  const unnamed = companies.length > 1 && !entityId;
  const [tried, setTried] = React.useState(false);
  const [kind, setKind] = React.useState<TaxKind>("TVA");
  const [periodCode, setPeriodCode] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [dueOn, setDueOn] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Refused, because a payment request asks for it: what was said, and that request. */
  const [paying, setPaying] = React.useState<{ said: string; request: string } | null>(null);
  /** Refused, because another return covers it: what was said, and that return. */
  const [covered, setCovered] = React.useState<{ said: string; other: Covered } | null>(null);
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const [confirm, overDialog] = useConfirm();

  React.useEffect(() => {
    if (!open) return;
    setEntityId("");
    setTried(false);
    setKind("TVA");
    setPeriodCode("");
    setFrom("");
    setTo("");
    setDueOn("");
    setError(null);
    setPaying(null);
    setCovered(null);
  }, [open]);

  const validPeriod = /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(periodCode);
  const canSubmit = validPeriod && !busy;

  async function submit(loseApproval = false): Promise<void> {
    setTried(true);
    if (unnamed) return;
    setBusy(true);
    setError(null);
    setPaying(null);
    setCovered(null);
    try {
      await fin.fileDeclaration({
        entity_id: entityId || undefined,
        kind,
        period_code: periodCode,
        from: from || undefined,
        to: to || undefined,
        due_on: dueOn || undefined,
        ...(loseApproval ? { lose_approval: true } : {}),
      });
      onFiled();
      onClose();
    } catch (e) {
      const other = otherReturn(e);
      const request = e instanceof ApiError && e.code === "RETURN_BEING_PAID" && (e.details as { cash_request_id?: string } | undefined)?.cash_request_id;
      // Approved already: what was approved is its amount, so its approval goes with it.
      if (e instanceof ApiError && e.code === "APPROVAL_LOST" && !loseApproval) {
        const due = Number((e.details as { amount_due?: string | number | null } | undefined)?.amount_due) || 0;
        const name = `${kind} ${periodCode}`;
        const sure = await confirm({
          title: tr("Work Out This Return Again?"),
          body: [
            due > 0 ? tv("{{name}} is already approved, for {{amount}}.", { name, amount: money(due) }) : tv("{{name}} is already approved.", { name }),
            tr("If it is worked out again, its approval is lost, and somebody has to approve it again before it is filed."),
          ].join(" "),
          confirmLabel: tr("Work It Out Again"),
          cancelLabel: tr("Keep the Approved One"),
        });
        if (sure) return submit(true);
      } else if (other) setCovered({ said: errMsg(e), other });
      else if (request) setPaying({ said: errMsg(e), request: `${CASH_REQUEST_BASE}/${request}` });
      else setError(errMsg(e));
    }
    setBusy(false);
  }

  if (!can("create")) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("New Return")}
      description={tr("Its amount is worked out from the books. It is then approved, filed and paid.")}
      size="lg"
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Entity")}
            required
            error={tried && unnamed ? tr("Choose the company this return is for.") : undefined}
          >
            <Select
              value={entityId || only}
              onChange={(e) => setEntityId(e.target.value)}
            >
              {!only && <option value="">{tr("Select entity…")}</option>}
              {entities.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Return Type")} required>
            <Select
              value={kind}
              onChange={(e) => setKind(e.target.value as TaxKind)}
            >
              {fin.TAX_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={tr("Period")}
            hint={tr("A month, 2026-06, or a year, 2026.")}
            required
            error={
              periodCode && !validPeriod ? tr("Write a month, 2026-06, or a year, 2026.") : undefined
            }
          >
            <Input
              value={periodCode}
              onChange={(e) => setPeriodCode(e.target.value)}
              placeholder="2026-06"
            />
          </Field>
          <Field label={tr("Due On")}>
            <DateField
              value={dueOn}
              onChange={setDueOn}
            />
          </Field>
          <Field label={tr("From")} about={tr("Empty: the first day of the period.")}>
            <DateField
              value={from}
              onChange={setFrom}
            />
          </Field>
          <Field label={tr("To")} about={tr("Empty: the last day of the period.")}>
            <DateField
              value={to}
              onChange={setTo}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        {covered && <InAnotherReturn {...covered} onLeave={onClose} />}
        {paying && (
          <Callout tone="warn" title={tr("Stop Its Payment First")}>
            <p>{paying.said}</p>
            {canOpen(paying.request) && (
              <Button type="button" size="sm" className="mt-2" onClick={() => navigate(paying.request)}>
                {tr("Open the Payment Request")}
              </Button>
            )}
          </Callout>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={busy} disabled={!canSubmit}>
            {tr("Work Out the Return")}
          </Button>
        </div>
        {overDialog}
      </div>
    </Modal>
  );
}

type Step = "approve" | "file" | "pay";

/** What no payment request asks for yet. */
const leftOf = (row: TaxDeclaration) => Number(row.left_to_request) || 0;

/** What a step does, asked before it is taken. */
function DeclarationStep({ step, row, onDone, onClose }: { step: Step; row: TaxDeclaration; onDone: () => void; onClose: () => void }) {
  const [filedRef, setFiledRef] = React.useState(String(row.filed_ref ?? ""));
  const due = Number(row.amount_due) > 0 ? money(row.amount_due) : null;
  const id = row.tax_declaration_id;
  const refusal = (e: unknown) => {
    const other = otherReturn(e);
    return other ? <InAnotherReturn said={errMsg(e)} other={other} onLeave={onClose} /> : errMsg(e);
  };
  if (step === "pay") {
    return (
      <RequestPaymentDialog
        source={{ source_kind: "TAX", source_id: id, amount: leftOf(row) }}
        title={tr("Ask for the Payment of This Return?")}
        body={tv("Finance is asked to pay {{amount}} for {{name}}. Nothing leaves until they approve and pay it.", { amount: money(leftOf(row)), name: nameOf(row) })}
        refusal={refusal}
        onDone={onDone}
        onClose={onClose}
      />
    );
  }
  if (step === "approve") {
    return (
      <StepDialog
        title={tr("Approve This Return?")}
        body={`${nameOf(row)}${due ? ` · ${due}` : ""}. ${tr("Once it is approved, it can be filed and its payment asked for.")}`}
        confirmLabel={tr("Approve")}
        act={() => fin.approveDeclaration(id)}
        onDone={onDone}
        onClose={onClose}
      />
    );
  }
  return (
    <StepDialog
      title={tr("Mark This Return as Filed?")}
      body={tv("{{name}} was sent to the tax authority. Nothing is sent from here.", { name: nameOf(row) })}
      confirmLabel={tr("Mark as Filed")}
      act={() => fin.submitDeclaration(id, { filed_ref: filedRef.trim() || undefined })}
      refusal={refusal}
      onDone={onDone}
      onClose={onClose}
    >
      <Field label={tr("Filing Reference")} about={tr("The number of the receipt the tax portal gave.")}>
        <Input value={filedRef} onChange={(e) => setFiledRef(e.target.value)} placeholder="DGI-2026-…" maxLength={120} />
      </Field>
    </StepDialog>
  );
}

const COLUMNS = (act: (r: TaxDeclaration) => React.ReactNode): Column<TaxDeclaration>[] => [
  { key: "kind", label: tr("Type"), render: (r) => <span className="font-medium text-foreground">{String(r.kind ?? "—")}</span> },
  { key: "period_code", label: tr("Period"), sort: "period_code", render: (r) => <span className="num">{r.period_code}</span> },
  {
    key: "company_name",
    label: tr("Company"),
    render: (r) => (
      <>
        {companyOf(r)}
        {r.also_in ? (
          <span className="block text-xs text-warn">
            {tv("Also in another return: {{company}}, {{state}}", { company: companyOf(r.also_in), state: STATUS[statusOf(r.also_in)]?.().word ?? r.also_in.status })}
          </span>
        ) : null}
      </>
    ),
  },
  { key: "amount_due", label: tr("Amount"), className: "num text-right", render: (r) => money(r.amount_due) },
  { key: "due_on", label: tr("Due"), sort: "due_on", sortAs: "due", render: (r) => dateFmt(r.due_on ?? null) },
  {
    key: "status",
    label: tr("Status"),
    render: (r) => {
      const said = STATUS[statusOf(r)]?.();
      return (
        <span className="flex flex-wrap items-center gap-2">
          {said ? <Pill tone={said.tone}>{said.word}</Pill> : <StatusPill status={r.status} />}
          {r.filed_ref ? <span className="num text-xs text-muted-foreground">{r.filed_ref}</span> : null}
        </span>
      );
    },
  },
  { key: "_a", label: "", render: act },
];

/**
 * The returns filed, or to file. A return has no page: it is its period and its
 * amount. So its row keeps the one step that comes next (owner, 31/12/2026), its
 * payment is behind the dots, and each of them asks first.
 */
function DeclarationsPanel() {
  // POST /tax/declarations is MOD-07 `create`, /:id/approve is `approve`,
  // /:id/submit and the payment asked for it are `edit`.
  const can = useCan("MOD-07");
  const canOpen = useCanOpenRoute();
  const navigate = useNavigate();
  const find = useListFilters(["status"]);
  const returns = useRegister<TaxDeclaration>("/tax/declarations", find.asked, { opensBy: "-period_code", pageInAddress: true, pageSize: 25 });
  const [fileOpen, setFileOpen] = React.useState(false);
  const [taking, setTaking] = React.useState<{ step: Step; row: TaxDeclaration } | null>(null);

  const act = (row: TaxDeclaration) => {
    const status = statusOf(row);
    const request = row.payment_request_id ? `${CASH_REQUEST_BASE}/${row.payment_request_id}` : null;
    // Asked for once, or for what one closed short left unpaid.
    const items = [
      request && canOpen(request) && { label: tr("Open the Payment Request"), onSelect: () => navigate(request) },
      leftOf(row) > 0 && can("edit") && { label: tr("Request Payment"), onSelect: () => setTaking({ step: "pay", row }) },
    ].filter((i) => !!i);
    return (
      <RowActions>
        {status === "COMPUTED" && can("approve") ? (
          <Button size="sm" variant="outline" onClick={() => setTaking({ step: "approve", row })}>{tr("Approve")}</Button>
        ) : status === "APPROVED" && can("edit") ? (
          <Button size="sm" onClick={() => setTaking({ step: "file", row })}>{tr("Mark as Filed")}</Button>
        ) : null}
        {items.length ? (
          <MoreMenu label={tr("Tax return actions")}>
            {items.map((i) => (
              <DropdownItem key={i.label} onSelect={i.onSelect}>
                {i.label}
              </DropdownItem>
            ))}
          </MoreMenu>
        ) : null}
      </RowActions>
    );
  };

  return (
    <div>
      <StateTiles
        value={find.asked.status}
        onPick={(status) => find.set("status", status)}
        tiles={[
          { value: "", label: tr("All Returns"), count: returns.figure("all") },
          { value: "COMPUTED", label: trc("To Approve", "returns"), count: returns.figure("computed") },
          { value: "APPROVED", label: trc("To File", "returns"), count: returns.figure("approved") },
          { value: "FILED", label: trc("Filed", "returns"), count: returns.figure("filed") },
          { value: "PAID", label: trc("Paid", "returns"), count: returns.figure("paid") },
        ]}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchField {...find.search} label={tr("Search tax returns")} placeholder={tr("Search by tax, period, company or reference…")} className="w-full sm:max-w-sm" />
        {can("create") && <Button onClick={() => setFileOpen(true)}>{tr("New Return")}</Button>}
      </div>

      <DataList
        {...returns.table}
        columns={COLUMNS(act)}
        rowKey={(r) => r.tax_declaration_id}
        empty={
          find.narrowed
            ? {
                title: tr("No Matching Returns"),
                action: (
                  <Button variant="outline" onClick={find.clear}>
                    {tr("Clear Filters")}
                  </Button>
                ),
              }
            : {
                title: tr("No returns yet"),
                hint: tr("The amount of a return is worked out from the books."),
              }
        }
      />

      <FileDeclarationForm open={fileOpen} onClose={() => setFileOpen(false)} onFiled={returns.reload} />
      {taking ? <DeclarationStep {...taking} onDone={returns.reload} onClose={() => setTaking(null)} /> : null}
    </div>
  );
}

const TAX_TABS = ["vat", "is", "declarations"] as const;
/** The reports beside the list are searched by nothing. */
const LEAVES = [...LIST_PARAMS, "status"];

export function TaxCenterPage() {
  const [tab, setTab] = useUrlTab(TAX_TABS, "vat", undefined, LEAVES);
  return (
    <ReportTabs
      title={menuName("Tax Center")}
      description={tr("What is owed in tax, worked out from the books, and the returns filed.")}
      tab={tab}
      onTab={(next) => setTab(next as (typeof TAX_TABS)[number])}
      tabs={[
        { key: "vat", label: tr("TVA Return"), path: "/tax/vat-return" },
        { key: "is", label: tr("Corporate Tax"), path: "/tax/corporate-tax" },
        { key: "declarations", label: tr("Declarations / Filing"), render: () => <DeclarationsPanel /> },
      ]}
    />
  );
}
