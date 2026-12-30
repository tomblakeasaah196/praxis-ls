/**
 * Treasury 360 dossier.
 *
 * `TreasuryDossier` is the reusable body — header card, KPI row, tabbed
 * collections. It's used inline by the master–detail list
 * (features/master/treasury/index.tsx) and by the deep-link route
 * (features/master/treasury/dossier-page.tsx), the same shape as party-360 and
 * entity-360.
 *
 * One /treasury-accounts/:id/360 call feeds every tab. Everything renders for
 * a brand-new account with nothing posted — the KPIs show zero, the tabs show
 * their empty states, the readiness checklist is what "what do I do next" reads
 * from. That was the whole point of the audit.
 */
import * as React from "react";
import { localName, tn, tr, trc, tv } from "@/lib/i18n";
import { useNavigate, useParams } from "react-router-dom";
import { AccessLink } from "@/components/ui/access-link";
import { Pill, type Tone } from "@/components/ui/pill";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { useResource, errMsg } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { money, dateFmt, dateTimeFmt, cell } from "@/lib/format";
import { accountCategoryName } from "@/lib/names";
import { serverWords } from "@/lib/server-words";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { InfoHint } from "@/components/ui/info-hint";
import { Callout } from "@/components/ui/callout";
import { PendingChangesCard } from "@/features/masterdata/pending-changes-card";
import { sentForApproval } from "@/features/masterdata/pending-changes";
import { PrimaryHandoverModal, type Handover } from "./primary-handover-modal";
import type { CompanyLetter } from "@/lib/finance-api";
import * as api from "@/lib/treasury-api";
import { actionLabel } from "./treasury-helpers";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { AccountModal } from "./account-modal";
import { DocumentModal, TREASURY_VAULT_TYPE, DOCUMENT_TYPES } from "./document-modal";
import { ScanAttachment } from "@/components/scan-attachment";
import { RecordDetails } from "@/components/record-details";
import { openVaultDoc } from "@/lib/vault-file";
import { useCan } from "@/lib/route-access";
import { SignatoryModal } from "./signatory-modal";
import { ReconciliationTab } from "./reconciliation-tab";
import { ReconReadOnly } from "./recon-access";
import { TreasuryKpiDrill, type TreasuryKpiKind } from "./treasury-kpi-drill";

const RENEWAL_TONE: Record<"APPROACHING" | "DUE" | "EXPIRED", Tone> = {
  APPROACHING: "warn",
  DUE: "bad",
  EXPIRED: "bad",
};

/** "Expired 3 days ago" / "Expires in 12 days" — the renewal reminder. */
function renewalLabel(state: "APPROACHING" | "DUE" | "EXPIRED", days: number | null): string {
  if (state === "EXPIRED") {
    return days === null ? tr("Expired") : tn(Math.abs(days), "Expired {{n}} day ago", "Expired {{n}} days ago");
  }
  if (days === 0) return tr("Expires today");
  return days === null ? tr("Expiring Soon") : tn(days, "Expires in {{n}} day", "Expires in {{n}} days");
}

// @french:keep each tab's address (?tab=); its name is TAB_LABEL
const TABS = [
  "Overview",
  "Statement",
  "Reconciliation",
  "CoA leaf",
  "Signatories",
  "Documents",
  "Timeline",
] as const;
type Tab = (typeof TABS)[number];

/**
 * A tab's VALUE is a URL (`?tab=CoA leaf`, and the screen registry's
 * `treasury_360_*` tabs point at it), so a rename happens here, at the point
 * of display (TD-06), the way entity-360's TAB_LABEL does it.
 */
const TAB_LABEL: Partial<Record<Tab, string>> = { "CoA leaf": "Ledger Account" };

/** Signatory type in words, never the stored code (TD-08). */
const SIGNATORY_TYPE: Record<string, string> = { PRIMARY: "Primary", JOINT: "Joint" };

/** Document type in words, from the form's own list (TD-09). */
const DOCUMENT_TYPE_LABEL: Record<string, string> = Object.fromEntries(
  DOCUMENT_TYPES.map((t) => [t.value, t.label]),
);

/**
 * The audit ledger's action keys in words (TD-10). An action nobody has named
 * yet reads as its last part with the underscores gone, never as a code.
 */

/** A journal line's status in words: `validated` is what the books call Posted (TD-07). */
function lineStatus(status: string): string {
  if (status === "validated") return trc("Posted", "line");
  if (status === "draft") return tr("Draft");
  if (status === "reversed") return trc("Reversed", "line");
  return status ? status.charAt(0).toUpperCase() + status.slice(1) : "";
}

const letterPage = (id: string) => `/documents/BANK_AUTHORISATION/${id}`;

/** The letter to the bank while it waits for its approver, or once they refused it. */
function LetterStanding({ letters }: { letters?: CompanyLetter[] }) {
  return (letters || []).map((l) => (
    <Callout
      key={l.letter_id}
      className="mb-3"
      tone={l.status === "REJECTED" ? "warn" : "info"}
      title={l.status === "REJECTED" ? tr("Bank Letter Not Approved") : tr("Bank Letter Waiting for Approval")}
      action={<AccessLink to={letterPage(l.letter_id)} className="font-medium underline underline-offset-2">{tr("Open Letter")}</AccessLink>}
    >
      {l.status === "REJECTED"
        ? tv("The letter of {{date}} was refused. Open it to read why, then write a new one.", { date: dateFmt(l.written_on) })
        : tv("The letter of {{date}} is filed here once it is approved.", { date: dateFmt(l.written_on) })}
    </Callout>
  ));
}

/** Opens a filed scan. The read half of `<ScanAttachment>`, for a role that may
 *  look at the file and not replace it. */
function ViewScanButton({
  vaultId,
  onError,
}: {
  vaultId: string;
  onError: (message: string | null) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        onError(null);
        try {
          await openVaultDoc(vaultId);
        } catch (e) {
          onError(errMsg(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? tr("Opening…") : tr("View")}
    </Button>
  );
}

function Detail({
  label,
  children,
}: {
  label: string;
  children?: React.ReactNode;
}) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div className="space-y-0.5">
      <dt className="micro text-muted-foreground">{label}</dt>
      <dd
        className={`text-sm ${empty ? "text-muted-foreground" : "text-foreground"}`}
      >
        {empty ? tr("Not set") : children}
      </dd>
    </div>
  );
}

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {/* A sibling of the heading, never a child, so the heading's name stays its title. */}
          {description && <InfoHint label={tv("About {{title}}", { title })}>{description}</InfoHint>}
        </div>
        {action && <div>{action}</div>}
      </div>
      {children}
    </section>
  );
}

function MiniTable({
  head,
  children,
  empty,
  emptyLabel,
}: {
  head: React.ReactNode;
  children: React.ReactNode;
  empty: boolean;
  emptyLabel?: string;
}) {
  if (empty)
    return (
      <div className="px-3 py-6 text-center micro">
        {emptyLabel || tr("Nothing here yet.")}
      </div>
    );
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>{head}</tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}
const Th = ({ children, r }: { children?: React.ReactNode; r?: boolean }) => (
  <th className={`px-3 py-2 font-medium ${r ? "text-right" : "text-left"}`}>
    {children}
  </th>
);
const Td = ({
  children,
  r,
  className = "",
  title,
}: {
  children?: React.ReactNode;
  r?: boolean;
  className?: string;
  title?: string;
}) => (
  <td className={`px-3 py-1.5 ${r ? "text-right num" : ""} ${className}`} title={title}>
    {children}
  </td>
);

function amount(
  v: string | number | null | undefined,
  currency: string,
): string {
  if (v === null || v === undefined || v === "") return "";
  const n = typeof v === "number" ? v : Number(v);
  return isNaN(n) ? "" : money(n, currency);
}

/**
 * The reusable dossier body. `id` is the treasury_account_id; `onAction` is a
 * bag of write callbacks the parent list wires up (activate/verify/primary).
 * Both are optional so this stays renderable in isolation.
 */
export function TreasuryDossier({
  id,
  onChanged,
}: {
  id: string;
  onChanged?: () => void;
}) {
  const { data, error, loading, reload } = useResource(
    () => api.getDossier(id),
    [id],
  );
  // `?tab=` (use-url-tab), not local state: this 360 exists on its own route
  // precisely to be deep-linkable, and a reload was dumping the reader back on
  // Overview. "Overview" is the fallback, so the param is omitted there.
  const [tab, setTab] = useUrlTab<Tab>(TABS, "Overview");
  // Which movement tile's lines are open, if any (./treasury-kpi-drill).
  const [drill, setDrill] = React.useState<TreasuryKpiKind | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [docError, setDocError] = React.useState<string | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const [docModalOpen, setDocModalOpen] = React.useState(false);
  const [sigModalOpen, setSigModalOpen] = React.useState(false);
  // TD-08: the signatory being edited, or null for a new one.
  const [sigEditing, setSigEditing] = React.useState<api.TreasurySignatory | null>(null);
  // D1: deactivating the primary account asks who takes over.
  const [handoverOpen, setHandoverOpen] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const [prompt, promptDialog] = usePrompt();
  const toast = useToast();
  const navigate = useNavigate();
  // Every write on this 360 is guarded by MOD-09 on the server: `edit` for the
  // account's own flags, signatories, documents and the letter, `approve` for
  // reversing a journal line. A role that only reads sees none of them.
  const can = useCan("MOD-09");
  const canEdit = can("edit");
  const canApprove = can("approve");

  /**
   * Write the bank's signatory letter and open it, where its approver answers
   * and signs (SIG-08). Approved, it is filed under Documents. The name of the
   * legal representative is asked for (optional) because it is the one fact the
   * signatories themselves do not carry.
   */
  async function generateLetter() {
    const signedBy = await prompt({
      title: tr("Signatory Authorisation Letter"),
      label: tr("Signed for the Company By"),
      hint: tr("Optional. Printed under the signature line until the letter is signed."),
      optional: true,
      confirmLabel: tr("Generate Letter"),
    });
    if (signedBy === null) return;
    setBusy("letter");
    setActionError(null);
    try {
      const letter = await api.generateAuthorisationLetter(id, { signed_by: signedBy.trim() || null });
      toast.success(letter.status === "APPROVED" ? tr("Letter generated and filed under Documents.") : tr("Letter sent for approval"));
      navigate(letterPage(letter.letter_id));
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Run a state change and SAY what happened (A-04). In LIVE, Verify, Set
   * Primary and Deactivate wait for the Treasury chain (owner decision D2), and
   * the server answers 202 with the request: then the toast says so instead of
   * claiming a change that has not happened yet.
   */
  async function doAction(key: string, run: () => Promise<unknown>, done: string) {
    setBusy(key);
    setActionError(null);
    try {
      const result = await run();
      toast.success(sentForApproval(result) ? tr("Sent for approval") : done);
      reload();
      onChanged?.();
    } catch (e) {
      setActionError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /** A write on a row (signatory, document): toast either way, never silent (TD-08, TD-09). */
  async function rowAction(run: () => Promise<unknown>, done: string) {
    try {
      await run();
      toast.success(done);
      reload();
      onChanged?.();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  if (loading) return <LoadingRow />;
  if (error) return <ErrorState message={error} />;
  if (!data)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("This treasury account does not exist or you don't have access.")}
      />
    );

  const a = data.account;
  const c = data.category;
  const activeTone: Tone = a.is_active ? "ok" : "mute";
  const label = String(a.label || tr("Account"));
  // TD-02: what Verify still needs, by the form's labels. Verify stays in view
  // (D1) and says why it cannot run yet instead of failing on the click.
  const verifyMissing = data.verify_missing || [];
  const verifyBlocked = verifyMissing.length > 0
    ? tv("Fill in {{missing}} first, using Edit.", { missing: verifyMissing.map((m) => tr(m)).join(", ") })
    : null;

  async function onVerify() {
    const ok = await confirm({
      title: tr("Verify this account?"),
      body: tr("Confirm that the bank details match the bank's own letter. In LIVE the Treasury approval chain decides it."),
      confirmLabel: tr("Verify Account"),
    });
    if (ok) await doAction("verify", () => api.verifyAccount(id), tv("{{label}} verified", { label }));
  }

  async function onUnverify() {
    const ok = await confirm({
      title: tr("Mark this account as unverified?"),
      body: tr("Its bank details will need checking against the bank's letter again before anyone relies on them."),
      confirmLabel: tr("Mark Unverified"),
      destructive: true,
    });
    if (ok) await doAction("verify", () => api.unverifyAccount(id), tv("{{label}} marked unverified", { label }));
  }

  async function onSetPrimary() {
    const ok = await confirm({
      title: tr("Make this the primary account?"),
      body: tr("Payments and receipts in this category default to it, and the current primary account stops being the default."),
      confirmLabel: tr("Set as Primary"),
    });
    if (ok) await doAction("primary", () => api.setAccountPrimary(id), tv("{{label}} is now the primary account", { label }));
  }

  async function onActivate() {
    const ok = await confirm({
      title: tr("Activate this account?"),
      body: tr("It appears in payment pickers again and its ledger account takes new entries."),
      confirmLabel: tr("Activate Account"),
    });
    if (ok) await doAction("active", () => api.setAccountActive(id, true), tv("{{label}} activated", { label }));
  }

  async function onDeactivate() {
    // The primary account names its successor first (D1).
    if (a.is_primary) {
      setHandoverOpen(true);
      return;
    }
    const ok = await confirm({
      title: tr("Deactivate this account?"),
      body: tr("It leaves the payment pickers and its ledger account takes no new entries. Its history stays, and you can activate it again."),
      confirmLabel: tr("Deactivate Account"),
      destructive: true,
    });
    if (ok) await doAction("active", () => api.setAccountActive(id, false), tv("{{label}} deactivated", { label }));
  }

  async function deactivatePrimary(handover: Handover) {
    // Errors stay in the dialog, so the person can pick again.
    const result = await api.setAccountActive(id, false, handover);
    toast.success(sentForApproval(result) ? tr("Sent for approval") : tv("{{label}} deactivated", { label }));
    reload();
    onChanged?.();
  }

  // A change already waiting for the Treasury chain is not offered again (LIVE, D2):
  // the card below names it and who decides it.
  const waiting = new Set((data.pending_changes || []).map((p) => p.change_type));

  return (
    <div className="space-y-4">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">{cell(a.label)}</h2>
            {a.is_primary && <Pill tone="blue">{tr("Primary")}</Pill>}
            {a.is_verified ? (
              <Pill tone="ok">{tr("Verified")}</Pill>
            ) : (
              <Pill tone="warn">{tr("Unverified")}</Pill>
            )}
            <Pill tone={activeTone}>{a.is_active ? tr("Active") : tr("Inactive")}</Pill>
          </div>
          <p className="micro text-muted-foreground">
            {c ? <>{accountCategoryName(c.label)} · </> : null}
            {tr("Ledger Account")}{" "}
            <code className="rounded bg-muted px-1">{cell(a.coa_code)}</code>
            {c ? (
              <>
                {" "}
                {tr("under")}{" "}
                <code className="rounded bg-muted px-1">
                  {cell(c.coa_parent_code)}
                </code>
              </>
            ) : null}
            {" · "}
            {cell(a.currency)}
          </p>
        </div>
        {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          {/* D1: Edit stays in view, and Verify while the account is
              unverified. Everything else is behind the Account Actions menu,
              each confirmed, the destructive one last. A treasury account is
              never deleted: its ledger account is referenced by history. */}
          <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
            {tr("Edit")}
          </Button>
          {!a.is_verified && !waiting.has("VERIFY") && (
            <>
              <Button
                size="sm"
                loading={busy === "verify"}
                disabled={!!verifyBlocked}
                aria-describedby={verifyBlocked ? "treasury-verify-blocked" : undefined}
                onClick={() => void onVerify()}
              >
                {tr("Verify")}
              </Button>
              {verifyBlocked && (
                <>
                  <span id="treasury-verify-blocked" className="sr-only">{verifyBlocked}</span>
                  <InfoHint label={tr("Why Verify is unavailable")} textId="treasury-verify-blocked">
                    {verifyBlocked}
                  </InfoHint>
                </>
              )}
            </>
          )}
          <MoreMenu label={tr("Account Actions")} disabled={busy !== null}>
            {!a.is_primary && a.is_active && !waiting.has("SET_PRIMARY") && (
              <DropdownItem onSelect={() => void onSetPrimary()}>{tr("Set as Primary")}</DropdownItem>
            )}
            {a.is_verified && (
              <DropdownItem onSelect={() => void onUnverify()}>{tr("Mark Unverified")}</DropdownItem>
            )}
            {a.is_active ? (
              !waiting.has("DEACTIVATE") && <>
                <DropdownSeparator />
                <DropdownItem destructive onSelect={() => void onDeactivate()}>
                  {tr("Deactivate")}
                </DropdownItem>
              </>
            ) : (
              <DropdownItem onSelect={() => void onActivate()}>{tr("Activate")}</DropdownItem>
            )}
          </MoreMenu>
        </div>
        )}
      </div>
      {actionError && <ErrorState message={actionError} />}

      {/* D2: what waits on the Treasury chain, who decides it, and Approve or
          Reject for that person only (never the requester). */}
      <PendingChangesCard
        items={data.pending_changes}
        approveGrant={canApprove}
        onDecide={(crid, action, body) => api.decideAccountChange(id, crid, action, body)}
        onDone={(message) => {
          toast.success(message);
          reload();
          onChanged?.();
        }}
      />

      {handoverOpen && (
        <PrimaryHandoverModal
          open={handoverOpen}
          account={a}
          onClose={() => setHandoverOpen(false)}
          onConfirm={deactivatePrimary}
        />
      )}

      <AccountModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        editing={a}
        custodianName={data.custodian?.full_name ?? null}
        hasEntries={(data.recent_lines || []).length > 0}
        onSaved={() => {
          reload();
          onChanged?.();
        }}
      />

      <DocumentModal
        open={docModalOpen}
        onClose={() => setDocModalOpen(false)}
        accountId={id}
        onSaved={() => {
          reload();
          onChanged?.();
        }}
      />

      <SignatoryModal
        open={sigModalOpen}
        onClose={() => {
          setSigModalOpen(false);
          setSigEditing(null);
        }}
        accountId={id}
        editing={sigEditing}
        currency={a.currency || "XAF"}
        onSaved={() => {
          reload();
          onChanged?.();
        }}
      />

      {confirmDialog}
      {promptDialog}

      {/* ── KPIs ────────────────────────────────────────────────────────── */}
      <KpiRow stack>
        <KpiTile
          label={tr("Balance")}
          value={amount(data.kpis.balance, data.kpis.currency)}
        />
        <KpiTile
          label={tr("Opening Balance")}
          value={amount(data.kpis.opening_balance, data.kpis.currency)}
        />
        {/* Balance and Opening are figures, not sums of a list, and stay
            inert. The four movement tiles open the lines they add up. */}
        <KpiTile
          label={tr("Debits Posted")}
          value={amount(data.kpis.debit_total, data.kpis.currency)}
          onClick={() => setDrill("debits")}
        />
        <KpiTile
          label={tr("Credits Posted")}
          value={amount(data.kpis.credit_total, data.kpis.currency)}
          onClick={() => setDrill("credits")}
        />
        <KpiTile
          label={tr("Net This Month")}
          value={amount(data.kpis.mtd.net, data.kpis.currency)}
          onClick={() => setDrill("mtd")}
        />
        <KpiTile
          label={tr("Net This Year")}
          value={amount(data.kpis.ytd.net, data.kpis.currency)}
          onClick={() => setDrill("ytd")}
        />
        <KpiTile
          label={tr("Unreconciled")}
          value={data.kpis.unreconciled_count === null ? tr("None yet") : String(data.kpis.unreconciled_count)}
          hint={data.kpis.unreconciled_count ? tr("Items needing reconciliation") : tr("All items reconciled")}
          onClick={() => setTab("Reconciliation")}
        />
      </KpiRow>
      {drill && (
        <TreasuryKpiDrill
          kind={drill}
          accountId={id}
          accountLabel={label}
          coaCode={a.coa_code}
          onClose={() => setDrill(null)}
        />
      )}

      {/* Readiness — the empty-state that explains itself. */}
      {data.readiness.percent < 100 && (
        <Section
          title={`${trc("Readiness", "setup")} · ${data.readiness.done}/${data.readiness.total}`}
          description={tr("What is still missing before this account is fully set up.")}
        >
          <div className="grid gap-1.5 sm:grid-cols-2">
            {data.readiness.items
              .filter((i) => !i.ok)
              .map((i) => (
                <div key={i.key} className="flex items-start gap-2 text-sm">
                  <span className="mt-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full border border-warn/40 text-warn">
                    !
                  </span>
                  <div>
                    <div className="text-foreground">{tr(i.label)}</div>
                    {i.hint && (
                      <div className="micro text-muted-foreground">
                        {serverWords(i.hint)}
                      </div>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </Section>
      )}

      {/* ── Tabs ──────────────────────────────────────────────────────────
          Seven sections, and this strip used to be the app's third look for the
          same control (rounded folder tabs). `SectionTabs` is the shared one:
          one row on a phone, the active section centred, fading at whichever
          edge has more. */}
      <SectionTabs
        label={tr("Treasury Sections")}
        value={tab}
        onChange={setTab}
        sticky
        // Said here and not left to the split pane: the dossier is also a page.
        record={{ kind: tr("Treasury account"), name: label }}
        className="mb-3"
        tabs={TABS.map((t) => ({ value: t, label: trc(TAB_LABEL[t] ?? t, "account") }))}
      />

      {tab === "Overview" && (
        <div className="grid gap-4 lg:grid-cols-2">
          {(c ? c.is_bank_identity : a.kind === "BANK") && (
            <Section title={tr("Bank Identity")}>
              <dl className="grid gap-3 sm:grid-cols-2">
                <Detail label={tr("Bank")}>{cell(a.bank_name)}</Detail>
                <Detail label={tr("Branch")}>{cell(a.branch)}</Detail>
                <Detail label={tr("Account Number")}>{cell(a.account_number)}</Detail>
                <Detail label={tr("IBAN")}>{cell(a.iban)}</Detail>
                <Detail label={tr("SWIFT / BIC")}>{cell(a.swift_bic)}</Detail>
                <Detail label={tr("Routing Code")}>{cell(a.routing_code)}</Detail>
                <Detail label={tr("Account Holder")}>{cell(a.holder_name)}</Detail>
                <Detail label={tr("Statement Day")}>
                  {a.statement_day ? String(a.statement_day) : null}
                </Detail>
              </dl>
            </Section>
          )}
          {(c ? c.is_momo_identity : a.kind === "MOMO") && (
            <Section title={tr("Mobile Money Identity")}>
              <dl className="grid gap-3 sm:grid-cols-2">
                <Detail label={tr("MoMo Number")}>{cell(a.momo_number)}</Detail>
                <Detail label={tr("MoMo Network")}>{cell(a.momo_network)}</Detail>
                <Detail label={tr("Till Number")}>{cell(a.momo_till)}</Detail>
                <Detail label={tr("Merchant or Agent")}>{cell(a.momo_agent)}</Detail>
                <Detail label={tr("Fee Charge Account")}>{cell(a.momo_fee_account)}</Detail>
              </dl>
            </Section>
          )}
          {c?.requires_custodian && (
            <Section
              title={tr("Custodian")}
              description={tr("The person who answers for this account's cash and its payouts.")}
            >
              <dl className="grid gap-3 sm:grid-cols-2">
                <Detail label={tr("Custodian")}>
                  {data.custodian ? data.custodian.full_name : null}
                </Detail>
                <Detail label={tr("Location")}>{cell(a.location)}</Detail>
                <Detail label={tr("Float Limit")}>
                  {amount(a.float_limit, a.currency)}
                </Detail>
                <Detail label={tr("Contact")}>
                  {data.custodian
                    ? [data.custodian.email, data.custodian.phone]
                        .filter(Boolean)
                        .join(" · ")
                    : null}
                </Detail>
              </dl>
            </Section>
          )}
          <Section title={tr("Last Movements")}>
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail label={tr("Last Debit")}>
                {data.last_debit ? (
                  <div>
                    <div className="font-medium">
                      {amount(data.last_debit.amount, a.currency)}
                    </div>
                    <div className="micro text-muted-foreground">
                      {dateFmt(data.last_debit.entry_date)} ·{" "}
                      {cell(data.last_debit.description)}
                    </div>
                  </div>
                ) : null}
              </Detail>
              <Detail label={tr("Last Credit")}>
                {data.last_credit ? (
                  <div>
                    <div className="font-medium">
                      {amount(data.last_credit.amount, a.currency)}
                    </div>
                    <div className="micro text-muted-foreground">
                      {dateFmt(data.last_credit.entry_date)} ·{" "}
                      {cell(data.last_credit.description)}
                    </div>
                  </div>
                ) : null}
              </Detail>
            </dl>
          </Section>
          <Section title={tr("Verification")}>
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail label={tr("Status")}>
                {a.is_verified ? tr("Verified") : tr("Unverified")}
              </Detail>
              <Detail label={tr("Verified By")}>
                {data.verifier ? data.verifier.full_name : null}
              </Detail>
              <Detail label={tr("Verified On")}>{a.verified_at ? dateTimeFmt(a.verified_at) : null}</Detail>
              <Detail label={tr("Opening Date")}>{a.opening_date ? dateFmt(a.opening_date) : null}</Detail>
            </dl>
          </Section>
          <RecordDetails kind="treasury_account" id={a.treasury_account_id} readWith={data} />
        </div>
      )}

      {tab === "Statement" && (
        <Section
          title={tr("Recent Journal Lines")}
          description={tr("Every posting to this account's ledger account, newest first. Only posted lines count in the balance and the monthly figures; drafts and reversed entries do not.")}
        >
          <MiniTable
            head={
              <>
                <Th>{tr("Date")}</Th>
                <Th>{tr("Journal and Number")}</Th>
                <Th>{tr("Description")}</Th>
                <Th r>{tr("Debit")}</Th>
                <Th r>{tr("Credit")}</Th>
                <Th>{tr("Status")}</Th>
                <Th r>{tr("Reversal")}</Th>
              </>
            }
            empty={data.recent_lines.length === 0}
            emptyLabel={tr("No postings on this account yet. They appear here once an invoice or a receipt is posted.")}
          >
            {data.recent_lines.map((l) => (
              <tr key={l.line_id}>
                <Td>{dateFmt(l.entry_date)}</Td>
                <Td>
                  {l.journal_code} · {l.entry_no}
                </Td>
                <Td>{cell(l.description)}</Td>
                <Td r>
                  {Number(l.debit) > 0 ? amount(l.debit, l.currency) : ""}
                </Td>
                <Td r>
                  {Number(l.credit) > 0 ? amount(l.credit, l.currency) : ""}
                </Td>
                <Td>
                  <Pill tone={l.status === "validated" ? "ok" : "warn"}>
                    {lineStatus(l.status)}
                  </Pill>
                </Td>
                <Td r>
                  {l.reversed_by_entry_no ? (
                    <Pill tone="mute">{tv("Reversed by #{{number}}", { number: l.reversed_by_entry_no })}</Pill>
                  ) : l.reverses_entry_no ? (
                    <Pill tone="blue">{tv("Reversal of #{{number}}", { number: l.reverses_entry_no })}</Pill>
                  ) : l.status === "validated" && canApprove ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        const reason = await prompt({
                          title: tr("Reverse Journal Entry"),
                          label: tv("Reason for Reversing Entry #{{number}}", { number: l.entry_no }),
                          placeholder: tr("e.g. Inadvertent duplicate or wrong account"),
                        });
                        if (!reason) return;
                        try {
                          await api.reverseEntry(id, l.entry_id, reason);
                          reload();
                          onChanged?.();
                          toast.success(tr("Journal entry reversed"));
                        } catch (e) {
                          toast.error(errMsg(e));
                        }
                      }}
                    >
                      {tr("Reverse")}
                    </Button>
                  ) : null}
                </Td>
              </tr>
            ))}
          </MiniTable>
        </Section>
      )}

      {/* A history to read here; the work is done in Treasury › Reconciliation
          (MOD-83, Transact restructure §7.3), one click away. */}
      {tab === "Reconciliation" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
            <p className="text-sm text-muted-foreground">
              {tr("Statements, matches, counts and signed reconciliations of this account.")}
            </p>
            <AccessLink
              to={`/treasury/reconciliation?account=${a.treasury_account_id}`}
              className="text-sm font-medium text-primary-ink hover:underline"
            >
              {tr("Reconcile in Treasury")}
            </AccessLink>
          </div>
          <ReconReadOnly.Provider value>
            <ReconciliationTab
              accountId={a.treasury_account_id}
              entityId={a.entity_id}
              currency={a.currency}
              categoryCode={a.category_code ?? null}
              requiresCustodian={a.category_requires_custodian === true}
              floatLimit={a.float_limit === null || a.float_limit === undefined ? null : Number(a.float_limit)}
              custodianUserId={a.custodian_user_id}
            />
          </ReconReadOnly.Provider>
        </div>
      )}

      {tab === "CoA leaf" && (
        <Section
          title={tr("Ledger Account")}
          description={tr("Each treasury account has its own ledger account, created with it under its category's heading account.")}
        >
          {data.coa_leaf ? (
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail label={tr("Code")}>{cell(data.coa_leaf.code)}</Detail>
              <Detail label={tr("Heading Account")}>{cell(data.coa_leaf.parent_code)}</Detail>
              <Detail label={tr("Label")}>
                {cell(localName(data.coa_leaf.label_en, data.coa_leaf.label_fr))}
              </Detail>
              <Detail label={tr("Class")}>{String(data.coa_leaf.class)}</Detail>
              <Detail label={tr("Postable")}>
                {data.coa_leaf.is_postable ? tr("Yes") : tr("No")}
              </Detail>
              <Detail label={tr("Active")}>
                {data.coa_leaf.is_active ? tr("Yes") : tr("No")}
              </Detail>
            </dl>
          ) : (
            <EmptyState
              title={tr("No ledger account")}
              hint={tr("This account has no ledger account yet. Contact support.")}
            />
          )}
        </Section>
      )}

      {tab === "Signatories" && (
        <Section
          title={tr("Authorised Signatories")}
          description={tr("Who may sign for this account, up to what amount, and from when to when.")}
          action={canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              {/* Meeting 5: the letter the bank asks for, from these rows. */}
              <Button
                size="sm"
                variant="outline"
                loading={busy === "letter"}
                disabled={busy !== null || !(data.signatories || []).some((s) => s.is_active)}
                aria-describedby={(data.signatories || []).some((s) => s.is_active) ? undefined : "treasury-letter-blocked"}
                onClick={() => void generateLetter()}
              >
                {tr("Authorisation Letter")}
              </Button>
              {!(data.signatories || []).some((s) => s.is_active) && (
                <>
                  <span id="treasury-letter-blocked" className="sr-only">
                    {tr("The letter lists the active signatories. Add one first.")}
                  </span>
                  <InfoHint label={tr("Why the letter is unavailable")} textId="treasury-letter-blocked">
                    {tr("The letter lists the active signatories. Add one first.")}
                  </InfoHint>
                </>
              )}
              <Button
                size="sm"
                onClick={() => {
                  setSigEditing(null);
                  setSigModalOpen(true);
                }}
              >
                {tr("Add Signatory")}
              </Button>
            </div>
          )}
        >
          <LetterStanding letters={data.letters} />
          <MiniTable
            head={
              <>
                <Th>{tr("Name")}</Th>
                <Th>{trc("Role", "signatory")}</Th>
                <Th>{tr("Type")}</Th>
                <Th>{tr("Rule")}</Th>
                <Th r>{tr("Limit")}</Th>
                <Th>{tr("Effective")}</Th>
                {canEdit && <Th r>{tr("Actions")}</Th>}
              </>
            }
            empty={!data.signatories || data.signatories.length === 0}
            emptyLabel={
              canEdit
                ? tr("No signatories yet. Add the people who may sign for this account.")
                : tr("No signatories yet.")
            }
          >
            {(data.signatories || []).map((sig) => (
              <tr key={sig.signatory_id}>
                <Td className="font-medium">
                  <div>{sig.full_name}</div>
                  {(sig.email || sig.phone) && (
                    <div className="micro text-muted-foreground">
                      {[sig.email, sig.phone].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </Td>
                <Td>{cell(sig.role_title)}</Td>
                <Td>
                  <Pill tone={sig.signatory_type === "PRIMARY" ? "blue" : "mute"}>
                    {tr(SIGNATORY_TYPE[sig.signatory_type] || "Joint")}
                  </Pill>
                </Td>
                <Td>
                  <span className="micro">
                    {sig.rule_type === "SINGLE_SIGNATURE"
                      ? tr("Single Signature")
                      : tr("Joint Signature Required")}
                  </span>
                </Td>
                <Td r>
                  {sig.limit_amount
                    ? amount(sig.limit_amount, sig.currency)
                    : tr("Unlimited")}
                </Td>
                <Td>
                  <span className="micro">
                    {sig.effective_to
                      ? tv("{{from}} to {{to}}", { from: dateFmt(sig.effective_from), to: dateFmt(sig.effective_to) })
                      : tv("From {{date}}", { date: dateFmt(sig.effective_from) })}
                  </span>
                </Td>
                {canEdit && (
                <Td r>
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={tv("Edit {{name}}", { name: sig.full_name })}
                      onClick={() => {
                        setSigEditing(sig);
                        setSigModalOpen(true);
                      }}
                    >
                      {tr("Edit")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const ok = await confirm({
                          title: tv("Remove {{name}} as a signatory?", { name: sig.full_name }),
                          body: tr("They are no longer listed as able to sign for this account. The bank keeps its own mandate until it receives a new authorisation letter."),
                          confirmLabel: tr("Remove Signatory"),
                          destructive: true,
                        });
                        if (!ok) return;
                        await rowAction(
                          () => api.removeSignatory(id, sig.signatory_id),
                          tv("{{name}} removed from the signatories", { name: sig.full_name }),
                        );
                      }}
                    >
                      {tr("Remove")}
                    </Button>
                  </div>
                </Td>
                )}
              </tr>
            ))}
          </MiniTable>
        </Section>
      )}

      {tab === "Documents" && (
        <Section
          title={tr("Attached Documents")}
          description={tr("The bank's RIB or attestation, mandates, identity papers and signature cards.")}
          action={canEdit && (
            <Button size="sm" onClick={() => setDocModalOpen(true)}>
              {tr("Attach Document")}
            </Button>
          )}
        >
          {docError && <ErrorState message={docError} />}
          <LetterStanding letters={data.letters} />
          <MiniTable
            head={
              <>
                <Th>{tr("Type")}</Th>
                <Th>{tr("Title")}</Th>
                <Th>{tr("Number")}</Th>
                <Th>{tr("Issue Date")}</Th>
                <Th>{tr("Expiry Date")}</Th>
                <Th>{trc("File", "upload")}</Th>
                <Th>{tr("Status")}</Th>
                {canEdit && <Th r>{tr("Actions")}</Th>}
              </>
            }
            empty={!data.documents || data.documents.length === 0}
            emptyLabel={
              canEdit
                ? tr("No documents yet. Attach the bank's RIB or the mandate.")
                : tr("No documents yet.")
            }
          >
            {(data.documents || []).map((doc) => (
              <tr key={doc.document_id}>
                <Td>{tr(DOCUMENT_TYPE_LABEL[doc.document_type] || "Other")}</Td>
                <Td className="font-medium">{serverWords(doc.title)}</Td>
                <Td>{cell(doc.document_number)}</Td>
                <Td>{dateFmt(doc.issue_date)}</Td>
                <Td>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {dateFmt(doc.expiry_date)}
                    {doc.renewal_state && doc.renewal_state !== "OK" && (
                      <Pill tone={RENEWAL_TONE[doc.renewal_state]}>
                        {renewalLabel(doc.renewal_state, doc.days_remaining ?? null)}
                      </Pill>
                    )}
                  </span>
                </Td>
                <Td>
                  {doc.letter_id ? (
                    <Button size="sm" variant="outline" onClick={() => navigate(letterPage(doc.letter_id!))}>{tr("View")}</Button>
                  ) : !canEdit ? (
                    // Reading the file is not writing it: a role without `edit`
                    // keeps View and loses Attach and Replace.
                    doc.vault_id ? (
                      <ViewScanButton vaultId={doc.vault_id} onError={setDocError} />
                    ) : null
                  ) : (
                  <ScanAttachment
                    vaultId={doc.vault_id}
                    docType={TREASURY_VAULT_TYPE}
                    entityRef={`treasury_account_document:${doc.document_id}`}
                    labelWhenEmpty={tr("Attach File")}
                    onError={setDocError}
                    onAttached={async (vaultId) => {
                      await api.attachDocumentScan(id, doc.document_id, { vault_id: vaultId });
                      reload();
                    }}
                  />
                  )}
                </Td>
                <Td>
                  <Pill tone={doc.is_verified ? "ok" : "warn"}>
                    {doc.is_verified ? tr("Verified") : tr("Unverified")}
                  </Pill>
                </Td>
                {canEdit && (
                <Td r>
                  <div className="flex items-center justify-end gap-1">
                    {!doc.is_verified && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void rowAction(
                            () => api.verifyDocument(id, doc.document_id),
                            tv("{{title}} verified", { title: serverWords(doc.title) }),
                          )
                        }
                      >
                        {tr("Verify")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        const ok = await confirm({
                          title: tv("Remove {{title}}?", { title: serverWords(doc.title) }),
                          body: doc.vault_id
                            ? tr("The record leaves this account and its file goes to the Library Trash, where it can be restored.")
                            : tr("The record leaves this account."),
                          confirmLabel: tr("Remove Document"),
                          destructive: true,
                        });
                        if (!ok) return;
                        try {
                          const out = await api.removeDocument(id, doc.document_id);
                          toast.success(
                            out && out.trashed
                              ? tv("{{title}} removed. Its file is in the Library Trash.", { title: serverWords(doc.title) })
                              : tv("{{title}} removed", { title: serverWords(doc.title) }),
                          );
                          reload();
                          onChanged?.();
                        } catch (e) {
                          toast.error(errMsg(e));
                        }
                      }}
                    >
                      {tr("Remove")}
                    </Button>
                  </div>
                </Td>
                )}
              </tr>
            ))}
          </MiniTable>
        </Section>
      )}

      {tab === "Timeline" && (
        <Section
          title={trc("Timeline", "account")}
          description={tr("Every change to this account, from the audit ledger.")}
        >
          <MiniTable
            head={
              <>
                <Th>{tr("When")}</Th>
                <Th>{tr("Action")}</Th>
                <Th>{tr("By")}</Th>
              </>
            }
            empty={data.timeline.length === 0}
          >
            {data.timeline.map((t) => (
              <tr key={t.audit_id}>
                <Td>{dateTimeFmt(t.occurred_at)}</Td>
                <Td>{actionLabel(t.action)}</Td>
                <Td title={t.actor_user_id || undefined}>
                  {t.actor_name || t.actor_user_id || tr("System")}
                </Td>
              </tr>
            ))}
          </MiniTable>
        </Section>
      )}
    </div>
  );
}

/**
 * The route-level page — wraps the dossier with a breadcrumb link back.
 *
 * Reads the id from `useParams`, not `window.location.pathname`. React Router
 * already parsed the URL for us; going back to `window.location` treats the
 * path as untrusted user-controlled data (CodeQL flags it as a taint source)
 * and would misbehave on any nested route (`/master/treasury-accounts/:id/edit`
 * would give us `edit`, not the id). Same pattern entity-360 uses.
 */
export function TreasuryDossierPage() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return (
    <div className="space-y-4">
      <div>
        <AccessLink
          to="/master/treasury-accounts"
          className="micro text-muted-foreground hover:text-foreground"
        >
          {tr("Back to Treasury")}
        </AccessLink>
      </div>
      <TreasuryDossier id={id} />
    </div>
  );
}
