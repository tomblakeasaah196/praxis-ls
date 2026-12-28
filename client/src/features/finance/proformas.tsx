/**
 * Proforma advances: money a client paid before being invoiced, recorded on the
 * operations file it is for. An invoice deducts the advances of its own file, so
 * one that names no file would never be deducted from anything (E2E-79).
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7).
 */
import { AccessLink } from "@/components/ui/access-link";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useDossierRefs } from "@/lib/use-dossier-refs";
import { pageShell } from "@/lib/layout";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useFocusRow } from "@/lib/use-focus-row";
import { tenant, ApiError } from "@/lib/api-client";
import { dateFmt, money as moneyFmt } from "@/lib/format";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { DateField } from "@/components/ui/date-field";
import { ErrorState } from "@/components/ui/states";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { DocButton } from "@/components/doc-button";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/amount-input";
import { OtherAmount } from "@/components/other-amount";
import { useExchange } from "@/lib/use-exchange";
import { Modal, Field, Select } from "@/components/ui/modal";
import * as fin from "@/lib/finance-api";
import { useOptions, optionLabel, withChosen } from "./shared";
import { Figure } from "./before-posting";
import { useCan } from "@/lib/route-access";

const NO_FILE = { id: "", clientId: "", entityId: "" };

/** The files that can be chosen: the client's and the company's, once they are. */
const filesOf = (clientId: string, entityId: string) => {
  const of = new URLSearchParams();
  if (clientId) of.set("client_id", clientId);
  if (entityId) of.set("entity_id", entityId);
  const query = of.toString();
  return `/operations${query ? `?${query}` : ""}`;
};

/**
 * What the deposit pays for, said before it is recorded: nothing for a company
 * that does not count VAT on its deposits. The server works it out, as it will
 * when it books it.
 */
function DepositCovers({ entityId, clientId, dossierId, amount, on }: {
  entityId: string;
  clientId: string;
  dossierId: string;
  /** In francs. */
  amount: number;
  on: string;
}) {
  const ask = new URLSearchParams({ entity_id: entityId, client_id: clientId, dossier_id: dossierId, amount: String(amount), entry_date: on });
  const wanted = entityId && clientId && dossierId && amount > 0 && on ? `/proformas/deposit-cover?${ask}` : "";
  const path = useDebounced(wanted, 300);
  const { data, error } = useResource<fin.DepositCover | null>(() => (path ? tenant<fin.DepositCover>(path) : Promise.resolve(null)), [path]);
  if (!wanted || path !== wanted) return null;
  if (error) return <Callout tone="warn">{error}</Callout>;
  if (!data?.counted) return null;
  return (
    <div className="rounded-lg border border-border bg-card/40 p-3 text-sm">
      <div className="mb-2 flex items-center gap-1.5">
        <span className="micro uppercase tracking-wide">{tr("What This Deposit Covers")}</span>
        <InfoHint label={tr("What This Deposit Covers")}>
          {tr("The disbursements still to bill on the file first, without VAT, then our services with their VAT. That VAT is booked the day the money arrives and taken off the final invoice.")}
        </InfoHint>
      </div>
      <div className="grid grid-cols-2 gap-y-1">
        <Figure label={tr("Disbursements")} value={data.disbursement} />
        <Figure label={tr("Services (HT)")} value={data.service - data.vat} />
        <Figure label={tr("VAT")} value={data.vat} />
        {data.beyond > 0 && <Figure label={tr("Beyond the quotation")} value={data.beyond} />}
      </div>
    </div>
  );
}

function AdvancePaymentForm({
  open,
  onClose,
  onPaid,
}: {
  open: boolean;
  onClose: () => void;
  onPaid: () => void;
}) {
  const can = useCan("MOD-50");
  const { opts: entities } = useOptions(fin.loadEntities, open);
  const { opts: clients } = useOptions(fin.loadClients, open);
  const { rows: treasury } = useList<fin.TreasuryAccount>(open ? "/treasury-accounts" : null);

  const [entityId, setEntityId] = React.useState("");
  const [clientId, setClientId] = React.useState("");
  /** The chosen file's client, named even when the list does not reach it. */
  const [fileClient, setFileClient] = React.useState<fin.Option | null>(null);
  /** The file, with whose it is: choosing another client or company lets go of it. */
  const [file, setFile] = React.useState(NO_FILE);
  const [amount, setAmount] = React.useState("");
  /** In francs, when the account is kept in another currency and the day's rate is not the one agreed. */
  const [counted, setCounted] = React.useState("");
  const [treasuryId, setTreasuryId] = React.useState("");
  /** Another company has other accounts, and what was agreed for one is not agreed for another's currency. */
  const chooseEntity = (id: string) => {
    if (id !== entityId) setCounted("");
    setEntityId(id);
  };
  const [entryDate, setEntryDate] = React.useState(fin.today());
  const [sourceRef, setSourceRef] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setEntityId("");
    setClientId("");
    setFileClient(null);
    setFile(NO_FILE);
    setAmount("");
    setCounted("");
    setTreasuryId("");
    setEntryDate(fin.today());
    setSourceRef("");
    setError(null);
  }, [open]);

  // The company's own accounts: its main one until another is chosen, and
  // never one that belongs to another company.
  const accounts = (treasury || []).filter((a) => a.is_active !== false && a.entity_id === entityId);
  const decimalsOf = useDecimalsOf();
  const treasuryAccount = accounts.find((a) => a.treasury_account_id === treasuryId) ?? accounts.find((a) => a.is_primary);
  const amt = amount.trim() === "" ? 0 : Number(amount);
  // The amount typed is what the account shows; an advance is deducted in francs (E2E-95).
  const exchange = useExchange({ account: treasuryAccount, accountAmount: amt, on: entryDate });
  const canSubmit =
    !!entityId && !!clientId && !!file.id && amt > 0 && !!treasuryAccount && !!entryDate && !!sourceRef && !busy;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await fin.payAdvance({
        entity_id: entityId,
        client_id: clientId,
        dossier_id: file.id,
        ...(exchange.crosses ? { account_amount: amt, amount: counted ? Number(counted) : undefined } : { amount: amt }),
        treasury_coa: treasuryAccount?.coa_code,
        entry_date: entryDate,
        source_doc_ref: sourceRef,
      });
      onPaid();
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
      title={tr("Record Customer Advance")}
      description={tr("The money stays on the client's own account until an invoice deducts it. It is not income yet.")}
      size="lg"
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select
              value={entityId}
              onChange={(e) => {
                chooseEntity(e.target.value);
                if (file.entityId && file.entityId !== e.target.value) setFile(NO_FILE);
              }}
            >
              <option value="">{tr("Select entity…")}</option>
              {entities.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Client")} required>
            <Select
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                if (file.clientId !== e.target.value) setFile(NO_FILE);
              }}
            >
              <option value="">{tr("Select client…")}</option>
              {withChosen(clients, fileClient).map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <OperationsFilePicker
            required
            about={tr("An invoice deducts the advances recorded on its own file.")}
            hint={clientId && !file.id ? tr("Choose the client's file. If there is none yet, open it first.") : undefined}
            path={filesOf(clientId, entityId)}
            value={file.id || null}
            onSelect={(picked, row) => {
              const its = { id: picked.dossier_id, clientId: String(row.client_id || ""), entityId: String(row.entity_id || "") };
              setFile(its);
              if (its.entityId) chooseEntity(its.entityId);
              if (its.clientId) {
                setFileClient({ id: its.clientId, label: String(picked.client_name || "") });
                setClientId(its.clientId);
              }
            }}
            onClear={() => setFile(NO_FILE)}
          />
          <Field
            label={exchange.crosses ? tv("Amount ({{currency}})", { currency: exchange.accountCurrency }) : tr("Amount")}
            required
          >
            <AmountInput
              className="num text-right"
              decimals={decimalsOf(exchange.accountCurrency)}
              value={amount}
              onChange={(v) => {
                setAmount(v);
                setCounted("");
              }}
              placeholder="0"
            />
          </Field>
          {exchange.crosses && (
            <OtherAmount
              side="document"
              exchange={exchange}
              label={tv("Counted for the Client ({{currency}})", { currency: exchange.currency })}
              about={tr("What an invoice will deduct. Worked out at the day's rate: type another amount if you agreed one with the client.")}
              value={counted}
              onChange={setCounted}
            />
          )}
          <Field
            label={tr("Treasury Account")}
            about={tr("The bank, cash or mobile money account that received the money.")}
            required
          >
            <Select
              value={treasuryAccount?.treasury_account_id ?? ""}
              onChange={(e) => {
                setTreasuryId(e.target.value);
                setCounted("");
              }}
            >
              <option value="">{tr("Select account…")}</option>
              {accounts.map((a) => (
                <option key={a.treasury_account_id} value={a.treasury_account_id}>
                  {[a.label, a.coa_code, a.currency === "XAF" ? null : a.currency].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Entry Date")} required>
            <DateField
              value={entryDate}
              onChange={setEntryDate}
            />
          </Field>
          <Field label={tr("Source Document Ref")} required>
            <Input
              value={sourceRef}
              onChange={(e) => setSourceRef(e.target.value)}
              placeholder={tr("Bank slip or transfer reference")}
            />
          </Field>
        </div>

        <DepositCovers
          entityId={entityId}
          clientId={clientId}
          dossierId={file.id}
          amount={exchange.crosses ? Number(counted) || exchange.data?.amount || 0 : amt}
          on={entryDate}
        />

        {error && <ErrorState message={error} />}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {tr("Record Advance")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export const ProformasPage = () => {
  const can = useCan("MOD-50");
  const [open, setOpen] = React.useState(false);
  const [rows, setRows] = React.useState<Record<string, unknown>[] | null>(
    null,
  );
  const [error, setError] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);
  const reload = () => setNonce((n) => n + 1);
  // id → name maps so the table shows people-readable values, not UUIDs (§5)
  const [clientName, setClientName] = React.useState<Record<string, string>>(
    {},
  );

  React.useEffect(() => {
    let live = true;
    setRows(null);
    setError(null);
    tenant<Record<string, unknown>[]>("/proformas/advances")
      .then((d) => live && setRows(Array.isArray(d) ? d : []))
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 403)
          setError(tr("You don't have permission to view this."));
        else setError(e instanceof ApiError ? e.message : tr("Failed to load."));
      });
    return () => {
      live = false;
    };
  }, [nonce]);
  React.useEffect(() => {
    fin
      .loadClients()
      .then((o) =>
        setClientName(Object.fromEntries(o.map((x) => [x.id, x.label]))),
      )
      .catch(() => {});
  }, []);

  /*
   * The File column, named from the ids ON THIS PAGE (13930).
   *
   * `loadDossiers()` reads `/operations` unpaged — the first fifty files — so
   * an advance against the fifty-first showed eight characters of a uuid in
   * the column that says which shipment the money belongs to.
   */
  const { byId: dossierById } = useDossierRefs(
    React.useMemo(
      () => (rows || []).map((r) => (r.dossier_id ? String(r.dossier_id) : null)),
      [rows],
    ),
  );
  const dossierRef = React.useMemo(() => {
    const m: Record<string, string> = {};
    for (const [id, row] of dossierById) if (row.ref) m[id] = String(row.ref);
    return m;
  }, [dossierById]);

  const str = (r: Record<string, unknown>, k: string) =>
    r[k] == null ? "" : String(r[k]);
  const list = rows ?? [];
  // `?focus=<advance_id>` — a ⌘K result — scrolls to and rings that row.
  const { focusId } = useFocusRow(rows);
  const totalOpen = list.reduce(
    (s, r) =>
      s + Math.max(0, Number(r.amount ?? 0) - Number(r.applied_amount ?? 0)),
    0,
  );
  const columns: Column<Record<string, unknown>>[] = [
    {
      key: "received",
      label: tr("Received On"),
      render: (r) =>
        dateFmt(str(r, "received_on") || str(r, "created_at") || null),
    },
    {
      key: "client",
      label: tr("Client"),
      render: (r) => (
        <span className="font-medium text-foreground">
          {clientName[str(r, "client_id")] || ""}
        </span>
      ),
    },
    {
      key: "dossier",
      label: tr("File"),
      render: (r) => (
        <span className="num text-muted-foreground">
          {dossierRef[str(r, "dossier_id")] || ""}
        </span>
      ),
    },
    {
      key: "amount",
      label: tr("Amount"),
      className: "num text-right",
      render: (r) => (
        <>
          {moneyFmt(Number(r.amount ?? 0))}
          {r.account_amount != null && (
            <span className="micro block">{moneyFmt(Number(r.account_amount), str(r, "account_currency"))}</span>
          )}
          {Number(r.vat_amount) > 0 && (
            <span className="micro block">{tv("VAT {{amount}}", { amount: moneyFmt(Number(r.vat_amount)) })}</span>
          )}
        </>
      ),
    },
    {
      key: "applied",
      label: trc("Deducted", "advance"),
      className: "num text-right",
      render: (r) => moneyFmt(Number(r.applied_amount ?? 0)),
    },
    {
      key: "open",
      label: tr("Still Held"),
      className: "num text-right",
      render: (r) => (
        <span className="font-medium">
          {moneyFmt(
            Math.max(0, Number(r.amount ?? 0) - Number(r.applied_amount ?? 0)),
          )}
        </span>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (r) => (
        <div className="flex justify-end">
          <DocButton
            docType="PROFORMA_ADVANCE"
            id={str(r, "advance_id")}
            title={[tr("Advance Receipt"), clientName[str(r, "client_id")]].filter(Boolean).join(" · ")}
            label={tr("View")}
          />
        </div>
      ),
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Billing" to="/billing" />}
        title={tr("Proformas & Deposits")}
        description={tr("Money a client paid before being invoiced. The next invoice on the file deducts it.")}
        action={
          <div className="flex items-center gap-3">
            <AccessLink
              to="/sales/quotations"
              className="text-sm text-muted-foreground transition-colors hover:text-primary-ink"
            >
              {tr("View Quotations")} →
            </AccessLink>
            {can("create") && <Button onClick={() => setOpen(true)}>{tr("Record Advance")}</Button>}
          </div>
        }
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("Advances")} value={String(list.length)} />
        <KpiTile label={tr("Still Held")} value={moneyFmt(totalOpen)} />
      </KpiRow>
      <DataList
        columns={columns}
        rows={list}
        loading={rows === null}
        error={error}
        rowKey={(r, i) => str(r, "advance_id") || String(i)}
        highlightRowKey={focusId}
        empty={{
          title: tr("No advances yet"),
          hint: tr("Record what a client paid before being invoiced."),
        }}
      />

      <AdvancePaymentForm
        open={open}
        onClose={() => setOpen(false)}
        onPaid={reload}
      />
    </section>
  );
};
