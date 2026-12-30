/**
 * A request, which is also the deal (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2,
 * owner decision D11): a sheet over the Lead 360, deep-linkable as
 * `/sales/leads/<lead>?request=<id>`.
 *
 * THE STAGE BAR. New, Contacted, Meeting, Quoted are clicked to move; Lost asks
 * why (Price, Timing, Competitor, No Response, Other, and a line) and then asks
 * to be sure; Won is never a click on the bar, because a win opens the
 * operations file: it comes from an accepted quotation, or Mark Won with a
 * confirm that says so. The API holds the same rules (`/stage`, `/mark-won`),
 * and a settled request (Won or Lost) reads only.
 *
 * WHOSE REQUEST (E2E-45). Everything here names and sends the company the
 * REQUEST belongs to, read from the request, never the company that happens to
 * be open beside it.
 *
 * ITS COSTING. "Costing ready" opens this sheet, so the sheet makes the
 * quotation from that costing (requestStep, the rule behind the lead's own
 * button). A blank one would leave the prices Operations worked out behind.
 * While Operations price it, Sales can take the ask back, and an approver who
 * sent the price back is said here: there is nothing to ask again.
 *
 * WHICH OF OUR OFFICES (27/12/2026). A client of the portal may say which office
 * should answer, by region, or leave it to the team. The sheet says what they
 * chose and the company the request is under now. Edit moves it to another one
 * until something is priced.
 *
 * WON, AND NO FILE (E2E-42). A win opens the operations file whatever the client
 * typed. Two things can still stop it (the client is blocked, or nobody can say
 * which of several companies the file belongs to), so a won request without one
 * says so and offers Open File, which asks for the company only when it must.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { errMsg, useResource } from "@/lib/use-resource";
import { money, dateFmt, cell } from "@/lib/format";
import { useCan } from "@/lib/route-access";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { AccessLink } from "@/components/ui/access-link";
import { EntityPicker } from "@/components/entity-picker";
import { RecordDetails } from "@/components/record-details";
import { ApiError } from "@/lib/api-client";
import { channelLabel, serviceNameOf } from "@/lib/quote-request-api";
import { SentBackCallout } from "@/features/costing/sent-back-callout";
import { askLabel, askTone, isLive, isSentBack, withdrawCostingRequest, type CostingRequest } from "@/lib/costing-request-api";
import { quotationHref } from "@/lib/quotation-api";
import { statusLabel as quotationStatusLabel } from "@/features/commercial/quotation-words";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import { typeLabel } from "@/lib/container-types";
import { containersOf, containersText, incotermText, officeText, packagesText, withUnit } from "./request-facts";
import {
  LOST_REASONS,
  OPEN_STAGES,
  fetchRequest,
  lostReasonLabel,
  markWon,
  moveStage,
  openRequestFile,
  stageLabel,
  type QuotationRow,
  type RequestRow,
} from "@/lib/lead-api";
import { AttachmentsPanel, QuoteRequestForm } from "./quote-request-forms";
import { useStartQuotation } from "./new-quotation";
import { askFor, requestStep } from "./lead-next-move";
import { DueDate } from "./due-date";
import { QuoteRoutingFacts } from "./quote-routing-facts";
import { companyOf, type RequestCompany } from "./request-company";
import { PortsToConfirm } from "./request-ports";

/* ═══════════════════════════════ the bar ════════════════════════════════ */

/**
 * New → Contacted → Meeting → Quoted → Won / Lost. Read-only once settled; Won
 * is a state the bar shows, never a button on it.
 */
export function StageBar({
  stage,
  onMove,
  onLost,
  disabled,
  canLose = true,
}: {
  stage: string;
  onMove: (to: string) => void;
  onLost: () => void;
  disabled?: boolean;
  /** Losing a deal ends it, so it takes `approve` (quoteRequestStage). */
  canLose?: boolean;
}) {
  const settled = stage === "WON" || stage === "LOST";
  const reached = OPEN_STAGES.indexOf(stage as (typeof OPEN_STAGES)[number]);
  return (
    <ol className="flex flex-wrap items-stretch gap-1" aria-label={tr("Stage")}>
      {OPEN_STAGES.map((s, i) => {
        const current = s === stage;
        const passed = settled || (reached >= 0 && i < reached);
        return (
          <li key={s} className="min-w-0 flex-auto sm:flex-1">
            <button
              type="button"
              aria-current={current ? "step" : undefined}
              disabled={disabled || settled || current}
              onClick={() => onMove(s)}
              className={cn(
                "h-9 w-full truncate rounded-md border px-2 text-sm font-medium transition-colors",
                current
                  ? "border-transparent bg-primary text-primary-foreground"
                  : passed
                    ? "bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary-ink"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                "disabled:cursor-default",
              )}
            >
              {stageLabel(s)}
            </button>
          </li>
        );
      })}
      <li className="min-w-0 flex-auto sm:flex-1">
        {stage === "WON" ? (
          <span aria-current="step" className="flex h-9 items-center justify-center rounded-md bg-[rgb(var(--ok))] px-2 text-sm font-medium text-background">
            {stageLabel("WON")}
          </span>
        ) : (
          <button
            type="button"
            aria-current={stage === "LOST" ? "step" : undefined}
            disabled={disabled || settled || !canLose}
            onClick={onLost}
            className={cn(
              "h-9 w-full truncate rounded-md border px-2 text-sm font-medium transition-colors",
              stage === "LOST"
                ? "border-transparent bg-[rgb(var(--bad))] text-background"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
              "disabled:cursor-default",
            )}
          >
            {stageLabel("LOST")}
          </button>
        )}
      </li>
    </ol>
  );
}

/* ═══════════════════════════════ Lost ═══════════════════════════════════ */

export function LostDialog({
  open,
  label,
  onClose,
  onLost,
}: {
  open: boolean;
  /** What is being lost, for the confirm's title: "SQ-2026-0042". */
  label: string;
  onClose: () => void;
  onLost: (code: string, reason: string) => Promise<void>;
}) {
  const [code, setCode] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  React.useEffect(() => {
    if (!open) return;
    setCode("");
    setReason("");
    setError(null);
  }, [open]);

  async function save() {
    if (!code) {
      setError(tr("Say why it was lost"));
      return;
    }
    const ok = await confirm({
      title: tv("Mark {{request}} Lost?", { request: label }),
      body: `${reason.trim() ? tv("{{label}}: {{value}}", { label: lostReasonLabel(code), value: reason.trim() }) : lostReasonLabel(code)}. ${tr("A lost request cannot be reopened.")}`,
      confirmLabel: tr("Mark Lost"),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await onLost(code, reason.trim());
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("Lost")}
      description={label}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button variant="destructive" onClick={() => void save()} loading={busy} disabled={!code}>
            {tr("Mark Lost")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{tr("Why?")}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={tr("Why?")}>
            {LOST_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={code === r}
                onClick={() => setCode(r)}
                className={cn(
                  "h-9 rounded-full border px-3 text-sm transition-colors",
                  code === r ? "border-transparent bg-primary text-primary-foreground" : "hover:bg-accent",
                )}
              >
                {lostReasonLabel(r)}
              </button>
            ))}
          </div>
        </fieldset>
        <Field label={tr("In One Line")}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
        {error ? <ErrorState message={error} /> : null}
      </div>
      {confirmDialog}
    </Dialog>
  );
}

/* ═══════════════════════════════ the sheet ══════════════════════════════ */

/** One fact, in full: an address cut off by "…" is an address nobody can deliver to. Nothing to say, no label. */
function Fact({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <dt className="micro">{label}</dt>
      <dd className="whitespace-pre-line break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

/** Who asked, with the phone and the email one tap away: most answers start with a call. */
function Contact({ request }: { request: RequestRow }) {
  const name = String(request.requester_name || "").trim();
  const phone = String(request.requester_phone || "").trim();
  const email = String(request.requester_email || "").trim();
  if (!name && !phone && !email) return null;
  return (
    <Fact label={tr("Contact")} wide>
      <span className="flex flex-wrap gap-x-4 gap-y-1">
        {name ? <span>{name}</span> : null}
        {phone ? (
          <a className="text-primary-ink hover:underline" href={`tel:${phone.replace(/[^+\d]/g, "")}`}>
            {phone}
          </a>
        ) : null}
        {email ? (
          <a className="break-all text-primary-ink hover:underline" href={`mailto:${email}`}>
            {email}
          </a>
        ) : null}
      </span>
    </Fact>
  );
}

const ARRIVED_BY: Record<string, string> = { WEBSITE: "Website", PORTAL: "Portal" };

/** Which of the company's own entities the file belongs to, asked only when the server cannot tell. */
function FileEntityDialog({
  open,
  busy,
  error,
  onClose,
  onPick,
}: {
  open: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onPick: (entityId: string) => void;
}) {
  const [entityId, setEntityId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (open) setEntityId(null);
  }, [open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("Open File")}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button loading={busy} disabled={!entityId} onClick={() => entityId && onPick(entityId)}>
            {tr("Open File")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field
          label={tr("Corporate Entity")}
          required
          about={tr("The file is numbered under this company, and its documents carry its name.")}
        >
          <EntityPicker value={entityId} onChange={setEntityId} label={tr("Corporate Entity")} allowEmpty={false} />
        </Field>
        {error ? <ErrorState message={error} /> : null}
      </div>
    </Dialog>
  );
}

export function RequestSheet({
  requestId,
  leadId,
  quotations,
  asks = [],
  onClose,
  onChanged,
  onOtherCompany,
  onRequestCosting,
  onCreateQuotation,
}: {
  requestId: string | null;
  /** The company open beside the sheet. The request's own company is what the sheet uses. */
  leadId?: string;
  quotations: QuotationRow[];
  /** What Operations were asked to price for this company. */
  asks?: CostingRequest[];
  onClose: () => void;
  onChanged: () => void;
  /** The request belongs to a company other than `leadId`: open that one instead. */
  onOtherCompany?: (company: RequestCompany) => void;
  onRequestCosting?: (requestId: string) => void;
  onCreateQuotation?: (costingId: string) => void;
}) {
  const can = useCan("MOD-20");
  const canQuote = useCan("MOD-27");
  const quote = useStartQuotation();
  const toast = useToast();
  const res = useResource<RequestRow | null>(
    () => (requestId ? fetchRequest(requestId) : Promise.resolve(null)),
    [requestId],
    { fresh: true },
  );
  const [lostOpen, setLostOpen] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [askEntity, setAskEntity] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();

  React.useEffect(() => {
    setError(null);
    setAskEntity(false);
  }, [requestId]);

  const r = res.data;
  const company = companyOf(r);
  const companyId = company?.lead_id || null;
  const clientId = r?.client_id || r?.lead_client_id || null;
  const otherCompany = !!leadId && !!companyId && companyId !== leadId;
  React.useEffect(() => {
    if (otherCompany && company) onOtherCompany?.(company);
    // The company is a new object on every render; its id is what decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otherCompany, companyId]);
  const stage = String(r?.stage || "NEW");
  const ref = String(r?.public_ref || r?.title || tr("Request"));
  const settled = stage === "WON" || stage === "LOST";
  const mine = quotations.filter((q) => q.quote_request_id === requestId);
  const ask = requestId ? askFor(asks, requestId) : null;
  // Asking for a costing moves the request's stage and fills what Sales answered
  // in the form (CST-05), and the form opens over this sheet: read it again when
  // the costing asked for changes, so the sheet never keeps the values from before.
  const askNow = `${requestId || ""}:${ask ? `${ask.costing_request_id}:${ask.status}` : ""}`;
  const askSeen = React.useRef(askNow);
  React.useEffect(() => {
    if (askSeen.current === askNow) return;
    const sameRequest = askSeen.current.split(":")[0] === (requestId || "");
    askSeen.current = askNow;
    if (requestId && sameRequest) res.reload();
    // `res` is a new object on every render; the ask is what decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askNow, requestId]);
  const costingId = ask?.costing_id || mine.find((q) => q.costing_id)?.costing_id || null;
  const step = r && !settled ? requestStep(r.quote_request_id, { quotations, asks, can: { edit: can("edit"), quote: canQuote("create") } }) : null;
  const fromCosting = step?.key === "create_quotation" && !!onCreateQuotation;
  const toCost = step?.key === "request_costing" && !!onRequestCosting;

  const changed = () => {
    res.reload();
    onChanged();
  };

  async function move(to: string) {
    if (!r) return;
    setBusy(true);
    setError(null);
    try {
      await moveStage(r.quote_request_id, { stage: to });
      changed();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function won() {
    if (!r) return;
    const ok = await confirm({
      title: tv("Mark {{request}} Won?", { request: ref }),
      body: [
        tv("Opens an operations file for {{company}}.", { company: company?.company_name || ref }),
        clientId || !company?.company_name ? "" : tv("Makes {{company}} a client.", { company: company.company_name }),
      ]
        .filter(Boolean)
        .join(" "),
      confirmLabel: tr("Mark Won"),
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const out = await markWon(r.quote_request_id, {});
      toast.success(out?.dossier_ref ? tv("Marked won. Operations file {{ref}} is open.", { ref: out.dossier_ref }) : tr("Marked Won"));
      // Won all the same, and said plainly: the sheet then offers Open File.
      if (out?.file_pending) setError(out.file_pending.message);
      else if (out?.client_pending) setError(out.client_pending.message);
      changed();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(asked: CostingRequest) {
    const ok = await confirm({
      title: tr("Withdraw the costing request?"),
      body: tr("Operations are told to stop pricing it. What they already priced is kept, and you can ask again."),
      confirmLabel: tr("Withdraw Request"),
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await withdrawCostingRequest(asked.costing_request_id);
      toast.success(tr("Costing request withdrawn"));
      changed();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function openFile(entityId?: string) {
    if (!r) return;
    setBusy(true);
    setError(null);
    try {
      const out = await openRequestFile(r.quote_request_id, entityId ? { entity_id: entityId } : {});
      setAskEntity(false);
      toast.success(out?.dossier_ref ? tv("Operations file {{ref}} is open.", { ref: out.dossier_ref }) : tr("The operations file is open."));
      changed();
    } catch (e) {
      if (!entityId && e instanceof ApiError && e.code === "ENTITY_REQUIRED") setAskEntity(true);
      else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  // Which of our companies answers it is worth saying when there are several, or when the client was asked.
  const office = officeText(r?.office_choice);
  const service = r ? serviceNameOf({ name_en: r.service_name_en as string, name_fr: r.service_name_fr as string }) || cell(r.service_category) : "";
  const value = r?.estimated_value != null && r.estimated_value !== "" ? money(r.estimated_value, r.currency || "XAF") : "";
  const route = r ? [r.origin_location, r.destination_location].filter(Boolean).join(" → ") : "";
  // 15610 (E2E-18): the containers the request asks for, by the company's own type names.
  const boxes = containersOf(r?.containers);
  const boxTypes = useResource(
    () => (boxes.length ? listDictRefs("CONTAINER_TYPE") : Promise.resolve([] as DictRef[])),
    [boxes.length],
  );
  const boxText = containersText(boxes, (id) => {
    const t = (boxTypes.data || []).find((x) => x.ref_id === id);
    return t ? typeLabel(t) : null;
  });

  return (
    <Dialog
      open={!!requestId}
      onClose={onClose}
      placement="right"
      size="xl"
      title={ref}
      wrapTitle
      headerRight={
        r?.intake_channel && ARRIVED_BY[String(r.intake_channel)] ? <Pill tone="blue">{tr(ARRIVED_BY[String(r.intake_channel)])}</Pill> : undefined
      }
    >
      {res.error ? (
        <ErrorState message={res.error} />
      ) : !r ? (
        <LoadingRow label={tr("Loading…")} />
      ) : (
        <div className="space-y-5">
          <StageBar stage={stage} onMove={(s) => void move(s)} onLost={() => setLostOpen(true)} disabled={busy || !can("edit")} canLose={can("approve")} />
          {stage === "LOST" && r.lost_reason_code ? (
            <p className="text-sm text-muted-foreground">
              {lostReasonLabel(String(r.lost_reason_code))}
              {r.lost_reason ? `: ${String(r.lost_reason)}` : ""}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {canQuote("create") && fromCosting && step?.costingId ? (
              <Button size="sm" onClick={() => onCreateQuotation(step.costingId!)}>
                {tr("Create Quotation")}
              </Button>
            ) : null}
            {toCost ? (
              <Button size="sm" onClick={() => onRequestCosting(r.quote_request_id)}>
                {tr("Request Costing")}
              </Button>
            ) : null}
            {/* A blank one, prefilled from this request, for a client or a prospect (PR 6). */}
            {!settled && canQuote("create") && !fromCosting ? (
              <Button
                size="sm"
                variant={toCost || step === null ? "outline" : undefined}
                loading={quote.busy}
                onClick={() => void quote.start({ leadId: companyId, clientId, requestId: r.quote_request_id })}
              >
                {tr("New Quotation")}
              </Button>
            ) : null}
            {!settled && can("approve") ? (
              <Button variant="outline" size="sm" onClick={() => void won()} loading={busy}>
                {tr("Mark Won")}
              </Button>
            ) : null}
            {costingId ? (
              <AccessLink to={`/costing/costing/${costingId}`} className="btn-surface inline-flex h-9 items-center rounded-lg px-3 text-[13px] no-underline">
                {tr("Open Costing")}
              </AccessLink>
            ) : null}
            {ask && isLive(ask) && can("edit") ? (
              <Button variant="outline" size="sm" onClick={() => void withdraw(ask)} disabled={busy}>
                {tr("Withdraw Costing Request")}
              </Button>
            ) : null}
            {r.dossier_id ? (
              <AccessLink to={`/operations/files/${String(r.dossier_id)}`} className="btn-surface inline-flex h-9 items-center rounded-lg px-3 text-[13px] no-underline">
                {tr("Open File")}
              </AccessLink>
            ) : stage === "WON" && can("edit") ? (
              <Button size="sm" onClick={() => void openFile()} loading={busy}>
                {tr("Open File")}
              </Button>
            ) : null}
            {!settled && can("edit") ? (
              <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                {tr("Edit")}
              </Button>
            ) : null}
          </div>

          {stage === "WON" && !r.dossier_id ? (
            <Callout tone="warn">{tr("This request is won, and its operations file is not open yet.")}</Callout>
          ) : null}
          {ask && isSentBack(ask) ? (
            <SentBackCallout ask={ask} tone="info">
              {tr("Operations are correcting it. The price comes to you once it is approved.")}
            </SentBackCallout>
          ) : null}
          {error ? <ErrorState message={error} /> : null}
          <PortsToConfirm request={r} canEdit={can("edit")} onChanged={changed} />

          <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <Fact label={tr("Company")}>{company?.company_name}</Fact>
            <Contact request={r} />
            <Fact label={tr("Office Asked For")}>{office}</Fact>
            <Fact label={tr("Corporate Entity")}>{office || r.several_companies ? r.entity_name : ""}</Fact>
            {r.title ? <Fact label={tr("Title")}>{cell(r.title)}</Fact> : null}
            <Fact label={tr("Service")}>{service}</Fact>
            <Fact label={tr("Incoterm")}>{incotermText(r.incoterm ? String(r.incoterm) : null)}</Fact>
            <Fact label={tr("Route")}>{route}</Fact>
            <Fact label={tr("Cargo")}>{r.cargo_description ? String(r.cargo_description) : ""}</Fact>
            <Fact label={tr("Weight")}>{withUnit(r.estimated_weight, "kg")}</Fact>
            <Fact label={tr("Packages")}>{packagesText(r.package_count, r.package_sizes)}</Fact>
            <Fact label={tr("Volume")}>{withUnit(r.volume_cbm, "m³")}</Fact>
            <Fact label={tr("Containers")}>{boxText}</Fact>
            <Fact label={tr("Place of Collection")}>{r.collection_location ? String(r.collection_location) : ""}</Fact>
            <Fact label={tr("Place of Delivery")}>{r.delivery_location ? String(r.delivery_location) : ""}</Fact>
            <Fact label={tr("Estimated Value")}>{value}</Fact>
            <Fact label={tr("Channel")}>{channelLabel(String(r.intake_channel || ""))}</Fact>
            <Fact label={tr("Reference")}>{cell(r.public_ref)}</Fact>
            <Fact label={tr("Received")}>{dateFmt(r.created_at)}</Fact>
            {ask ? (
              <Fact label={trc("Costing", "sheet")}>
                <span className="flex flex-wrap items-center gap-2">
                  <Pill tone={askTone(ask)}>{askLabel(ask)}</Pill>
                  {isLive(ask) ? <DueDate at={ask.due_at} className="text-xs" /> : null}
                </span>
              </Fact>
            ) : null}
            {mine.length ? (
              <Fact label={tr("Quotations")}>
                <span className="flex flex-wrap gap-x-4 gap-y-1">
                  {mine.map((q) => (
                    <AccessLink key={q.quotation_id} to={quotationHref(q.quotation_id)} whenDenied="text" className="text-primary-ink hover:underline">
                      {`${q.doc_number || tr("Draft")}${q.doc_number ? ` (${quotationStatusLabel(q.status)})` : ""}`}
                    </AccessLink>
                  ))}
                </span>
              </Fact>
            ) : null}
            <Fact label={tr("Notes")} wide>
              {r.additional_notes ? String(r.additional_notes).trim() : ""}
            </Fact>
          </dl>

          <QuoteRoutingFacts request={r as Record<string, unknown>} />

          <AttachmentsPanel requestId={r.quote_request_id} />

          <RecordDetails kind="quote_request" id={r.quote_request_id} readWith={r} />
        </div>
      )}

      <LostDialog
        open={lostOpen}
        label={ref}
        onClose={() => setLostOpen(false)}
        onLost={async (code, reason) => {
          if (!r) return;
          await moveStage(r.quote_request_id, { stage: "LOST", lost_reason_code: code, ...(reason ? { lost_reason: reason } : {}) });
          changed();
        }}
      />
      <FileEntityDialog open={askEntity} busy={busy} error={error} onClose={() => setAskEntity(false)} onPick={(id) => void openFile(id)} />
      <QuoteRequestForm
        open={editing}
        editing={r}
        onClose={() => setEditing(false)}
        onSaved={() => changed()}
      />
      {confirmDialog}
    </Dialog>
  );
}
