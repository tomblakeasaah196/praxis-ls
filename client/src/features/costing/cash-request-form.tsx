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
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { useToast } from "@/components/ui/toast";
import { ErrorState } from "@/components/ui/states";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useList, useResource, errMsg } from "@/lib/use-resource";
import { money } from "@/lib/format";
import { reportActionError } from "@/lib/action-error";
import * as api from "@/lib/costing-api";
import { COSTING_BASE } from "./costing-model";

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
 *   DRAFT             → name a validator and submit it, here
 *   awaiting someone  → remind them, here — three times a day, no more
 *   APPROVED_LOCKED   → nothing to do; say so and get out of the way
 */
export function CostingGatePanel({
  dossierId,
  gate,
  busy,
  users,
  onChanged,
  self = false,
}: {
  dossierId: string;
  gate: api.CostingGate | null;
  busy: boolean;
  users: { user_id: string; full_name?: string | null; email?: string }[];
  onChanged: () => void;
  /** My Requests: say where the budget is, offer none of the costing's own
   *  actions (they need the costing module, which a requester may not hold). */
  self?: boolean;
}) {
  const toast = useToast();
  const [working, setWorking] = React.useState(false);
  const [validatorId, setValidatorId] = React.useState("");
  // Held locally so the count drops the instant a reminder is sent, without
  // waiting for the gate to be re-read.
  const [remaining, setRemaining] = React.useState<number | null>(null);

  React.useEffect(() => {
    setRemaining(null);
    setValidatorId("");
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
            "A cash request draws on an approved costing, so the file needs one before money can be released.",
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
  const ref = c.doc_number || c.costing_id.slice(0, 8);

  /* ── 2. Approved: nothing to do ─────────────────────────────────────── */
  if (gate.can_fund) {
    return (
      <Callout tone="ok" title={`${tr("Budget approved")} · ${ref}`}>
        {c.total_ttc !== null
          ? `${tr("This file's costing is approved for")} ${money(c.total_ttc)}. ${tr("Its lines load into the worksheet.")}`
          : tr("Its lines load into the worksheet.")}
      </Callout>
    );
  }

  /* ── 3, 4 in My Requests: where it is, and who has it ────────────────── */
  if (self) {
    const holder = gate.awaiting?.name || gate.awaiting?.role_name || null;
    return (
      <Callout tone="warn" title={`${tr("The costing is not approved yet")} · ${ref}`}>
        {c.status === "DRAFT"
          ? tr("It has to be validated and approved before this request can be funded. Ask whoever prepares it to submit it.")
          : holder
            ? `${tr("It is waiting on")} ${holder}. ${tr("You can raise the request now; it is paid once the costing is approved.")}`
            : tr("You can raise the request now; it is paid once the costing is approved.")}
      </Callout>
    );
  }

  /* ── 3. A draft nobody has submitted ────────────────────────────────── */
  if (c.status === "DRAFT") {
    return (
      <Callout
        tone="warn"
        title={`${tr("The costing is still a draft")} · ${ref}`}
      >
        <p className="mb-2">
          {tr(
            "It has to be validated and approved before this request can be funded. You can send it on its way from here.",
          )}
        </p>
        {gate.needs_validator && (
          <Field label={tr("Validator")} hint={tr("Who the sheet goes to")}>
            <Select
              value={validatorId}
              onChange={(e) => setValidatorId(e.target.value)}
            >
              <option value="">—</option>
              {users.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.full_name || u.email || u.user_id.slice(0, 8)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Button
          type="button"
          size="sm"
          className="mt-2"
          loading={working}
          disabled={gate.needs_validator && !validatorId}
          onClick={() =>
            run(async () => {
              // Name the validator first when the sheet has none: the server
              // refuses SUBMIT_VALIDATION without one (NO_VALIDATOR), and a
              // button that fails for a reason we could have fixed is a bad one.
              if (gate.needs_validator && validatorId) {
                await api.updateCosting(c.costing_id, {
                  validator_id: validatorId,
                });
              }
              await api.setCostingStatus(c.costing_id, "SUBMIT_VALIDATION");
            }, tr("Costing submitted for validation"))
          }
        >
          {tr("Submit for validation")}
        </Button>
      </Callout>
    );
  }

  /* ── 4. Sitting in somebody's queue ─────────────────────────────────── */
  const who =
    gate.awaiting?.name ||
    gate.awaiting?.role_name ||
    (gate.stage === "VALIDATION" ? tr("the validator") : tr("the approver"));
  return (
    <Callout tone="warn" title={`${tr("Waiting on")} ${who} · ${ref}`}>
      <p className="mb-2">
        {gate.stage === "VALIDATION"
          ? tr("The costing has been submitted and is waiting to be validated.")
          : tr("The costing has been validated and is waiting for approval.")}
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
          {tr("Send a reminder")}
        </Button>
        {/* The owner's ceiling, stated before the press and not only after it:
            "Show how many more times they have please." */}
        <span className="micro">
          {left > 0
            ? `${left} ${left === 1 ? tr("reminder") : tr("reminders")} ${tr("left today")} (${tr("max")} ${limit})`
            : tr("No reminders left today — the count resets tomorrow.")}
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
  // My Requests: only the files the person works on, which is also all the
  // server accepts (`/payment-requests/mine/files`).
  const myFiles = useResource(
    () => (self ? api.myRequestFiles() : Promise.resolve([] as api.MyFile[])),
    [self],
  );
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
      onClose={onClose}
      size="lg"
      title={self ? tr("New Payment Request") : "New Cash Request"}
      description={
        self
          ? tr("Ask Finance to pay for something: for an operations file you work on, or for the office.")
          : "Request an advance against an operations file budget."
      }
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Category")}>
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value as "OPS" | "OVH")}
            >
              <option value="OPS">Operations</option>
              <option value="OVH">Overhead</option>
            </Select>
          </Field>
          <Field label={tr("Beneficiary")}>
            <Input
              value={beneficiary}
              onChange={(e) => setBeneficiary(e.target.value)}
              placeholder="Who is paid"
            />
          </Field>
          {category === "OPS" ? (
            <>
              {self ? (
                <Field
                  label={tr("Operations File")}
                  required
                  about={tr("The files you own or have an open task on.")}
                  error={myFiles.error || undefined}
                >
                  <Select value={dossierId} onChange={(e) => setDossierId(e.target.value)}>
                    <option value="">
                      {(myFiles.data || []).length ? tr("Choose a file") : tr("No file of yours is open")}
                    </option>
                    {(myFiles.data || []).map((f) => (
                      <option key={f.dossier_id} value={f.dossier_id}>
                        {f.client_name ? `${f.ref} · ${f.client_name}` : f.ref}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <OperationsFilePicker
                  label={tr("Operations file")}
                  value={dossierId || null}
                  onSelect={(picked) => setDossierId(picked.dossier_id)}
                  onClear={() => setDossierId("")}
                />
              )}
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
            placeholder="Instructions that print on the request"
          />
        </Field>
        {/* §3.5 — the disbursement method and its conditional fields (legacy
            :499, :505-514). The server refuses submission without a method. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Disbursement Method")}
            hint="Required before the request can be submitted"
          >
            <Select
              value={method}
              onChange={(e) => {
                setMethod(e.target.value as "" | api.DisbursementMethod);
                setDetails({});
              }}
            >
              <option value="">—</option>
              <option value="CASH">Cash</option>
              <option value="BANK">Bank transfer</option>
              <option value="CHEQUE">Cheque</option>
              <option value="MOMO">Mobile money</option>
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
          onCancel={onClose}
          saveLabel="Create & open worksheet"
        />
      </form>
    </Modal>
  );
}
