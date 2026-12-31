/**
 * One card per record on Compliance Flags: who it is, what is wrong, and the
 * one action that fixes each thing. A client or supplier card also carries its
 * open email requests (with Chase Again) and the files that came back by reply,
 * each approved or sent back right here.
 */
import * as React from "react";
import { compliance } from "@shared";
import { Button } from "@/components/ui/button";
import { Pill, type Tone } from "@/components/ui/pill";
import { SEVERITY_LABEL, severityTone } from "./compliance-severity";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { AccessLink } from "@/components/ui/access-link";
import { Select } from "@/components/ui/select";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { MailIcon, PaperclipIcon } from "@/components/ui/icons";
import { usePrompt } from "@/components/ui/use-prompt";
import { useToast } from "@/components/ui/toast";
import { VaultPreviewDialog } from "@/components/vault-preview-dialog";
import { useCanOpenRoute } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";
import { dateTimeFmt, fmtRelative } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { documentTypeName } from "@/lib/names";
import { serverWords } from "@/lib/server-words";
import { ChaseDialog } from "./compliance-chase-dialog";
import { flagDetail, flagTitle, recordTitle } from "./compliance-words";
import { cn } from "@/lib/cn";
import {
  approveReceived,
  sendBack,
  waive,
  type BoardCard,
  type BoardDocumentType,
  type BoardFlag,
  type BoardReceived,
  type BoardRequest,
} from "@/lib/compliance-api";

/* ── Severity ──────────────────────────────────────────────────────────── */

const DOT: Record<Tone, string> = {
  bad: "bg-[rgb(var(--bad))]",
  warn: "bg-[rgb(var(--warn))]",
  ok: "bg-[rgb(var(--ok))]",
  blue: "bg-[rgb(var(--brand-blue))]",
  orange: "bg-[rgb(var(--warn))]",
  mute: "bg-[rgb(var(--ink-3))]",
};

function SeverityDot({ severity }: { severity: string }) {
  return (
    <span
      aria-hidden
      className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[severityTone(severity)])}
    />
  );
}

const KIND_LABEL: Record<string, string> = {
  client: "Client",
  supplier: "Supplier",
  cost_entry: "Cost Line",
  supplier_invoice: "Supplier Invoice",
  regie_advance: "Regie Advance",
  journal_line: "Journal Entry",
  cash_request_line: "Cash Request",
  signature_print_job: "Signature",
  employee: "Employee",
};

/** A party's 360 opens from its list with `?focus=`; the tab rides along. */
const withTab = (url: string, tab: string) =>
  `${url}${url.includes("?") ? "&" : "?"}tab=${encodeURIComponent(tab)}`;

/* ── The card ──────────────────────────────────────────────────────────── */

export type CardPermissions = {
  /** MOD-65 edit: waive, request, chase, approve. */
  edit: boolean;
  /** May add a document to this party (create on the client or supplier module). */
  upload: boolean;
};

export function ComplianceCard({
  card,
  documentTypes,
  may,
  onChanged,
  onRequest,
  onUpload,
}: {
  card: BoardCard;
  documentTypes: BoardDocumentType[];
  may: CardPermissions;
  onChanged: () => void;
  onRequest: (card: BoardCard, typeId?: string) => void;
  onUpload: (card: BoardCard, typeId: string | null) => void;
}) {
  const isParty = !!card.party_kind && !!card.party_id;
  const docFlags = card.flags.filter((f) => f.action === "document" && f.document_type_id);
  const canOpenRecord = useCanOpenRoute();
  const tone = severityTone(card.worst_severity);

  return (
    <article
      className="lux-card overflow-hidden"
      aria-labelledby={`card-${card.entity_ref}`}
    >
      <header className="flex flex-wrap items-start gap-3 p-4 pb-3">
        <div className="min-w-0 flex-1">
          <h3
            id={`card-${card.entity_ref}`}
            className="truncate text-[15px] font-semibold text-foreground"
          >
            {card.url ? (
              <AccessLink
                to={card.url}
                whenDenied="text"
                className="hover:underline underline-offset-2"
              >
                {recordTitle(card)}
              </AccessLink>
            ) : (
              recordTitle(card)
            )}
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {[
              tr(KIND_LABEL[card.kind] ?? card.kind),
              card.sub,
              tn(card.flag_count, "{{n}} issue", "{{n}} issues"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <Pill tone={tone}>{trc(SEVERITY_LABEL[card.worst_severity] ?? card.worst_severity, "compliance")}</Pill>
        {isParty && may.edit && docFlags.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => onRequest(card)}>
            {tr("Request Documents")}
          </Button>
        )}
      </header>

      {(card.requests.length > 0 || card.received.length > 0 || card.portal_submitted > 0) && (
        <div className="space-y-2 px-4 pb-3">
          {card.requests.map((r) => (
            <RequestLine
              key={r.request_id}
              request={r}
              canChase={may.edit}
              onChased={onChanged}
            />
          ))}
          {card.portal_submitted > 0 && card.url && canOpenRecord(card.url) && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <PaperclipIcon width={13} height={13} aria-hidden />
              <span>
                {tn(card.portal_submitted, "{{n}} file sent through the portal.", "{{n}} files sent through the portal.")}
              </span>
              <AccessLink
                to={withTab(card.url, "Documents")}
                className="font-medium text-primary-ink underline-offset-2 hover:underline"
              >
                {trc("Review", "verb")}
              </AccessLink>
            </p>
          )}
          {card.received.map((r) => (
            <ReceivedRow
              key={r.received_id}
              received={r}
              partyKind={card.party_kind}
              documentTypes={documentTypes}
              canDecide={may.edit}
              onDecided={onChanged}
            />
          ))}
        </div>
      )}

      <ul className="divide-y divide-border border-t border-border">
        {card.flags.map((f) => (
          <FlagRow
            key={f.flag_id}
            flag={f}
            card={card}
            may={may}
            onChanged={onChanged}
            onRequest={onRequest}
            onUpload={onUpload}
          />
        ))}
      </ul>
    </article>
  );
}

/* ── A flag ────────────────────────────────────────────────────────────── */

function FlagRow({
  flag,
  card,
  may,
  onChanged,
  onRequest,
  onUpload,
}: {
  flag: BoardFlag;
  card: BoardCard;
  may: CardPermissions;
  onChanged: () => void;
  onRequest: (card: BoardCard, typeId?: string) => void;
  onUpload: (card: BoardCard, typeId: string | null) => void;
}) {
  const toast = useToast();
  const [prompt, promptEl] = usePrompt();
  const isDoc = flag.action === "document" && !!card.party_id;
  const fixUrl =
    card.url && flag.tab && card.party_id ? withTab(card.url, flag.tab) : card.url;

  async function onWaive() {
    const reason = await prompt({
      title: trc("Waive {{what}}?", "flag", { what: flagTitle(flag) }),
      description: tr(
        "The flag closes for this record and stays closed until someone revokes the waiver. The reason is kept in the audit log.",
      ),
      label: tr("Reason"),
      multiline: true,
      confirmLabel: tr("Waive Flag"),
      validate: (v) => {
        const r = compliance.waive.safeParse({ reason: v });
        return r.success ? null : tr("Say why, in a few words.");
      },
    });
    if (reason === null) return;
    try {
      await waive(flag.flag_id, reason);
      toast.success(tv("{{what}} waived.", { what: flagTitle(flag) }));
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-2.5">
      <SeverityDot severity={flag.severity} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-sm">
          <span className="font-medium text-foreground">{flagTitle(flag)}</span>
          {flag.problem && (
            <span className="text-muted-foreground">{serverWords(flag.problem)}</span>
          )}
          {flag.requested && <Pill tone="blue">{tr("Requested")}</Pill>}
        </p>
        {flagDetail(flag) && (
          <p className="truncate text-xs text-muted-foreground">{flagDetail(flag)}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {isDoc && may.upload && (
          <Button size="sm" variant="outline" onClick={() => onUpload(card, flag.document_type_id)}>
            {tr("Upload")}
          </Button>
        )}
        {!isDoc && fixUrl && (
          <AccessLink
            to={fixUrl}
            className="inline-flex h-9 items-center rounded-md border border-border px-3 text-[13px] font-medium text-foreground hover:bg-accent"
          >
            {tr("Open")}
          </AccessLink>
        )}
        {may.edit && (
          <MoreMenu label={tv("Actions for {{what}}", { what: flagTitle(flag) })}>
            {isDoc && flag.document_type_id && (
              <DropdownItem onSelect={() => onRequest(card, flag.document_type_id ?? undefined)}>
                {flag.requested ? tr("Request Again") : tr("Request by Email")}
              </DropdownItem>
            )}
            {isDoc && fixUrl && (
              <DropdownItem to={fixUrl}>{tr("Open Record")}</DropdownItem>
            )}
            <DropdownItem onSelect={onWaive}>{trc("Waive", "flag")}</DropdownItem>
          </MoreMenu>
        )}
      </div>
      {promptEl}
    </li>
  );
}

/* ── An email request in flight ────────────────────────────────────────── */

function RequestLine({
  request,
  canChase,
  onChased,
}: {
  request: BoardRequest;
  canChase: boolean;
  onChased: () => void;
}) {
  const [chasing, setChasing] = React.useState(false);
  const to = request.to_addresses.join(", ");
  const answered = request.status === "ANSWERED";
  // Once a day for a request, whoever presses (MAI-41).
  const wait = request.chase_from && new Date(request.chase_from) > new Date() ? request.chase_from : null;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
      <MailIcon width={13} height={13} aria-hidden className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 text-muted-foreground">
        {answered
          ? tv("Reply from {{to}} {{when}}.", { to, when: fmtRelative(request.last_reply_at) })
          : tv("Requested {{when}} from {{to}}. No reply yet.", {
              when: fmtRelative(request.last_sent_at),
              to,
            })}
        {request.chase_count > 0 &&
          ` ${tn(request.chase_count, "Chased once.", "Chased {{n}} times.")}`}
      </span>
      {canChase && !answered && (
        <>
          {wait && <span className="text-muted-foreground">{tv("Again from {{when}}", { when: dateTimeFmt(wait) })}</span>}
          <Button size="sm" variant="ghost" disabled={Boolean(wait)} onClick={() => setChasing(true)}>
            {tr("Chase Again")}
          </Button>
        </>
      )}
      {chasing && <ChaseDialog requestId={request.request_id} onClose={() => setChasing(false)} onSent={onChased} />}
    </div>
  );
}

/* ── A file that came back by reply ───────────────────────────────────── */

function appliesTo(t: BoardDocumentType, kind: string | null) {
  if (t.applies_to === "BOTH" || t.applies_to === "ALL") return true;
  return t.applies_to === String(kind || "").toUpperCase();
}

function ReceivedRow({
  received,
  partyKind,
  documentTypes,
  canDecide,
  onDecided,
}: {
  received: BoardReceived;
  partyKind: string | null;
  documentTypes: BoardDocumentType[];
  canDecide: boolean;
  onDecided: () => void;
}) {
  const toast = useToast();
  const [prompt, promptEl] = usePrompt();
  const [typeId, setTypeId] = React.useState(received.suggested_document_type_id ?? "");
  const [busy, setBusy] = React.useState<"approve" | "back" | null>(null);
  const [preview, setPreview] = React.useState(false);
  const [asking, setAsking] = React.useState<BoardDocumentType | null>(null);
  const types = documentTypes.filter((t) => appliesTo(t, partyKind));
  const chosen = types.find((t) => t.document_type_id === typeId) ?? null;
  const filename = received.filename || tr("Attachment");

  async function approve(document?: Record<string, string>) {
    if (!chosen) return;
    setBusy("approve");
    try {
      const res = await approveReceived(received.received_id, {
        document_type_id: chosen.document_type_id,
        document: document ?? null,
      });
      toast.success(tv("{{doc}} filed and verified.", { doc: documentTypeName(res.document_name || chosen.name) }));
      setAsking(null);
      onDecided();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  function onApprove() {
    if (!chosen) return;
    if (chosen.requires_expiry || chosen.requires_issuing_authority) setAsking(chosen);
    else void approve();
  }

  async function onSendBack() {
    const reason = await prompt({
      title: tv("Send {{file}} back?", { file: filename }),
      description: tr("They get a reply in the same email thread with your reason, and the request stays open."),
      label: tr("Problem"),
      multiline: true,
      confirmLabel: tr("Send Back"),
      validate: (v) => (v.trim().length < 3 ? tr("Say what is wrong, in a few words.") : null),
    });
    if (reason === null) return;
    setBusy("back");
    try {
      await sendBack(received.received_id, reason);
      toast.success(tr("Sent back with your reason."));
      onDecided();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[rgb(var(--brand-blue))]/30 bg-[rgb(var(--brand-blue)/0.06)] px-3 py-2">
      <Pill tone="blue">{tr("Received")}</Pill>
      <button
        type="button"
        onClick={() => setPreview(true)}
        className="min-w-0 max-w-[16rem] truncate text-left text-sm font-medium text-primary-ink underline-offset-2 hover:underline"
        title={filename}
      >
        {filename}
      </button>
      <span className="text-xs text-muted-foreground">
        {[received.from_address, fmtRelative(received.created_at)].filter(Boolean).join(" · ")}
      </span>
      {canDecide && (
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Select
            aria-label={tv("Document type for {{file}}", { file: filename })}
            value={typeId}
            onValueChange={setTypeId}
            placeholder={tr("Which document is it?")}
            className="h-9 w-56"
            options={types.map((t) => ({ value: t.document_type_id, label: documentTypeName(t.name) }))}
          />
          <Button size="sm" variant="confirm" disabled={!chosen} loading={busy === "approve"} onClick={onApprove}>
            {tr("Approve")}
          </Button>
          <Button size="sm" variant="ghost" loading={busy === "back"} onClick={onSendBack}>
            {tr("Send Back")}
          </Button>
        </div>
      )}
      {preview && (
        <VaultPreviewDialog
          document={{ doc_id: received.vault_id, title: filename, filename }}
          onClose={() => setPreview(false)}
        />
      )}
      {asking && (
        <ApproveDetailsDialog
          type={asking}
          busy={busy === "approve"}
          onClose={() => setAsking(null)}
          onApprove={(doc) => void approve(doc)}
        />
      )}
      {promptEl}
    </div>
  );
}

/** What a document type is filed with: its expiry, its issuing authority, or both. */
function ApproveDetailsDialog({
  type,
  busy,
  onClose,
  onApprove,
}: {
  type: BoardDocumentType;
  busy: boolean;
  onClose: () => void;
  onApprove: (doc: Record<string, string>) => void;
}) {
  const [issued, setIssued] = React.useState("");
  const [expires, setExpires] = React.useState("");
  const [authority, setAuthority] = React.useState("");
  const missing =
    (type.requires_expiry && !expires) ||
    (type.requires_issuing_authority && !authority.trim());

  function submit() {
    const doc: Record<string, string> = {};
    if (issued) doc.issued_on = issued;
    if (expires) doc.expires_on = expires;
    if (authority.trim()) doc.issuing_authority = authority.trim();
    onApprove(doc);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tv("Approve {{doc}}", { doc: documentTypeName(type.name) })}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button variant="confirm" onClick={submit} disabled={missing} loading={busy}>
            {tr("Approve")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={tr("Issued On")}>
          <DateField value={issued} onChange={setIssued} />
        </Field>
        {type.requires_expiry && (
          <Field label={tr("Expires On")} required>
            <DateField value={expires} onChange={setExpires} min={issued || undefined} required />
          </Field>
        )}
        {type.requires_issuing_authority && (
          <Field label={tr("Issuing Authority")} required>
            <Input value={authority} onChange={(e) => setAuthority(e.target.value)} maxLength={200} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
