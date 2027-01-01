/**
 * An ERP record inside a bubble.
 *
 * The card is resolved LIVE on every thread read, against the reader's own
 * permissions — not the sender's, and never from a cached copy of the figures.
 * That is what makes "send me that invoice" age correctly: a bubble from three
 * weeks ago shows what the invoice says today, including that it has since been
 * paid. See src/modules/smartcomm/smartcomm.erp.service.js.
 *
 * ── THE RESTRICTED STATE IS A FIRST-CLASS RENDER, NOT AN ERROR ────────────
 *
 * A channel has members with different jobs. An ops coordinator and a finance
 * controller are both in the dossier channel and only one is supposed to see
 * what the client is being charged, so a reader without rights gets the
 * REFERENCE the sender saw and nothing with a number in it.
 *
 * It says so plainly rather than hiding the attachment. A conversation reading
 * "as discussed, attached" with nothing attached is unreadable, and the reader
 * would reasonably conclude the product had lost something. "INV-2026-0041 —
 * you don't have access to this record" is the true statement, and it is the
 * same thing the product tells them everywhere else.
 */
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { tr, trc } from "@/lib/i18n";
import { cardTitle } from "./card-title";
import { LockIcon } from "@/components/ui/icons";
import { money, dateDmy } from "@/lib/format";
import { statusWords } from "@/lib/status-words";
import type { ErpCard, ErpKind } from "@/lib/smartcomm-api";

/** One of each kind the server offers. A kind without a name here fails smartcomm-rich-messages.test.js. */
const KIND_LABEL: Record<ErpKind, string> = {
  APPLICANT: "Candidate",
  ASSET: "Asset",
  CASH_REQUEST: "Payment Request",
  CASH_ADVANCE: "Cash Advance",
  CLIENT: "Client",
  CLIENT_APPLICATION: "Account Opening Application",
  CONTACT: "Client Contact",
  CONTACT_ENQUIRY: "General Enquiry",
  CORPORATE_ENTITY: "Company",
  COSTING: "Costing",
  COSTING_REQUEST: "Costing Request",
  CREDIT_NOTE: "Credit Note",
  CYCLE_COUNT_SHEET: "Stock Count",
  DEBT_ENGAGEMENT: "Loan",
  DELIVERY_NOTE: "Delivery Note",
  DEPOSIT_INVOICE: "Deposit Invoice",
  DICTIONARY_ITEM: "Dictionary Line",
  DOSSIER: "File",
  EMPLOYEE: "Employee",
  GRN: "Goods Receipt",
  INVENTORY: "Stock Item",
  INVOICE: "Invoice",
  LEAD: "Lead",
  OUTBOUND: "Outbound Order",
  PROFORMA: "Proforma",
  PURCHASE_ORDER: "Purchase Order",
  QUOTATION: "Quotation",
  QUOTE_REQUEST: "Quote Request",
  RECEIPT: "Receipt",
  SERVICE_TYPE: "Service Type",
  SUPPLIER: "Supplier",
  SUPPLIER_CONTACT: "Supplier Contact",
  SUPPLIER_INVOICE: "Supplier Invoice",
  TRAINING: "Training Session",
  TRANSIT_ORDER: "Transit Order",
  TREASURY_TRANSFER: "Transfer",
  TRIP_SHEET: "Trip",
  VEHICLE: "Vehicle",
  WORK_ORDER: "Work Order",
};

/** "Transit Order": what one record of this kind is called. A costing here is the sheet, not the module. */
export const kindName = (kind: ErpKind): string => (KIND_LABEL[kind] ? trc(KIND_LABEL[kind], "sheet") : tr("Record"));

const KIND_GLYPH: Record<ErpKind, string> = {
  INVOICE: "🧾",
  DOSSIER: "📁",
  CLIENT: "🏢",
  CORPORATE_ENTITY: "🏢",
  SUPPLIER: "🏢",
  PURCHASE_ORDER: "📋",
  SUPPLIER_INVOICE: "📑",
  APPLICANT: "👤",
  CONTACT: "👤",
  EMPLOYEE: "👤",
  SUPPLIER_CONTACT: "👤",
  VEHICLE: "🚚",
};

/**
 * Status tone.
 *
 * Token colours only — a raw palette class would stay emerald when the tenant's
 * brand is teal, which is the whole reason `check:palette` exists. The mapping
 * is by MEANING (settled / in flight / stopped), not by the literal string, so
 * a new status lands on neutral rather than on a wrong colour.
 */
function statusTone(status: string | null): string {
  const s = String(status || "").toUpperCase();
  // First: INACTIVE has ACTIVE in it.
  if (/CANCELLED|REVERSED|INACTIVE/.test(s)) {
    return "border-[rgb(var(--bad))]/40 bg-[rgb(var(--bad-fill)/0.12)] text-foreground";
  }
  if (/PAID|APPROVED|POSTED|COMPLETED|ACTIVE|RECEIVED|CLOSED/.test(s)) {
    return "border-[rgb(var(--ok))]/40 bg-[rgb(var(--ok-fill)/0.12)] text-foreground";
  }
  if (/DRAFT|SUBMITTED|MATCHED|OPEN|IN_PROGRESS/.test(s)) {
    return "border-border bg-muted text-muted-foreground";
  }
  return "border-border bg-muted text-muted-foreground";
}

/** ISO in, dd/mm/yyyy out. Never toLocaleDateString with no locale — on a
 *  US-configured workstation that renders month-first and the reader silently
 *  reads the wrong date. See CLAUDE.md and check:dates. */
const shownDate = (iso: string | null) => (iso ? dateDmy(iso) : "");

export function ErpCardView({
  card,
  label,
  className,
}: {
  card: ErpCard | null;
  /** The sender's caption, used when the card could not be resolved at all. */
  label?: string | null;
  className?: string;
}) {
  // No card AND no label means the reference was written before the label was
  // cached. Say something true rather than rendering an empty box.
  if (!card) {
    return (
      <div className={cn("chat-linkcard block max-w-[320px] px-3.5 py-3", className)}>
        <span className="text-sm text-muted-foreground">
          {label || tr("A record was shared here.")}
        </span>
      </div>
    );
  }

  // How a decided record is kept, beside where it stands: two facts, said apart.
  const locked = /_LOCKED$/i.test(card.status || "");
  const body = (
    <>
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-base leading-none"
        >
          {KIND_GLYPH[card.kind] || "📄"}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {kindName(card.kind)}
        </span>
        {card.status && !card.redacted && (
          <span className={cn("ml-auto rounded-full border px-2 py-0.5 text-[10px] font-medium leading-none", statusTone(card.status))}>
            {/* The words of the registers, translated (audit K10): it read
                "partially paid", then "Posted locked". */}
            {statusWords(card.status, card.kind)}
          </span>
        )}
      </div>

      <div className="mt-2 truncate text-sm font-semibold text-foreground">
        {cardTitle(card) || card.ref || tr("Record")}
      </div>

      {card.redacted ? (
        <div className="mt-0.5 text-micro text-muted-foreground">
          {tr("You don't have access to this record.")}
        </div>
      ) : (
        <>
          {card.subtitle && (
            <div className="mt-0.5 truncate text-micro text-muted-foreground">{card.subtitle}</div>
          )}
          {(card.amount !== null || card.date || locked) && (
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
              {card.amount !== null && (
                <span className="text-sm font-semibold tabular-nums text-foreground">
                  {money(card.amount, card.currency)}
                </span>
              )}
              {card.date && (
                <span className="text-micro text-muted-foreground">{shownDate(card.date)}</span>
              )}
              {locked && (
                <span className="ml-auto inline-flex items-center gap-1 self-center text-micro text-muted-foreground">
                  <LockIcon width={12} height={12} aria-hidden />
                  {tr("Locked")}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </>
  );

  const shell = cn(
    "chat-linkcard block max-w-[320px] px-3.5 py-3",
    card.redacted ? "opacity-80" : "transition-transform hover:-translate-y-px",
    className,
  );

  // A redacted card is not a link. Offering one that leads to a 403 is worse
  // than offering none — it reads as a bug rather than as a permission.
  return card.url && !card.redacted ? (
    <Link to={card.url} className={shell}>
      {body}
    </Link>
  ) : (
    <div className={shell}>{body}</div>
  );
}
