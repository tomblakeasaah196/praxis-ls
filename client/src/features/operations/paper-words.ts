/**
 * The words of the two papers of a file that go to the client: the transit
 * order and the delivery note.
 *
 * Every sentence is whole. "This {paper} is …" put together from pieces reads
 * right in English and wrong in French, so each paper has its own.
 */
import { customsRegime, deliveryProof } from "@praxis/shared";
import type { Tone } from "@/components/ui/pill";
import { approvalTurn } from "@/lib/approval-state";
import { dateFmt } from "@/lib/format";
import { localName, tn, tr, tv } from "@/lib/i18n";
import type { ClientSignature, DeliveryNote, PaperKind, TransitOrder } from "@/lib/operations-api";
import { becomesNextVersion } from "./delivery-note-model";

/**
 * ISSUED is `warn` on both: the paper is out and somebody else has still to
 * sign it. The last state of each is the successful end of its road.
 */
const STATUS_LABEL: Record<PaperKind, Record<string, string>> = {
  TRANSIT_ORDER: { DRAFT: "Draft", ISSUED: "Issued", SIGNED: "Signed", LODGED: "Lodged", CANCELLED: "Cancelled" },
  DELIVERY_NOTE: { DRAFT: "Draft", ISSUED: "Issued", DELIVERED: "Delivered", CANCELLED: "Cancelled" },
};
const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "mute",
  ISSUED: "warn",
  SIGNED: "blue",
  LODGED: "ok",
  DELIVERED: "ok",
  CANCELLED: "bad",
};
/** Delivered, and the client has not signed: it says so until they do (BIL-10). */
export const paperStatus = (kind: PaperKind, s: string | null | undefined, proof?: deliveryProof.Standing): string => {
  if (deliveryProof.notSigned(proof)) return tr("Delivered, Not Signed");
  const label = STATUS_LABEL[kind][String(s || "")];
  return label ? tr(label) : "";
};
export const paperTone = (s: string | null | undefined, proof?: deliveryProof.Standing): Tone =>
  deliveryProof.notSigned(proof) ? "warn" : STATUS_TONE[String(s || "")] || "mute";

/** What a state means for the reader, in one line. */
const STATUS_HINT: Record<PaperKind, Record<string, string>> = {
  TRANSIT_ORDER: {
    DRAFT: "It gets its number when it is approved.",
    ISSUED: "Waiting for the client's signature.",
    SIGNED: "Signed by the client, so it is locked. The declaration can be lodged.",
    LODGED: "The declaration is lodged. This order is final.",
    CANCELLED: "Withdrawn. Its number is kept and never used again.",
  },
  DELIVERY_NOTE: {
    DRAFT: "It gets its number when it is approved.",
    ISSUED: "The goods are on their way. Nobody has signed for them yet.",
    DELIVERED: "Signed for by the client, so it is locked.",
    CANCELLED: "Withdrawn. Its number is kept and never used again.",
  },
};
export const paperHint = (
  kind: PaperKind,
  paper: {
    status: string;
    ref?: string | null;
    sent_at?: string | null;
    out_for_signature?: { names: string; at: string } | null;
    file_closed?: boolean;
    awaits_our_signature?: boolean;
    your_turn_to_sign?: boolean;
    client_refusal?: object | null;
    proof?: deliveryProof.Standing;
    unlocked_at?: string | null;
    approval_state?: string | null;
    approval?: { waits_for: string | null; may_decide: boolean } | null;
  },
): string => {
  if (paper.status === "DRAFT" && paper.file_closed) return tr("Its file is closed, so this draft can no longer be changed or sent.");
  if (paper.approval_state === "PENDING" && paper.approval) return approvalTurn(paper.approval);
  if (paper.client_refusal) return tr("The client did not sign it. Correct it and send it again: it keeps its number.");
  if (paper.status === "DRAFT" && paper.unlocked_at) return tr("Opened to be corrected. It keeps its number, and is approved and signed again.");
  if (paper.your_turn_to_sign) return tr("It is your turn to sign it. Read it, then sign it.");
  if (paper.awaits_our_signature) return tr("Approved. It waits for our signature before it can go to the client.");
  // Numbered, so it was issued before: a correction brought it back.
  if (paper.status === "DRAFT" && paper.ref) return tr("Being corrected. It keeps its number, and is approved and signed again.");
  // Asked to sign by a link of its own, without our email: they have it all the same.
  if (paper.status === "ISSUED" && !paper.sent_at && paper.out_for_signature)
    return tv("Sent to {{who}} for signature on {{date}}. Not signed yet.", { who: paper.out_for_signature.names, date: dateFmt(paper.out_for_signature.at) });
  if (paper.status === "ISSUED" && !paper.sent_at) return tr("Issued, but not sent to the client yet.");
  if (paper.proof === "MESSAGE") return tr("The client confirmed the delivery by message, and has not signed. Add the signed copy when it comes back.");
  if (paper.proof === "NONE") return tr("Delivered, but the client has not signed and there is no message from them. Add the signed copy when it comes back.");
  // A draft has no number to keep.
  if (paper.status === "CANCELLED" && !paper.ref) return tr("Withdrawn before it was issued.");
  const hint = STATUS_HINT[kind][paper.status];
  return hint ? tr(hint) : "";
};

/** What the screens of each paper say about it. */
const WORD: Record<PaperKind, Record<string, string>> = {
  TRANSIT_ORDER: {
    title: "Transit Order",
    actions: "Transit order actions",
    submitTitle: "Send this transit order for approval?",
    withdrawBody: "The approval request is cancelled and you can change the order again. Send it for approval when it is ready.",
    issueTitle: "Issue this order?",
    issueLabel: "Issue Order",
    noChain: "No approval chain applies to this order: it is approved at once, gets its number and is locked. Your company then signs it before it goes to the client.",
    sendTitle: "Send Transit Order",
    sentTitle: "Transit Order Sent",
    cancelTitle: "Cancel This Transit Order",
    cancelLabel: "Cancel Order",
    cancelExample: "e.g. The client withdrew the booking",
  },
  DELIVERY_NOTE: {
    title: "Delivery Note",
    actions: "Delivery note actions",
    submitTitle: "Send this delivery note for approval?",
    withdrawBody: "The approval request is cancelled and you can change the note again. Send it for approval when it is ready.",
    issueTitle: "Issue this note?",
    issueLabel: "Issue Note",
    noChain: "No approval chain applies to this note: it is approved at once, gets its number and is locked. Your company then signs it before it goes to the client.",
    sendTitle: "Send Delivery Note",
    sentTitle: "Delivery Note Sent",
    cancelTitle: "Cancel This Delivery Note",
    cancelLabel: "Cancel Note",
    cancelExample: "e.g. The client refused the delivery",
  },
};
export const paperWord = (kind: PaperKind, key: keyof (typeof WORD)["TRANSIT_ORDER"]): string => tr(WORD[kind][key]);

/**
 * What correcting a locked transit order does to it, said before it is done: in
 * the window that asks why, and over the form. Signed by the client it becomes
 * its next version; before that, what matters is whether they have it.
 */
export const correctionEffect = (order: Pick<TransitOrder, "status" | "paper" | "sent_at" | "out_for_signature" | "client_refusal">): string =>
  order.status === "SIGNED"
    ? tv("The client has signed this order. It goes back to draft as version {{n}}, with the same number: it is approved and sent again, and both sides sign it again. The version they signed is kept.", {
        n: String((order.paper?.version || 1) + 1),
      })
    : order.sent_at || order.out_for_signature || order.client_refusal
    ? tr("The order keeps its number, but the client's link stops working and our signature is removed: it is approved, signed and sent again.")
    : tr("The order keeps its number, but our signature is removed: it is approved and signed again.");

/** The same, for a delivery note. Delivered without the client's signature, it was still signed for us. */
export const noteCorrectionEffect = (
  note: Pick<DeliveryNote, "status" | "paper" | "proof" | "client_signature" | "sent_at" | "out_for_signature" | "client_refusal">,
): string => {
  if (becomesNextVersion(note)) {
    const n = String((note.paper?.version || 1) + 1);
    if (note.client_signature || note.proof === "SIGNED")
      return tv("The client has signed this note. It goes back to draft as version {{n}}, with the same number: it is approved and sent again, and both sides sign it again. The version they signed is kept.", { n });
    return note.paper?.signed
      ? tv("It goes back to draft as version {{n}}, with the same number, and everybody signs it again. The signed version is kept, and its check page says it was replaced.", { n })
      : tr("It goes back to draft with the same number, so you can change it. If it is out for signature, that request is cancelled.");
  }
  return note.sent_at || note.out_for_signature || note.client_refusal
    ? tr("The note keeps its number, but the client's link stops working and our signature is removed: it is approved, signed and sent again.")
    : tr("The note keeps its number, but our signature is removed: it is approved and signed again.");
};

/** What a sheet needs of a paper to name itself: its number and its file's. */
export type NamedPaper = {
  ref?: string | null;
  dossier_ref?: string | null;
  client_name?: string | null;
  consignee?: string | null;
  /** How many containers a note is for; none when its goods are in none. */
  container_count?: number | null;
  status?: string;
  approval_state?: string | null;
};

/** Sent for approval and not decided yet: nobody reads "Draft" on it any more (meeting of 26/12/2026). */
export const awaitingApproval = (paper: { status?: string; approval_state?: string | null }): boolean =>
  (paper.status ?? "DRAFT") === "DRAFT" && paper.approval_state === "PENDING";

/**
 * What a paper is called: its number, which its approval gives it, and until then
 * its file: "Delivery note for SLS-2027-0012, 2 containers" (owner, 31/12/2026).
 * Its alerts, its emails and the search say the same (src/shared/records/
 * unnumbered-paper.js). The plain word while nothing about it has been read yet.
 */
export function paperTitle(kind: PaperKind, paper?: NamedPaper | null): string {
  if (paper?.ref) return paper.ref;
  const file = paper?.dossier_ref;
  if (!file) return paperWord(kind, "title");
  const note = kind === "DELIVERY_NOTE";
  if (note && paper.container_count) return tn(paper.container_count, "Delivery note for {{file}}, {{n}} container", "Delivery note for {{file}}, {{n}} containers", { file });
  const forWhat = [file, paper.client_name || (note && paper.consignee)].filter(Boolean).join(", ");
  return note ? tv("Delivery note for {{file}}", { file: forWhat }) : tv("Transit order for {{file}}", { file: forWhat });
}

/** Import or export, in the reader's language. */
export const directionLabel = (d: string | null | undefined): string => (d === "IMPORT" ? tr("Import") : d === "EXPORT" ? tr("Export") : "");

/** A customs regime as a person reads it, "IMP (IM4) Home Use", named as the company's own list names it. */
export const regimeLabel = (code: string | null | undefined, nameEn?: string | null, nameFr?: string | null, camcis?: string | null): string =>
  code ? customsRegime.label(code, camcis, localName(nameEn, nameFr)) : "";

/** The same in a narrow place, "IMP (IM4)", or the regime somebody wrote in. */
export const regimeCodes = (o: { customs_regime?: string | null; customs_regime_camcis?: string | null; customs_regime_other?: string | null }): string =>
  o.customs_regime ? customsRegime.codes(o.customs_regime, o.customs_regime_camcis) : o.customs_regime_other || "";

/** Who carries the insurance, who calls the surveyor: the client or us. */
export const partyLabel = (party: string | null | undefined): string => (party === "COMPANY" ? tr("Us") : tr("The client"));

/** How the client signed, and when: online, or by hand and then who of ours confirmed the copy. */
export function howSigned(signature: ClientSignature | null | undefined, at: string, byHand = false): string {
  const date = dateFmt(at);
  if (!byHand && !signature?.by_hand) return tv("Online, {{date}}", { date });
  if (!signature?.confirmed_by) return tv("By hand, {{date}}", { date });
  const when = dateFmt(signature.confirmed_at ?? at);
  return when === date
    ? tv("By hand. Confirmed by {{name}}, {{date}}", { name: signature.confirmed_by, date })
    : tv("By hand, {{date}}. Confirmed by {{name}}, {{when}}", { date, name: signature.confirmed_by, when });
}
