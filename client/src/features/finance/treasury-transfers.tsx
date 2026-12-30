/**
 * Treasury › Transfers (MOD-82, Transact restructure §7.2, TRX-62 to TRX-65).
 *
 * The company's own money moving between two of its accounts: bank to cash
 * vault, bank to bank, a cash box banked, a Mobile Money sweep. It never
 * leaves the company, so it is not a payment request; it goes through 585
 * (money in transit) in two steps, each a ledger entry:
 *
 *   Send      Dr 585 / Cr the source
 *   Receive   Dr the target / Cr 585, and any exchange difference on 676 or 776
 *
 * Whoever raises a transfer never approves it, the CEO included; the server
 * refuses it, and the screen says so rather than offering a button that fails.
 * The bank's fee, and any cash a custodian counts short on arrival, leave the
 * company: they become payment requests recorded after the fact, and the
 * detail links to them.
 *
 * Treasury never creates an account: the pickers list the accounts Master
 * Data holds, with their balances read from the ledger.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { treasuryTransfer } from "@praxis/shared";
import { menuName, tr } from "@/lib/i18n";
import { pageShell } from "@/lib/layout";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Segmented } from "@/components/ui/segmented";
import { Pill, type Tone } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { AccessLink } from "@/components/ui/access-link";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { FilePicker, UploadList } from "@/components/ui/image-upload";
import { VaultPreviewDialog, type VaultPreviewDocument } from "@/components/vault-preview-dialog";
import { RecordDetails } from "@/components/record-details";
import { useUpload } from "@/lib/use-upload";
import { useUrlTab } from "@/lib/use-url-tab";
import { useResource, errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useCan } from "@/lib/route-access";
import { useAuth } from "@/app/auth/auth-context";
import { uploadVaultFile } from "@/lib/masterdata-api";
import { money, dateFmt, todayISO } from "@/lib/format";
import * as api from "@/lib/treasury-transfers-api";

const MODULE = "MOD-82";
const n = (v: unknown) => Number(v ?? 0);

/**
 * The stages a treasurer works through: the shared views
 * (treasuryTransfer.VIEWS), written out because ⌘K registers each one as a
 * tab and check:search reads the literals. `satisfies` keeps them to the
 * shared type, and VIEW_WORDS below must name every one.
 */
const VIEW_TABS = ["to-approve", "to-send", "in-transit", "all"] as const satisfies readonly api.TransferView[];
const VIEW_PARAM = "view";

const STATUS_WORDS: Record<api.TransferStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Waiting Approval",
  APPROVED: "Approved",
  IN_TRANSIT: "In Transit",
  RECEIVED: "Received",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};
const STATUS_TONES: Record<api.TransferStatus, Tone> = {
  DRAFT: "mute",
  SUBMITTED: "warn",
  APPROVED: "blue",
  IN_TRANSIT: "blue",
  RECEIVED: "ok",
  REJECTED: "bad",
  CANCELLED: "mute",
};
const statusWords = (s: api.TransferStatus) => tr(STATUS_WORDS[s] || "Draft");

/** "Main bank → Head-office cash box". */
const route = (t: Pick<api.TreasuryTransfer, "source_label" | "target_label">) => `${t.source_label} → ${t.target_label}`;

/** What arrives, when it is not simply the amount sent. */
function arrives(t: api.TreasuryTransfer) {
  return t.target_currency !== t.currency ? money(t.target_amount, t.target_currency) : null;
}

/* ── the draft ────────────────────────────────────────────────────────────── */

type DraftState = {
  source_account_id: string;
  target_account_id: string;
  amount: string;
  target_amount: string;
  exchange_rate: string;
  fee_amount: string;
  purpose: string;
  planned_on: string;
};

function fromRow(row: api.TreasuryTransfer | null): DraftState {
  return {
    source_account_id: row?.source_account_id ?? "",
    target_account_id: row?.target_account_id ?? "",
    amount: row ? String(n(row.amount)) : "",
    target_amount: row && row.target_currency !== row.currency ? String(n(row.target_amount)) : "",
    exchange_rate: "",
    fee_amount: row && n(row.fee_amount) > 0 ? String(n(row.fee_amount)) : "",
    purpose: row?.purpose ?? "",
    planned_on: row?.planned_on ?? "",
  };
}

/** The draft as the shared schema reads it: empty fields are absent, numbers are numbers. */
function toDraft(f: DraftState, crossCurrency: boolean): api.TransferDraft {
  const out: api.TransferDraft = {
    source_account_id: f.source_account_id,
    target_account_id: f.target_account_id,
    amount: Number(f.amount),
  };
  if (crossCurrency && f.target_amount !== "") out.target_amount = Number(f.target_amount);
  if (crossCurrency && f.target_amount === "" && f.exchange_rate !== "") out.exchange_rate = Number(f.exchange_rate);
  if (f.fee_amount !== "") out.fee_amount = Number(f.fee_amount);
  if (f.purpose.trim()) out.purpose = f.purpose.trim();
  if (f.planned_on) out.planned_on = f.planned_on;
  return out;
}

function TransferForm({
  row,
  accounts,
  onClose,
  onSaved,
}: {
  row: api.TreasuryTransfer | null;
  accounts: api.TransferAccount[];
  onClose: () => void;
  onSaved: (t: api.TreasuryTransfer) => void;
}) {
  const [f, setF] = React.useState<DraftState>(() => fromRow(row));
  const set = (k: keyof DraftState, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const source = accounts.find((a) => a.treasury_account_id === f.source_account_id) || null;
  const target = accounts.find((a) => a.treasury_account_id === f.target_account_id) || null;
  const crossCurrency = !!source && !!target && source.currency !== target.currency;
  const draft = toDraft(f, crossCurrency);
  // The same rules the API applies (packages/shared): one check, two places.
  const parsed = treasuryTransfer.create.safeParse(draft);
  const needsRate = crossCurrency && f.target_amount === "" && f.exchange_rate === "";
  const short = source ? n(f.amount) + n(f.fee_amount) > n(source.balance) + n(source.overdraft_limit) : false;
  const overFloat =
    target && target.float_limit !== null && target.float_limit !== undefined
      ? n(target.balance) + (crossCurrency ? n(f.target_amount) : n(f.amount)) > n(target.float_limit)
      : false;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!parsed.success || needsRate) return;
    setBusy(true);
    setError(null);
    try {
      const saved = row
        ? await api.updateTransfer(row.treasury_transfer_id, draft)
        : await api.createTransfer(draft);
      onSaved(saved);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const option = (a: api.TransferAccount) => (
    <option key={a.treasury_account_id} value={a.treasury_account_id}>
      {`${a.label} · ${money(a.balance, a.currency)}`}
    </option>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={row ? tr("Edit Transfer") : tr("New Transfer")}
      description={tr("Move the company's own money between two of its accounts.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("From")} required about={tr("The account the money leaves. Its balance must cover the amount and the bank's fee.")}>
            <Select value={f.source_account_id} onChange={(e) => set("source_account_id", e.target.value)}>
              <option value="">{tr("Choose an account")}</option>
              {accounts.map(option)}
            </Select>
          </Field>
          <Field label={tr("To")} required about={tr("The account the money arrives in. A cash box is confirmed by its custodian, with a count.")}>
            <Select value={f.target_account_id} onChange={(e) => set("target_account_id", e.target.value)}>
              <option value="">{tr("Choose an account")}</option>
              {accounts.filter((a) => a.treasury_account_id !== f.source_account_id).map(option)}
            </Select>
          </Field>
          <Field label={`${tr("Amount")}${source ? ` (${source.currency})` : ""}`} required>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.amount}
              onChange={(e) => set("amount", e.target.value)}
            />
          </Field>
          <Field
            label={`${tr("Bank Fee")}${source ? ` (${source.currency})` : ""}`}
            about={tr("What the bank charges for the transfer. It leaves through a payment request when the transfer is sent, charged to bank fees.")}
          >
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.fee_amount}
              onChange={(e) => set("fee_amount", e.target.value)}
            />
          </Field>
          {crossCurrency && (
            <>
              <Field
                label={`${tr("Amount That Arrives")} (${target!.currency})`}
                about={tr("What the bank says arrives. The difference with the base value sent is an exchange gain or loss when it arrives.")}
              >
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  className="num text-right"
                  value={f.target_amount}
                  onChange={(e) => set("target_amount", e.target.value)}
                />
              </Field>
              <Field
                label={tr("Agreed Rate")}
                about={tr("Units of the receiving currency for one unit sent. Give this or the amount that arrives.")}
              >
                <Input
                  type="number"
                  min="0"
                  step="0.00000001"
                  className="num text-right"
                  value={f.exchange_rate}
                  disabled={f.target_amount !== ""}
                  onChange={(e) => set("exchange_rate", e.target.value)}
                />
              </Field>
            </>
          )}
          <Field label={tr("Purpose")} className="sm:col-span-2">
            <Textarea rows={2} value={f.purpose} onChange={(e) => set("purpose", e.target.value)} />
          </Field>
          <Field label={tr("Planned On")}>
            <DateField value={f.planned_on} onChange={(iso) => set("planned_on", iso)} />
          </Field>
        </div>
        {short && (
          <Callout tone="warn">
            {tr("The source account does not hold the amount and the fee today. It is checked again at approval and when the money is sent.")}
          </Callout>
        )}
        {overFloat && (
          <Callout tone="warn">{tr("The receiving cash box will hold more than its float once this arrives.")}</Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !parsed.success || needsRate}
          onCancel={onClose}
          saveLabel={row ? tr("Save Changes") : tr("Save as Draft")}
        />
      </form>
    </Modal>
  );
}

/* ── the receipt, with the custodian's count ─────────────────────────────── */

function ReceiveForm({
  t,
  onClose,
  onDone,
}: {
  t: api.TreasuryTransfer;
  onClose: () => void;
  onDone: (t: api.TreasuryTransfer) => void;
}) {
  const isCash = t.target_kind === "CASH";
  const [on, setOn] = React.useState(todayISO());
  const [counted, setCounted] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const expected = n(t.target_amount);
  const shortfall = isCash && counted !== "" ? Math.round((expected - Number(counted)) * 100) / 100 : 0;
  const over = isCash && counted !== "" && Number(counted) > expected;
  const ready = !isCash || (counted !== "" && !over && (shortfall <= 0 || note.trim() !== ""));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(
        await api.receiveTransfer(t.treasury_transfer_id, {
          received_on: on || undefined,
          ...(isCash ? { counted_amount: Number(counted), count_note: note.trim() || undefined } : {}),
        }),
      );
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
      title={tr("Confirm Receipt")}
      description={`${route(t)} · ${money(t.target_amount, t.target_currency)}`}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Received On")} required>
            <DateField value={on} onChange={setOn} />
          </Field>
          {isCash && (
            <Field
              label={tr("Cash Counted")}
              required
              about={tr("Count what arrived before confirming it. A count short of what was sent needs a note, and the shortfall leaves through a payment request.")}
            >
              <Input
                type="number"
                min="0"
                step="0.01"
                className="num text-right"
                value={counted}
                onChange={(e) => setCounted(e.target.value)}
              />
            </Field>
          )}
          {isCash && shortfall > 0 && (
            <Field label={tr("What Happened")} required className="sm:col-span-2">
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          )}
        </div>
        {isCash && t.target_custodian_name && (
          <p className="micro">
            {tr("Confirmed by the cash box custodian")}: {t.target_custodian_name}
          </p>
        )}
        {over && <Callout tone="bad">{tr("The count is more than was sent. Count again.")}</Callout>}
        {shortfall > 0 && (
          <Callout tone="warn">
            {tr("Short by")} {money(shortfall, t.target_currency)}. {tr("A payment request records it once you confirm.")}
          </Callout>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons
          busy={busy}
          disabled={busy || !ready}
          onCancel={onClose}
          saveLabel={tr("Confirm Receipt")}
        />
      </form>
    </Modal>
  );
}

/* ── the slips ───────────────────────────────────────────────────────────── */

const SLIP_ACCEPT = "application/pdf,image/*";

function Slips({ t, canAttach, onChanged }: { t: api.TreasuryTransfer; canAttach: boolean; onChanged: () => void }) {
  const [preview, setPreview] = React.useState<VaultPreviewDocument | null>(null);
  const upload = useUpload<api.TreasuryTransfer>({
    profile: "document",
    send: (file, ctx) =>
      uploadVaultFile(
        file,
        { doc_type: "TREASURY_TRANSFER_SLIP", entity_ref: `treasury_transfer:${t.treasury_transfer_id}`, original_name: file.name },
        ctx,
      ).then((doc) => api.attachSlip(t.treasury_transfer_id, doc.doc_id)),
    onAllComplete: onChanged,
  });
  const ids = t.slip_vault_ids || [];
  return (
    <div className="space-y-2">
      <div className="micro">{tr("Bank or Deposit Slips")}</div>
      {ids.length ? (
        <ul className="flex flex-wrap gap-2">
          {ids.map((id, i) => (
            <li key={id}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPreview({ doc_id: id, title: `${tr("Slip")} ${i + 1}` })}
              >
                {`${tr("Slip")} ${i + 1}`}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="micro">{tr("No slip attached yet.")}</p>
      )}
      {canAttach && t.status !== "CANCELLED" && (
        <>
          <FilePicker
            accept={SLIP_ACCEPT}
            onPick={(files) => void upload.pick(files)}
            label={tr("Attach the Slip")}
            hint={tr("The bank's transfer advice or the deposit slip, as a PDF or a photo.")}
          />
          <UploadList items={upload.items} onRemove={upload.remove} onRetry={upload.retry} />
        </>
      )}
      <VaultPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/* ── the detail ──────────────────────────────────────────────────────────── */

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </>
  );
}

function TransferDetail({
  id,
  accounts,
  onClose,
  onChanged,
}: {
  id: string;
  accounts: api.TransferAccount[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const can = useCan(MODULE);
  const { user } = useAuth();
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [prompt, promptDialog] = usePrompt();
  const res = useResource(() => api.getTransfer(id), [id]);
  const [editing, setEditing] = React.useState(false);
  const [receiving, setReceiving] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const t = res.data;

  const done = (msg: string) => () => {
    toast.success(msg);
    res.reload();
    onChanged();
  };
  async function act(run: () => Promise<unknown>, msg: string) {
    setBusy(true);
    try {
      await run();
      done(msg)();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  if (!t) {
    return (
      <Modal open onClose={onClose} title={tr("Transfer")}>
        {res.error ? <ErrorState message={errMsg(res.error)} /> : <LoadingRow />}
      </Modal>
    );
  }

  const mine = !!user?.user_id && t.created_by === user.user_id;
  const twoBanks = t.source_kind === "BANK" && t.target_kind === "BANK";
  const warnings = t.warnings || [];

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`${t.doc_number || tr("Draft Transfer")} · ${money(t.amount, t.currency)}`}
      description={route(t)}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={STATUS_TONES[t.status]}>{statusWords(t.status)}</Pill>
          {t.purpose && <span className="text-sm text-muted-foreground">{t.purpose}</span>}
        </div>

        {t.status === "REJECTED" && t.rejection_reason && (
          <Callout tone="bad" title={tr("Rejected")}>
            {t.rejection_reason}
          </Callout>
        )}
        {warnings.some((w) => w.code === "ABOVE_FLOAT") && (
          <Callout tone="warn">
            {tr("The receiving cash box will hold more than its float once this arrives.")}
          </Callout>
        )}
        {t.status === "SUBMITTED" && mine && can("approve") && (
          <Callout tone="info">{tr("You raised this transfer, so someone else approves it.")}</Callout>
        )}

        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
          <Row label={tr("Amount Sent")}>
            <span className="num">{money(t.amount, t.currency)}</span>
          </Row>
          {arrives(t) && (
            <Row label={tr("Amount That Arrives")}>
              <span className="num">{arrives(t)}</span>
            </Row>
          )}
          {n(t.fee_amount) > 0 && (
            <Row label={tr("Bank Fee")}>
              <span className="num">{money(t.fee_amount, t.currency)}</span>
            </Row>
          )}
          {t.planned_on && <Row label={tr("Planned On")}>{dateFmt(t.planned_on)}</Row>}
          {t.created_by_name && <Row label={tr("Raised By")}>{t.created_by_name}</Row>}
          {t.approved_by_name && (
            <Row label={tr("Approved By")}>
              {t.approved_by_name} · {dateFmt(t.approved_at)}
            </Row>
          )}
          {t.sent_on && (
            <Row label={tr("Sent On")}>
              {dateFmt(t.sent_on)}
              {t.sent_by_name ? ` · ${t.sent_by_name}` : ""}
            </Row>
          )}
          {t.received_on && (
            <Row label={tr("Received On")}>
              {dateFmt(t.received_on)}
              {t.received_by_name ? ` · ${t.received_by_name}` : ""}
            </Row>
          )}
          {t.counted_amount !== null && t.counted_amount !== undefined && (
            <Row label={tr("Cash Counted")}>
              <span className="num">{money(t.counted_amount, t.target_currency)}</span>
            </Row>
          )}
          {t.count_note && <Row label={tr("Count Note")}>{t.count_note}</Row>}
          {t.fee_request_id && (
            <Row label={tr("Fee Request")}>
              <AccessLink
                to={`/payments/requests/${t.fee_request_id}`}
                className="font-medium text-primary-ink hover:underline"
              >
                {t.fee_request_number || tr("Open")}
              </AccessLink>
            </Row>
          )}
          {t.shortfall_request_id && (
            <Row label={tr("Shortfall Request")}>
              <AccessLink
                to={`/payments/requests/${t.shortfall_request_id}`}
                className="font-medium text-primary-ink hover:underline"
              >
                {t.shortfall_request_number || tr("Open")}
              </AccessLink>
            </Row>
          )}
          {t.cancel_reason && <Row label={tr("Why Cancelled")}>{t.cancel_reason}</Row>}
        </dl>

        <Slips t={t} canAttach={can("edit")} onChanged={done(tr("Slip attached."))} />

        <RecordDetails kind="treasury_transfer" id={t.treasury_transfer_id} readWith={t} />

        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          {t.status === "DRAFT" && can("edit") && (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
                {tr("Edit")}
              </Button>
              <Button
                disabled={busy}
                onClick={() => act(() => api.submitTransfer(t.treasury_transfer_id), tr("Sent for approval."))}
              >
                {tr("Submit for Approval")}
              </Button>
            </>
          )}
          {t.status === "SUBMITTED" && can("approve") && !mine && (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const reason = await prompt({
                    title: tr("Reject Transfer"),
                    label: tr("Reason"),
                    description: tr("The person who raised it sees this and can change the draft."),
                    multiline: true,
                    validate: (v) => (v.trim() ? null : tr("Say why.")),
                  });
                  if (reason) void act(() => api.rejectTransfer(t.treasury_transfer_id, reason), tr("Transfer rejected."));
                }}
              >
                {tr("Reject")}
              </Button>
              <Button
                disabled={busy}
                onClick={() => act(() => api.approveTransfer(t.treasury_transfer_id), tr("Transfer approved."))}
              >
                {tr("Approve")}
              </Button>
            </>
          )}
          {t.status === "REJECTED" && can("edit") && (
            <Button
              disabled={busy}
              onClick={() => act(() => api.reopenTransfer(t.treasury_transfer_id), tr("Back to draft."))}
            >
              {tr("Reopen as Draft")}
            </Button>
          )}
          {t.status === "APPROVED" && can("disburse") && (
            <>
              {twoBanks && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    const ok = await confirm({
                      title: tr("Send and Receive"),
                      body: tr("Both banks show the money today. It is sent and received in one step, still through 585."),
                      confirmLabel: tr("Send and Receive"),
                    });
                    if (ok) void act(() => api.sendAndReceiveTransfer(t.treasury_transfer_id), tr("Transfer sent and received."));
                  }}
                >
                  {tr("Send and Receive")}
                </Button>
              )}
              <Button
                disabled={busy}
                onClick={async () => {
                  const on = await prompt({
                    title: tr("Send Transfer"),
                    label: tr("Sent On"),
                    type: "date",
                    defaultValue: todayISO(),
                    description: n(t.fee_amount) > 0
                      ? tr("The money leaves the source today and is in transit until it arrives. The bank's fee becomes a payment request.")
                      : tr("The money leaves the source today and is in transit until it arrives."),
                    confirmLabel: tr("Send"),
                  });
                  if (on !== null) void act(() => api.sendTransfer(t.treasury_transfer_id, on || undefined), tr("Transfer sent."));
                }}
              >
                {tr("Send")}
              </Button>
            </>
          )}
          {t.status === "IN_TRANSIT" && can("disburse") && (
            <Button disabled={busy} onClick={() => setReceiving(true)}>
              {tr("Confirm Receipt")}
            </Button>
          )}
          {["DRAFT", "SUBMITTED", "APPROVED"].includes(t.status) && can("edit") && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                const reason = await prompt({
                  title: tr("Cancel Transfer"),
                  label: tr("Reason"),
                  description: tr("Nothing has moved yet, so cancelling posts nothing."),
                  confirmLabel: tr("Cancel Transfer"),
                  cancelLabel: tr("Keep It"),
                });
                if (reason !== null) void act(() => api.cancelTransfer(t.treasury_transfer_id, reason || undefined), tr("Transfer cancelled."));
              }}
            >
              {tr("Cancel Transfer")}
            </Button>
          )}
        </div>
      </div>
      {editing && (
        <TransferForm
          row={t}
          accounts={accounts}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            done(tr("Draft saved."))();
          }}
        />
      )}
      {receiving && (
        <ReceiveForm
          t={t}
          onClose={() => setReceiving(false)}
          onDone={() => {
            setReceiving(false);
            done(tr("Receipt confirmed."))();
          }}
        />
      )}
      {confirmDialog}
      {promptDialog}
    </Modal>
  );
}

/* ── the page ────────────────────────────────────────────────────────────── */

const VIEW_WORDS: Record<api.TransferView, string> = {
  "to-approve": "To Approve",
  "to-send": "To Send",
  "in-transit": "In Transit",
  all: "All",
};

export function TreasuryTransfersPage() {
  const can = useCan(MODULE);
  const [view, setView] = useUrlTab<api.TransferView>(VIEW_TABS, "all", VIEW_PARAM);
  const [params, setParams] = useSearchParams();
  const focus = params.get("focus");
  const [creating, setCreating] = React.useState(false);
  // `?focus=` is the transfer open over the list, so it stays where it is in it.
  const list = useRegister<api.TreasuryTransfer>("/treasury-transfers", { view }, { opensBy: "-date", bringForward: false });
  const tiles = useResource(() => api.transferTiles(), []);
  const accounts = useResource(() => api.transferAccounts(), []);
  const k = tiles.data;

  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("focus", id);
    else next.delete("focus");
    setParams(next, { replace: true });
  };
  const reload = () => {
    list.reload();
    tiles.reload();
    accounts.reload();
  };

  const columns: Column<api.TreasuryTransfer>[] = [
    {
      key: "doc_number",
      label: tr("Number"),
      render: (r) => <span className="font-medium text-foreground">{r.doc_number || tr("Draft")}</span>,
    },
    { key: "route", label: tr("From and To"), render: (r) => route(r) },
    {
      key: "amount",
      label: tr("Amount"),
      className: "num text-right",
      render: (r) => (
        <span>
          {money(r.amount, r.currency)}
          {arrives(r) && <span className="micro block">{`${tr("Arrives")} ${arrives(r)}`}</span>}
        </span>
      ),
    },
    {
      key: "when",
      label: tr("Date"),
      sort: "date",
      render: (r) => dateFmt(r.received_on || r.sent_on || r.planned_on || r.created_at),
    },
    {
      key: "status",
      label: tr("Status"),
      render: (r) => <Pill tone={STATUS_TONES[r.status]}>{statusWords(r.status)}</Pill>,
    },
  ];

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Treasury" to="/treasury" />}
        title={menuName("Transfers")}
        description={tr("The company's own money moving between its accounts, through money in transit (585).")}
        action={can("create") && <Button onClick={() => setCreating(true)}>{tr("New Transfer")}</Button>}
      />
      <HubTabs />
      <KpiRow>
        <KpiTile label={tr("To Approve")} value={String(k?.to_approve ?? 0)} onClick={() => setView("to-approve")} active={view === "to-approve"} />
        <KpiTile label={tr("To Send")} value={String(k?.to_send ?? 0)} onClick={() => setView("to-send")} active={view === "to-send"} />
        <KpiTile
          label={tr("In Transit")}
          value={money(k?.in_transit_value ?? 0)}
          hint={`${k?.in_transit ?? 0} ${tr("transfers")}`}
          onClick={() => setView("in-transit")}
          active={view === "in-transit"}
          tone={n(k?.in_transit) > 0 ? "warn" : undefined}
        />
        <KpiTile label={tr("Received This Month")} value={String(k?.received_this_month ?? 0)} />
      </KpiRow>
      <Segmented<api.TransferView>
        label={tr("Stage")}
        value={view}
        onChange={setView}
        options={VIEW_TABS.map((v) => ({ value: v, label: tr(VIEW_WORDS[v]) }))}
      />
      <DataList
        {...list.table}
        columns={columns}
        rowKey={(r) => r.treasury_transfer_id}
        onRowClick={(r) => open(r.treasury_transfer_id)}
        empty={{
          title: tr("No transfers here"),
          hint: tr("Money moved between two of the company's own accounts."),
        }}
      />
      {creating && (
        <TransferForm
          row={null}
          accounts={accounts.data || []}
          onClose={() => setCreating(false)}
          onSaved={(t) => {
            setCreating(false);
            reload();
            open(t.treasury_transfer_id);
          }}
        />
      )}
      {focus && (
        <TransferDetail id={focus} accounts={accounts.data || []} onClose={() => open(null)} onChanged={reload} />
      )}
    </section>
  );
}
