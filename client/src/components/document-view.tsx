/**
 * DocumentPage: a record's document as its own page (`/documents/:docType/:id`),
 * opened by the View button on every finance, procurement, HR, costing,
 * operations, fleet and warehouse record (`DocButton`).
 *
 * ── It shows the real document ──────────────────────────────────────────────
 * The page used to redraw each document as cards from the preview's data,
 * guessing field names per type, with bespoke bodies for the delivery note and
 * the transit order. The guesses drifted from the templates: on 16/12/2026 a
 * 25-clause employment contract showed 25 empty headings and "Employee —"
 * while its PDF was complete (the clauses arrive as `articles[].html`, the page
 * read `.body`; the person is `parties.employee_name`, the page read
 * `party.name`). The owner's decision the same day: show the document exactly
 * as it prints, wide like a PDF reader, with a slim panel beside it.
 *
 * So the page shows the PDF (`GET /:docType/:id/pdf`, the same render as
 * Download) page by page in `PdfPages`, and nothing here knows a document's
 * fields. The panel's status, facts, file name, signatures and history come
 * from `GET /:docType/:id/view`, which reads them beside the templates
 * (`src/services/documents/templates/document-facts.js`).
 *
 * ── Send ───────────────────────────────────────────────────────────────────
 * An employment contract is not emailed as an attachment: Send for Signature
 * (EMP-04) mails the person a link to sign, once it is issued and the company
 * has signed. Every other sendable type opens the composer on a vaulted PDF
 * with a human file name, its real size, and a subject and message written for
 * that type in the document's language.
 *
 * ── Its buttons ────────────────────────────────────────────────────────────
 * They stand at the top, as on every worksheet (APP-50): one main button, the next
 * step for this reader, and the rest behind the dots (`paper-actions.tsx`). A deposit
 * and a pro forma add their own (`OWN_STEPS`). A paper with a send of its own (a
 * transit order, a delivery note) brings its own buttons and its two signatures
 * beside the document instead (`OWN_ACTIONS`): one send, wherever it is pressed.
 */
import * as React from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useLeavePage } from "@/app/layout/nav-trail-context";
import { withChunkReload } from "@/lib/chunk-reload";
import { tr, tv, currentLocale, localName } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useCan } from "@/lib/route-access";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { errMsg } from "@/lib/use-resource";
import { dateFmt, enumLabel, money, num, percentFmt, labelOf } from "@/lib/format";
import { statusWords } from "@/lib/status-words";
import { tenant } from "@/lib/api-client";
import { downloadVaultDoc } from "@/lib/vault-file";
import * as api from "@/lib/document-api";
import { PaperActions } from "@/components/paper-actions";
import { PaperApproval } from "@/components/paper-approval";
import type { PaperSteps, PaperStepsOf } from "@/components/paper-steps";
import { RecordDetails } from "@/components/record-details";
import { SendContractDialog } from "@/components/send-contract-dialog";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { AccessLink } from "@/components/ui/access-link";
import { ArrowLeftIcon, DownloadIcon, PencilIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { PdfPages, type PdfPagesHandle } from "@/components/pdf-pages";
import { WorksheetHeader } from "@/components/worksheet";
import { NewMessageDialog } from "@/features/comms/inbox/composer/new-message";
import { approvalLabel, approvalTone, type ApprovalState } from "@/lib/approval-state";

/** Types the composer can send. A contract is not one: it goes for signature. */
const SENDABLE = new Set([
  "FINAL_INVOICE",
  "PROFORMA_ADVANCE",
  "DEPOSIT_INVOICE",
  "QUOTATION",
  "PRO_FORMA",
  "CREDIT_NOTE",
  "PAYMENT_RECEIPT",
  "PURCHASE_ORDER",
  "PAYSLIP",
  "DELIVERY_SUMMARY",
  "DUNNING_LETTER",
  "EXTRA_CHARGES",
  "EXTRA_CHARGE_SIMULATION",
]);

/** The papers whose own buttons stand here, as on their page. */
const OWN_ACTIONS: Partial<Record<string, React.LazyExoticComponent<React.ComponentType<{ id: string; onChanged: () => void }>>>> = {
  TRANSIT_ORDER: React.lazy(withChunkReload(() => import("@/features/operations/transit-order-on-document"))),
  DELIVERY_NOTE: React.lazy(withChunkReload(() => import("@/features/operations/delivery-note-on-document"))),
};

const DepositSteps = React.lazy(withChunkReload(() => import("@/features/finance/deposit-steps")));
/** What a kind of paper adds to the buttons every paper has. */
const OWN_STEPS: Partial<Record<string, React.LazyExoticComponent<PaperStepsOf>>> = {
  PRO_FORMA: React.lazy(withChunkReload(() => import("@/features/commercial/pro-forma-steps"))),
  DEPOSIT_INVOICE: DepositSteps,
  PROFORMA_ADVANCE: DepositSteps,
};

const DepositStanding = React.lazy(withChunkReload(() => import("@/features/finance/deposit-standing")));
/** What stands beside the papers that are their record's only page. */
const OWN_STANDING: Partial<Record<string, React.LazyExoticComponent<React.ComponentType<{ id: string; version: number }>>>> = {
  DEPOSIT_INVOICE: DepositStanding,
  PROFORMA_ADVANCE: DepositStanding,
};

/** Where the approval of a paper stands, in the words the lists use. */
const APPROVAL_PILL: Partial<Record<NonNullable<api.DocView["approval"]>["state"], ApprovalState>> = { WAITING: "PENDING", REFUSED: "REJECTED" };

/** What a draft of each kind still waits for. One with no entry says the server's reason, if it gave one. */
const DRAFT_WAITS: Record<string, string> = {
  PAYSLIP: "It can be sent once its payroll is validated.",
  FINAL_INVOICE: "It gets its number, and can be sent, once it is approved and posted.",
  CREDIT_NOTE: "It gets its number, and can be sent, as soon as it is approved.",
  DUNNING_LETTER: "The letter gets its number, and can be sent, as soon as it is approved.",
  BANK_AUTHORISATION: "It gets its number, and is filed with the account's documents, as soon as it is approved.",
  SUPPLIER_INVOICE: "It gets its number once it is posted.",
  COSTING: "It gets its number once it is approved.",
  PURCHASE_REQUEST: "It gets its number once it is submitted for approval.",
  PURCHASE_ORDER: "It gets its number, and can be sent, as soon as it is approved.",
};

/** Where a record is edited, for the types that have a page of their own. */
const RECORD_ROUTE: Record<string, (id: string) => string> = {
  EMPLOYMENT_CONTRACT: (id) => `/hr/contracts/${id}`,
  TRANSIT_ORDER: (id) => `/operations/transit-orders/${id}`,
  DELIVERY_NOTE: (id) => `/operations/delivery-notes/${id}`,
  DELIVERY_SUMMARY: (id) => `/operations/files/${id}`,
  COSTING: (id) => `/costing/costing/${id}`,
  CASH_REQUEST: (id) => `/payments/requests/${id}`,
  QUOTATION: (id) => `/sales/quotations/${id}`,
  PRO_FORMA: (id) => `/sales/quotations/${id}`,
  EXTRA_CHARGES: (id) => `/operations/files/${id}?tab=extra-charges`,
  PURCHASE_ORDER: (id) => `/procurement/purchase-orders/${id}`,
  PURCHASE_REQUEST: (id) => `/procurement/purchase-requests/${id}`,
  GOODS_RECEIVED: (id) => `/procurement/goods-received/${id}`,
  SUPPLIER_INVOICE: (id) => `/payments/payables/${id}`,
  FINAL_INVOICE: (id) => `/billing/invoices/${id}`,
  CREDIT_NOTE: (id) => `/billing/credit-notes/${id}`,
  PAYMENT_RECEIPT: (id) => `/billing/receipts/${id}`,
};

/** The side panel's label for each fact key the server sends. */
const FACT_LABEL: Record<string, string> = {
  client: "Client",
  file: "File",
  issued: "Date",
  due: "Due",
  total: "Total",
  owed: "Still Owed",
  valid_until: "Valid Until",
  deposit: "To Pay Now",
  advance: "Advance",
  original: "Original Invoice",
  off_quotation: "Difference from the Quotation",
  reason: "Reason",
  received: "Received",
  amount: "Amount",
  method: "Method",
  invoice: "Invoice",
  supplier: "Supplier",
  delivery: "Delivery",
  net_payable: "Net Payable",
  order: "Order",
  requested_by: "Requested By",
  department: "Department",
  delivered: "Containers Delivered",
  last_delivery: "Last Delivery",
  consignee: "Consignee",
  received_by: "Received By",
  direction: "Direction",
  conveyance: "Conveyance",
  transport_ref: "Transport Document",
  arrival: "Arrival",
  leaves_port: "Leaves the Port",
  bank: "Bank",
  account: "Account",
  signatories: "Signatories",
  paid: "Paid",
  balance: "Balance",
  beneficiary: "Beneficiary",
  paid_to: "Paid To",
  request: "Request",
  paid_on: "Paid On",
  carrier: "Carrier",
  holder: "Holder",
  purpose: "Purpose",
  scope: "Scope",
  version: "Version",
  effective: "Effective",
  review: "Review",
  quality: "Quality",
  vehicle: "Vehicle",
  driver: "Driver",
  distance: "Distance",
  cost: "Cost",
  location: "Location",
  employee: "Employee",
  staff_no: "Staff No.",
  period: "Period",
  gross: "Gross",
  net_pay: "Net Pay",
  role: "Role",
  starts: "Starts",
  ends: "Ends",
  salary: "Salary",
  party: "Party",
};

const STATUS_TONE = (s?: string | null): Tone => {
  const u = String(s || "").toUpperCase();
  // Before "paid", which both of them contain.
  if (/^(UNPAID|PART)|NOT_SIGNED$/.test(u)) return "warn";
  if (/PAID|APPLIED|VALIDATED|SIGNED|DONE|DELIVERED|ACCEPTED|LOCKED|APPROVED/.test(u)) return "ok";
  if (/SENT|ISSUED|OUT|OPEN|IN_PROGRESS|SUBMITTED/.test(u)) return "blue";
  if (/REJECT|CANCEL|REVERSED|OVERDUE|FAIL|VOID/.test(u)) return "bad";
  return "mute";
};

/** One fact's value, in the reader's formats: day-first dates, the record's currency. */
function factValue(f: api.DocFact): string {
  const v = f.value;
  switch (f.kind) {
    case "date":
      return dateFmt(v);
    case "money":
      return money(v, f.currency || "XAF");
    case "percent":
      return percentFmt(v as number);
    case "enum":
      return enumLabel(String(v));
    case "km":
      return `${num(v as number)} km`;
    case "range": {
      const r = (v || {}) as { from?: string; to?: string };
      return tr("{from} to {to}").replace("{from}", dateFmt(r.from)).replace("{to}", dateFmt(r.to));
    }
    default:
      return String(v ?? "");
  }
}

/**
 * The page heading is chrome, so English is Title Case ("Transit Order"); the
 * template titles are sentence case because they also head the printed page.
 * French is never retitled.
 */
const SMALL_WORDS = new Set(["a", "an", "and", "by", "for", "in", "of", "on", "or", "the", "to"]);
function titleCaseEn(s: string): string {
  return s
    .split(" ")
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** One line of history, as a sentence. */
function historyText(h: api.DocHistoryItem): string {
  const who = h.who || tr("someone");
  if (h.kind === "signed" && h.paper) {
    return (h.side === "company" ? tr("Signed on paper for the company by {name}") : tr("Signed on paper by {name}")).replace("{name}", who);
  }
  if (h.kind === "signed") {
    return (h.side === "company" ? tr("Signed for the company by {name}") : tr("Signed by {name}")).replace("{name}", who);
  }
  if (h.kind === "sign_link") {
    if (h.email_status === "SUPPRESSED") return tv("Signing link made for {{name}}, not sent: TEST does not send emails", { name: who });
    if (h.email_status === "FAILED") return tv("The signing link for {{name}} could not be sent", { name: who });
    return tr("Signing link sent to {name}").replace("{name}", who);
  }
  if (h.kind === "returned") return tv("The email to {{name}} came back, not delivered", { name: who });
  if (h.status === "SUPPRESSED") return tv("Not sent to {{name}}: TEST does not send emails", { name: who });
  if (h.status === "FAILED") return tv("The email to {{name}} could not be sent", { name: who });
  return tr("Emailed to {name}").replace("{name}", who);
}

/** An email that never arrived stands out among the ones that did. */
const wentWrong = (h: api.DocHistoryItem) => h.kind === "returned" || (h.email_status ?? h.status) === "FAILED";

/** One side of the Signatures box: who and when, and "On paper" when HR recorded it by hand. */
function SideValue({ side }: { side: api.DocSide | null }) {
  if (!side) return <>{tr("Not yet")}</>;
  const main = [side.name || tr("Signed"), side.at ? dateFmt(side.at) : null].filter(Boolean).join(", ");
  return (
    <>
      {main}
      {side.paper && <span className="block text-xs text-muted-foreground">{tr("On paper")}</span>}
    </>
  );
}

/** Why Send for Signature cannot go yet, in a sentence that names the way forward. */
function blockedText(b: api.DocSigning["blocked"]): string | null {
  if (b === "NOT_ISSUED") return tr("Issue the contract on its page first. It can be sent for signature once it is issued and the company has signed.");
  if (b === "COMPANY_FIRST") return tr("Sign for the company first, then send it to the person.");
  if (b === "NO_EMAIL") return tr("Add an email address on the employee's file, then send it.");
  return null;
}

/** FR / EN for this one render. Hidden for a paper with a language of its own, such as a contract or a quotation: it prints in that one. */
function LangPick({ value, onChange }: { value?: string; onChange: (l: api.DocLang) => void }) {
  return (
    <div className="flex overflow-hidden rounded-md border border-line" role="group" aria-label={tr("Document Language")}>
      {(["fr", "en"] as api.DocLang[]).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => onChange(l)}
          aria-pressed={value === l}
          title={l === "fr" ? tr("Show this document in French") : tr("Show this document in English")}
          className={cn(
            "px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition-colors",
            value === l ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-[rgb(var(--ink)/0.06)]",
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/** The composer's prefill, as `POST /:docType/:id/compose` returns it. */
type ComposePrefill = {
  doc_type: string;
  record_id: string;
  language: string;
  vault_id: string;
  filename: string;
  size: number | null;
  to: string | null;
  subject: string;
  body: string;
  counterparty: {
    party_id: string;
    party_name: string;
    contacts: { name: string | null; email: string; role: string | null; source_ref: string }[];
  } | null;
};

export function DocumentPage() {
  const { docType = "", id = "" } = useParams();
  const leavePage = useLeavePage("/");
  const [sp] = useSearchParams();
  const [sending, setSending] = React.useState(false);
  const toast = useToast();
  const viewer = React.useRef<PdfPagesHandle>(null);

  const [lang, setLang] = React.useState<api.DocLang | null>(null);
  const [info, setInfo] = React.useState<api.DocView | null>(null);
  const [infoError, setInfoError] = React.useState<string | null>(null);
  // The record is gone, or the link is wrong: one plain message, not two boxes.
  const [missing, setMissing] = React.useState(false);
  const [pdf, setPdf] = React.useState<Blob | null>(null);
  const [pdfError, setPdfError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [reload, setReload] = React.useState(0);
  const [pdfReload, setPdfReload] = React.useState(0);
  const [compose, setCompose] = React.useState<ComposePrefill | null>(null);

  React.useEffect(() => {
    let live = true;
    setInfoError(null);
    setMissing(false);
    api
      .getDocumentView(docType, id, lang)
      .then((r) => live && setInfo(r))
      .catch((e: unknown) => {
        if (!live) return;
        if ((e as { status?: number } | null)?.status === 404) setMissing(true);
        else setInfoError(errMsg(e));
      });
    return () => {
      live = false;
    };
  }, [docType, id, lang, reload]);

  React.useEffect(() => {
    const ctl = new AbortController();
    setPdf(null);
    setPdfError(null);
    api
      .fetchDocumentPdf(docType, id, lang, ctl.signal)
      .then((b) => setPdf(b))
      .catch((e) => {
        if (!ctl.signal.aborted) setPdfError(errMsg(e));
      });
    return () => ctl.abort();
  }, [docType, id, lang, pdfReload]);

  const owning = useCan(info?.module_key || "");
  /** A deposit invoice is Finance's and Sales' alike: either one's right to change it is enough. */
  const mayChange = owning("edit") || (info?.also_module_keys || []).some((m) => owning("edit", m));
  const mail = useCan("MOD-72");
  const contracts = useCan("MOD-12");
  const isContract = docType === "EMPLOYMENT_CONTRACT";
  const canSend = !isContract && !!info && !info.draft && !info.unsendable && SENDABLE.has(docType) && mail("create") && mayChange;
  const canSign = isContract && contracts("edit") && !!info?.signing && info.signing.blocked !== "SIGNED";

  const fr = currentLocale().startsWith("fr");
  const typeName = info ? (fr ? info.title.fr || info.title.en : titleCaseEn(info.title.en || "")) || "" : sp.get("title") || "";
  const unnumbered = !!info?.draft && !info.number;
  const heading = !info
    ? sp.get("title") || tr("Document")
    : unnumbered
      ? tv("Draft {{paper}}", { paper: typeName })
      : [typeName, info.number].filter(Boolean).join(" ");
  /** Its approval says why it cannot be sent, and what to do about it. */
  const waits = !!info?.approval && ["OPEN", "WAITING", "REFUSED"].includes(info.approval.state);
  const recordRoute = RECORD_ROUTE[docType]?.(id);
  const OwnActions = OWN_ACTIONS[docType];
  const OwnSteps = OWN_STEPS[docType];
  const OwnStanding = OWN_STANDING[docType];
  const approvalPill = info?.approval ? APPROVAL_PILL[info.approval.state] : undefined;
  const readFacts = () => setReload((n) => n + 1);
  const readPdf = () => setPdfReload((n) => n + 1);
  /** The record changed from here: its facts, its history and its page are read again, and its list once somebody goes back to it. */
  const reread = useRecordRefresh([readFacts, readPdf]);
  /** It was sent: the paper itself is the same. */
  const rereadFacts = useRecordRefresh([readFacts]);

  function download() {
    if (!pdf || !info) return;
    // The bytes on screen ARE the document as it prints: saving them is the
    // same file a second render would make, without making the reader wait.
    const url = URL.createObjectURL(pdf);
    const a = document.createElement("a");
    a.href = url;
    a.download = info.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async function downloadSigned() {
    if (!info?.signed_copy_id) return;
    setBusy("signed");
    try {
      await downloadVaultDoc(info.signed_copy_id, info.filename);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  async function print() {
    setBusy("print");
    try {
      await viewer.current?.print();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  /** Opens the composer on this document, vaulted, with its wording (see the header). */
  async function send() {
    setBusy("send");
    try {
      const p = await tenant<ComposePrefill>(`/document-templates/${docType}/${id}/compose`, {
        method: "POST",
        body: { ...(lang ? { language: lang } : {}) },
      });
      setCompose(p);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const blocked = canSign && info?.signing ? blockedText(info.signing.blocked) : null;
  const buttons = (own: PaperSteps) =>
    info ? (
      <PaperActions
        info={info}
        own={own}
        send={canSend ? { onSelect: () => void send(), loading: busy === "send" } : null}
        sendForSignature={canSign && !blocked ? () => setSending(true) : null}
        signedCopy={info.signed_copy_id ? { label: tr("Download Signed Copy"), onSelect: () => void downloadSigned(), disabled: busy === "signed" } : null}
        onChanged={reread}
      />
    ) : (
      <></>
    );
  const languageNote = (l: string) =>
    l === "fr"
      ? tr("The attached document and this note are in French.")
      : l === "en"
        ? tr("The attached document and this note are in English.")
        : tr("The attached document and this note are in both languages.");

  if (missing) {
    return (
      <section className="w-full animate-fade-in">
        <ErrorState
          message={tr("This document no longer exists, or the link to it is wrong.")}
          action={
            <Button variant="outline" size="sm" icon={<ArrowLeftIcon width={16} height={16} />} onClick={leavePage}>
              {tr("Back")}
            </Button>
          }
        />
      </section>
    );
  }

  return (
    <section className="w-full animate-fade-in">
      <div className="mb-3 flex items-center justify-between gap-4">
        <Button variant="ghost" size="sm" icon={<ArrowLeftIcon width={16} height={16} />} onClick={leavePage}>
          {tr("Back")}
        </Button>
        {info && !info.language_fixed && (
          <LangPick value={lang ?? info.language} onChange={setLang} />
        )}
      </div>
      <div className="mb-4">
        <WorksheetHeader
          title={heading}
          pills={
            <>
              {/* The title of an unnumbered draft says it is one already. */}
              {info?.status && !(unnumbered && info.status === "DRAFT") && (
                <Pill tone={STATUS_TONE(info.status)}>{statusWords(info.status, docType)}</Pill>
              )}
              {approvalPill && <Pill tone={approvalTone(approvalPill)}>{approvalLabel(approvalPill)}</Pill>}
            </>
          }
          meta={[info?.party]}
          actions={
            !info || OwnActions ? null : OwnSteps ? (
              <React.Suspense fallback={null}>
                <OwnSteps id={id} version={reload} onChanged={reread}>
                  {(own) => (own ? buttons(own) : <></>)}
                </OwnSteps>
              </React.Suspense>
            ) : (
              buttons({})
            )
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {pdfError ? (
            <ErrorState
              message={pdfError}
              action={
                <Button variant="outline" size="sm" onClick={readPdf}>
                  {tr("Try Again")}
                </Button>
              }
            />
          ) : (
            <PdfPages ref={viewer} blob={pdf} title={heading} className="h-[78dvh] lg:h-[calc(100dvh-9rem)]" />
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-4 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto" aria-label={tr("Document Details")}>
          {infoError && (
            <ErrorState
              message={infoError}
              action={
                <Button variant="outline" size="sm" onClick={readFacts}>
                  {tr("Try Again")}
                </Button>
              }
            />
          )}

          {OwnActions && (
            <React.Suspense fallback={null}>
              <OwnActions id={id} onChanged={reread} />
            </React.Suspense>
          )}
          <div className="flex flex-col gap-2">
            {blocked && (
              <Callout tone="info" title={tr("Not Ready to Be Signed")}>
                {blocked}
              </Callout>
            )}
            {info?.to_sign && (
              <Callout tone="info" title={tr("Not Signed Yet")}>
                {tr("Nobody has signed it for the company yet. Once signed, it prints a code anyone can check.")}
              </Callout>
            )}
            {info?.approval && <PaperApproval approval={info.approval} />}
            {(info?.draft || (info?.unsendable && !waits)) && !OwnActions && (
              <Callout tone="info" title={info.draft ? tr("Draft") : tr("Cannot Be Sent")}>
                {info.draft && docType in DRAFT_WAITS ? tr(DRAFT_WAITS[docType]) : info.unsendable && tr(info.unsendable)}
              </Callout>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" icon={<DownloadIcon width={16} height={16} />} disabled={!pdf || !info} onClick={download}>
                {tr("Download")}
              </Button>
              <Button variant="outline" icon={null} loading={busy === "print"} disabled={!pdf || !!busy} onClick={() => void print()}>
                {tr("Print")}
              </Button>
            </div>
            {recordRoute && (
              <AccessLink
                to={recordRoute}
                className="inline-flex h-9 items-center justify-center gap-2 rounded-[11px] border border-line text-[13px] font-semibold text-foreground transition-colors hover:bg-[rgb(var(--ink)/0.05)]"
              >
                <PencilIcon width={15} height={15} />
                {info?.status === "DRAFT" && !OwnActions ? tr("Edit") : tr("Open Record")}
              </AccessLink>
            )}
          </div>

          {OwnStanding && (
            <React.Suspense fallback={null}>
              <OwnStanding id={id} version={reload} />
            </React.Suspense>
          )}

          {info && info.facts.length > 0 && (
            <section className="rounded-xl border border-line p-4">
              <h2 className="micro mb-3">{tr("Details")}</h2>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                {info.facts.map((f) => (
                  <React.Fragment key={f.key}>
                    <dt className="text-muted-foreground">{localName(f.label?.en, f.label?.fr) || labelOf(FACT_LABEL, f.key)}</dt>
                    <dd className={cn("min-w-0 break-words text-right text-foreground", (f.kind === "money" || f.kind === "date") && "num")}>
                      {factValue(f)}
                    </dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
          )}

          {info?.signing && (
            <section className="rounded-xl border border-line p-4">
              <h2 className="micro mb-3">{tr("Signatures")}</h2>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">{tr("Company")}</dt>
                <dd className="text-right">
                  <SideValue side={info.signing.company} />
                </dd>
                <dt className="text-muted-foreground">{tr("Employee")}</dt>
                <dd className="text-right">
                  <SideValue side={info.signing.person} />
                </dd>
                {info.signing.email && !info.signing.person && (
                  <>
                    <dt className="text-muted-foreground">{tr("Link Goes To")}</dt>
                    <dd className="min-w-0 break-words text-right">{info.signing.email}</dd>
                  </>
                )}
              </dl>
            </section>
          )}

          <RecordDetails kind={info?.record?.kind} id={info?.record?.id} readWith={info} look="aside" titleAs="h2" />

          {info && (
            <section className="rounded-xl border border-line p-4">
              <h2 className="micro mb-3">{tr("History")}</h2>
              {info.history.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Not sent or signed yet.")}</p>
              ) : (
                <ol className="space-y-2.5">
                  {info.history.map((h, i) => (
                    <li key={i} className="text-sm">
                      <div className={wentWrong(h) ? "text-warn" : "text-foreground"}>{historyText(h)}</div>
                      {h.at && <div className="num text-xs text-muted-foreground">{dateFmt(h.at)}</div>}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </aside>
      </div>

      {/*
        * The composer, opened on this document. `recipientExtras` carries the
        * party THIS document is addressed to, resolved from the record rather
        * than the address book, which is gated on the party registers: a clerk
        * who may raise a transit order may email it to the client it names.
        */}
      {compose && (
        <NewMessageDialog
          open
          title={`${tr("Send")} ${heading}`}
          onClose={() => setCompose(null)}
          onSent={() => {
            toast.success(tr("Sent. It is in your Sent folder and on the record."));
            rereadFacts();
          }}
          to={compose.to ? [compose.to] : []}
          subject={compose.subject}
          bodyText={compose.body}
          vaultAttachments={[{ vault_id: compose.vault_id, filename: compose.filename }]}
          recipientExtras={(compose.counterparty?.contacts || []).map((c) => ({
            name: c.name || compose.counterparty?.party_name || c.email,
            email: c.email,
            note: c.role || compose.counterparty?.party_name || null,
          }))}
          entityRef={`${compose.doc_type.toLowerCase()}:${compose.record_id}`}
          // Its conversations are filed under the party, a client or a supplier: the id says which.
          conversationRefs={compose.counterparty ? [`client:${compose.counterparty.party_id}`, `supplier:${compose.counterparty.party_id}`] : []}
          languageNote={languageNote(compose.language)}
        />
      )}
      {sending && (
        <SendContractDialog
          contractId={id}
          onClose={() => setSending(false)}
          onSent={() => {
            setSending(false);
            rereadFacts();
          }}
        />
      )}
    </section>
  );
}

export default DocumentPage;
