/**
 * Starting a payment request: the costing gate panel and the New Request
 * dialog, shared by Finance's queue (Payments › Payment Requests) and the
 * person's own My Workspace › My Requests (Transact restructure §8, TRX-70).
 *
 * ONE FORM, TWO DOORS. The guide's rule for My Requests is "reuse the request
 * form and lines, do not fork them", so the dialog takes a `port`
 * (`costing-api.CashRequestPort`): Finance's routes, gated by MOD-49, or the
 * person's own `/payment-requests/mine`, which needs no grant. In the self mode
 * the operations file is one the person works on (the server checks it too),
 * the costing is resolved on the server from the file, and the gate panel only
 * says where the budget has got to: chasing a costing or creating one is for
 * those who hold the costing module.
 */
import * as React from "react";
import { Link } from "react-router-dom";
import { tn, tr, tv } from "@/lib/i18n";
import { roleName } from "@/lib/names";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { DraftBanner } from "@/components/ui/draft-banner";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { ErrorState } from "@/components/ui/states";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useList, errMsg } from "@/lib/use-resource";
import { saveDraft, useFormDraft } from "@/lib/form-draft";
import { leaveQuestion, useLeaveGuard } from "@/lib/use-leave-guard";
import { money } from "@/lib/format";
import { reportActionError } from "@/lib/action-error";
import * as api from "@/lib/costing-api";
import { COSTING_BASE } from "./costing-model";
import { DISBURSEMENT_METHODS, methodLabel } from "./cash-request-model";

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
 *   DRAFT             → submit it for approval, here (no validator since
 *                       E2E-02, owner 17/12/2026)
 *   awaiting someone  → remind them, here — three times a day, no more
 *   APPROVED_LOCKED   → nothing to do; say so and get out of the way
 */
export function CostingGatePanel({
  dossierId,
  gate,
  busy,
  onChanged,
  self = false,
}: {
  dossierId: string;
  gate: api.CostingGate | null;
  busy: boolean;
  /** No longer read: nobody picks a validator (E2E-02). */
  users?: { user_id: string; full_name?: string | null; email?: string }[];
  onChanged: () => void;
  /** My Requests: say where the budget is, offer none of the costing's own
   *  actions (they need the costing module, which a requester may not hold). */
  self?: boolean;
}) {
  const toast = useToast();
  const [working, setWorking] = React.useState(false);
  // Held locally so the count drops the instant a reminder is sent, without
  // waiting for the gate to be re-read.
  const [remaining, setRemaining] = React.useState<number | null>(null);

  React.useEffect(() => {
    setRemaining(null);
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
            "A payment request draws on an approved costing, so the file needs one before money can be released.",
          )}
        </p>
        {self ? (
          <p>{tr("Ask whoever prepares this file's costing to create it.")}</p>
        ) : (
        <Link
          className="underline underline-offset-2"
          to={`${COSTING_BASE}?dossier_id=${dossierId}`}
        >
          {tr("Create the costing for this file")}
        </Link>
        )}
      </Callout>
    );
  }

  const c = gate.costing;
  /** The words, then the costing's number once it has one. */
  const named = (words: string) => [words, c.doc_number].filter(Boolean).join(" · ");

  /* ── 2. Approved: nothing to do ─────────────────────────────────────── */
  if (gate.can_fund) {
    return (
      <Callout tone="ok" title={named(tr("Budget approved"))}>
        {c.total_ttc !== null
          ? tv("This file's costing is approved for {{amount}}. Its lines load into the worksheet.", { amount: money(c.total_ttc, c.currency || "XAF") })
          : tr("Its lines load into the worksheet.")}
      </Callout>
    );
  }

  /* ── 3, 4 in My Requests: where it is, and who has it ────────────────── */
  if (self) {
    const holder = gate.awaiting?.name || roleName(gate.awaiting?.role_name) || null;
    return (
      <Callout tone="warn" title={named(tr("The costing is not approved yet"))}>
        {c.status === "DRAFT"
          ? tr("It has to be validated and approved before this request can be funded. Ask whoever prepares it to submit it.")
          : holder
            ? tv("It is waiting on {{holder}}. You can raise the request now; it is paid once the costing is approved.", { holder })
            : tr("You can raise the request now; it is paid once the costing is approved.")}
      </Callout>
    );
  }

  /* ── 3. A draft nobody has submitted ────────────────────────────────── */
  if (c.status === "DRAFT") {
    return (
      <Callout
        tone="warn"
        title={named(tr("The costing is still a draft"))}
      >
        <p className="mb-2">
          {tr(
            "It has to be approved before this request can be funded. You can submit it for approval from here.",
          )}
        </p>
        <Button
          type="button"
          size="sm"
          className="mt-2"
          loading={working}
          onClick={() =>
            run(
              () => api.setCostingStatus(c.costing_id, "SUBMIT_APPROVAL"),
              tr("Submitted for approval"),
            )
          }
        >
          {tr("Submit for Approval")}
        </Button>
      </Callout>
    );
  }

  /* ── 4. Sitting in somebody's queue ─────────────────────────────────── */
  const who =
    gate.awaiting?.name ||
    roleName(gate.awaiting?.role_name) ||
    (gate.stage === "VALIDATION" ? tr("the validator") : tr("the approver"));
  return (
    <Callout tone="warn" title={named(tv("Waiting on {{who}}", { who }))}>
      <p className="mb-2">
        {gate.stage === "VALIDATION"
          ? tr("The costing has been submitted and is waiting to be validated.")
          : tr("The costing has been submitted and is waiting for approval.")}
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
          {tr("Send a Reminder")}
        </Button>
        {/* The owner's ceiling, stated before the press and not only after it:
            "Show how many more times they have please." */}
        <span className="micro">
          {left > 0
            ? tn(left, "{{n}} reminder left today (max {{max}})", "{{n}} reminders left today (max {{max}})", { max: limit })
            : tr("No reminders left today. The count resets tomorrow.")}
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
export function CashRequestForm({
  onClose,
  onCreated,
  port = api.FINANCE_REQUESTS,
}: {
  onClose: () => void;
  onCreated: (id: string, loadFailed: string | null) => void;
  /** Whose routes: Finance's (default) or the person's own (My Requests). */
  port?: api.CashRequestPort;
}) {
  const self = port.self;
  // Naming a costing's validator is the costing module's business, not a
  // requester's: the list is only read where it can be used.
  const { rows: validatorUsers } = useList<{
    user_id: string;
    full_name?: string | null;
    email?: string;
  }>(self ? null : "/costings/validators");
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
      setGate(await port.gate(dossierId));
    } catch (err) {
      // The gate is advisory on this screen — the server re-checks every rule
      // it describes. A file whose gate cannot be read must still be pickable.
      setGate(null);
      reportActionError(err);
    } finally {
      setGateBusy(false);
    }
  }, [dossierId, port]);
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

  /*
   * Nothing typed here is lost (CST-20): this browser keeps a copy, closing the
   * window asks first, and the next New Payment Request offers it back.
   */
  const values = React.useMemo(
    () => ({
      category, dossierId, beneficiary, costCenter, overheadJustification, remarks, method,
      // An account number never stays in a browser, as an IBAN does not (form-draft.ts).
      details: Object.fromEntries(Object.entries(details).filter(([k]) => k !== "account_number")),
    }),
    [category, dossierId, beneficiary, costCenter, overheadJustification, remarks, method, details],
  );
  const typed =
    category !== "OPS" ||
    [dossierId, beneficiary, costCenter, overheadJustification, remarks, method, ...Object.values(details)].some((v) => v.trim() !== "");
  const draftKey = `payment-request:new:${self ? "mine" : "finance"}`;
  const draft = useFormDraft({ key: draftKey, values, label: tr("New Payment Request"), changed: typed });
  const kept = tr("This request is not created yet. This browser keeps a copy and offers it when you press New Payment Request again.");
  const leaveDialog = useLeaveGuard(typed && !busy, kept);
  const [confirm, confirmUi] = useConfirm();

  function restore() {
    const v = draft.restore();
    if (!v) return;
    setCategory(v.category);
    setDossierId(v.dossierId);
    setBeneficiary(v.beneficiary);
    setCostCenter(v.costCenter);
    setOverheadJustification(v.overheadJustification);
    setRemarks(v.remarks);
    setMethod(v.method);
    setDetails(v.details || {});
  }

  async function close() {
    if (typed) {
      if (!(await confirm(leaveQuestion(kept)))) return;
      // The copy is written a moment after the last key: closing sooner lost that key.
      saveDraft(draftKey, values, { label: tr("New Payment Request") });
    }
    onClose();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await port.create({
        dossier_id: category === "OPS" ? dossierId || undefined : undefined,
        // My Requests: the server resolves the costing from the file.
        costing_id: self ? undefined : costingId || undefined,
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
          await port.importCosting(created.cash_request_id);
        } catch (err) {
          loadFailed = errMsg(err);
        }
      }
      draft.clear();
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
      onClose={() => void close()}
      size="lg"
      title={tr("New Payment Request")}
      description={
        self
          ? tr("Ask Finance to pay for something: for an operations file you work on, or for the office.")
          : tr("Request an advance against an operations file budget.")
      }
    >
      {confirmUi}
      {leaveDialog}
      <form className="space-y-4" onSubmit={submit}>
        {draft.pending && (
          <DraftBanner savedAt={draft.pending.savedAt} what={tr("payment request")} onRestore={restore} onDiscard={draft.discard} />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Category")}>
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value as "OPS" | "OVH")}
            >
              <option value="OPS">{tr("Operations")}</option>
              <option value="OVH">{tr("Overhead")}</option>
            </Select>
          </Field>
          <Field label={tr("Beneficiary")}>
            <Input
              value={beneficiary}
              onChange={(e) => setBeneficiary(e.target.value)}
              placeholder={tr("Who is paid")}
            />
          </Field>
          {category === "OPS" ? (
            <>
              {/* My Requests: only the files the person works on, which is also
                  all the server accepts. */}
              <OperationsFilePicker
                label={self ? tr("Operations File") : tr("Operations file")}
                required={self}
                about={self ? tr("The files you own or have an open task on.") : undefined}
                path={self ? api.MY_FILES : undefined}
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
                self={self}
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
            placeholder={tr("Instructions that print on the request")}
          />
        </Field>
        {/* §3.5 — the disbursement method and its conditional fields (legacy
            :499, :505-514). The server refuses submission without a method. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Disbursement Method")}
            hint={tr("Required before the request can be submitted")}
          >
            <Select
              value={method}
              onChange={(e) => {
                setMethod(e.target.value as "" | api.DisbursementMethod);
                setDetails({});
              }}
            >
              <option value="">—</option>
              {DISBURSEMENT_METHODS.map((m) => (
                <option key={m} value={m}>{methodLabel(m)}</option>
              ))}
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
          onCancel={() => void close()}
          saveLabel={tr("Create & open worksheet")}
        />
      </form>
    </Modal>
  );
}
