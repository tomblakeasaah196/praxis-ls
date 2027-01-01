/**
 * The contract editor — `/hr/contracts/:contractId` (14830).
 *
 * Edit on the left, the contract as it will print on the right, updating as
 * you type. The right-hand page is the PDF of the unsaved state (POST
 * /contracts/:id/preview/pdf): the same template, letterhead, seals and verify
 * block, so what is checked here is what is sent. Blanks show as the field they
 * wait for, and clicking any value on the page opens the field that sets it.
 *
 * ── THREE TABS ON THE LEFT ────────────────────────────────────────────────
 *
 *   Details    every value the wording names, with where it came from
 *              (contract-fields). Most come from the employee's file and the
 *              company; what is typed here belongs to this contract only.
 *   Clauses    the wording itself, clause by clause (contract-clauses). It
 *              starts as the company's wording for this kind and language
 *              (Contracts › Configure), or the standard text when the company
 *              has not written its own.
 *   Signing    who has signed, the email requests out, and the history.
 *
 * ── SAVING ────────────────────────────────────────────────────────────────
 *
 * There is no Save button. A draft saves itself shortly after typing stops,
 * and the header says whether it has. The preview is asked for sooner than
 * the save, because seeing the result is what the typing is for.
 *
 * ── WHAT ISSUING DOES ─────────────────────────────────────────────────────
 *
 * Issuing fixes the text: every value is resolved one last time and frozen,
 * the contract gets its number, and nothing in it changes again. Then it is
 * signed, electronically (the Company here, the person from the email link or
 * My HR) or on paper (print, sign, upload the scan, mark it signed). A change
 * after that is an amendment, which is a contract of its own.
 */
import * as React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AccessLink } from "@/components/ui/access-link";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { useResource, errMsg } from "@/lib/use-resource";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { usePaperLanguage } from "@/lib/paper-languages";
import { getApplyOptions } from "@/lib/my-signature-api";
import { pageShell } from "@/lib/layout";
import { money, dateFmt } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useCan, useCanMove } from "@/lib/route-access";
import { transitionActions } from "@praxis/shared";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { SETTLE_MS } from "@/components/document-preview";
import { Field } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { StepBar } from "@/components/ui/workflow";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { SendContractDialog } from "@/components/send-contract-dialog";
import { useSigningProof } from "@/components/signing/use-signing-proof";
import { RecordDetails } from "@/components/record-details";
import { DocButton } from "@/components/doc-button";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet/worksheet-actions";
import { SignatureChainOnRecord } from "@/features/vault/sign-document";
import { ContractPreview } from "./contract-preview";
import { ClauseList } from "./contract-clauses";
import { FieldsPanel } from "./contract-fields";
import { storedClauses, toPayload, typedFrom } from "./contract-model";
import { canRenew, isPastEnd, stepQuestion } from "./contract-state";
import { ContractStatus } from "./contract-status";
import { DRAFT_FIELD, KIND_LABEL, STATUS_LABEL, STATUS_TONE } from "./contract-vocab";
import { UploadSigned } from "./contract-upload";
import { ContractRefusal, missingOf } from "./contract-refusal";
import { useContractsAsLeft } from "./section-views";
import { alreadyGone, useContractGone } from "./use-contract-steps";
import { BACK } from "@/lib/page-place";
import { serverWords } from "@/lib/server-words";

const DOC_TYPE = "EMPLOYMENT_CONTRACT";
/** The reasons a person's signature on a contract is given under. */
const PERSON_REASONS = new Set(["READ_APPROVED", "ACKNOWLEDGED", "ACCEPTED"]);

type SaveState = "idle" | "saving" | "saved" | "error";
type Tab = "details" | "clauses" | "signing";

/* ── the Signing tab ───────────────────────────────────────────────────────*/

function SignaturePanel({ signatures, onPaper }: { signatures: api.ContractSignature[]; onPaper: boolean }) {
  if (!signatures.length) return <p className="micro">{onPaper ? tr("Signed on paper.") : tr("Not signed yet.")}</p>;
  return (
    <ul className="space-y-2">
      {signatures.map((s) => (
        <li key={s.signature_id} className="flex items-start justify-between gap-2 text-sm">
          <div className="min-w-0">
            <div className="truncate font-medium">{s.signer_name || tr("Unknown")}</div>
            <div className="micro">
              {s.sign_reason === "AGREED" ? tr("For the Company") : tr("Signed as the Other Party")}
            </div>
          </div>
          <div className="shrink-0 text-right">
            {/* A revoked signature still shows. "Nobody signed this" and
                "somebody signed it and it was withdrawn" are different facts. */}
            {s.revoked_at ? (
              <Pill tone="warn">{tr("Revoked")}</Pill>
            ) : (
              <span className="num text-xs text-muted-foreground">{dateFmt(s.signed_at)}</span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

const RELATION_LABEL: Record<string, string> = {
  renews: "Replaces",
  superseded_by: "Replaced By",
  sibling: "Also on File",
};

function ChainPanel({ chain, currency }: { chain: api.ContractChainRow[]; currency: string }) {
  const navigate = useNavigate();
  if (!chain.length) return <p className="micro">{tr("No other contracts for this person.")}</p>;
  const order: api.ContractChainRow["relation"][] = ["superseded_by", "renews", "sibling"];
  return (
    <div className="space-y-3">
      {order.map((relation) => {
        const rows = chain.filter((c) => c.relation === relation);
        if (!rows.length) return null;
        return (
          <div key={relation} className="space-y-1">
            <p className="micro">{tr(RELATION_LABEL[relation])}</p>
            {rows.map((c) => (
              <button
                key={c.hr_contract_id}
                type="button"
                onClick={() => navigate(`/hr/contracts/${c.hr_contract_id}`)}
                className="flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
              >
                <span className="min-w-0 truncate">
                  {c.doc_number || tr(KIND_LABEL[c.kind || ""] || "Contract")}
                  {c.effective_on ? <span className="micro ml-1">{dateFmt(c.effective_on)}</span> : null}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {c.gross_salary != null && (
                    <span className="num text-xs text-muted-foreground">
                      {money(Number(c.gross_salary), c.salary_currency || currency)}
                    </span>
                  )}
                  <Pill tone={STATUS_TONE[c.status] || "mute"}>{tr(STATUS_LABEL[c.status] || c.status)}</Pill>
                </span>
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/* ── the review strip ──────────────────────────────────────────────────────*/

function ReviewStrip({
  review,
  onField,
}: {
  review: api.ContractWarning[];
  onField: (key: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  if (!review.length) return null;
  const errors = review.filter((w) => w.level === "error");
  const rest = review.filter((w) => w.level !== "error");
  const shown = open ? review : errors.length ? errors.slice(0, 3) : rest.slice(0, 2);
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2",
        errors.length ? "border-bad/40 bg-bad-fill/5" : "border-warn/40 bg-warn-fill/5",
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">
          {errors.length
            ? tv("{{n}} to complete before issuing", { n: errors.length })
            : tr("Ready to issue")}
        </span>
        {rest.length > 0 && (
          <span className="text-muted-foreground">{tv("{{n}} to check", { n: rest.length })}</span>
        )}
        {review.length > shown.length || open ? (
          <button
            type="button"
            className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? tr("Show Less") : tr("Show All")}
          </button>
        ) : null}
      </div>
      <ul className="mt-1.5 space-y-1">
        {shown.map((w, i) => (
          <li key={`${w.code}:${w.field || i}`} className="flex gap-2 text-sm">
            <span
              aria-hidden="true"
              className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", w.level === "error" ? "bg-bad" : "bg-warn")}
            />
            {w.field ? (
              <button
                type="button"
                className="text-left underline-offset-2 hover:underline"
                onClick={() => onField(w.field as string)}
              >
                {serverWords(w.message)}
              </button>
            ) : (
              <span>{serverWords(w.message)}</span>
            )}
            {w.fix && (
              <AccessLink
                to={`/master/corporate-entities/${w.fix.entity_id}?tab=${encodeURIComponent(w.fix.tab)}`}
                className="shrink-0 text-primary-ink underline"
              >
                {tr("Add It on the Company")}
              </AccessLink>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── the page ──────────────────────────────────────────────────────────────*/

export function ContractPage() {
  const { contractId = "" } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const can = useCan("MOD-12");
  // One language for the company's contracts: a draft already in it has no switch.
  const { only } = usePaperLanguage("EMPLOYMENT_CONTRACT");
  const mayMove = useCanMove("MOD-12", transitionActions.contractStatus);
  const [confirm, confirmUi] = useConfirm();
  const [confirmSign, signUi] = useSigningProof();

  const ws = useResource(() => api.contractWorkspace(contractId), [contractId], { fresh: true });
  const dossier = useResource(() => api.contractDossier(contractId), [contractId]);
  const w = ws.data;
  const c = w?.contract;
  /* EMP-04: whether the person can sign in yet, for the Invite to Praxis link. */
  const person = useResource(
    () => (c?.status === "SIGNED" && c.employee_id ? api.getEmployee(c.employee_id) : Promise.resolve(null)),
    [c?.status, c?.employee_id],
  );

  /* Whether the company has signing by emailed link on. Read once there is
     something to send, so the button is not offered where the link would not
     open (PEO-13); the addresses are the dialog's own read. */
  const mayEdit = can("edit");
  const sendable = useResource(
    () => (c?.status === "ISSUED" && mayEdit ? api.contractSendOptions(contractId) : Promise.resolve(null)),
    [c?.status, mayEdit, contractId],
  );
  /* What this person holds to sign with, so all that is missing is said before
     the press, not one refusal at a time after the password (SIG-32). */
  const mayApprove = can("approve");
  const holds = useResource(() => (c?.status === "ISSUED" && mayApprove ? getApplyOptions(DOC_TYPE) : Promise.resolve(null)), [c?.status, mayApprove]);
  /* The document states the pay, so a role that does not see pay gets the
     details without the figures, and neither the page nor the PDF (PEO-07). */
  const payHidden = Boolean(w?.pay_hidden);

  /* The editor's own state, seeded from the workspace and then owned here. */
  const [typed, setTyped] = React.useState<Record<string, unknown>>({});
  const [currency, setCurrency] = React.useState("XAF");
  const [clauses, setClauses] = React.useState<api.ContractClauseState[]>([]);
  const [acceptance, setAcceptance] = React.useState<string | null>(null);
  const [rev, setRev] = React.useState(0);
  const revRef = React.useRef(0);
  revRef.current = rev;
  const savedRev = React.useRef(0);

  /* What the server last said about the unsaved state. */
  const [resolved, setResolved] = React.useState(false);
  const [resolveError, setResolveError] = React.useState<string | null>(null);
  const [review, setReview] = React.useState<api.ContractWarning[]>([]);
  const [states, setStates] = React.useState<api.ContractFieldState[]>([]);
  const [applies, setApplies] = React.useState<Record<string, boolean | undefined>>({});

  const [tab, setTab] = React.useState<Tab>("details");
  const [pane, setPane] = React.useState<"edit" | "preview">("edit");
  const [openClause, setOpenClause] = React.useState<string | null>(null);
  const [focusField, setFocusField] = React.useState<string | null>(null);
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /* The boxes a refused Issue still needs (PPL-18). */
  const [missing, setMissing] = React.useState<api.ContractWarning[]>([]);
  const gone = useContractGone();
  const list = useContractsAsLeft();
  /* A step taken here shows in the register, which answers from a copy up to 30 seconds old. */
  const listsAreOld = useRecordRefresh([]);
  const [requestsKey, setRequestsKey] = React.useState(0);
  const [sending, setSending] = React.useState(false);

  /* Seeded once per contract, and again only after a step that changed the
     record server-side (issue, sign, a language switch), each of which flushes
     the draft first. Not on every read: the workspace also refetches when the
     window regains focus, and reseeding then would drop whatever was typed in
     the second before the autosave. */
  const seededFor = React.useRef<string | null>(null);
  const reseed = React.useRef(false);
  React.useEffect(() => {
    if (!w) return;
    if (seededFor.current === w.contract.hr_contract_id && !reseed.current) return;
    seededFor.current = w.contract.hr_contract_id;
    reseed.current = false;
    setTyped(typedFrom(w.contract as unknown as Record<string, unknown>, w.catalog));
    setCurrency(w.contract.salary_currency || "XAF");
    setClauses(w.clauses);
    setAcceptance(w.acceptance);
    setReview(w.review);
    setStates(w.fields);
    setApplies({});
    setSaveState("idle");
    // A new revision, so the preview renders it, that is already saved: it IS
    // what the server holds, and saving it back on open would be a write for
    // nothing (and a "Saving…" flash on every visit).
    setRev((r) => {
      savedRev.current = r + 1;
      return r + 1;
    });
  }, [w]);

  const editable = !!w?.editable;
  /* An issued contract from before the engine has no frozen values, and its
     terms can still be recorded (the probation and notice the signed paper
     states), which is what puts it in front of the expiry watcher. */
  const recordTerms = !!w && !w.editable && !w.frozen && c?.status !== "ENDED";
  const fieldEditable = React.useCallback(
    (def: api.ContractFieldDef) => editable || (recordTerms && !!def.column),
    [editable, recordTerms],
  );

  const stateRef = React.useRef({ typed, currency, clauses, acceptance });
  stateRef.current = { typed, currency, clauses, acceptance };

  const draftState = React.useCallback((): api.ContractDraftState => {
    const s = stateRef.current;
    const { fields, columns } = toPayload(s.typed, w?.catalog || []);
    return {
      fields,
      ...columns,
      salary_currency: s.currency,
      clauses: storedClauses(s.clauses),
      acceptance: s.acceptance,
    };
  }, [w]);

  const change = React.useCallback(() => setRev((r) => r + 1), []);

  /* What the unsaved state resolves to: soon after typing stops, the previous
     request abandoned. The pages beside it follow the same `rev`. */
  React.useEffect(() => {
    if (!w || !rev || payHidden) return;
    const ctl = new AbortController();
    const t = window.setTimeout(
      async () => {
        try {
          const r = await api.previewContract(contractId, draftState(), ctl.signal);
          if (ctl.signal.aborted) return;
          setResolved(true);
          setReview(r.review || []);
          if (r.fields) setStates(r.fields);
          if (r.applies) setApplies(r.applies);
          setResolveError(null);
        } catch (e) {
          if (!ctl.signal.aborted) setResolveError(errMsg(e));
        }
      },
      resolved ? SETTLE_MS : 0,
    );
    return () => {
      window.clearTimeout(t);
      ctl.abort();
    };
    // `resolved` is read for the first-load delay only; the request follows `rev`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, w, contractId, draftState, payHidden]);

  /* The save: the whole draft, a little after the preview. Chained, so two
     saves never race each other to the server. It never rejects: a failure is
     put on screen (saveState and its message) and the next change retries.
     It resolves true when everything typed so far is saved. */
  const chain = React.useRef<Promise<boolean>>(Promise.resolve(true));
  const saveNow = React.useCallback((): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      const target = revRef.current;
      if (savedRev.current >= target || !w) return true;
      if (!w.editable && !recordTerms) return true;
      setSaveState("saving");
      try {
        const body = draftState();
        // Past DRAFT only the recorded terms travel; the wording is fixed.
        const { fields: _f, clauses: _c, acceptance: _a, ...terms } = body;
        await api.updateContract(contractId, w.editable ? body : terms);
        savedRev.current = Math.max(savedRev.current, target);
        listsAreOld();
        setSaveError(null);
        setSaveState(revRef.current > target ? "saving" : "saved");
        return true;
      } catch (e) {
        setSaveError(errMsg(e));
        setSaveState("error");
        return false;
      }
    };
    const next = chain.current.then(run);
    chain.current = next;
    return next;
  }, [w, recordTerms, draftState, contractId, listsAreOld]);

  React.useEffect(() => {
    if (!w || rev <= savedRev.current) return;
    if (!w.editable && !recordTerms) return;
    const t = window.setTimeout(() => void saveNow(), 900);
    return () => window.clearTimeout(t);
  }, [rev, w, recordTerms, saveNow]);

  /* Leaving with a change not yet saved: send it on the way out. */
  const saveRef = React.useRef(saveNow);
  saveRef.current = saveNow;
  React.useEffect(
    () => () => {
      void saveRef.current();
    },
    [],
  );

  /* ── editing ── */

  const setField = (key: string, value: unknown) => {
    setTyped((t) => ({ ...t, [key]: value }));
    change();
  };
  const resetField = (key: string) => {
    setTyped((t) => {
      const next = { ...t };
      delete next[key];
      return next;
    });
    change();
  };

  /** Clicked on the page, or named by the review: open the field that sets it. */
  const revealField = React.useCallback((key: string) => {
    setTab("details");
    setPane("edit");
    setFocusField(key);
    // Two frames: the first lets the Details tab mount, the second finds it.
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(`[data-field="${CSS.escape(key)}"]`);
        if (!row) return;
        row.scrollIntoView({ block: "center", behavior: "smooth" });
        row.querySelector<HTMLElement>("input, textarea, button[role='combobox']")?.focus({ preventScroll: true });
      }),
    );
  }, []);

  /* Sent here by a refusal in the register: `?field=<key>` opens that box, once. */
  const [params, setParams] = useSearchParams();
  const wanted = params.get("field");
  const ready = states.length > 0;
  React.useEffect(() => {
    if (!wanted || !ready) return;
    revealField(wanted);
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("field");
        return p;
      },
      { replace: true },
    );
  }, [wanted, ready, revealField, setParams]);

  const asked = React.useMemo(() => new Set(missing.map((m) => m.field)), [missing]);

  const clausesWithApplies = React.useMemo(
    () => clauses.map((cl) => (cl.key in applies ? { ...cl, applies: applies[cl.key] } : cl)),
    [clauses, applies],
  );

  /* ── actions ── */

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError(null);
    setMissing([]);
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const reloadAll = async () => {
    reseed.current = true;
    listsAreOld();
    await Promise.all([ws.reload(), dossier.reload()]);
  };

  async function switchLanguage(next: "en" | "fr") {
    if (!w || next === w.language) return;
    const ok = await confirm({
      title: next === "fr" ? tr("Write this contract in French?") : tr("Write this contract in English?"),
      body: tr(
        "The clauses are replaced by the company's wording in that language. Changes made to the clauses of this contract are lost; the details are kept.",
      ),
      confirmLabel: next === "fr" ? tr("Switch to French") : tr("Switch to English"),
      cancelLabel: tr("Cancel"),
    });
    if (!ok) return;
    await run("language", async () => {
      // The details first, then the language alone: sent without clauses, the
      // server seeds the wording of the new language.
      const { clauses: _c, acceptance: _a, ...details } = draftState();
      await api.updateContract(contractId, { ...details, language: next });
      savedRev.current = revRef.current;
      setOpenClause(null);
      reseed.current = true;
      await ws.reload();
    });
  }

  async function draftWithAi(field: "duties" | "objectives" | "scope") {
    await run("draft", async () => {
      // Saved first: the model writes around the terms as they stand.
      if (!(await saveNow())) return;
      const current = typed[field];
      const r = await api.draftContractField(contractId, {
        field,
        current: typeof current === "string" && current.trim() ? current : undefined,
      });
      if (!r.value) {
        toast.error(tr("Nothing could be drafted for this field."));
        return;
      }
      setTyped((t) => ({ ...t, [field]: r.value }));
      change();
      toast.success(r.ai_generated ? tr("Drafted. Read it before issuing.") : tr("A starting text was added. Adapt it to the role."));
    });
  }

  const blocking = review.filter((x) => x.level === "error");

  /** Say what is empty beside the buttons, and put the cursor in the first of them. */
  function nameTheMissing(boxes: api.ContractWarning[]) {
    setMissing(boxes);
    const first = boxes.find((b) => b.field)?.field;
    if (first) revealField(first);
  }

  async function issue() {
    if (!c) return;
    if (blocking.length) return nameTheMissing(blocking);
    // The date as typed, saved or not: it is the one about to be fixed.
    const start = typeof typed.effective_on === "string" ? typed.effective_on : c.effective_on;
    if (!(await confirm(stepQuestion("ISSUED", { ...c, effective_on: start })))) return;
    await run("issue", async () => {
      if (!(await saveNow())) return;
      try {
        await api.setContractStatus(contractId, "ISSUED");
      } catch (e) {
        const boxes = missingOf(e);
        if (!boxes.length) throw e;
        nameTheMissing(boxes);
        return;
      }
      await reloadAll();
      setTab("signing");
      toast.success(tr("Issued. It can now be signed."));
    });
  }

  /* EMP-04: the person signs from a link in their email, no account needed.
   * The company has signed first, so the contract is complete the moment they
   * sign. Sending again voids the earlier link. The question, the address and
   * the sending are SendContractDialog's. */

  async function signForCompany() {
    const proof = await confirmSign({ entityRef: api.contractSignRef(contractId), docType: DOC_TYPE });
    if (!proof) return;
    await run("sign", async () => {
      await api.signContractForCompany(contractId, proof);
      await reloadAll();
      toast.success(tr("Signed for the company."));
    });
  }

  async function markSigned() {
    if (!c || !(await confirm(stepQuestion("SIGNED", c)))) return;
    await run("signed", async () => {
      await api.setContractStatus(contractId, "SIGNED");
      await reloadAll();
    });
  }

  async function end() {
    if (!c || !(await confirm(stepQuestion("ENDED", c)))) return;
    await run("end", async () => {
      await api.setContractStatus(contractId, "ENDED");
      await reloadAll();
    });
  }

  async function renew() {
    if (!c || !(await confirm(stepQuestion("RENEW", c)))) return;
    await run("renew", async () => {
      const next = await api.renewContract(contractId, {});
      listsAreOld();
      if (next.already_renewed) toast.info(tr("This contract already has a renewal. It is open now."));
      navigate(`/hr/contracts/${next.hr_contract_id}`);
    });
  }

  async function removeDraft() {
    if (!c || !(await confirm(stepQuestion("DELETE", c)))) return;
    await run("delete", async () => {
      try {
        await api.deleteContract(contractId);
      } catch (e) {
        // Deleted already (another tab, or a first press whose answer was lost): the page still closes.
        if (!alreadyGone(e)) throw e;
      }
      // Nothing is left to save on the way out.
      savedRev.current = revRef.current;
      // Out of the register before it is shown: it answers from a copy up to 30 seconds old (PPL-17).
      gone(contractId);
      toast.success(tr("Draft deleted."));
      navigate(list, { replace: true, state: BACK });
    });
  }

  /* PEO-16: payroll pays from the staff record, and signing changes only the
     contract. Offered, never done silently: the date the raise applies from is
     HR's to weigh against the next payroll run. */
  const behind = dossier.data?.salary_behind || null;
  const amount = (n: number) => money(n, behind?.currency || currency);
  async function updateStaffSalary() {
    if (!behind) return;
    const ok = await confirm({
      title: tr("Update the salary on the staff record?"),
      body: tv("It changes from {{before}} to {{after}}. Payroll uses it from the next run you calculate.", {
        before: behind.on_file == null ? tr("nothing") : amount(behind.on_file),
        after: amount(behind.on_contract),
      }),
      confirmLabel: tr("Update the Salary"),
      cancelLabel: tr("Cancel"),
    });
    if (!ok) return;
    await run("salary", async () => {
      await api.updateEmployee(behind.employee_id, {
        base_salary: behind.on_contract,
        ...(behind.currency ? { salary_currency: behind.currency } : {}),
      });
      await dossier.reload();
      toast.success(tr("The staff record now has the salary signed."));
    });
  }

  async function amend() {
    if (!c) return;
    await run("amend", async () => {
      const next = await api.createContract({
        kind: "AMENDMENT",
        employee_id: c.employee_id || undefined,
        amends_contract_id: contractId,
      });
      listsAreOld();
      navigate(`/hr/contracts/${next.hr_contract_id}`);
    });
  }

  /* ── render ── */

  if (ws.error) {
    return (
      <section className={`${pageShell.wide} space-y-4`}>
        <ErrorState message={ws.error} />
      </section>
    );
  }

  const signatures = dossier.data?.signatures || [];
  const live = signatures.filter((s) => !s.revoked_at);
  const noAccount = Boolean(c?.status === "SIGNED" && person.data && !person.data.account_user_id);
  const companySigned = live.some((s) => s.sign_reason === "AGREED");
  const personSigned = live.some((s) => PERSON_REASONS.has(s.sign_reason || "") || s.party === "EXTERNAL");
  const status = c?.status || "DRAFT";
  const kindLabel = tr(KIND_LABEL[w?.kind || c?.kind || ""] || "Contract");
  const draftField = w ? DRAFT_FIELD[w.kind] : undefined;

  const signPaper = status === "ISSUED" && mayMove("SIGNED") && { label: tr("Mark Signed"), onSelect: () => void markSigned() };
  const sends = status === "ISSUED" && !!sendable.data?.external_signing && !personSigned;
  const renews = !!c && canRenew(c) && can("create") && { label: tr("Renew"), onSelect: () => void renew() };
  const signsNow = status === "ISSUED" && !companySigned;
  const seals = holds.data?.seals;
  // Not read: nothing is said here, and the server still answers the press.
  const lacks =
    signsNow && Array.isArray(seals)
      ? [
          holds.data?.has_signature ? null : tr("Set up your signature."),
          // The same choice as the server's: this company's seal, or the only one held when the contract names no company.
          (c?.entity_id ? seals.some((s) => s.entity_id === c.entity_id) : seals.length === 1)
            ? null
            : tr("Ask an administrator to give you the company seal: this contract carries it."),
        ].filter((x): x is string => Boolean(x))
      : [];
  /** The company signs first, then the person; a fixed term past its end is renewed. */
  const next: WorksheetStep | null =
    status === "DRAFT" && w && mayMove("ISSUED")
      ? { label: tr("Issue Contract"), onSelect: () => void issue(), loading: busy === "issue" }
      : signsNow && can("approve") && !lacks.length
        ? { label: tr("Sign for the Company"), onSelect: () => void signForCompany(), loading: busy === "sign" }
        : can("edit") && sends && companySigned
          ? { label: tr("Send for Signature"), onSelect: () => setSending(true) }
          : renews && c && isPastEnd(c)
            ? { ...renews, loading: busy === "renew" }
            : null;

  return (
    <section className={`${pageShell.wide} space-y-4`}>
      <div className="micro">
        <AccessLink to={list} state={BACK} className="text-muted-foreground hover:text-foreground">
          ← {tr("Contracts")}
        </AccessLink>
      </div>

      {/* No PageHeader: the document's own name is this page's h1. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{w ? w.title || kindLabel : tr("Contract")}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {c && <ContractStatus contract={c} />}
            <span>{[c?.employee_name, c?.doc_number].filter(Boolean).join(" · ")}</span>
            {editable && (
              <span role="status" className="text-xs">
                {saveState === "saving"
                  ? tr("Saving…")
                  : saveState === "saved"
                    ? tr("All changes saved")
                    : saveState === "error"
                      ? tr("Not saved")
                      : null}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {w && editable && only !== w.language && (
            <Segmented
              label={tr("Contract Language")}
              value={w.language}
              onChange={(v) => void switchLanguage(v)}
              options={[
                { value: "en", label: "English" },
                { value: "fr", label: "Français" },
              ]}
            />
          )}
          <WorksheetActions
            menuLabel={tr("Contract actions")}
            paper={c && !payHidden ? { docType: DOC_TYPE, id: contractId, title: c.employee_name || kindLabel, beforeOpen: saveNow } : null}
            next={next}
            more={[
              // The company's signature comes first: offered, and not before it.
              can("edit") && sends && !companySigned && { label: tr("Send for Signature"), onSelect: () => setSending(true), disabled: true },
              can("approve") && lacks.length > 0 && { label: tr("Sign for the Company"), onSelect: () => void signForCompany(), disabled: true },
              signPaper,
              status === "SIGNED" && can("create") && { label: tr("Amend"), onSelect: () => void amend() },
              next?.label !== tr("Renew") && renews,
            ]}
            destructive={[
              status === "DRAFT" && !!c && can("delete") && { label: tr("Delete Draft"), onSelect: () => void removeDraft() },
              (status === "ISSUED" || status === "SIGNED") && mayMove("ENDED") && { label: tr("End Contract"), onSelect: () => void end() },
            ]}
            busy={!!busy}
            onChanged={() => void reloadAll()}
          />
        </div>
      </div>

      {error && <ErrorState message={error} />}
      {lacks.length > 0 && (
        <Callout
          tone="warn"
          title={tr("Before you sign for the company")}
          action={<AccessLink to="/workspace/my-signature">{tr("Open My Signature")}</AccessLink>}
        >
          <ul className="list-disc space-y-1 pl-5">
            {lacks.map((what) => (
              <li key={what}>{what}</li>
            ))}
          </ul>
        </Callout>
      )}
      {missing.length > 0 && <ContractRefusal missing={missing} onField={revealField} />}
      {c && status !== "ENDED" && (
        <StepBar steps={["DRAFT", "ISSUED", "SIGNED"].map((key) => ({ key, label: tr(STATUS_LABEL[key]) }))} current={status} />
      )}
      {resolveError && <ErrorState message={resolveError} />}
      {saveState === "error" && saveError && (
        <Callout tone="warn" title={tr("The last change was not saved")}>
          {saveError}
        </Callout>
      )}
      {behind && can("edit", "MOD-02") && (
        <Callout tone="warn" title={tr("Update the salary on the staff record too")}>
          <p>
            {tv("This contract, signed on {{signed}}: {{after}}, from {{from}}.", {
              signed: dateFmt(behind.signed_on),
              after: amount(behind.on_contract),
              from: dateFmt(behind.effective_on || behind.signed_on),
            })}{" "}
            {behind.on_file == null
              ? tr("The staff record has no salary, and payroll reads the staff record.")
              : tv("The staff record says {{before}}, and payroll reads the staff record.", { before: amount(behind.on_file) })}
          </p>
          <Button size="sm" variant="outline" icon={null} className="mt-2" loading={busy === "salary"} disabled={!!busy} onClick={() => void updateStaffSalary()}>
            {tr("Update the Salary")}
          </Button>
        </Callout>
      )}
      {w?.legacy && (
        <Callout tone="info" title={tr("Written before the contracts engine")}>
          {tr("Its text is shown as it was issued. A renewal is drafted from the current wording.")}
        </Callout>
      )}
      {recordTerms && (
        <Callout tone="info" title={tr("Only the terms can be recorded")}>
          {tr("The wording is fixed. Recording the probation and notice it states lets the expiry watcher follow them.")}
        </Callout>
      )}

      {/* Below xl the two panes take turns. */}
      <div className="xl:hidden">
        <Segmented
          label={tr("Editor View")}
          value={pane}
          onChange={setPane}
          options={[
            { value: "edit", label: tr("Edit") },
            { value: "preview", label: tr("Preview") },
          ]}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        {/* ── left: the editor ─────────────────────────────────────────── */}
        <div className={cn("min-w-0 space-y-3", pane !== "edit" && "hidden xl:block")}>
          {editable && <ReviewStrip review={review} onField={revealField} />}
          {!w ? (
            <Skeleton className="h-[70vh] w-full rounded-lg" />
          ) : (
            <Tabs
              label={tr("Contract Sections")}
              value={tab}
              onValueChange={(v) => setTab(v as Tab)}
              tabs={[
                {
                  value: "details",
                  label: tr("Details"),
                  content: (
                    <div className="space-y-4">
                      <FieldsPanel
                        catalog={w.catalog}
                        states={states}
                        typed={typed}
                        onSet={setField}
                        onReset={resetField}
                        editable={fieldEditable}
                        currency={currency}
                        onCurrency={(cur) => {
                          setCurrency(cur);
                          change();
                        }}
                        onFocusField={setFocusField}
                        asked={asked}
                        draftField={editable && can("edit") ? draftField : undefined}
                        drafting={busy === "draft"}
                        onDraft={() => draftField && void draftWithAi(draftField)}
                      />
                      <RecordDetails kind="hr_contract" id={contractId} readWith={[c, dossier.data]} />
                    </div>
                  ),
                },
                {
                  value: "clauses",
                  label: tr("Clauses"),
                  count: clauses.filter((x) => x.enabled !== false).length,
                  content: (
                    <div className="space-y-4">
                      <ClauseList
                        clauses={clausesWithApplies}
                        onChange={(next) => {
                          setClauses(next);
                          change();
                        }}
                        catalog={w.catalog}
                        readOnly={!editable}
                        open={openClause}
                        onOpen={setOpenClause}
                      />
                      {(acceptance !== null || w.standard_acceptance) && (
                        <Field
                          label={tr("Acceptance Statement")}
                          about={tr(
                            "The sentence the person confirms above their signature. It is printed on the contract and shown to them when they sign electronically.",
                          )}
                        >
                          <Textarea
                            rows={3}
                            value={acceptance || ""}
                            disabled={!editable}
                            onChange={(e) => {
                              setAcceptance(e.target.value || null);
                              change();
                            }}
                          />
                        </Field>
                      )}
                    </div>
                  ),
                },
                {
                  value: "signing",
                  label: tr("Signing"),
                  content: (
                    <div className="space-y-4">
                      <Panel title={tr("Signatures")}>
                        {dossier.loading && !dossier.data ? (
                          <Skeleton className="h-16 w-full" />
                        ) : (
                          <SignaturePanel onPaper={status === "SIGNED" || (status === "ENDED" && !!c?.pdf_vault_id)} signatures={signatures} />
                        )}
                        {status === "ISSUED" && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                            <Pill tone={companySigned ? "ok" : "mute"}>
                              {companySigned ? tr("Company Signed") : tr("Company to Sign")}
                            </Pill>
                            <Pill tone={personSigned ? "ok" : "mute"}>
                              {personSigned ? tr("Person Signed") : tr("Person to Sign")}
                            </Pill>
                          </div>
                        )}
                        {noAccount && c?.employee_id && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                            <Pill tone="mute">{tr("No Praxis Account Yet")}</Pill>
                            <AccessLink
                              to={`/control/users?provision=${c.employee_id}`}
                              className="font-medium text-primary-ink underline"
                            >
                              {tr("Invite to Praxis")}
                            </AccessLink>
                          </div>
                        )}
                      </Panel>
                      {status !== "DRAFT" && (
                        <SignatureChainOnRecord
                          entityRef={api.contractSignRef(contractId)}
                          title={tr("Signature Requests")}
                          refreshKey={requestsKey}
                          onChanged={() => void reloadAll()}
                        />
                      )}
                      {(status === "ISSUED" || status === "SIGNED") && can("edit") && c && (
                        <Panel title={tr("Signed on Paper")}>
                          <div className="flex flex-wrap items-center gap-2">
                            {!payHidden && (
                              <DocButton
                                docType={DOC_TYPE}
                                id={contractId}
                                title={c.employee_name || kindLabel}
                                label={tr("Print")}
                                variant="outline"
                                size="sm"
                              />
                            )}
                            {/* Filed in the Library first, so it needs both rights. */}
                            {can("create", "MOD-64") && <UploadSigned contract={c} onDone={() => void reloadAll()} />}
                            {/* The next step once the paper is in: in the menu it was not found. */}
                            {status === "ISSUED" && mayMove("SIGNED") && (
                              <Button size="sm" variant={c.pdf_vault_id ? "default" : "outline"} onClick={() => void markSigned()}>
                                {tr("Mark Signed")}
                              </Button>
                            )}
                            {c.pdf_vault_id && <Pill tone="ok">{tr("Signed Copy on File")}</Pill>}
                          </div>
                        </Panel>
                      )}
                      <Panel title={tr("History")}>
                        {dossier.loading && !dossier.data ? (
                          <Skeleton className="h-24 w-full" />
                        ) : (
                          <ChainPanel chain={dossier.data?.chain || []} currency={currency} />
                        )}
                      </Panel>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </div>

        {/* ── right: the contract as it will print ─────────────────────── */}
        <div
          className={cn(
            "min-w-0 xl:sticky xl:top-4 xl:flex xl:h-[calc(100vh-7rem)] xl:flex-col",
            pane !== "preview" && "hidden xl:flex",
          )}
        >
          {payHidden ? (
            <Callout tone="info" title={tr("The page is not shown")}>
              {tr("This contract states the person's pay, which your role does not see. Ask HR to open it for you.")}
            </Callout>
          ) : (
          <ContractPreview
            load={w && rev ? (signal) => api.contractPreviewPages(contractId, draftState(), signal) : null}
            stamp={rev}
            settleMs={SETTLE_MS}
            focusField={focusField}
            onFieldClick={editable || recordTerms ? revealField : undefined}
            className="h-full"
          />
          )}
        </div>
      </div>

      {sending && (
        <SendContractDialog
          contractId={contractId}
          onClose={() => setSending(false)}
          onSent={() => {
            setSending(false);
            setRequestsKey((k) => k + 1);
            setTab("signing");
          }}
        />
      )}
      {confirmUi}
      {signUi}
    </section>
  );
}

export default ContractPage;
