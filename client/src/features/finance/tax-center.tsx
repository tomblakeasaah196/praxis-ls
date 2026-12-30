/**
 * Tax centre — computed returns, and the file → approve → submit workflow.
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7).
 */
import * as React from "react";
import { RequestPaymentButton } from "@/features/costing/request-payment-button";
import { menuName, tr } from "@/lib/i18n";
import { dateFmt, money as moneyFmt } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { DataList, type Column } from "@/components/data-list";
import { DateField } from "@/components/ui/date-field";
import { RowActions } from "@/components/ui/row-actions";
import { ErrorState } from "@/components/ui/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { Modal, Field, Select } from "@/components/ui/modal";
import * as fin from "@/lib/finance-api";
import type { TaxKind, TaxDeclaration } from "@/lib/finance-api";
import { useOptions, optionLabel } from "./shared";
import { ReportTabs } from "./report-view";
import { useCan } from "@/lib/route-access";

function DeclStatusPill({ status }: { status: string }) {
  const s = status.toUpperCase();
  const tone =
    s === "FILED"
      ? "bg-primary/10 text-primary-ink"
      : s === "APPROVED"
        ? "bg-[rgb(var(--ok)/0.15)] text-[rgb(var(--ok))]"
        : s === "COMPUTED"
          ? "bg-[rgb(var(--warn)/0.15)] text-[rgb(var(--warn))]"
          : "bg-muted text-muted-foreground";
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", tone)}>
      {s || "DRAFT"}
    </span>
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
  const [kind, setKind] = React.useState<TaxKind>("TVA");
  const [periodCode, setPeriodCode] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [dueOn, setDueOn] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setEntityId("");
    setKind("TVA");
    setPeriodCode("");
    setFrom("");
    setTo("");
    setDueOn("");
    setError(null);
  }, [open]);

  const validPeriod = /^\d{4}(-\d{2})?$/.test(periodCode);
  const canSubmit = validPeriod && !busy;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await fin.fileDeclaration({
        entity_id: entityId || undefined,
        kind,
        period_code: periodCode,
        from: from || undefined,
        to: to || undefined,
        due_on: dueOn || undefined,
      });
      onFiled();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("create")) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="File a return"
      description="Persists the GL-computed return as a declaration (DRAFT/COMPUTED), then approve and submit."
      size="lg"
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} hint="Leave blank for all entities">
            <Select
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
            >
              <option value="">All entities</option>
              {entities.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Return Type" required>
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
            label="Period Code"
            hint="YYYY or YYYY-MM"
            required
            error={
              periodCode && !validPeriod ? "Use YYYY or YYYY-MM" : undefined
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
          <Field label={tr("From")}>
            <DateField
              value={from}
              onChange={setFrom}
            />
          </Field>
          <Field label={tr("To")}>
            <DateField
              value={to}
              onChange={setTo}
            />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            File return
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function SubmitDeclarationForm({
  declaration,
  onClose,
  onSubmitted,
}: {
  declaration: TaxDeclaration | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const can = useCan("MOD-07");
  const [filedRef, setFiledRef] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!declaration) return;
    setFiledRef(String(declaration.filed_ref ?? ""));
    setError(null);
  }, [declaration]);

  async function submit() {
    if (!declaration) return;
    setBusy(true);
    setError(null);
    try {
      await fin.submitDeclaration(declaration.tax_declaration_id, {
        filed_ref: filedRef || undefined,
      });
      onSubmitted();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("edit")) return null;

  return (
    <Modal
      open={!!declaration}
      onClose={onClose}
      title="Submit declaration"
      description="Marks the return FILED with the tax authority's acknowledgement reference."
    >
      <div className="space-y-4">
        <Field
          label="Filed Reference"
          hint="Receipt / acknowledgement number from the tax portal"
        >
          <Input
            value={filedRef}
            onChange={(e) => setFiledRef(e.target.value)}
            placeholder="DGI-2026-…"
          />
        </Field>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} disabled={busy}>
            Mark filed
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DeclarationsPanel() {
  // POST /tax/declarations is MOD-07 `create`, /:id/approve is `approve`,
  // /:id/submit is `edit`.
  const can = useCan("MOD-07");
  const returns = useRegister<TaxDeclaration>("/tax/declarations", {}, { opensBy: "-period_code" });
  const { reload } = returns;
  const [fileOpen, setFileOpen] = React.useState(false);
  const [submitTarget, setSubmitTarget] = React.useState<TaxDeclaration | null>(
    null,
  );
  const [approvingId, setApprovingId] = React.useState<string | null>(null);
  const [rowError, setRowError] = React.useState<string | null>(null);

  async function approve(id: string) {
    setApprovingId(id);
    setRowError(null);
    try {
      await fin.approveDeclaration(id);
      reload();
    } catch (e) {
      setRowError(errMsg(e));
    } finally {
      setApprovingId(null);
    }
  }

  const statusOf = (r: TaxDeclaration) => String(r.status ?? "").toUpperCase();
  const columns: Column<TaxDeclaration>[] = [
    {
      key: "kind",
      label: tr("Type"),
      render: (r) => <span className="font-medium text-foreground">{String(r.kind ?? "—")}</span>,
    },
    { key: "period_code", label: tr("Period"), sort: "period_code" },
    {
      key: "amount_due",
      label: tr("Amount"),
      className: "num text-right",
      render: (r) => moneyFmt(r.amount_due),
    },
    {
      key: "due_on",
      label: tr("Due"),
      sort: "due_on",
      sortAs: "due",
      render: (r) => dateFmt(r.due_on as string | null),
    },
    { key: "status", label: tr("Status"), render: (r) => <DeclStatusPill status={statusOf(r)} /> },
    {
      key: "_a",
      label: "",
      render: (r) => {
        const s = statusOf(r);
        const id = r.tax_declaration_id;
        return (
          <RowActions>
            {(s === "COMPUTED" || s === "DRAFT") && can("approve") && (
              <Button size="sm" variant="outline" loading={approvingId === id} onClick={() => approve(id)}>
                Approve
              </Button>
            )}
            {s === "APPROVED" && can("edit") && (
              <Button size="sm" onClick={() => setSubmitTarget(r)}>
                Submit
              </Button>
            )}
            {s === "FILED" && (
              <span className="text-xs text-muted-foreground">
                {r.filed_ref ? `filed · ${r.filed_ref}` : "filed"}
              </span>
            )}
            {/* TRX-33: the tax is paid by a payment request; the
                return turns PAID when Finance disburses it. */}
            {(s === "APPROVED" || s === "FILED") && (
              <RequestPaymentButton
                sourceKind="TAX"
                sourceId={id}
                amount={Number(r.amount_due) > 0 ? Number(r.amount_due) : undefined}
                onRequested={reload}
              />
            )}
          </RowActions>
        );
      },
    },
  ];

  return (
    <div>
      {can("create") && (
        <div className="mb-4 flex justify-end">
          <Button onClick={() => setFileOpen(true)}>File a return</Button>
        </div>
      )}

      {rowError && (
        <div className="mb-3">
          <ErrorState message={rowError} />
        </div>
      )}

      <DataList
        {...returns.table}
        columns={columns}
        rowKey={(r) => r.tax_declaration_id}
        empty={{
          title: "No declarations yet",
          hint: "File a computed return to start the filing workflow.",
        }}
      />

      <FileDeclarationForm
        open={fileOpen}
        onClose={() => setFileOpen(false)}
        onFiled={reload}
      />
      <SubmitDeclarationForm
        declaration={submitTarget}
        onClose={() => setSubmitTarget(null)}
        onSubmitted={reload}
      />
    </div>
  );
}

export const TaxCenterPage = () => (
  <ReportTabs
    title={menuName("Tax Center")}
    description="OHADA/Cameroon tax outputs."
    tabs={[
      { key: "vat", label: "TVA Return", path: "/tax/vat-return" },
      { key: "is", label: "Corporate Tax", path: "/tax/corporate-tax" },
      {
        key: "declarations",
        label: "Declarations / Filing",
        render: () => <DeclarationsPanel />,
      },
    ]}
  />
);
