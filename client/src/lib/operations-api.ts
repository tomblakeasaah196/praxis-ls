/**
 * Operations API helpers (typed) — dossiers (operation files), transit orders,
 * delivery notes, milestones. Routes mirror src/modules/operations/*.
 */
import type { deliveryProof, FilePaperSendInput } from "@shared";
import type { MailConversation } from "@/components/conversation-picker";
import type { FromChoices } from "@/components/mail/use-email-sender";
import type { ApprovalState, PendingApproval } from "./approval-state";
import { tenant, tenantBlob, tenantDownload, tenantWithProgress } from "./api-client";
import type { WhoMaySign } from "./signatory-api";
import { langParam, screenLang, tr, trc } from "./i18n";

/* ── Operation files / dossiers(/operations) ── */
export type Dossier = {
  dossier_id: string;
  ref: string;
  /** The short name the file was opened with ("Export of Beer"). Optional, and
   *  the reason it exists: a reference is not recognisable, a title is. */
  title?: string | null;
  entity_id?: string | null;
  client_id?: string | null;
  service_type_id?: string | null;
  status: string;
  incoterm?: string | null;
  bl_mawb?: string | null;
  vessel_flight?: string | null;
  /** The goods, once somebody described them. */
  commodity?: string | null;
  commodity_desc?: string | null;
  // Free text = display snapshot; *_place_id = the geo_place reference (0479),
  // which is what gives the Control Tower map exact coordinates.
  pol?: string | null;
  pod?: string | null;
  pol_place_id?: string | null;
  pod_place_id?: string | null;
  customs_regime?: string | null;
  eta?: string | null;
  ata?: string | null;
  /** Where the cargo is delivered after the port or airport. A verified place
   *  name since 12748 — which is what lets a delivery note inherit it. */
  place_delivery?: string | null;
  place_receipt?: string | null;
  promised_delivery_date?: string | null;
  created_at?: string;
  // The carrier this job moves on (MOD-10 rate_provider) — scopes every
  // costing line's expense-rate lookup. NULL until confirmed.
  rate_provider_id?: string | null;
  // enriched by list() join (read-only display fields)
  rate_provider_name?: string | null;
  rate_provider_kind?: string | null;
  /** Who is in charge of the file: their name, and whether they can be told. */
  owner_ops_id?: string | null;
  in_charge_name?: string | null;
  in_charge_active?: boolean | null;
  client_name?: string | null;
  service_key?: string | null;
  service_name_en?: string | null;
  service_name_fr?: string | null;
  service_territory?: string | null;
  costing_total?: number | string | null;
  milestone_total?: number | null;
  milestone_done?: number | null;
  current_milestone?: string | null;
  /** The same stage's English name (QA-3); `stageName()` picks between them. */
  current_milestone_en?: string | null;
  /** How many milestones have still to be done before the file can be completed
   *  as it is. Null on a file with no chain. */
  milestone_left?: number | null;
  /** Its service asks where the goods leave from, and nobody has said. */
  origin_missing?: boolean;
};
export type DossierInput = {
  entity_id: string;
  // Nullable: an edit that takes the client off a file sends null.
  client_id?: string | null;
  service_type_id?: string;
  /** What people call the job. Null takes it off again. */
  title?: string | null;
  incoterm?: string;
  bl_mawb?: string;
  pol?: string;
  pod?: string;
  // Nullable, not just optional: clearing a picked port must send an explicit
  // null so the stale reference is dropped rather than silently retained.
  pol_place_id?: string | null;
  pod_place_id?: string | null;
  customs_regime?: string;
  // Nullable, not just optional: clearing a picked carrier must send an
  // explicit null so the stale reference is dropped, same convention as
  // pol_place_id/pod_place_id above.
  rate_provider_id?: string | null;
  /** The person in charge. Null takes them off the file. */
  owner_ops_id?: string | null;
};
/**
 * DELIBERATELY ABSENT: a `listDossiers()` that reads `/operations` unpaged.
 *
 * It existed, had no callers left once the pickers were unified, and was
 * removed rather than kept (13930). `/operations` is clamped to 50 rows by
 * `page()`, so any screen reaching for a whole-tenant list of files gets the
 * first fifty and no indication of the rest — the bug this refactor exists to
 * end. To NAME a file from its id use `useDossierRefs`; to LET SOMEBODY PICK
 * one use `<OperationsFilePicker>`. Both ask the server for what they need.
 */
export const getDossier = (id: string) =>
  tenant<Dossier & { lines?: unknown[] }>(`/operations/${id}`);
export const dossier360 = (id: string) =>
  tenant<Record<string, unknown>>(`/operations/${id}/360`);
export const createDossier = (body: DossierInput) =>
  tenant<Dossier>("/operations", { method: "POST", body });
/**
 * The creation wizard's two halves.
 *
 * `createDossierDraft` opens a DRAFT so documents can be attached before the
 * file is finished — the vault needs a real `dossier_id`, and the alternative is
 * that nothing is ever attached at creation. It burns no ref and fires no
 * `dossier.created`, so an abandoned draft leaves no gap in the numbering and
 * schedules no milestones.
 *
 * `promoteDossier` is where it becomes a file: the ref is allocated, the service
 * type's required fields are enforced, and the milestone chain is instantiated.
 * Deliberately NOT reachable through `transitionDossier` — going that way would
 * skip all three.
 */
export const createDossierDraft = (body: DossierInput) =>
  tenant<Dossier>("/operations/drafts", { method: "POST", body });
/** What step 1 said, corrected before the file is opened: the same draft, so no
 *  second one is left behind. */
export const saveDossierDraft = (id: string, body: DossierInput & { details?: Record<string, unknown> }) =>
  tenant<Dossier>(`/operations/drafts/${id}`, { method: "PUT", body });
export const promoteDossier = (
  id: string,
  body: Partial<DossierInput> & { details?: Record<string, unknown> },
) => tenant<Dossier>(`/operations/${id}/promote`, { method: "POST", body });
export const updateDossier = (id: string, body: Partial<DossierInput>) =>
  tenant<Dossier>(`/operations/${id}`, { method: "PATCH", body });
/** `reason` is why it is closed with something still open, or cancelled. */
export const transitionDossier = (
  id: string,
  to: "IN_PROGRESS" | "COMPLETED" | "CANCELLED",
  reason?: string,
) =>
  tenant<Dossier>(`/operations/${id}/transition`, {
    method: "POST",
    body: reason ? { to, reason } : { to },
  });

/** A paper that can be signed, as its page reads it: is it locked, which version it is, and the ones before. */
export type PaperVersions = {
  signed: boolean;
  /** Out for signature: somebody has the link. */
  asked: boolean;
  /** Either of the two: nothing on it can be changed. */
  locked: boolean;
  version: number;
  earlier: {
    version_no: number;
    replaced_at: string;
    replaced_by_name?: string | null;
    reason?: string | null;
    /** Its signed file in the Library, when it had one. */
    doc_id?: string | null;
  }[];
};

/* ── The papers of a file: approval, then the client (15754) ── */
/** A transit order or a delivery note: drafted, approved, sent to the client. */
export type PaperKind = "TRANSIT_ORDER" | "DELIVERY_NOTE";
/** What both papers say of their two signatures, and of being locked (detail read). */
export type PaperSigning = {
  /** Set when the client signed online rather than on paper. */
  signature_request_id?: string | null;
  /** Who signed it for us: the last approver, or whoever signed it since. */
  our_signature?: PaperSignature | null;
  /** Who signed it for the client, online or on a printed copy. */
  client_signature?: ClientSignature | null;
  /** Approved, and it cannot go to the client before we have signed it. */
  awaits_our_signature?: boolean;
  /** A signing request names the reader, and everybody before them has signed: Sign is theirs to press. */
  your_turn_to_sign?: boolean;
  /** Asked to sign and not answered yet: whom, and since when. */
  out_for_signature?: { names: string; at: string } | null;
  /** While it waits for approval: whose turn it is, and whether that is the reader. */
  approval?: PendingApproval | null;
  /** The client was asked to sign it online, and said no. */
  client_refusal?: { reason: string | null; name: string | null; at: string } | null;
  /** Opened again to be corrected: when, why, and by whom. */
  unlocked_at?: string | null;
  unlock_reason?: string | null;
  unlocked_by_name?: string | null;
  /** A draft: whether sending it for approval asks anybody. With no chain it is approved at once. */
  approval_chain?: boolean | null;
};
/** Where a paper stands between its draft and the client. */
export type PaperTrail = PaperSigning & {
  /** Null until it is sent for approval, and again after any change. */
  approval_state?: ApprovalState | null;
  /** The approver's reason, when it was refused. */
  approval_note?: string | null;
  /** Its file is completed or cancelled: a draft goes nowhere any more. */
  file_closed?: boolean;
  sent_at?: string | null;
  sent_to?: string | null;
  sent_cc?: string[] | null;
  sent_by_name?: string | null;
};
export type PaperLanguage = "EN" | "FR";
/** What the Send to Client dialog opens on. */
export type PaperSendDefaults = {
  to: string;
  cc: string[];
  contacts: { name: string; email: string; role: string | null; language: PaperLanguage }[];
  client_name: string | null;
  language: PaperLanguage;
  languages: PaperLanguage[];
  subject: Record<PaperLanguage, string>;
  /** What the message box opens on: the words the email would open with. */
  message: Record<PaperLanguage, string>;
  /** Null once nothing is left to sign. */
  sign_online: { available: boolean; reason: "SETTLED" | "OFF" | "NOT_ALLOWED" | "UNDER_WAY" | null } | null;
  /** Who may sign it for the client, when it can be signed online (SIG-23). */
  signatories?: WhoMaySign;
  /** The addresses this person may send from, and the one the window opens on. */
  from: FromChoices;
  /** Null for a sender with no mailbox to answer from. `suggested` is the one about this very file. */
  conversation: { suggested: MailConversation | null } | null;
};
/** What became of the email. TEST sends none, and says so. */
export type PaperMail = {
  delivered: boolean;
  suppressed: boolean;
  reason: string | null;
  to: string;
  cc: string[];
  /** Whether the email carries a link to sign online, and until when it opens. */
  signing: boolean;
  sign_before: string | null;
  /** The conversation it was sent in, and the mailbox it left from. */
  conversation: { subject: string; mailbox: string | null } | null;
};

/* ── Transit orders(/transit-orders) ── */
/**
 * The transit order is a lifecycle document, not a row: DRAFT → ISSUED →
 * SIGNED → LODGED (or CANCELLED). A number is allocated at ISSUE, so a draft
 * has `ref: null` — the list must not assume one is there.
 */
export const TRANSIT_STATUSES = [
  "DRAFT",
  "ISSUED",
  "SIGNED",
  "LODGED",
  "CANCELLED",
] as const;
export type TransitStatus = (typeof TRANSIT_STATUSES)[number];

export type TransitOrderLine = {
  transit_order_line_id?: string;
  inventory_item_id?: string | null;
  label: string;
  marks?: string | null;
  hs_code?: string | null;
  packages?: number | null;
  weight?: string | null;
  value_amount?: number | null;
  line_no?: number | null;
};

/** One signature that stands on a paper: the name and the job title it prints. */
export type PaperSignature = { name: string; title: string | null; signed_at: string };
/** The client's. By hand, with the copy they signed and who of ours confirmed it, and when. */
export type ClientSignature = PaperSignature & { by_hand?: boolean; copy?: string | null; confirmed_by?: string | null; confirmed_at?: string | null };

export type TransitOrder = PaperTrail & {
  transit_order_id: string;
  ref?: string | null;
  dossier_id?: string | null;
  entity_id?: string | null;
  status: TransitStatus;
  /** A code of the company's own list, and the name that list gives it. */
  customs_regime?: string | null;
  customs_regime_name_en?: string | null;
  customs_regime_name_fr?: string | null;
  /** Its CAMCIS code, when that list has one. */
  customs_regime_camcis?: string | null;
  customs_regime_other?: string | null;
  service_direction?: string | null;
  declared_value?: number | null;
  declared_currency?: string | null;
  declared_fx_to_xaf?: number | null;
  insurance_type?: string | null;
  surveyor_party?: string | null;
  departure_date?: string | null;
  instructions?: string | null;
  submitted_docs?: { code: string; note?: string }[] | null;
  issued_at?: string | null;
  signed_at?: string | null;
  signed_by_name?: string | null;
  signature_vault_id?: string | null;
  lodged_at?: string | null;
  declaration_ref?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  created_at?: string;
  // Joined for display — never stored, so a renamed client does not leave a
  // stale name on an order.
  dossier_ref?: string | null;
  client_name?: string | null;
  entity_name?: string | null;
  // Present on GET /:id only.
  lines?: TransitOrderLine[];
  totals?: {
    lines_total: number;
    declared_value: number | null;
    declared_value_xaf: number | null;
    reconciles: boolean;
  };
  shipment_details?: ShipmentDetails | null;
  /** Whether the facts shown are the frozen copy or the live file. */
  shipment_details_source?: "SNAPSHOT" | "LIVE" | null;
  /** What the server would actually accept — the buttons bind to this. */
  allowed_transitions?: TransitStatus[];
  paper?: PaperVersions;
  /** Why the Issue button is disabled, in words. */
  issue_blockers?: string[];
};

export type TransitOrderInput = {
  /** On an edit, `null` means "from the file": the server re-reads it. */
  entity_id?: string | null;
  dossier_id?: string;
  customs_regime?: string | null;
  customs_regime_other?: string | null;
  service_direction?: string | null;
  declared_value?: number | null;
  declared_currency?: string;
  /* No declared_fx_to_xaf. It is DERIVED from the currency master and the API
     refuses it by name — sending one used to return 201 and be ignored. The
     rate is on the READ type above, where it is a derived read-out. */
  insurance_type?: string;
  surveyor_party?: string;
  departure_date?: string | null;
  instructions?: string | null;
  submitted_docs?: (string | { code: string; note?: string })[];
  lines?: TransitOrderLine[];
  /** On an edit of an approved order: why it is opened again. It opens with this save, or not at all. */
  unlock_reason?: string;
};

/** The one transit order of a file, as the form names it when the file has it already. */
export type OrderOfFile = Pick<TransitOrder, "transit_order_id" | "status" | "approval_state"> & { ot_number: string | null };

export type TransitDocType = {
  code: string;
  label_fr: string;
  label_en: string;
};
/** A master-data currency with its live rate to XAF already resolved. */
export type TransitOrderCurrency = {
  code: string;
  name?: string | null;
  symbol?: string | null;
  is_base?: boolean;
  /** XAF per unit of this currency, derived from fx_rate_daily. 1 for XAF. */
  rate_to_xaf: number | null;
  rate_source?: string | null;
  rate_as_of_date?: string | null;
};
export type TransitSummary = Record<TransitStatus | "TOTAL", number>;

export const listTransitOrders = (q?: Record<string, string>) =>
  tenant<TransitOrder[]>(
    `/transit-orders${q && Object.keys(q).length ? `?${new URLSearchParams(q)}` : ""}`,
  );
export const getTransitOrder = (id: string, lang = langParam()) =>
  tenant<TransitOrder>(`/transit-orders/${id}${lang ? `?lang=${lang}` : ""}`);
/** Counted in the database — the tiles must not count one loaded page. */
/** One act on a paper of the file, as its History window tells it. */
export type PaperEvent = {
  what:
    | "CREATED" | "CHANGED" | "ASKED_APPROVAL" | "WITHDRAWN" | "APPROVED" | "NOT_APPROVED" | "NUMBERED" | "SIGNED_BY_US"
    | "UNLOCKED" | "LET_THROUGH" | "NEW_VERSION" | "SENT" | "NOT_SENT" | "CLIENT_REFUSED" | "CLIENT_SIGNED" | "CLIENT_SIGNED_BY_HAND" | "DELIVERED_NOT_SIGNED" | "DECLARED" | "CANCELLED";
  by: string | null;
  at: string;
  /** The reason, the number, the address: whatever that act says with it. */
  note: string | null;
};
/** The same for the operations file itself, its milestones included for whoever may read them. */
export type FileEvent = {
  what:
    | "FILE_OPENED" | "CHANGED" | "CLIENT_ANSWERED" | "ORIGIN_UNKNOWN" | "CONTAINERS" | "EXTRA_CHARGES" | "NOTE_LET_THROUGH" | "REPORT"
    | "STARTED" | "COMPLETED" | "CANCELLED"
    | "MILESTONE_DONE" | "MILESTONE_REOPENED" | "MILESTONE_ADDED" | "MILESTONE_OFF" | "MILESTONE_BACK" | "COMMITTED_DATE";
  by: string | null;
  at: string;
  note: string | null;
  /** The milestone it was about. */
  stage: { en: string; fr: string } | null;
};
export const dossierHistory = (id: string) => tenant<FileEvent[]>(`/operations/${id}/history`);
export const transitOrderHistory = (id: string) => tenant<PaperEvent[]>(`/transit-orders/${id}/history`);

export const transitOrderSummary = () =>
  tenant<TransitSummary>("/transit-orders/summary");
/** The checklist vocabulary, served so the form is not a hard-coded copy. */
export const transitDocTypes = () =>
  tenant<TransitDocType[]>("/transit-orders/document-types");
/** Active currencies + their live rate to XAF, for the declared-value picker. */
export const transitOrderCurrencies = () =>
  tenant<TransitOrderCurrency[]>("/transit-orders/currencies");
/**
 * A create body prefilled from the operations file.
 *
 * ── HOW TO USE THE THREE FIELDS ────────────────────────────────────────────
 *
 * `body` spreads straight into the form's state — it is shaped as the create
 * payload, so `setForm(f => ({ ...f, ...body }))` is the whole integration.
 *
 * `from` names what was COPIED off the file. Worth showing quietly ("from the
 * file") so an operator knows a value they did not type is not a guess.
 *
 * `inferred` names what was DERIVED. Show these differently — the direction is
 * read off the regime prefix, and an operator running an IM7 unusually has to
 * see that it was assumed rather than stated. Treating the two lists the same
 * would make every prefilled field look equally authoritative, which is the one
 * thing this contract exists to avoid.
 *
 * Nothing is binding. Every field stays editable, and the file is never written
 * back to.
 */
export type Prefill<T> = { body: Partial<T>; inferred: string[]; from: string[] };

/**
 * The facts a file states about itself, for a form to show back read-only.
 *
 * Distinct from the prefill `body`, which is what the form lets somebody EDIT.
 * Conflating the two is how the delivery note ended up asking for an Entity the
 * file already carried: every fact was either an input or invisible, with
 * nothing in between.
 */
export type PrefillFile = {
  dossier_id: string;
  ref: string | null;
  title: string | null;
  client_name: string | null;
  entity_name: string | null;
  service_key: string | null;
  service_name_en: string | null;
  service_name_fr: string | null;
  /** Does this service move containers? Decides whether a manifest is asked for. */
  captures_containers: boolean;
  /** Does it describe cargo at all? False for a representation or brokerage
   *  retainer, where there is nothing to hand over and nothing to list. */
  captures_cargo: boolean;
  bl_mawb: string | null;
  vessel_flight: string | null;
  pol: string | null;
  pod: string | null;
  place_receipt: string | null;
  place_delivery: string | null;
  eta: string | null;
  ata: string | null;
  opened_at: string | null;
};

export const transitOrderPrefill = (dossierId: string) =>
  tenant<Prefill<TransitOrderInput> & { existing: OrderOfFile | null }>(
    `/transit-orders/prefill?${new URLSearchParams({ dossier_id: dossierId })}`,
  );

export const createTransitOrder = (body: TransitOrderInput) =>
  tenant<TransitOrder>("/transit-orders", { method: "POST", body });
export const updateTransitOrder = (
  id: string,
  body: Partial<TransitOrderInput>,
) => tenant<TransitOrder>(`/transit-orders/${id}`, { method: "PATCH", body });
export const submitTransitOrder = (id: string) =>
  tenant<TransitOrder>(`/transit-orders/${id}/submit-for-approval`, { method: "POST", body: {} });
export const withdrawTransitOrder = (id: string) =>
  tenant<TransitOrder>(`/transit-orders/${id}/withdraw-approval`, { method: "POST", body: {} });

/** The client has signed it. Saving its correction makes it the next version: a draft again, with its number. */
export const correctTransitOrder = (id: string, body: TransitOrderInput & { reason: string }) =>
  tenant<TransitOrder>(`/transit-orders/${id}/correct`, { method: "POST", body });
export const transitOrderSendDefaults = (id: string) =>
  tenant<PaperSendDefaults>(`/transit-orders/${id}/send-defaults`);
export const sendTransitOrder = (id: string, body: FilePaperSendInput) =>
  tenant<TransitOrder & { mail: PaperMail }>(`/transit-orders/${id}/send`, { method: "POST", body });
export const issueTransitOrder = (id: string) =>
  tenant<TransitOrder>(`/transit-orders/${id}/issue`, {
    method: "POST",
    body: {},
  });
export const signTransitOrder = (
  id: string,
  body: {
    signature_vault_id?: string;
    signed_by_name?: string;
    /** The day the client signed, `YYYY-MM-DD`; today when left out. */
    signed_at?: string;
  },
) => tenant<TransitOrder>(`/transit-orders/${id}/sign`, { method: "POST", body });
export const lodgeTransitOrder = (id: string, declaration_ref: string) =>
  tenant<TransitOrder>(`/transit-orders/${id}/lodge`, {
    method: "POST",
    body: { declaration_ref },
  });
export const cancelTransitOrder = (id: string, reason: string) =>
  tenant<TransitOrder>(`/transit-orders/${id}/cancel`, {
    method: "POST",
    body: { reason },
  });

/* ── Delivery notes(/delivery-notes) ── */
/**
 * The delivery note is a lifecycle document: DRAFT → ISSUED → DELIVERED (or
 * CANCELLED). The number is allocated at ISSUE, so a draft has `ref: null`.
 *
 * DELIVERED is the state that matters — it means somebody signed for the goods,
 * and it is the only thing that makes this document evidence rather than a
 * printout.
 */
export const DELIVERY_STATUSES = [
  "DRAFT",
  "ISSUED",
  "DELIVERED",
  "CANCELLED",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type DeliveryNoteLine = {
  delivery_note_line_id?: string;
  inventory_item_id?: string | null;
  /** What that stock item is called: the line's own words may say it otherwise. */
  stock_item_name?: string | null;
  label?: string | null;
  qty?: number | null;
  /**
   * Weight and marks (12749) — the substance of a note for a shipment handed
   * over as PACKAGES rather than as containers.
   *
   * On a sea file the manifest carries the identity of the goods and these stay
   * empty. On an air file they are the whole document: the weight is what the
   * consignee checks at the counter, and the marks identify the cartons the way
   * a number identifies a box.
   */
  gross_weight_kg?: number | null;
  marks?: string | null;
};

/**
 * A container on the note. Normally a pick from the file — a per-box unit
 * (`dossier_container_unit_id`) or, on a GROUPED file, the container LINE it
 * states ("3 × 40' HC", `dossier_container_line_id` + type + qty, 10708).
 * A hand-typed `container_no` is still allowed — boxes do turn up that were
 * never captured on the file.
 */
export type DeliveryNoteContainer = {
  delivery_note_container_id?: string;
  dossier_container_unit_id?: string | null;
  dossier_container_line_id?: string | null;
  container_type_code?: string | null;
  /** What the box is, as the document prints it: "40'HC". */
  container_type?: string | null;
  /** How many of the type this note hands over. 1 for a per-box unit. */
  qty?: number | null;
  container_no?: string | null;
  seal_no?: string | null;
  gross_weight_kg?: number | null;
  notes?: string | null;
  /** Why this box is going out again when a signed note already covers it. The
   *  API REQUIRES it in that case and refuses the save by container number. */
  redelivery_reason?: string | null;
};

/** A container on the FILE, as offered by the picker (10708: grouped lines
 *  as well as per-box units). `kind` says which shape the row is. */
export type AvailableContainer = {
  kind?: "unit" | "line";
  dossier_container_unit_id?: string | null;
  dossier_container_line_id?: string | null;
  container_no?: string | null;
  seal_no?: string | null;
  gross_weight_kg?: number | null;
  container_type_code?: string | null;
  container_type_en?: string | null;
  container_type_fr?: string | null;
  /** What the box is, as the document prints it: "40'HC". */
  container_type?: string | null;
  /** Line rows only: the un-numbered remainder of the line ("3" of 3 × 40HC). */
  qty?: number | null;
  /** Note numbers this box is already on. The UNION of the two below; kept
   *  because it is what this field has always meant. */
  already_on?: string[];
  /** Notes that have been SIGNED FOR. Putting the box on another note is a
   *  re-delivery and needs a reason — almost always it is a mis-click. */
  delivered_on?: string[];
  /** Notes that are out with a driver. A split load: normal, no reason needed. */
  issued_on?: string[];
};

/**
 * How much of a file has been delivered — derived from its notes, never stored.
 *
 * `outstanding` is NOT `total - delivered`: a box on an issued note is neither
 * delivered nor still to be sent, and counting it as outstanding is what puts a
 * second truck on the road for a container already on the first.
 */
export type DeliveryProgress = {
  total: number;
  delivered: number;
  in_transit: number;
  outstanding: number;
  complete: boolean;
  /** False for a service type that does not capture containers at all. */
  containerised: boolean;
  captures_containers: boolean;
  boxes: {
    kind: "unit";
    id: string;
    container_no: string | null;
    seal_no: string | null;
    container_type_code: string | null;
    container_type: string | null;
    state: "DELIVERED" | "IN_TRANSIT" | "OUTSTANDING";
    delivered_on_note: string | null;
    delivered_at: string | null;
    issued_on_note: string | null;
  }[];
  groups: {
    kind: "line";
    id: string;
    container_type_code: string | null;
    container_type: string | null;
    qty: number;
    delivered_qty: number;
    in_transit_qty: number;
    outstanding_qty: number;
  }[];
};

/** The file's signed notes in one list, once no container is left (DEL-10). */
export type FileDeliverySummary = {
  total: number;
  delivered: number;
  notes: {
    delivery_note_id: string;
    number: string | null;
    received_at: string | null;
    received_by_name: string | null;
    reservations: string | null;
    proof?: deliveryProof.Standing;
    containers: { container_no: string | null; seal_no: string | null; container_type: string | null; qty: number; redelivery_reason: string | null }[];
    lines: { label: string; qty: number }[];
  }[];
};

export type DeliveryNote = PaperTrail & {
  delivery_note_id: string;
  ref?: string | null;
  doc_number?: string | null;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  entity_id?: string | null;
  client_name?: string | null;
  entity_name?: string | null;
  /** How many containers it is for; none when its goods are in none. */
  container_count?: number | null;
  consignee?: string | null;
  city_zone?: string | null;
  contact_person?: string | null;
  /** The gate or a landmark, for the driver. */
  gate_note?: string | null;
  /** Where the goods actually went. `city_zone` is a routing bucket, not this. */
  address?: string | null;
  phone?: string | null;
  /** When the goods arrived — NOT `created_at`, which is when the note was raised. */
  delivery_date?: string | null;
  status: DeliveryStatus;
  /** The day it was first issued: a correction does not change it. */
  issued_at?: string | null;
  /** Who signed for the goods. The point of the whole document. */
  received_by_name?: string | null;
  received_at?: string | null;
  /** The client's own words at handover ("carton 3 crushed"). */
  reservations?: string | null;
  /** The scan of the note they signed, when it was filed. */
  signature_vault_id?: string | null;
  /** What shows that the client has the goods; null too for one confirmed before this was asked. */
  proof?: deliveryProof.Standing;
  /** Their message, when that is how the delivery was confirmed, and why there was no signed copy. */
  proof_vault_id?: string | null;
  proof_reason?: string | null;
  cancel_reason?: string | null;
  created_at?: string;
  /** On the list: how many of its FILE's containers are delivered. Null on a file with none. */
  containers_delivered?: { delivered: number; total: number } | null;
  /** Present on the detail read only. */
  lines?: DeliveryNoteLine[];
  containers?: DeliveryNoteContainer[];
  shipment_details?: ShipmentDetails | null;
  /** Whether the facts shown are the frozen copy or the live file. */
  shipment_details_source?: "SNAPSHOT" | "LIVE" | null;
  allowed_transitions?: DeliveryStatus[];
  paper?: PaperVersions;
  issue_blockers?: string[];
  /** On a draft: what its file has still to do before the goods leave. It is refused until then. */
  steps_left?: { code: string; label_fr: string; label_en?: string | null }[];
  /** The CEO let it through without them, and why. */
  let_through_at?: string | null;
  let_through_reason?: string | null;
  let_through_by_name?: string | null;
};

export type DeliveryNoteInput = {
  entity_id?: string;
  dossier_id?: string;
  /* `null` clears the field on an edit; an absent key leaves it alone. */
  consignee?: string | null;
  city_zone?: string | null;
  contact_person?: string | null;
  /** The gate or a landmark, for the driver. */
  gate_note?: string | null;
  address?: string | null;
  phone?: string | null;
  /** ISO `YYYY-MM-DD`. */
  delivery_date?: string | null;
  reservations?: string;
  /**
   * G23 — `inventory_item_id` was REQUIRED here, which is the dropped-line bug
   * stated in the type system: a hand-typed line could not even be expressed.
   * A line is its `label`; the stock link is optional. One of the two must be
   * present, and the server returns a field-keyed 422 naming the row if neither
   * is.
   */
  /* Weight and marks (12749) ride on the line, so a note for goods handed over
     as packages says what a container manifest would have said. */
  lines?: {
    inventory_item_id?: string | null;
    label?: string;
    qty?: number;
    gross_weight_kg?: number | null;
    marks?: string | null;
  }[];
  containers?: DeliveryNoteContainer[];
};

export type DeliverySummary = Record<DeliveryStatus | "TOTAL", number>;

export const listDeliveryNotes = (q?: Record<string, string>) =>
  tenant<DeliveryNote[]>(
    `/delivery-notes${q && Object.keys(q).length ? `?${new URLSearchParams(q)}` : ""}`,
  );
export const getDeliveryNote = (id: string, lang = langParam()) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}${lang ? `?lang=${lang}` : ""}`);
/** Counted in the database — the tiles must not count one loaded page. */
export const deliveryNoteSummary = () =>
  tenant<DeliverySummary>("/delivery-notes/summary");
/** The file's containers, for the picker that replaced the legacy paste box. */
export const availableContainers = (dossierId: string, excludeNoteId?: string) =>
  tenant<AvailableContainer[]>(
    `/delivery-notes/available-containers?${new URLSearchParams({
      dossier_id: dossierId,
      ...(excludeNoteId ? { exclude_note_id: excludeNoteId } : {}),
    })}`,
  );
/** How much of a file has been delivered. Derived from the notes on it. */
/** Null while a container is left. */
export const deliverySummary = (dossierId: string) =>
  tenant<FileDeliverySummary | null>(`/delivery-notes/file-summary?${new URLSearchParams({ dossier_id: dossierId })}`);
export const deliveryProgress = (dossierId: string) =>
  tenant<DeliveryProgress>(
    `/delivery-notes/progress?${new URLSearchParams({ dossier_id: dossierId })}`,
  );
/**
 * A create body prefilled from the file — same contract as
 * `transitOrderPrefill`, and the containers are why it earns its keep.
 *
 * A file with twelve boxes returns twelve `containers` entries carrying the
 * container and seal numbers, picked BY ID so the note stays pointed at the box
 * on the file rather than at a copy of its number.
 *
 * `inferred` names the two the file ANSWERS BUT DOES NOT STATE: the consignee
 * and the gate contact both come from the client on the file, which is right on
 * nine notes in ten and has to be checked on the tenth. The form shows those as
 * "suggested — check it" rather than as facts.
 *
 * `file` is what the form displays read-only above the inputs — the entity, the
 * service, the transport reference, the route. It also decides the SHAPE of the
 * form: `captures_containers` for the manifest, `captures_cargo` for packages,
 * neither for a retainer that hands nothing over.
 */
export const deliveryNotePrefill = (dossierId: string) =>
  tenant<Prefill<DeliveryNoteInput> & { file: PrefillFile }>(
    `/delivery-notes/prefill?${new URLSearchParams({ dossier_id: dossierId })}`,
  );

export const createDeliveryNote = (body: DeliveryNoteInput) =>
  tenant<DeliveryNote>("/delivery-notes", { method: "POST", body });
export const updateDeliveryNote = (id: string, body: Partial<DeliveryNoteInput> & { unlock_reason?: string }) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}`, { method: "PATCH", body });
export const deliveryNoteHistory = (id: string) => tenant<PaperEvent[]>(`/delivery-notes/${id}/history`);
export const submitDeliveryNote = (id: string) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}/submit-for-approval`, { method: "POST", body: {} });
export const withdrawDeliveryNote = (id: string) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}/withdraw-approval`, { method: "POST", body: {} });
/** The CEO's alone: it may leave before the steps of its file are done. */
export const letDeliveryNoteThrough = (id: string, reason: string) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}/let-through`, { method: "POST", body: { reason } });
export const deliveryNoteSendDefaults = (id: string) =>
  tenant<PaperSendDefaults>(`/delivery-notes/${id}/send-defaults`);
export const sendDeliveryNote = (id: string, body: FilePaperSendInput) =>
  tenant<DeliveryNote & { mail: PaperMail }>(`/delivery-notes/${id}/send`, { method: "POST", body });
export const issueDeliveryNote = (id: string) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}/issue`, { method: "POST", body: {} });
export const confirmDelivery = (
  id: string,
  body: {
    received_by_name: string;
    received_at?: string;
    reservations?: string;
    /** How it was confirmed, and what that takes: the signed copy, their message, or the reason there is neither. */
    proof: deliveryProof.Proof;
    signature_vault_id?: string;
    message_vault_id?: string;
    reason?: string;
  },
) => tenant<DeliveryNote>(`/delivery-notes/${id}/deliver`, { method: "POST", body });
/** The copy the client signed, for a note already delivered without it. */
export const addSignedDeliveryNote = (id: string, body: { signature_vault_id: string; received_by_name?: string; reservations?: string }) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}/signed-copy`, { method: "POST", body });
export const cancelDeliveryNote = (id: string, reason: string) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}/cancel`, {
    method: "POST",
    body: { reason },
  });
/** It is signed. Saving its correction makes it the next version: a draft again, with its number. */
export const correctDeliveryNote = (id: string, body: DeliveryNoteInput & { reason: string }) =>
  tenant<DeliveryNote>(`/delivery-notes/${id}/correct`, { method: "POST", body });

/* ── Service taxonomy (/service-types) ────────────────────────────────────────
 * "Services as DATA, not code" (0310_operations.sql:7). Had no module until
 * 2026-08-01, so a fresh tenant could not define its own services — and because
 * milestone templates hang off a service type, could not have milestone chains
 * either. `has_active_template` is surfaced because a service type without one
 * silently yields dossiers with no milestones.
 */
/**
 * The shape of a public quote enquiry for a service.
 *
 * Kept in step with ENQUIRY_SHAPE in src/modules/operations/service_type/
 * service_type.validator.js. It is AUTHORED here rather than derived from the
 * key, unlike the transport mode: a mode decides a glyph, and this decides which
 * fields a stranger must fill before a quote form will let them continue.
 */
export type EnquiryShape = "ROUTE" | "STORAGE" | "NONE";

export const ENQUIRY_SHAPES: { value: EnquiryShape; label: string }[] = [
  { value: "ROUTE", label: "From somewhere to somewhere" },
  { value: "STORAGE", label: "A place and a duration" },
  { value: "NONE", label: "No movement to describe" },
];

/** What a service's usual duration is counted in. */
export const DURATION_BASES = ["WORKING_DAYS", "CALENDAR_DAYS", "MONTHS"] as const;
export type DurationBasis = (typeof DURATION_BASES)[number];

export type ServiceType = {
  service_type_id: string;
  key: string;
  name_fr: string;
  name_en?: string | null;
  territory?: string | null;
  /** What a public quote enquiry must ask for this service (migration 12774).
   *  ROUTE | STORAGE | NONE, defaulting to ROUTE server-side. */
  enquiry_shape?: EnquiryShape | null;
  /** The quote form's card (14300): SEA, AIR, RAIL, ROAD, STORAGE, CUSTOMS or
   *  OTHER. Defaults to the key's reading; the tenant corrects it here. */
  transport_mode?: string | null;
  /** The Incoterms 2020 codes a request for this service may use (14300). */
  incoterms?: string[] | null;
  is_system?: boolean;
  is_active?: boolean;
  created_at?: string | null;
  template_versions?: number;
  has_active_template?: boolean;
  /** The two characters that close this service's operation-file references
   *  (`SM` in `SL7Z3K9QW2M4XBSM`). Frozen once a file has used it. */
  ops_reference_code?: string | null;
  /* The scheduling horizon (0650 / seed 9091). Carried by `st.*` and always has
   * been; declared here so the chain editor can show what a stage's WEIGHT means
   * in days — "FEASIBILITY 5% ≈ 2 of 45" — instead of leaving the operator to do
   * the arithmetic while repartitioning (meeting 7, 01:58:19). */
  default_duration_days?: number | null;
  duration_basis?: DurationBasis | null;
  is_open_ended?: boolean | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
export type ServiceTypeInput = {
  key?: string;
  name_fr?: string;
  name_en?: string | null;
  territory?: string | null;
  enquiry_shape?: EnquiryShape;
  transport_mode?: string;
  incoterms?: string[];
  is_active?: boolean;
  ops_reference_code?: string;
  default_duration_days?: number;
  duration_basis?: DurationBasis;
};
// Kept in step with TERRITORY in src/modules/operations/service_type/
// service_type.validator.js — the seeded service types (9080) use the last
// three, and a picker that cannot offer them makes those rows uneditable.
export const TERRITORIES = [
  "INTERNATIONAL_IMPORT",
  "INTERNATIONAL_EXPORT",
  "DOMESTIC_INLAND",
  "CROSS_BORDER",
  "TRANSIT_HINTERLAND",
  "PORT_AIRPORT_ZONE",
  "END_TO_END_INTERNATIONAL",
  "OTHER",
] as const;

export const listServiceTypes = (
  opts: { q?: string; includeInactive?: boolean } = {},
) => {
  const p = new URLSearchParams();
  if (opts.q) p.set("q", opts.q);
  if (opts.includeInactive) p.set("includeInactive", "1");
  const qs = p.toString();
  return tenant<ServiceType[]>(`/service-types${qs ? `?${qs}` : ""}`);
};
export const createServiceType = (body: ServiceTypeInput) =>
  tenant<ServiceType>("/service-types", { method: "POST", body });
export const updateServiceType = (id: string, body: ServiceTypeInput) =>
  tenant<ServiceType>(`/service-types/${id}`, { method: "PATCH", body });
/** Deactivates, not deletes — dossiers reference service types by FK. */
export const archiveServiceType = (id: string) =>
  tenant<ServiceType>(`/service-types/${id}`, { method: "DELETE" });

/* ── Service type 360° — every collection returned defaults to [] for a brand
 * new service type, and money keys arrive masked (`money.masked`) for callers
 * without finance visibility (MOD-09). Mirrors the party-360 shape. */
/**
 * A stage as the service-type 360 inlines it (`service_type.repo
 * .templatesWithStages`).
 *
 * Optional where the `jsonb_build_object` emits SQL NULL for an unset column.
 */
export type ServiceTypeTemplateStage = {
  stage_id: string;
  stage_seq: number | string;
  code: string;
  label_fr: string;
  label_en?: string | null;
  default_offset_days: number;
  weight?: number | null;
  owner_tier?: OwnerTier | null;
  is_anchor?: boolean | null;
  is_target_lock?: boolean | null;
  is_client_visible?: boolean | null;
  is_optional?: boolean | null;
  chain_segment?: string | null;
  cadence?: Cadence | null;
  required_evidence_doc_type?: string | null;
  auto_advance_on_event?: string | null;
  is_system?: boolean | null;
  system_code?: string | null;
};
export type ServiceTypeTemplate = {
  milestone_template_id: string;
  version: number;
  is_active: boolean;
  created_at?: string;
  stages: ServiceTypeTemplateStage[];
};
export type ServiceTypeDictionaryItem = {
  dictionary_item_id: string;
  code: string;
  label_fr: string;
  label_en?: string | null;
  category: "disbursement" | "service" | "overhead" | "asset" | "other";
  is_disbursement: boolean;
  is_billable: boolean;
  default_price?: number | string | null;
  currency?: string | null;
  shipping_line?: string | null;
  service_type_key?: string | null;
  /**
   * The lowest bundle this line belongs to, from service_type_dictionary_item
   * (0630). Nested: BASIC ⊆ ADVANCED ⊆ FULL, so a line tagged BASIC surfaces at
   * every tier and a FULL one only at FULL. Present on SCOPED rows only — the
   * "applies to any service" bucket has no tier because it is not scoped to
   * this service at all.
   */
  tier?: "BASIC" | "ADVANCED" | "FULL" | null;
  is_active: boolean;
};
export type ServiceTypeDossierRow = {
  dossier_id: string;
  ref: string;
  title?: string | null;
  status: string;
  created_at?: string;
  client_id?: string | null;
  client_name?: string | null;
  /** The posted invoices less their credit notes. Null when finance is masked, and
   *  when the file is billed in more than one currency (no single total exists
   *  then: `billed_mixed`). */
  billed_ttc: number | string | null;
  billed_currency?: string | null;
  billed_mixed?: boolean | null;
  milestone_total: number;
  milestone_done: number;
  current_milestone?: string | null;
  /** The same stage's English name (OUT-3); `stageLabel()` picks between them. */
  current_milestone_en?: string | null;
};
export type ServiceTypeMoneyRollup = {
  planned: {
    currency: string;
    planned_total: number | string;
    planned_disbursement: number | string;
  }[];
  billed: {
    currency: string;
    billed_ttc: number | string;
    revenue_ht: number | string;
    invoice_count: number;
  }[];
  actual_total: number;
  masked: boolean;
};
export type ServiceTypeDossier = {
  service_type: ServiceType;
  stats: {
    dossiers_total: number;
    dossiers_open: number;
    dossiers_in_progress: number;
    dossiers_completed: number;
    dossiers_cancelled: number;
    template_versions: number;
    active_template_version: number | null;
    dictionary_items: number;
    /** Open and in-progress files with no milestone chain (D6). */
    files_without_chain?: number;
  };
  readiness: {
    has_active_template: boolean;
    active_template_version: number | null;
    has_dictionary_line: boolean;
    /** A service type with no published detail form produces files that capture
     *  nothing beyond client and carrier — the same trap as a missing milestone
     *  template, surfaced in the same banner. */
    has_active_field_set: boolean;
    active_field_set_version: number | null;
    ever_used: boolean;
    /** null when finance is masked — the UI should not imply "no revenue" from a masked view. */
    ever_billed: boolean | null;
  };
  templates: ServiceTypeTemplate[];
  dictionary_items: ServiceTypeDictionaryItem[];
  dictionary_items_generic: ServiceTypeDictionaryItem[];
  dossiers: ServiceTypeDossierRow[];
  dossiers_more: number;
  /** FINAL invoices are no longer here: they are one of the nine blocks the
   *  Commercial tab pages server-side. `money` stays, because
   *  the header's Billed tile reads it. */
  money: ServiceTypeMoneyRollup;
  /** The shipment/service-detail form (0660): every version, plus the fields of
   *  whichever one is live. */
  field_sets?: ServiceTypeFieldSet[];
  field_set?: (ServiceTypeFieldSet & { fields: ServiceTypeField[] }) | null;
  containers?: { captures_containers: boolean };
};

export const getServiceTypeDossier = (id: string) =>
  tenant<ServiceTypeDossier>(`/service-types/${id}/360`);

/* ── The Commercial tab ────────────────────────────────────────────────────
 *
 * Eleven money blocks, each PAGED SERVER-SIDE at 25 and fetched only when the
 * sub-tab holding it opens. None of them rides the /360 payload: a service
 * type sold for three years carries thousands of invoices, and "25 most
 * recent, 4,117 not listed" is a sentence telling the reader the screen cannot
 * answer their question.
 *
 * Two endpoints. `getServiceTypeCommercial` is the summary the strip and the
 * per-block subtotals draw from, and it says which blocks this caller may open
 * at all. The rows come from `/commercial/:block`, which `useListPaged` calls
 * directly because it already builds `?limit=&offset=` and reads the true
 * total off `X-Total-Count`.
 *
 * A figure can arrive as a string: Postgres `numeric` comes back as a string
 * through the row queries and as a JSON number through the summary's
 * `json_build_object`. Both are real, so every money field is typed for both
 * and goes through `money()` / `Number()` rather than being trusted as one.
 */
export type CommercialBlock =
  | "quotations"
  | "proforma"
  | "extra_charges"
  | "invoices"
  | "credit_notes"
  | "collections"
  | "costings"
  | "cash_requests"
  | "supplier_invoices";

export type CommercialGroup = "sell" | "bill" | "spend";

/** Postgres numeric: a JSON number from the summary, a string from a row. */
export type Money = number | string;

/** One per-currency subtotal row. The columns differ per block, so the shape
 *  is open beyond the currency every one of them carries. */
export type CommercialTotal = { currency: string } & Record<string, Money | null>;

/** A tile on the strip. `allowed: false` means refused, never zero — the two
 *  look identical on a tile and mean opposite things. */
export type CommercialTile = {
  allowed: boolean;
  xaf: number | null;
  count?: number | null;
  by_currency: CommercialTotal[];
};

export type ServiceTypeCommercial = {
  blocks: {
    block: CommercialBlock;
    group: CommercialGroup;
    allowed: boolean;
    /** The module whose `view` grant opens it; null for the ungated one. */
    gate: string | null;
  }[];
  /** Per-currency subtotals, or null where the caller may not read the block. */
  totals: Record<CommercialBlock, CommercialTotal[] | null>;
  actual_xaf: number | null;
  /** The currency every tile's `xaf` figure is in: the company's base (X-06). */
  base_currency?: string;
  kpis: {
    quoted: CommercialTile;
    win_rate: {
      allowed: boolean;
      /** Null when nothing has been decided yet, which is not a loss rate. */
      percent: number | null;
      won: number | null;
      decided: number | null;
    };
    planned: CommercialTile;
    actual: CommercialTile;
    billed_net: CommercialTile;
    margin: { allowed: boolean; percent: number | null };
  };
  finance_visibility: boolean;
};

export const getServiceTypeCommercial = (id: string) =>
  tenant<ServiceTypeCommercial>(`/service-types/${id}/commercial`);

/** The path `useListPaged` pages through for one block's rows. */
export const serviceTypeCommercialPath = (id: string, block: CommercialBlock) =>
  `/service-types/${id}/commercial/${block}`;

/* The nine row shapes. Every one carries `row_id` — the server aliases each
 * table's own primary key to it so one component can render all nine. */
type CommercialRowBase = {
  row_id: string;
  dossier_id?: string | null;
  dossier_ref?: string | null;
  created_at?: string;
};
export type CommercialQuotationRow = CommercialRowBase & {
  doc_number?: string | null; status: string; currency: string;
  total_ht: Money; total_ttc: Money; margin_percent?: Money | null;
  valid_until?: string | null; client_name?: string | null;
};
export type CommercialProformaRow = CommercialRowBase & {
  doc_number?: string | null; status: string; currency: string;
  service_ht: Money; total_ttc: Money; payment_due_on?: string | null;
  client_name?: string | null;
};
export type CommercialExtraChargeRow = CommercialRowBase & {
  shipping_line?: string | null; container_variant?: string | null;
  free_days?: number | null; out_of_port_on?: string | null;
  total_amount: Money; currency: string;
};
export type CommercialInvoiceRow = CommercialRowBase & {
  doc_number?: string | null; status: string; currency: string;
  service_ht: Money; disbursement_total: Money; vat_total: Money; total_ttc: Money;
  paid: Money; outstanding: Money;
  payment_due_on?: string | null; client_name?: string | null;
};
export type CommercialCreditNoteRow = CommercialRowBase & {
  doc_number?: string | null; status: string; currency: string;
  service_ht: Money; total_ttc: Money; client_name?: string | null;
};
export type CommercialCollectionRow = CommercialRowBase & {
  amount: Money; method: string; received_on?: string | null; status: string;
  invoice_id: string; invoice_number?: string | null; currency: string;
  client_name?: string | null;
};
export type CommercialCostingRow = CommercialRowBase & {
  doc_number?: string | null; status: string; currency: string;
  margin_percent?: Money | null; exchange_rate_to_xaf?: Money | null;
  planned_total: Money; planned_disbursement: Money; client_name?: string | null;
};
export type CommercialCashRequestRow = CommercialRowBase & {
  doc_number?: string | null; status: string; currency: string;
  amount: Money; amount_xaf: Money; disbursed: Money; justified: Money;
};
export type CommercialSupplierInvoiceRow = CommercialRowBase & {
  doc_number?: string | null; supplier_ref?: string | null; status: string;
  currency: string; amount_ht: Money; vat_total: Money; wht_total: Money;
  amount_ttc: Money; due_on?: string | null; supplier_name?: string | null;
};

/** Block → the row shape its endpoint returns. */
export type CommercialRowMap = {
  quotations: CommercialQuotationRow;
  proforma: CommercialProformaRow;
  extra_charges: CommercialExtraChargeRow;
  invoices: CommercialInvoiceRow;
  credit_notes: CommercialCreditNoteRow;
  collections: CommercialCollectionRow;
  costings: CommercialCostingRow;
  cash_requests: CommercialCashRequestRow;
  supplier_invoices: CommercialSupplierInvoiceRow;
};

/* ── The tier matrix (ST-360 → Dictionary) ─────────────────────────────────
 * `tier` is the LOWEST bundle a line appears in: the sets nest, so moving a
 * line to BASIC makes every ADVANCED and FULL costing pull it too. PUT is an
 * upsert, so "add this line at Basic" and "move it from Full to Basic" are the
 * same call. DELETE unlinks the line from this service — it never deletes the
 * catalogue row, which stays available to every other service. */
/** The three nested bundles. Mirrors `Tier` in masterdata-api (the dictionary
 *  side of the same join) — declared here so this module has no cross-import
 *  just for a string union. */
export type Tier = "BASIC" | "ADVANCED" | "FULL";
export type ServiceTypeTierLink = {
  service_type_id: string;
  dictionary_item_id: string;
  tier: Tier;
  sort_order?: number;
};
export const setServiceTypeDictionaryTier = (
  serviceTypeId: string,
  itemId: string,
  tier: Tier,
) =>
  tenant<ServiceTypeTierLink>(
    `/service-types/${serviceTypeId}/dictionary/${itemId}`,
    {
      method: "PUT",
      body: { tier },
    },
  );
export const removeServiceTypeDictionaryTier = (
  serviceTypeId: string,
  itemId: string,
) =>
  tenant<ServiceTypeTierLink>(
    `/service-types/${serviceTypeId}/dictionary/${itemId}`,
    { method: "DELETE" },
  );

/* ── Places (/geo-places) — the verified place catalogue behind every location
      field on a file: POL/POD, airports, inland terminals, custody sites ──── */

/** The place kinds migration 0674 allows. Ordered as the picker groups them:
 *  freight infrastructure first, then places people live, then doors. */
export const PLACE_KINDS = [
  "SEAPORT",
  "AIRPORT",
  "TERMINAL",
  "RAIL_TERMINAL",
  "BORDER_POST",
  "WAREHOUSE",
  "INLAND",
  "CITY",
  "ADDRESS",
  "OTHER",
] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** Human labels — never render the SCREAMING_ENUM (FRONTEND_GUIDE §5). */
export const PLACE_KIND_LABEL: Record<PlaceKind, string> = {
  SEAPORT: "Seaport",
  AIRPORT: "Airport",
  TERMINAL: "Terminal",
  RAIL_TERMINAL: "Rail terminal",
  BORDER_POST: "Border post",
  WAREHOUSE: "Warehouse",
  INLAND: "Inland point",
  CITY: "City",
  ADDRESS: "Address",
  OTHER: "Other",
};

export type GeoPlace = {
  geo_place_id: string;
  /** Normalised lookup key. The dossier stores `name`; this is what matches it. */
  query_key?: string | null;
  name: string;
  country?: string | null;
  region?: string | null;
  kind?: string | null;
  /** UN/LOCODE where the place has one — CMDLA, NLRTM, SGSIN. */
  unlocode?: string | null;
  /** The library's facts about a port or an airport (15740). */
  iata?: string | null;
  icao?: string | null;
  official_name?: string | null;
  city?: string | null;
  other_names?: string[] | null;
  traffic_rank?: number | null;
  /** The provider's formatted address, or (for airports) the IATA code line. */
  formatted?: string | null;
  latitude: string | number;
  longitude: string | number;
  source?: string | null;
  provenance?: string | null;
  confidence?: string | number | null;
  /** True when this is a point NEAR the real place, agreed as a stand-in. */
  is_reference_point?: boolean | null;
  is_active?: boolean | null;
  /** When a human last confirmed it. Null = it arrived by background geocoding. */
  verified_at?: string | null;
  resolved_at?: string | null;
};

/**
 * A provider candidate. NOT a place yet — nothing is stored until the operator
 * confirms it, and the confirm call re-fetches the coordinate from the provider
 * rather than trusting anything here.
 */
export type PlaceSuggestion = {
  provider_place_id: string;
  name: string;
  formatted?: string | null;
  country?: string | null;
  region?: string | null;
  latitude: number;
  longitude: number;
  kind?: string | null;
  result_type?: string | null;
  confidence?: number | null;
};

/** Why a worldwide search returned nothing — each one a different action. */
export type PlaceProviderStatus =
  | "NOT_REQUESTED"
  | "OK"
  | "NO_KEY"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "UNAUTHORISED"
  | "PROVIDER_ERROR"
  | "QUERY_TOO_SHORT";

export type PlaceSearchResult = {
  places: GeoPlace[];
  /** The catalogue already holds an exact match, so no provider call is offered. */
  has_exact: boolean;
  provider: {
    requested: boolean;
    status: PlaceProviderStatus;
    /** Operator-facing sentence, composed server-side so there is one copy. */
    message?: string | null;
    results: PlaceSuggestion[];
  };
};

/** The legacy list, still used by `SearchSelect` callers outside operations. */
export const listGeoPlaces = (q?: string) =>
  tenant<GeoPlace[]>(`/geo-places${q ? `?q=${encodeURIComponent(q)}` : ""}`);

/**
 * Search the catalogue, and — only when `provider` is true — ask Geoapify for
 * what it does not hold.
 *
 * `provider` is opt-in on purpose. Typing must never spend provider quota, and
 * the decision to search the whole world should be one a person made.
 */
export const searchGeoPlaces = (params: {
  q?: string;
  country?: string;
  kind?: PlaceKind[];
  limit?: number;
  provider?: boolean;
}) => {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.country) qs.set("country", params.country);
  (params.kind || []).forEach((k) => qs.append("kind", k));
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.provider) qs.set("provider", "true");
  const query = qs.toString();
  return tenant<PlaceSearchResult>(
    `/geo-places/search${query ? `?${query}` : ""}`,
  );
};

/** The kinds the port and airport library holds, and so the ones with a starter list. */
const LIBRARY_KINDS: PlaceKind[] = ["SEAPORT", "AIRPORT"];
const starters = new Map<string, Promise<GeoPlace[]>>();

/**
 * The 200 busiest ports of these kinds, held for the visit so a port field
 * answers before the server does (PRT-02). Empty for any other field. The app
 * reloads when LIVE and TEST are switched, which is what keeps one's ids out of
 * the other's forms.
 */
export function starterPlaces(kinds: PlaceKind[] | undefined): Promise<GeoPlace[]> {
  if (!kinds?.length || !kinds.every((k) => LIBRARY_KINDS.includes(k))) return Promise.resolve([]);
  const key = [...kinds].sort().join(",");
  const held = starters.get(key);
  if (held) return held;
  const asked = tenant<GeoPlace[]>(`/geo-places/starter?${kinds.map((k) => `kind=${k}`).join("&")}`)
    .then((rows) => (Array.isArray(rows) ? rows : []))
    .catch(() => {
      // class D, best-effort: without the starter list the search still answers.
      starters.delete(key);
      return [];
    });
  starters.set(key, asked);
  return asked;
}

/** Tests only: forget the starter lists. */
export const forgetStarterPlaces = () => starters.clear();

/**
 * Cache a suggestion the operator confirmed, and get back the real place.
 *
 * Carries no coordinate: the server re-queries the provider and uses ITS answer,
 * so a coordinate cannot be forged into the catalogue with a provider's name on
 * it. `query` therefore has to be the same text the suggestion came from.
 */
export const confirmGeoPlace = (body: {
  query: string;
  provider_place_id: string;
  country?: string;
  kind?: PlaceKind;
  is_reference_point?: boolean;
}) => tenant<GeoPlace>("/geo-places/confirm", { method: "POST", body });

export const createGeoPlace = (body: {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  region?: string;
  kind?: PlaceKind;
  formatted?: string;
  unlocode?: string;
  is_reference_point?: boolean;
}) => tenant<GeoPlace>("/geo-places", { method: "POST", body });

/* ── Milestones(/milestones) — templates + per-dossier instances ── */

/**
 * Who a stage's delay is charged to when it slips.
 *
 * NO LONGER A UNION OF FIVE. Meeting 7 (1 Oct 2026), 01:57:20 — the owner reached
 * the dropdown and found it closed: "we should have the possibility of adding …
 * a configurations button that will permit us to create new milestone owner
 * categories". The values now live in the tenant's `milestone_owner` registry
 * (14400 / seed 90998), so the TYPE is an owner CODE and the labels come from the
 * registry at runtime — `useMilestoneOwners()` in lib/milestone-owners.
 *
 * Kept as a named alias rather than replaced by `string` so every call site that
 * means "an owner code" still says so, and so this comment is where someone
 * looking for the old enum lands.
 */
export type OwnerTier = string;

/** One row of the tenant's milestone-owner registry (14400). */
export type MilestoneOwner = {
  owner_id: string;
  code: string;
  /** English label. */
  name: string;
  /** French label; falls back to `name` when a tenant has not set one. */
  name_fr?: string | null;
  /** True when this owner is US — the only flag the attribution split reads. */
  is_internal: boolean;
  description?: string | null;
  sort_order?: number;
  /** Shipped with the product: renameable and deactivatable, never deletable. */
  is_system?: boolean;
  is_active?: boolean;
};

/**
 * The shipped five, as a LAST-RESORT label map.
 *
 * Not the source of truth any more — the registry is — but a screen that renders
 * an owner before its fetch resolves, or renders a code from a closed file whose
 * owner row a tenant has since deleted, should say "Internal ops" rather than
 * "INTERNAL". `ownerLabelFrom` below is what call sites use; this is its floor.
 */
export const OWNER_TIER_LABEL: Record<string, string> = {
  INTERNAL: "Internal ops",
  CARRIER: "Carrier",
  TERMINAL: "Terminal / port",
  AUTHORITY: "Authority",
  CLIENT: "Client",
};

/**
 * The whole registry, in the running order the dropdown shows — deactivated rows
 * included.
 *
 * There is deliberately no active-only variant. A stage can hold an owner a
 * tenant has switched off, and a closed milestone's `attributed_to` can too, so a
 * caller with only the active rows has no NAME for those codes and renders the
 * stored code. `useMilestoneOwners` filters for a picker; everything else wants
 * every row.
 */
export const listAllMilestoneOwners = () =>
  tenant<MilestoneOwner[]>("/milestone-owners?limit=200");

export const createMilestoneOwner = (body: {
  code: string;
  name: string;
  name_fr?: string | null;
  is_internal?: boolean;
  description?: string | null;
  sort_order?: number;
}) => tenant<MilestoneOwner>("/milestone-owners", { method: "POST", body });

/** `code` is deliberately not patchable — see milestone_owner.repo. */
export const updateMilestoneOwner = (
  id: string,
  body: Partial<Omit<MilestoneOwner, "owner_id" | "code" | "is_system">>,
) => tenant<MilestoneOwner>(`/milestone-owners/${id}`, { method: "PATCH", body });

/** A system row refuses to delete (422) and a referenced one too (409). */
export const deleteMilestoneOwner = (id: string) =>
  tenant<{ deleted: boolean }>(`/milestone-owners/${id}`, { method: "DELETE" });

/**
 * The label for an owner code, in the reader's language where the tenant set one.
 *
 * Falls back, in order: the registry row, the shipped label map, the code itself.
 * Never returns an empty string — an unlabelled owner column reads as a bug.
 */
export const ownerLabelFrom = (
  owners: MilestoneOwner[] | null | undefined,
  code?: string | null,
  lang?: string,
): string => {
  if (!code) return "—";
  const row = (owners || []).find((o) => o.code === code);
  if (row) {
    const fr = String(lang || "").toLowerCase().startsWith("fr");
    return (fr ? row.name_fr || row.name : row.name) || code;
  }
  return OWNER_TIER_LABEL[code] ? trc(OWNER_TIER_LABEL[code], "owner") : code;
};

export const CADENCES = [
  "DAILY",
  "WEEKLY",
  "MONTHLY",
  "QUARTERLY",
  "ANNUAL",
] as const;
export type Cadence = (typeof CADENCES)[number];
export const cadenceLabel = (c: Cadence) => tr(c.charAt(0) + c.slice(1).toLowerCase());

/**
 * One stage a service opens its files with. `weight` is its share of the time of its
 * part of the work, which always totals 100.
 */
export type MilestoneStage = {
  stage_id?: string;
  stage_seq?: number;
  code: string;
  label_fr: string;
  label_en?: string | null;
  default_offset_days?: number | null;
  weight?: number | null;
  owner_tier?: OwnerTier | null;
  is_anchor?: boolean;
  is_target_lock?: boolean;
  is_client_visible?: boolean;
  is_optional?: boolean;
  /** A delivery note of the file is refused until it is done. */
  is_before_goods_leave?: boolean;
  is_clearance_start?: boolean;
  is_clearance_end?: boolean;
  chain_segment?: string | null;
  cadence?: Cadence | null;
  required_evidence_doc_type?: string | null;
  auto_advance_on_event?: string | null;
  is_system?: boolean;
  system_code?: string | null;
};

/** The stages a service opens its files with. A file gets its own copy of them. */
export type MilestoneTemplate = {
  milestone_template_id: string;
  service_type_id?: string | null;
  service_type_code?: string | null;
  service_type_name_en?: string | null;
  service_type_name_fr?: string | null;
  /** In order. */
  stages?: MilestoneStage[];
};

/** The stages of every service that has some. */
export const listServiceStages = () => tenant<MilestoneTemplate[]>("/milestones/templates?limit=200");

/**
 * Change the stages a service opens its files with: the whole list, in order. `seen`
 * is the first stage of the list on screen, so that somebody else's change is never
 * overwritten unseen (STAGES_CHANGED).
 */
export const saveServiceStages = (serviceTypeId: string, body: { stages: MilestoneStage[]; seen: string | null }) =>
  tenant<MilestoneTemplate & { open_files_renamed: number }>(`/milestones/services/${serviceTypeId}/stages`, { method: "PUT", body });

/** The stages a service came with, to go back to. */
export const milestoneSystemDefault = (serviceTypeId: string) =>
  tenant<MilestoneStage[]>(`/milestones/system-default/${serviceTypeId}`);
/**
 * One milestone on a dossier.
 *
 * THE THREE DATES are the shape everything else here follows: `baseline_due` is
 * frozen at instantiation and is the yardstick variance is measured against;
 * `planned_due` is the commitment the client was given; `forecast_due` is what
 * we actually believe. They diverge on purpose — a delay moves the commitment,
 * an early finish moves only the forecast.
 */
/** A document of the file that a stage can be completed with. */
export type StageDocument = {
  doc_id: string;
  type_code: string | null;
  type_name_en: string | null;
  type_name_fr: string | null;
  name: string | null;
  created_at: string;
  /** Given to the stage by somebody, not only found on the file. */
  linked?: boolean;
};

export type MilestoneInstance = {
  milestone_instance_id: string;
  dossier_id: string;
  code?: string;
  label?: string;
  label_fr?: string;
  label_en?: string | null;
  status: string;
  stage_seq?: number;
  due_date?: string | null;
  baseline_due?: string | null;
  planned_due?: string | null;
  forecast_due?: string | null;
  completed_at?: string | null;
  health?: string | null;
  owner_tier?: OwnerTier | null;
  weight?: number | null;
  /** The part of the chain it belongs to; most services have one, MAIN. */
  chain_segment?: string | null;
  /** How often its work comes back: such a stage has no date and is never late. */
  cadence?: Cadence | null;
  is_anchor?: boolean;
  is_target_lock?: boolean;
  /** Its date is one somebody gave the client, not one the app worked out. */
  is_promised?: boolean;
  is_client_visible?: boolean;
  is_ad_hoc?: boolean;
  variance_hours?: number | null;
  attributed_to?: OwnerTier | null;
  cause_reason_code?: string | null;
  required_evidence_doc_type?: string | null;
  /** The document this stage is completed with, as the company names it. */
  required_document?: { code: string; ref_id: string | null; name_en: string | null; name_fr: string | null } | null;
  /** The one it has: given to it, or already on the file under that type. */
  document?: StageDocument | null;
  /** The client may open the document given to it from their portal, while they see the stage. */
  document_shown_to_client?: boolean;
  /** Why it was completed without its document. */
  evidence_missing_reason?: string | null;
  /** The event that completes it by itself. */
  auto_advance_on_event?: string | null;
  reopen_reason?: string | null;
  /** Dedicated client-safe copy rendered by anonymous shipment tracking. */
  public_location?: string | null;
  public_stage_reference?: string | null;
  public_progress_note?: string | null;
  /** The stage's note while only the team reads it; shown to the client it is the one above. */
  team_note?: string | null;
  /** The empty container that comes back at this stage; null on every other one. */
  way_back?: {
    /** The days agreed with the shipping line, once somebody has typed them. */
    days: number | null;
    left_on: string | null;
    abroad: boolean;
    last_free_day: string | null;
  } | null;
};

/** A stage somebody took off a file, and why. It can be put back. */
export type StageTakenOff = {
  milestone_instance_id: string;
  code?: string;
  label_fr?: string;
  label_en?: string | null;
  reason: string;
  taken_off_at: string;
  taken_off_by_name: string | null;
};

/** Health of an open milestone against its commitment (milestone.schedule). */
export const MILESTONE_HEALTH_LABEL: Record<string, string> = {
  OK: "On Plan",
  DUE: "Due Soon",
  AT_RISK: "At Risk",
  DELAYED: "Late",
  BREACH_FORECAST: "Promised Date Missed",
  DONE: "Done",
  BLOCKED: "Blocked",
};

export const milestoneHealthTone = (
  health?: string | null,
): "ok" | "warn" | "bad" | "orange" | "mute" => {
  switch (String(health || "").toUpperCase()) {
    case "DONE":
      return "ok";
    case "DUE":
      return "warn";
    case "AT_RISK":
      return "orange";
    case "DELAYED":
    case "BREACH_FORECAST":
      return "bad";
    case "BLOCKED":
      return "mute";
    default:
      return "ok";
  }
};

export const stagesTakenOff = (dossierId: string) =>
  tenant<StageTakenOff[]>(`/milestones/dossier/${dossierId}/taken-off`);
export const takeStageOff = (id: string, reason: string) =>
  tenant<StageTakenOff>(`/milestones/${id}/take-off`, { method: "POST", body: { reason } });
export const putStageBack = (id: string) =>
  tenant<MilestoneInstance>(`/milestones/${id}/put-back`, { method: "POST" });
/** Right after another stage of the file, or first when `afterId` is null. */
export const moveStage = (id: string, afterId: string | null) =>
  tenant<MilestoneInstance>(`/milestones/${id}/place`, { method: "PUT", body: { after_id: afterId } });
/** One stage of this file only: the service it comes from does not change. */
export const editStage = (
  id: string,
  body: { label_fr?: string; label_en?: string | null; weight?: number; owner_tier?: OwnerTier; is_client_visible?: boolean },
) => tenant<MilestoneInstance>(`/milestones/${id}/stage`, { method: "PATCH", body });
/** The stage's one note: the team's, unless the client may read it. */
export const saveStageNote = (id: string, body: { note: string; show_to_client: boolean }) =>
  tenant<MilestoneInstance>(`/milestones/${id}/note`, { method: "PUT", body });

/** The days agreed with the shipping line for the empty container; none takes them away.
 *  `left_on` only when a person says it: the file's own containers say it otherwise. */
export const saveFreeDays = (id: string, body: { days: number | null; left_on?: string | null }) =>
  tenant<MilestoneInstance>(`/milestones/${id}/free-days`, { method: "PUT", body });

/** Save the bounded public tracking fields; these never reuse internal cause notes. */
export const updateMilestonePublicDetails = (
  id: string,
  body: {
    public_location?: string | null;
    public_stage_reference?: string | null;
    public_progress_note?: string | null;
  },
) =>
  tenant<MilestoneInstance>(`/milestones/${id}/public-details`, {
    method: "PATCH",
    body,
  });

/** Un-complete a milestone marked DONE in error. The reason is the point. */
export const reopenMilestone = (id: string, reason: string) =>
  tenant<MilestoneInstance>(`/milestones/${id}/reopen`, {
    method: "POST",
    body: { reason },
  });

/** Insert a stage into a LIVE chain, between two existing ones. */
export const addDossierMilestone = (
  dossierId: string,
  body: {
    after_seq: number;
    code: string;
    label: string;
    label_en?: string;
    /** Its share of the time, in percent: the others give it up. An even one when left out. */
    weight?: number;
    owner_tier?: OwnerTier;
    is_client_visible?: boolean;
  },
) =>
  tenant<MilestoneInstance>(`/milestones/dossier/${dossierId}/stages`, {
    method: "POST",
    body,
  });

/** What one file was promised and when it was delivered. Not delivered yet: it is past its date. */
export type FileResult = {
  dossier_id: string;
  ref: string | null;
  client_name: string | null;
  service_fr: string | null;
  service_en: string | null;
  promised_on: string | null;
  /** What was promised first, when the date has been changed since. */
  first_promised_on: string | null;
  delivered_on: string | null;
  /** Days after the date promised; below zero when early, null when nothing was promised. */
  days_late: number | null;
};
/** What the stages of a service take on average, in working hours. */
export type ServiceTimes = {
  service_type_id: string;
  service_fr: string | null;
  service_en: string | null;
  stages: { code: string; label_fr: string; label_en: string | null; files: number; took_hours: number; planned_hours: number | null }[];
};
export const milestoneResults = (from: string | null) =>
  tenant<{ files: FileResult[]; services: ServiceTimes[]; capped: boolean }>(`/milestones/results${from ? `?from=${from}` : ""}`);

/** Force a re-baseline — used after a promised date changes. */
export const recalculateMilestones = (dossierId: string) =>
  tenant<{ changed: number; meta: unknown }>(
    `/milestones/dossier/${dossierId}/recalculate`,
    {
      method: "POST",
      body: { trigger: "MANUAL" },
    },
  );
export const milestonesByDossier = (dossierId: string) =>
  tenant<MilestoneInstance[]>(`/milestones/dossier/${dossierId}`);

/** Every document of the file a stage may be given, newest first. */
export const milestoneDocuments = (dossierId: string) =>
  tenant<StageDocument[]>(`/milestones/dossier/${dossierId}/documents`);

/** The document a stage was completed without, added afterwards. */
export const setMilestoneDocument = (id: string, docId: string, shown: boolean) =>
  tenant<MilestoneInstance>(`/milestones/${id}/document`, { method: "PUT", body: { evidence_vault_id: docId, show_to_client: shown } });
/** Lets the client open a stage's document from their portal, or stops it. */
export const showMilestoneDocument = (id: string, shown: boolean) =>
  tenant<MilestoneInstance>(`/milestones/${id}/document/shown`, { method: "PUT", body: { show_to_client: shown } });

/**
 * The committed delivery date of a file, with everything the Change Date box
 * needs: whether it can be changed, who the client is and who in the client can
 * be written to, and the history of every change.
 *
 * `committed_date` is the SLA stage's own date (what the client was promised),
 * `original_date` the first promise (never moves), `forecast_date` what the
 * engine now expects. `blocked_by` names why a change is refused: a chain with
 * no SLA stage or with two of them, or a delivery already complete.
 */
export type MilestoneCommitment = {
  dossier_id: string;
  ref: string;
  committed_date: string | null;
  forecast_date: string | null;
  /** Somebody gave the client this date; otherwise the app worked it out. */
  is_promised: boolean;
  original_date: string | null;
  stage: {
    milestone_instance_id: string;
    code: string;
    label_fr: string | null;
    label_en: string | null;
    status: string;
  } | null;
  can_change: boolean;
  blocked_by: "FILE_CLOSED" | "NO_CHAIN" | "NO_SLA_STAGE" | "SEVERAL_SLA_STAGES" | "DELIVERED" | null;
  blocked_message: string | null;
  opened_on: string | null;
  client: {
    client_id: string;
    name: string | null;
    language: "en" | "fr" | null;
    contacts: {
      contact_id: string;
      name: string;
      email: string;
      is_primary: boolean;
      language: string | null;
    }[];
  } | null;
  history: {
    id: string;
    occurred_at: string;
    old_date: string | null;
    new_date: string;
    reason: string | null;
    source: "MILESTONES" | "FILE_FORM" | "AI";
    changed_by_name: string | null;
  }[];
};
export const milestoneCommitment = (dossierId: string) =>
  tenant<MilestoneCommitment>(`/milestones/dossier/${dossierId}/commitment`);
/** Give the client a delivery date, or move the one they have: then the reason is
 *  required. It is never sent to the client. */
export const changeCommittedDate = (
  dossierId: string,
  body: { date: string; reason?: string },
) =>
  tenant<MilestoneCommitment>(`/milestones/dossier/${dossierId}/committed-date`, {
    method: "PUT",
    body,
  });
export type MilestoneStatus = "PENDING" | "IN_PROGRESS" | "DONE" | "BLOCKED";

/**
 * Legal transitions — mirrors `milestone.rules.js` ALLOWED. Kept in step with the
 * backend deliberately: the server rejects anything else with 422 BAD_TRANSITION,
 * so guessing here (an earlier version defaulted straight to DONE) produces a
 * button that silently does nothing.
 */
export const MILESTONE_TRANSITIONS: Record<string, MilestoneStatus[]> = {
  PENDING: ["IN_PROGRESS", "BLOCKED"],
  IN_PROGRESS: ["DONE", "BLOCKED"],
  BLOCKED: ["IN_PROGRESS", "PENDING"],
  DONE: [],
};

/** The forward step for a status — PENDING → IN_PROGRESS → DONE. Null when done. */
export const nextMilestoneStatus = (
  status?: string | null,
): MilestoneStatus | null => {
  const s = String(status || "PENDING").toUpperCase();
  if (s === "PENDING" || s === "BLOCKED") return "IN_PROGRESS";
  if (s === "IN_PROGRESS") return "DONE";
  return null;
};

/**
 * The milestone that completing `m` can start: the next one of its chain, when
 * nobody has begun it. "File closed" completes itself, and work that begins on an
 * event of its own (goods leave the warehouse on a release order) waits for it.
 */
export function startsNext(chain: MilestoneInstance[], m: MilestoneInstance): MilestoneInstance | null {
  const at = chain.findIndex((s) => s.milestone_instance_id === m.milestone_instance_id);
  const next = chain.slice(at + 1).find((s) => s.status !== "DONE");
  if (m.status === "DONE" || next?.status !== "PENDING" || next.auto_advance_on_event === "dossier.completed") return null;
  const part = (s: MilestoneInstance) => s.chain_segment || "MAIN";
  return next.is_anchor && part(next) !== part(m) ? null : next;
}

/** Completing it takes a document the client could read: whether they do is asked. */
export const documentToShow = (m: MilestoneInstance) => Boolean(m.document && m.is_client_visible);

/**
 * Move a milestone to a new status.
 *
 * `to` is REQUIRED by the validator (`milestone.validator.js:7`) and this helper
 * never sent it, so every advance from the UI returned 422 VALIDATION_ERROR — the
 * button had never worked. It is now explicit: callers pass the target state,
 * which must be legal for the current one (see MILESTONE_TRANSITIONS).
 */
export const advanceMilestone = (
  id: string,
  body: { to: MilestoneStatus; evidence_vault_id?: string; show_to_client?: boolean; evidence_missing_reason?: string; start_next_id?: string },
) =>
  tenant<MilestoneInstance>(`/milestones/${id}/advance`, {
    method: "POST",
    body: {
      to: body.to,
      ...(body.evidence_vault_id
        ? { evidence_vault_id: body.evidence_vault_id, show_to_client: body.show_to_client === true }
        : {}),
      ...(body.evidence_missing_reason ? { evidence_missing_reason: body.evidence_missing_reason } : {}),
      ...(body.start_next_id ? { start_next_id: body.start_next_id } : {}),
    },
  });

/**
 * Seed a dossier's milestone chain from its service type's active template.
 *
 * New dossiers get this automatically on create (operations_file.service
 * seedMilestones), so this is the ESCAPE HATCH, not the main path: dossiers
 * created before their service type had a template, or before auto-seeding
 * existed, have no chain and no other way to get one.
 *
 * Throws 409 ALREADY_INSTANTIATED if a chain exists (safe to offer blindly —
 * the backend refuses to duplicate) and 422 NO_TEMPLATE when the service type
 * has no active template, which is the case worth surfacing to the user: the
 * fix is to publish a template, not to retry.
 */
export const instantiateMilestones = (body: {
  dossierId: string;
  serviceTypeId: string;
  baseDate?: string | null;
}) =>
  tenant<MilestoneInstance[]>("/milestones/instantiate", {
    method: "POST",
    // base_date is `.optional()` and NOT `.nullable()` in the validator, so an
    // explicit null is a 422. Omit the key entirely when absent — the service
    // then defaults the base to today.
    body: {
      dossier_id: body.dossierId,
      service_type_id: body.serviceTypeId,
      ...(body.baseDate ? { base_date: body.baseDate } : {}),
    },
  });

/**
 * Give a service type's active chain to its open and in-progress files that
 * have none (D6): the files opened before the chain existed. MOD-31 create.
 * One file per transaction on the server, so `failed` names any file that could
 * not take it while the rest did.
 */
export const applyMilestonesToOpenFiles = (serviceTypeId: string) =>
  tenant<{
    applied: number;
    version: number;
    failed: { dossier_id: string; ref: string; message: string }[];
  }>("/milestones/apply-to-open-files", {
    method: "POST",
    body: { service_type_id: serviceTypeId },
  });

export type FileReceivables = {
  invoices: {
    invoice_id: string;
    ref: string | null;
    issued_on: string | null;
    due_on: string | null;
    billed: number;
    /** Everything the client paid on it, the deposits it deducted included. */
    received: number;
    from_deposits: number;
    credited: number;
    left_to_pay: number;
  }[];
  unused_deposits: number;
  /** Deposits somebody asked to give back, and not paid back yet. */
  refund_waiting: number;
  /** Paid on an invoice that was credited since. */
  paid_too_much: number;
};
export type OverviewPerson = { user_id: string; name?: string | null } | null;
type StageName = { code?: string | null; label_fr: string | null; label_en: string | null };
export type OpenDocument = { code: string; name_en: string | null; name_fr: string | null; stage: StageName; reason: string | null };
export type OpenPaper = {
  kind:
    | "TRANSIT_ORDER_NOT_ISSUED"
    | "TRANSIT_ORDER_NOT_SIGNED"
    | "NO_DECLARATION"
    | "DELIVERY_NOTE_NOT_ISSUED"
    | "DELIVERY_NOTE_NOT_SIGNED"
    | "GOODS_LEFT";
  id?: string;
  ref?: string | null;
  delivered?: number;
  total?: number;
};
export type OpenMoney = {
  kind:
    | "NO_FINAL_INVOICE"
    | "INVOICE_NOT_ISSUED"
    | "INVOICE_UNPAID"
    | "ADVANCE_LEFT"
    | "CASH_WAITING"
    | "CASH_NOT_JUSTIFIED"
    | "SUPPLIER_UNPAID"
    | "PURCHASE_ORDER_OPEN"
    | "COSTS_NOT_RECONCILED";
  records: { id: string; ref: string | null; amount: number; currency: string | null }[];
};

/** Everything still open on a file, and what closing it takes. */
export type ClosingCheck = {
  to: "COMPLETED" | "CANCELLED";
  needs_reason: boolean;
  needs_approval: boolean;
  /** May the person asking close it as it is? */
  may_close: boolean;
  milestones: { total: number; open: (StageName & { milestone_instance_id: string; status: string })[] };
  documents: OpenDocument[];
  papers: OpenPaper[];
  /** Only what the reader's own modules let them see. */
  money: OpenMoney[];
  /** Some money is open that this reader may not see. */
  money_hidden: boolean;
  tasks: number;
  events: number;
  /** Orders and notes waiting for somebody's approval. */
  approvals: number;
  queries: number;
};
export const closingCheck = (id: string, to: "COMPLETED" | "CANCELLED") =>
  tenant<ClosingCheck>(`/operations/${id}/closing?to=${to}`);

/** What was written on the file when it was closed. `with` is null when it was
 *  closed before files kept that. */
export type FileClosing = {
  closed_at: string;
  closed_by_name: string | null;
  reason: string | null;
  with: {
    milestones: StageName[];
    milestones_total: number;
    documents: OpenDocument[];
    papers: OpenPaper[];
    /** How many kinds of money were open: which ones is not for every reader. */
    money: number;
    tasks: number;
    events: number;
    approvals?: number;
    queries: number;
  } | null;
};

export type DossierOverview = {
  /**
   * The header the 360 renders itself from — ids AND the display fields they
   * resolve to. The page variant is reachable from a pasted link with nothing
   * but a uuid, so this response has to be able to NAME the file on its own.
   */
  dossier: {
    dossier_id: string;
    ref: string;
    status: string;
    client_id?: string | null;
    service_type_id?: string | null;
    title?: string | null;
    owner_ops_id?: string | null;
    in_charge_name?: string | null;
    /** False when their login no longer works. Null when nobody is in charge. */
    in_charge_active?: boolean | null;
    incoterm?: string | null;
    bl_mawb?: string | null;
    vessel_flight?: string | null;
    pol?: string | null;
    pod?: string | null;
    eta?: string | null;
    ata?: string | null;
    promised_delivery_date?: string | null;
    /** What the client answered when accepting the quotation (E2E-37). */
    cargo_ready_date?: string | null;
    pickup_contact_name?: string | null;
    pickup_contact_phone?: string | null;
    delivery_contact_name?: string | null;
    delivery_contact_phone?: string | null;
    created_at?: string | null;
    client_name?: string | null;
    service_key?: string | null;
    service_name_en?: string | null;
    service_name_fr?: string | null;
    /** Does this file's service type carry containers? Gates the Containers tab. */
    captures_containers?: boolean;
    /** Boxes on the file (sum of container-line quantities) — the tab's badge. */
    container_boxes?: number | null;
    /** Demurrage, storage and detention are counted for this file: gates its Extra Charges tab. */
    extra_charges?: boolean;
    rate_provider_name?: string | null;
    milestone_total?: number | null;
    milestone_done?: number | null;
    current_milestone?: string | null;
    current_milestone_en?: string | null;
    milestone_left?: number | null;
    /** Its service asks where the goods leave from, and nobody has said. */
    origin_missing?: boolean;
  };
  /** How the file was closed, and what was still open that day. */
  closing?: FileClosing | null;
  /** Lifecycle readiness — powers the "ready to complete / fully collected" prompt. */
  readiness?: {
    milestones_complete: boolean;
    fully_collected: boolean;
    ready_to_complete: boolean;
  } | null;
  /** 12766 — the file's live costing, so the 360 can name it, price it and
   *  LINK to it. It carried a count and a number before, which made the one
   *  screen that tells you a file has a costing the one place you could not
   *  open it. `planned_cost` is XAF-normalised at each sheet's own rate. */
  costing: {
    count: number;
    planned_cost?: number | null;
    costing_id?: string | null;
    doc_number?: string | null;
    status?: string | null;
    currency?: string | null;
    total_ht?: number | null;
    total_vat?: number | null;
    total_ttc?: number | null;
  };
  costs: { actual_cost?: number | null; gl_entries: number };
  /** `count` is of the invoices issued: a draft bills nothing yet. */
  invoicing: {
    count: number;
    billed_ttc?: number | null;
    outstanding?: number | null;
  };
  /** What explains `outstanding`: each invoice issued, and the client's money none has used. */
  receivables?: FileReceivables;
  /** Money breakdown; margin keys arrive nulled for roles masked on dossier.margin. */
  money?: {
    service_ht?: number | null;
    disbursement_total?: number | null;
    vat_total?: number | null;
    revenue_ht?: number | null;
    billed_ttc?: number | null;
    planned_service_cost?: number | null;
    planned_disbursement?: number | null;
    planned_cost?: number | null;
    actual_cost?: number | null;
    dossier_margin?: number | null;
    margin_percent?: number | null;
    budget?: {
      budget?: number | null;
      actual?: number | null;
      variance?: number | null;
      variance_percent?: number | null;
      over_budget?: boolean | null;
    } | null;
  } | null;
  /** SoD chain on the latest costing + latest locked final invoice. */
  people?: {
    costing?: {
      costing_id?: string | null;
      doc_number?: string | null;
      status?: string | null;
      validator: OverviewPerson;
      /** 12766 — who ACTUALLY validated, as distinct from `validator`, who the
       *  sheet was addressed to. They differ whenever somebody stands in, and
       *  showing only the latter credited the wrong person. */
      validated_by?: OverviewPerson;
      validated_at?: string | null;
      approver: OverviewPerson;
      approved_at?: string | null;
    } | null;
    invoice?: {
      doc_number?: string | null;
      status?: string | null;
      issuer: OverviewPerson;
      validator: OverviewPerson;
      approver: OverviewPerson;
    } | null;
  } | null;
  milestones: Record<string, number>;
  /** The orders' total is in francs; those whose currency has no rate are left out of it. */
  procurement: { po_count: number; po_total?: number | null; unconverted?: { count: number; currencies: string[] } };
  documents: {
    transit_orders: number;
    delivery_notes: number;
    /** True counts — `document_rows` below is capped at 20 and cannot be counted. */
    vault?: number;
    /** The proofs of the file's costs, on their own tab (BIL-04). */
    supporting?: number;
    invoices?: number;
  };
  /** Q-tickets on this file: how many, and how many still unresolved. */
  queries?: { count: number; open: number } | null;
  document_rows?: {
    invoices?: {
      invoice_id: string;
      ref?: string | null;
      status?: string | null;
      total_ttc?: number | null;
      type?: string | null;
      created_at?: string;
    }[];
    transit: {
      transit_order_id: string;
      ref?: string | null;
      status: string;
      approval_state?: ApprovalState | null;
      customs_regime?: string | null;
      customs_regime_other?: string | null;
      service_direction?: string | null;
      declared_value?: number | null;
      declared_currency?: string | null;
      created_at?: string;
    }[];
    delivery: {
      delivery_note_id: string;
      ref?: string | null;
      status: string;
      approval_state?: ApprovalState | null;
      consignee?: string | null;
      city_zone?: string | null;
      delivery_date?: string | null;
      received_by_name?: string | null;
      received_at?: string | null;
      proof?: deliveryProof.Standing;
      /** How many containers it is for; none when its goods are in none. */
      container_count?: number | null;
      created_at?: string;
    }[];
    costings?: {
      costing_id: string;
      ref?: string | null;
      status?: string | null;
      currency?: string | null;
      total_ht?: number | null;
      total_vat?: number | null;
      total_ttc?: number | null;
      created_at?: string;
      updated_at?: string;
    }[];
    cashRequests?: {
      cash_request_id: string;
      costing_id?: string | null;
      ref?: string | null;
      status?: string | null;
      currency?: string | null;
      amount?: number | null;
      disbursed_amount?: number | null;
      created_at?: string;
      updated_at?: string;
    }[];
    vault: DossierVaultRow[];
  } | null;
};
/** 360° rollup for one operation file; money fields are role-masked server-side. */
export const getOverview = (id: string) =>
  tenant<DossierOverview>(`/operations/${id}/360`);

export type ReportReader = "us" | "client";
/** The file's whole story as one PDF (OPS-3). */
export const fetchFileReport = (fileId: string, reader: ReportReader, signal?: AbortSignal) =>
  tenantBlob(`/operations/${fileId}/report?for=${reader}&lang=${screenLang()}`, signal);
/** What it is saved as. Ours says so in its name: it must not leave by mistake. */
export const fileReportName = (ref: string, reader: ReportReader) => {
  const [report, internal] = screenLang() === "fr" ? ["rapport", "-interne"] : ["report", "-internal"];
  return `${ref}-${report}${reader === "us" ? internal : ""}.pdf`;
};

/** One proof of a cost: where it was put, on which paper, and whether this reader may open it. */
export type SupportingDocument = {
  doc_id: string;
  name?: string | null;
  original_name?: string | null;
  doc_type?: string | null;
  doc_type_name_en?: string | null;
  doc_type_name_fr?: string | null;
  source: "SHEET" | "REQUEST" | "ADVANCE" | "COST" | "INVOICE";
  paper?: string | null;
  charge_en?: string | null;
  charge_fr?: string | null;
  added_at?: string | null;
  added_by_name?: string | null;
};
/** The proofs of a file's costs this person may open, cost line by cost line; the last group, with no label, is on none.
 *  `closed_to_reader` of the `count` are not open to them, and that is all the server says of those. */
export const getSupportingDocuments = (fileId: string) =>
  tenant<{ count: number; closed_to_reader: number; groups: { label: string | null; documents: SupportingDocument[] }[] }>(
    `/operations/${fileId}/supporting-documents`,
  );
/** All of them in one ZIP, each named after its cost line. */
export const downloadSupportingDocuments = (file: { dossier_id: string; ref: string }) => {
  const lang = screenLang();
  return tenantDownload(
    `/operations/${file.dossier_id}/supporting-documents/download?lang=${lang}`,
    `${file.ref}-${lang === "fr" ? "pieces-justificatives" : "supporting-documents"}.zip`,
  );
};

/** A vault document attached to an operations file (the transit-order checklist
 *  previews these so an operator can look at the invoice/BL before ticking). */
export type DossierVaultDocument = {
  doc_id: string;
  doc_type?: string | null;
  /** The type's own name, when it was attached under one of the tenant's types. */
  doc_type_name_en?: string | null;
  doc_type_name_fr?: string | null;
  status?: string | null;
  entity_ref?: string | null;
  version_no?: number | null;
  original_name?: string | null;
  created_at?: string | null;
};
/** One this reader may not open: that it exists is all the server says of it (INV-45). */
export type ClosedDocument = { closed_to_reader: true };
export type DossierVaultRow = DossierVaultDocument | ClosedDocument;
/** The documents they may open, and how many they may not. */
export function byAccess(rows: DossierVaultRow[] = []): { open: DossierVaultDocument[]; closed: number } {
  const open = rows.filter((r): r is DossierVaultDocument => !("closed_to_reader" in r));
  return { open, closed: rows.length - open.length };
}
export const listDossierDocuments = (id: string) =>
  tenant<DossierVaultRow[]>(`/operations/${id}/documents`);

/* ── The Shared Shipment/Service Detail Component (SSDC) ────────────────────
 *
 * The types below are the CONTRACT every consumer of an operations file binds
 * to — costing, quotation, proforma, invoice, transit order, delivery note, the
 * client portal, and whatever is built next. They are deliberately generic: a
 * consumer renders `facets` and `groups` without knowing which service type it
 * is looking at, which is what lets a service type invented years from now
 * display correctly in a screen written today.
 *
 * Backend: src/modules/operations/shipment_details/*.
 */

/** What a field MEANS to the shared panel, independent of what it is called on
 *  any particular service type. "Bill of Lading" on sea and "MAWB" on air are
 *  both TRANSPORT_REF. Mirrors chk_stf_facet_role (migration 0660). */
/**
 * Mirrors `chk_stf_facet_role` and the server's own enum.
 *
 * ORIGIN/DESTINATION are the MAIN CARRIAGE — the port pair on the bill of lading.
 * COLLECTION/FINAL_DELIVERY are the door legs either side of it (0678), and
 * DELIVERY_DATE is the commitment the milestone chain is scheduled against (0679),
 * distinct from ARRIVAL_DATE which is arrival at the port. Each is its own role
 * because the facet map is keyed by role: two fields sharing one would mean one of
 * them silently wins.
 */
export type FacetRole =
  | "TRANSPORT_REF"
  | "CONVEYANCE"
  | "CARRIER"
  | "ORIGIN"
  | "DESTINATION"
  | "ROUTE_VIA"
  | "COLLECTION"
  | "FINAL_DELIVERY"
  | "DEPARTURE_DATE"
  | "ARRIVAL_DATE"
  | "DELIVERY_DATE"
  | "CARGO_DESC"
  | "CARGO_WEIGHT"
  | "CARGO_VOLUME"
  | "CARGO_PACKAGES"
  | "CARGO_MARKS"
  | "CUSTODY_LOCATION"
  | "CUSTODY_STATUS"
  | "CUSTODY_IN"
  | "CUSTODY_OUT"
  | "INCOTERM"
  | "CUSTOMS_REF"
  | "CUSTOMS_REGIME"
  | "SCOPE_SUMMARY"
  | "COUNTERPARTY"
  | "PERIOD_START"
  | "PERIOD_END";

export type FieldDataType =
  | "TEXT"
  | "TEXTAREA"
  | "NUMBER"
  | "INTEGER"
  | "DATE"
  | "DATETIME"
  | "BOOLEAN"
  | "SELECT"
  | "MULTISELECT"
  | "GEO_PLACE"
  | "RATE_PROVIDER"
  | "REF"
  | "CURRENCY";

export type FieldOption = {
  value: string;
  label_fr: string;
  label_en?: string;
  /** The company's own lists: when to use it, which way the goods go (a regime), and whether it is for the sea alone (an Incoterm). */
  hint_fr?: string;
  hint_en?: string;
  direction?: string;
  sea_only?: boolean;
};

/** One field as the FORM renders it (definitions, no values). */
export type DetailFieldDef = {
  key: string;
  label: string;
  help?: string | null;
  placeholder?: string | null;
  data_type: FieldDataType;
  options?: FieldOption[];
  ref_kind?: string | null;
  validation?: {
    min?: number;
    max?: number;
    min_length?: number;
    max_length?: number;
    pattern?: string;
  };
  default_value?: unknown;
  is_required: boolean;
  is_client_visible: boolean;
  /** The system fills this one in: marks & numbers, on every service. Shown and
   *  never typed; the server passes over anything sent for it (OPS-02). */
  is_readonly?: boolean;
  facet_role: FacetRole | null;
  column_name: string | null;
  width: "THIRD" | "HALF" | "FULL";
};
export type DetailGroupDef = {
  code: string;
  label: string;
  seq: number;
  fields: DetailFieldDef[];
};

export type DetailForm = {
  field_set: {
    service_type_field_set_id: string;
    version: number;
    name?: string | null;
  } | null;
  groups: DetailGroupDef[];
  containers: { enabled: boolean } | null;
  /** False when a file of this service type opens without its carrier (Hinterland Transit, migration 15060). Absent means required. */
  carrier_required?: boolean;
};

/** One field as the PANEL renders it (definition + the file's value). */
export type DetailFieldValue = Omit<
  DetailFieldDef,
  | "help"
  | "placeholder"
  | "options"
  | "ref_kind"
  | "validation"
  | "default_value"
> & {
  value: unknown;
  display: string | null;
};
export type DetailGroupValue = {
  code: string;
  label: string;
  seq: number;
  fields: DetailFieldValue[];
};

/** A canonical fact about the file. `parts` names the fields behind it, so a
 *  panel can show "MSC ARUSHI / 128W" and still explain which is which. */
export type Facet = {
  role: FacetRole;
  label: string;
  value: string;
  parts: { key: string; label: string; value: string }[];
};

export type ContainerUnit = {
  dossier_container_unit_id?: string;
  container_no?: string | null;
  seal_no?: string | null;
  tare_kg?: number | null;
  gross_weight_kg?: number | null;
  temperature_c?: number | null;
  imdg_class?: string | null;
  discharged_on?: string | null;
  out_of_port_on?: string | null;
  returned_on?: string | null;
  notes?: string | null;
  /** The delivery note that hands this box over, once it is out or signed. */
  delivery_note?: { doc_number: string | null; status: "ISSUED" | "DELIVERED" } | null;
};
export type ContainerLine = {
  dossier_container_line_id?: string;
  seq?: number;
  container_type_ref_id: string;
  load_mode_ref_id?: string | null;
  qty: number;
  gross_weight_kg?: number | null;
  volume_cbm?: number | null;
  notes?: string | null;
  units?: ContainerUnit[];
  /** How many boxes of this line left on a delivery note without a number. */
  handed_over?: number;
  /** Joined from the registry (read-only). */
  container_type_code?: string;
  container_type_en?: string;
  container_type_fr?: string;
  container_type_extra?: {
    teu?: number;
    size?: string;
    family?: string;
    special?: boolean;
    /** How this type prints in Marks & Numbers, e.g. `40'HC`. */
    marks_token?: string;
  };
  load_mode_code?: string | null;
  load_mode_en?: string | null;
  load_mode_fr?: string | null;
};
export type ContainerBlock = {
  enabled: boolean;
  lines: ContainerLine[];
  summary?: { lines: number; boxes: number; teu: number; identified: number };
};

export type ShipmentDetails = {
  dossier: {
    dossier_id: string;
    ref: string;
    title?: string | null;
    status: string;
    client_id?: string | null;
    client_name?: string | null;
    service_type_id?: string | null;
    service_type_key?: string | null;
    service_type_name?: string | null;
  };
  field_set: {
    service_type_field_set_id: string;
    version: number;
    is_active: boolean;
    is_stale: boolean;
  } | null;
  /** Only the roles this service type actually defines AND has a value for —
   *  absent, never blank, so a warehousing file renders no "Vessel: —". */
  facets: Partial<Record<FacetRole, Facet>>;
  /** `facets` in canonical reading order, already filtered to what exists. */
  facet_order: FacetRole[];
  route_label: string | null;
  groups: DetailGroupValue[];
  containers: ContainerBlock;
  completeness: {
    total: number;
    filled: number;
    percent: number;
    required_total: number;
    required_filled: number;
    missing_required: string[];
    is_complete: boolean;
  };
};

export const LEG_TYPES = [
  "PICKUP",
  "MAIN_CARRIAGE",
  "CUSTOMS",
  "INLAND_TRANSIT",
  "WAREHOUSE",
  "FINAL_DELIVERY",
  "OTHER",
] as const;
export type LegType = (typeof LEG_TYPES)[number];

export const LEG_MODES = ["AIR", "SEA", "LAND", "RAIL", "OTHER"] as const;
export type LegMode = (typeof LEG_MODES)[number];

export const LEG_STATUSES = [
  "PLANNED",
  "IN_PROGRESS",
  "COMPLETED",
  "BLOCKED",
  "CANCELLED",
] as const;
export type LegStatus = (typeof LEG_STATUSES)[number];

/**
 * One leg of a file's itinerary.
 *
 * The server's read projection nests each endpoint (`origin: { name, state, … }`)
 * while the WRITE shape is flat (`origin` is the place name, `origin_place_id` the
 * reference). Both are declared here because the editor round-trips a leg it just
 * read, and check-response-contract.js verifies every snake_case field against
 * what the API actually emits.
 */
export type ItineraryEndpoint = {
  name?: string | null;
  place_id?: string | null;
  kind?: string | null;
  unlocode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  /** `verified` | `reference` | `unverified` | `unknown` — see geo_place. */
  state?: string | null;
};

export type ItineraryLeg = {
  itinerary_leg_id?: string;
  dossier_id?: string;
  seq?: number;
  leg_type: LegType;
  mode: LegMode;
  /** WRITE shape: the place's name, exactly as the catalogue spells it. */
  origin?: string | null;
  destination?: string | null;
  origin_place_id?: string | null;
  destination_place_id?: string | null;
  planned_departure?: string | null;
  planned_arrival?: string | null;
  actual_departure?: string | null;
  actual_arrival?: string | null;
  status?: LegStatus;
  provider_id?: string | null;
  provider_name?: string | null;
  notes?: string | null;
  is_optional?: boolean;
  /** `TEMPLATE` legs came from the service type; `MANUAL` ones a person added. */
  source?: "TEMPLATE" | "MANUAL";
  milestone_instance_id?: string | null;
  /** READ shape: the server's projection of each end, with its coordinate and
   *  verification state. Absent on a leg the editor has just built locally. */
  origin_endpoint?: ItineraryEndpoint;
  destination_endpoint?: ItineraryEndpoint;
  plottable?: boolean;
  needs_location?: boolean;
};
export const getItinerary = (dossierId: string) =>
  tenant<ItineraryLeg[]>(`/operations/${dossierId}/itinerary`);
/** A leg added before or after the file's base route. The server fills nothing
 *  in: the form sends both ends, with the joining end pre-filled. */
export type NewItineraryLeg = {
  position: "before" | "after";
  origin: string;
  origin_place_id: string | null;
  destination: string;
  destination_place_id: string | null;
  mode: LegMode;
  planned_departure?: string | null;
};
/** What an added leg may change. Its places are not here: a wrong place is
 *  removed and added again. */
export type ItineraryLegPatch = Partial<
  Pick<
    ItineraryLeg,
    | "status"
    | "planned_departure"
    | "planned_arrival"
    | "actual_departure"
    | "actual_arrival"
    | "provider_id"
    | "notes"
  >
>;
export const addItineraryLeg = (dossierId: string, leg: NewItineraryLeg) =>
  tenant<ItineraryLeg[]>(`/operations/${dossierId}/itinerary/legs`, {
    method: "POST",
    body: leg,
  });
export const updateItineraryLeg = (
  dossierId: string,
  legId: string,
  patch: ItineraryLegPatch,
) =>
  tenant<ItineraryLeg[]>(`/operations/${dossierId}/itinerary/legs/${legId}`, {
    method: "PATCH",
    body: patch,
  });
export const removeItineraryLeg = (dossierId: string, legId: string) =>
  tenant<ItineraryLeg[]>(`/operations/${dossierId}/itinerary/legs/${legId}`, {
    method: "DELETE",
  });

/** In the reader's language: the names of the fields are the service's own. */
export const getShipmentDetails = (dossierId: string, lang: string | undefined = langParam()) =>
  tenant<ShipmentDetails>(
    `/operations/${dossierId}/shipment-details${lang ? `?lang=${lang}` : ""}`,
  );
/** What a service asks for. `dossierId` is the file being edited: it is asked what
 *  it was opened with, not what the service has started asking since. */
export const getDetailForm = (serviceTypeId: string, dossierId?: string) => {
  const lang = langParam();
  const q = new URLSearchParams({ ...(lang ? { lang } : {}), ...(dossierId ? { dossier_id: dossierId } : {}) }).toString();
  return tenant<DetailForm>(`/service-types/${serviceTypeId}/detail-form${q ? `?${q}` : ""}`);
};
export const getDossierContainers = (dossierId: string) =>
  tenant<ContainerBlock>(`/operations/${dossierId}/containers`);
/** One container more, by its number: the box it now is on the file. */
export const addDossierContainer = (dossierId: string, body: { container_no: string; container_type_ref_id: string }) =>
  tenant<{ dossier_container_unit_id: string; container_no: string }>(`/operations/${dossierId}/containers`, { method: "POST", body });
export const putDossierContainers = (
  dossierId: string,
  lines: ContainerLine[],
) =>
  tenant<ContainerBlock>(`/operations/${dossierId}/containers`, {
    method: "PUT",
    body: { lines },
  });

/* ── SSDC configuration (Service Types → Details) ─────────────────────────── */

export type ServiceTypeField = {
  service_type_field_id: string;
  service_type_field_set_id: string;
  group_code: string;
  group_label_fr?: string | null;
  group_label_en?: string | null;
  group_seq: number;
  seq: number | string;
  key: string;
  label_fr: string;
  label_en?: string | null;
  help_text_fr?: string | null;
  help_text_en?: string | null;
  placeholder?: string | null;
  data_type: FieldDataType;
  options_json: FieldOption[];
  ref_kind?: string | null;
  validation_json: Record<string, unknown>;
  is_required: boolean;
  is_client_visible: boolean;
  /** The system fills it in: marks & numbers. Never typed, so never required. */
  is_readonly?: boolean;
  is_active: boolean;
  is_system: boolean;
  facet_role: FacetRole | null;
  column_name: string | null;
  width: "THIRD" | "HALF" | "FULL";
};
export type ServiceTypeFieldSet = {
  service_type_field_set_id: string;
  service_type_id: string;
  version: number;
  is_active: boolean;
  name?: string | null;
  source_version?: number | null;
  is_system: boolean;
  published_at?: string | null;
  created_at?: string;
  field_count?: number;
  dossier_count?: number;
  fields?: ServiceTypeField[];
  in_use?: boolean;
};

export const listFieldSets = (serviceTypeId: string) =>
  tenant<ServiceTypeFieldSet[]>(`/service-types/${serviceTypeId}/field-sets`);
export const getFieldSet = (serviceTypeId: string, setId: string) =>
  tenant<ServiceTypeFieldSet>(
    `/service-types/${serviceTypeId}/field-sets/${setId}`,
  );
/** Start a new draft — by default a clone of the live version, which is what
 *  "edit the form" means: a published version is never mutated in place. */
export const createFieldSetVersion = (
  serviceTypeId: string,
  body: { from?: string; name?: string } = {},
) =>
  tenant<ServiceTypeFieldSet>(`/service-types/${serviceTypeId}/field-sets`, {
    method: "POST",
    body,
  });
export const publishFieldSet = (serviceTypeId: string, setId: string) =>
  tenant<ServiceTypeFieldSet>(
    `/service-types/${serviceTypeId}/field-sets/${setId}/publish`,
    { method: "POST", body: {} },
  );
export const addFieldToSet = (
  serviceTypeId: string,
  setId: string,
  body: Partial<ServiceTypeField> & { key: string; label_fr: string },
) =>
  tenant<ServiceTypeField>(
    `/service-types/${serviceTypeId}/field-sets/${setId}/fields`,
    { method: "POST", body },
  );
export const updateFieldInSet = (
  serviceTypeId: string,
  setId: string,
  fieldId: string,
  body: Partial<ServiceTypeField>,
) =>
  tenant<ServiceTypeField>(
    `/service-types/${serviceTypeId}/field-sets/${setId}/fields/${fieldId}`,
    { method: "PATCH", body },
  );
export const removeFieldFromSet = (
  serviceTypeId: string,
  setId: string,
  fieldId: string,
) =>
  tenant<{ removed: boolean; deactivated: boolean }>(
    `/service-types/${serviceTypeId}/field-sets/${setId}/fields/${fieldId}`,
    { method: "DELETE" },
  );
export const configureServiceTypeContainers = (
  serviceTypeId: string,
  body: { captures_containers: boolean },
) =>
  tenant<{ captures_containers: boolean }>(`/service-types/${serviceTypeId}/containers`, { method: "PUT", body });

/* The container-type registry is `dictionary_ref` kind CONTAINER_TYPE, already
 * exposed by `masterdata-api.listDictRefs` and already priced against by expense
 * rates (0634). It is NOT re-declared here: one reader means a file's equipment
 * and its rate card can never disagree about what a 40' HC is. */

/* ── Service-type web profile (Website tab — PR2) ───────────────────────────
 *
 * Admin surface for the tenant website package (guide §3.1 / §4.5). GET always
 * answers 200 for an existing service type (`profile: null` before creation);
 * one upsert covers create + edit with omitted-keys-unchanged semantics.
 * Publish/unpublish, media, FAQ and related are separate verbs. The server is
 * the readiness authority — the checklist renders `readiness` exactly as
 * returned.
 */
export type ServiceTypeWebCover = {
  present: boolean;
  /** Allowlist truth (VERIFIED + scoped + image). Publish requires this. */
  allowed: boolean;
};

export type ServiceTypeWebReadiness = {
  name_en_present: boolean;
  short_fr: boolean;
  short_en: boolean;
  long_fr: boolean;
  long_en: boolean;
  slug_fr: boolean;
  slug_en: boolean;
  cover: ServiceTypeWebCover;
  publishable: boolean;
  missing: string[];
};

/**
 * Which brand token tints the service's card on the public site.
 *
 * A token NAME, never a hex — the palette is tenant configuration, and a stored
 * `#EE7D04` would bake one tenant's brand into another tenant's data. Mirrors
 * the CHECK on `service_type_web_profile.accent` (migration 12755) and the
 * `ServiceAccent` union `public-web` renders it with.
 */
export type ServiceTypeWebAccent = "PRIMARY" | "ACCENT" | "SUCCESS";

export type ServiceTypeWebProfile = {
  service_type_id: string;
  short_description_fr?: string | null;
  short_description_en?: string | null;
  long_description_fr?: string | null;
  long_description_en?: string | null;
  highlights_fr?: string[];
  highlights_en?: string[];
  coverage_fr?: string | null;
  coverage_en?: string | null;
  slug_fr?: string | null;
  slug_en?: string | null;
  meta_title_fr?: string | null;
  meta_title_en?: string | null;
  meta_description_fr?: string | null;
  meta_description_en?: string | null;
  cover_vault_id?: string | null;
  icon_vault_id?: string | null;
  gallery_vault_ids?: string[];
  video_url?: string | null;
  is_published: boolean;
  published_at?: string | null;
  published_by?: string | null;
  sort_order?: number;
  created_at?: string | null;
  updated_at?: string | null;
  /** Server-side allowlist check, recomputed on every GET. */
  cover_allowed?: boolean;
  /* ── The card (migration 12755) ──────────────────────────────────────────
     The three fields the public services page renders around the teaser: which
     pillar the card sits under, the line it closes on, and the brand token that
     tints it. Null pillar is legitimate — it puts the service in the trailing
     unnamed group, which still renders. */
  group_id?: string | null;
  claim_fr?: string | null;
  claim_en?: string | null;
  accent?: ServiceTypeWebAccent;
  /** 14640: the website's name for the service; blank uses the type's own. */
  web_name_en?: string | null;
  web_name_fr?: string | null;
  /** 14640: drawn on the homepage services band. */
  is_featured?: boolean;
};

/**
 * A pillar — the named section a services page is built from (`/services#freight`).
 *
 * Global to the tenant rather than per-service: the same three or four sections
 * group every published service, which is why they are managed from a dialog
 * rather than edited on one service's tab.
 */
export type ServiceTypeWebGroup = {
  group_id: string;
  /** The URL anchor a shared link lands on. Slug-shaped, unique, stable across renames. */
  key: string;
  /** Either name may be blank; the site's required language must not be
   *  (website v2, checked by the API). */
  name_fr: string | null;
  name_en?: string | null;
  /** Icon NAME, resolved by the renderer against its own set — never markup. */
  icon?: string | null;
  sort_order: number;
  is_active: boolean;
  /** How many services sit under it. Present on the list read only. */
  service_count?: number;
};

export type ServiceTypeWebGroupPatch = {
  key?: string;
  name_fr?: string;
  name_en?: string | null;
  icon?: string | null;
  sort_order?: number;
  is_active?: boolean;
};

export type ServiceTypeWebFaqRow = {
  faq_id?: string;
  question_fr: string;
  question_en: string;
  answer_fr: string;
  answer_en: string;
  sort_order?: number;
};

export type ServiceTypeWebRelated = {
  related_service_type_id: string;
  name_fr?: string | null;
  name_en?: string | null;
  key?: string | null;
};

/* ── Website services and quote routing (14640) ──────────────────────────
   A published profile is a WEBSITE SERVICE: it quotes for its own type plus
   its members, and the quote engine (@praxis/shared rules/quote-engine.js)
   picks one from the visitor's answers through the routing rules. */
export type ServiceTypeWebMember = {
  service_type_id: string;
  key?: string | null;
  name_en?: string | null;
  name_fr?: string | null;
  territory?: string | null;
  transport_mode?: string | null;
  is_active?: boolean;
  sort_order?: number;
};

export type QuoteRouteRule = {
  rule_id?: string;
  website_service_id?: string | null;
  direction: string;
  span: string;
  outcome: string;
  service_type_id?: string | null;
  note?: string | null;
};

export type QuoteRoutePreview = {
  direction: string;
  incoterm: string;
  span: string | null;
  /** RESOLVED, DESK, or CHOOSE when the visitor picks between two types by name. */
  outcome: "RESOLVED" | "DESK" | "CHOOSE" | null;
  reason: string | null;
  service_type_id: string | null;
};

export type ServiceTypeWebRouting = {
  kind: "FREIGHT" | "CUSTOMS" | "SIMPLE";
  own: QuoteRouteRule[];
  generic: QuoteRouteRule[];
  preview: QuoteRoutePreview[];
};

export type ServiceTypeWebTab = {
  /** Null before the first upsert — the empty state. */
  profile: ServiceTypeWebProfile | null;
  faq: ServiceTypeWebFaqRow[];
  related: ServiceTypeWebRelated[] | string[];
  readiness: ServiceTypeWebReadiness;
  service_type: {
    is_active: boolean;
    name_fr?: string | null;
    name_en?: string | null;
  };
  /** 14640 — absent on a payload from before the website service layer. */
  members?: ServiceTypeWebMember[];
  routing?: ServiceTypeWebRouting;
  /** `member` and `members` are the service types a warning is about: its message has their one name. */
  engine_warnings?: { code: string; message: string; member?: string; members?: string[] }[];
};

export const replaceServiceTypeWebMembers = (serviceTypeId: string, memberIds: string[]) =>
  tenant<ServiceTypeWebTab>(`/service-types/${serviceTypeId}/web/members`, {
    method: "PUT",
    body: { member_service_type_ids: memberIds },
  });

export const replaceServiceTypeWebRouting = (serviceTypeId: string, rows: QuoteRouteRule[]) =>
  tenant<ServiceTypeWebTab>(`/service-types/${serviceTypeId}/web/routing`, {
    method: "PUT",
    body: { rows: rows.map(({ direction, span, outcome, service_type_id, note }) => ({ direction, span, outcome, service_type_id: service_type_id || null, note: note || null })) },
  });

export const getQuoteRoutingGeneric = () =>
  tenant<{ generic: QuoteRouteRule[]; defaults: QuoteRouteRule[] }>(`/service-types/web/routing`);

export const replaceQuoteRoutingGeneric = (rows: QuoteRouteRule[]) =>
  tenant<{ generic: QuoteRouteRule[]; defaults: QuoteRouteRule[] }>(`/service-types/web/routing`, {
    method: "PUT",
    body: { rows: rows.map(({ direction, span, outcome, note }) => ({ direction, span, outcome, note: note || null })) },
  });

/** Caps mirror `service_type_web.validator.js` LIMITS — client-side only. */
export const SERVICE_TYPE_WEB_LIMITS = {
  SHORT_DESCRIPTION_MAX: 500,
  LONG_DESCRIPTION_MAX: 20000,
  META_TITLE_MAX: 70,
  META_DESCRIPTION_MAX: 200,
  COVERAGE_MAX: 1000,
  QUESTION_MAX: 300,
  ANSWER_MAX: 4000,
  HIGHLIGHTS_MAX: 8,
  HIGHLIGHTS_GUIDED_MIN: 4,
  GALLERY_MAX: 12,
  FAQ_MAX: 12,
  /** One sentence, not a paragraph — the card closes on it (12755). */
  CLAIM_MAX: 200,
  GROUP_NAME_MAX: 80,
  WEB_NAME_MAX: 80,
} as const;

/**
 * Profile patch for the one upsert. Omitted keys are left unchanged on the
 * server; explicit `null` clears a nullable field. Send only dirty keys.
 */
export type ServiceTypeWebProfilePatch = {
  short_description_fr?: string | null;
  short_description_en?: string | null;
  long_description_fr?: string | null;
  long_description_en?: string | null;
  highlights_fr?: string[];
  highlights_en?: string[];
  coverage_fr?: string | null;
  coverage_en?: string | null;
  slug_fr?: string | null;
  slug_en?: string | null;
  meta_title_fr?: string | null;
  meta_title_en?: string | null;
  meta_description_fr?: string | null;
  meta_description_en?: string | null;
  cover_vault_id?: string | null;
  icon_vault_id?: string | null;
  gallery_vault_ids?: string[];
  video_url?: string | null;
  sort_order?: number;
  group_id?: string | null;
  claim_fr?: string | null;
  claim_en?: string | null;
  accent?: ServiceTypeWebAccent;
  web_name_en?: string | null;
  web_name_fr?: string | null;
  is_featured?: boolean;
};

/* ── Pillars (12755) ───────────────────────────────────────────────────────
   Tenant-wide, not per-service, so they hang off the collection rather than off
   a `:id`. The list read INCLUDES inactive pillars — the manager has to be able
   to see and reactivate what it switched off. */
export const listServiceTypeWebGroups = () =>
  tenant<ServiceTypeWebGroup[]>(`/service-types/web/groups`);

export const createServiceTypeWebGroup = (body: ServiceTypeWebGroupPatch) =>
  tenant<ServiceTypeWebGroup>(`/service-types/web/groups`, { method: "POST", body });

export const updateServiceTypeWebGroup = (
  groupId: string,
  body: ServiceTypeWebGroupPatch,
) =>
  tenant<ServiceTypeWebGroup>(`/service-types/web/groups/${groupId}`, {
    method: "PATCH",
    body,
  });

/** Deleting a pillar never deletes its services — the FK is ON DELETE SET NULL,
 *  so they fall back to the trailing unnamed group and keep rendering. The count
 *  comes back so the caller can say what moved. */
export const deleteServiceTypeWebGroup = (groupId: string) =>
  tenant<{ deleted: boolean; released_services: number }>(
    `/service-types/web/groups/${groupId}`,
    { method: "DELETE" },
  );

/** GET always 200 for an existing service type (`profile: null` when absent). */
export const getServiceTypeWeb = (serviceTypeId: string) =>
  tenant<ServiceTypeWebTab>(`/service-types/${serviceTypeId}/web`);

/** One upsert — create-when-absent, update-when-present. Returns the full tab. */
export const upsertServiceTypeWeb = (
  serviceTypeId: string,
  patch: ServiceTypeWebProfilePatch,
) =>
  tenant<ServiceTypeWebTab>(`/service-types/${serviceTypeId}/web`, {
    method: "PUT",
    body: patch,
  });

/* ── AI drafting ──────────────────────────────────────────────────────────
   The assistant that turns pasted prose into a page. It WRITES NOTHING: the
   proposal comes back as a profile-shaped patch and the author accepts it field
   by field in the review step. */

export type ServiceTypeWebToneLevel = "off" | "light" | "strong";

/** The five axes, in the order the wizard shows them. */
export const SERVICE_TYPE_WEB_TONE_AXES = [
  "operational",
  "commercial",
  "seo",
  "corridor",
  "plain",
] as const;
export type ServiceTypeWebToneAxis =
  (typeof SERVICE_TYPE_WEB_TONE_AXES)[number];
export type ServiceTypeWebTone = Record<
  ServiceTypeWebToneAxis,
  ServiceTypeWebToneLevel
>;

export const SERVICE_TYPE_WEB_TONE_DEFAULT: ServiceTypeWebTone = {
  operational: "strong",
  commercial: "light",
  seo: "strong",
  corridor: "light",
  plain: "strong",
};

export type ServiceTypeWebAiRequest = {
  source: "existing" | "scratch";
  /** Required for `existing`; meaningless for `scratch`. */
  licence?: "structure" | "tighten" | "rewrite";
  language_mode?: "each" | "extend";
  primary?: "en" | "fr";
  tone?: ServiceTypeWebTone;
  instructions?: string;
};

export type ServiceTypeWebAiResult = {
  manual_required: boolean;
  /** Present when the assistant could not be used or its answer was unusable. */
  reason?: string;
  provider?: string | null;
  languages?: { lang: "en" | "fr"; ok: boolean }[];
  /**
   * True only when every language went down the structure path, where the
   * author's own paragraphs were copied rather than regenerated. The review
   * step says so, because it is the difference between "we added headings" and
   * "we rewrote your page".
   */
  prose_preserved?: boolean;
  proposal?: ServiceTypeWebProfilePatch;
  /**
   * Bilingual FAQ rows, ready for `replaceServiceTypeWebFaq`. Empty when only
   * one language was drafted — a row needs both, so there is nothing to offer.
   */
  faq?: ServiceTypeWebFaqRow[];
  /** Why the FAQ is absent, when copy came back but no pair could be built. */
  faq_unavailable?: "single_language";
};

export const draftServiceTypeWebCopy = (
  serviceTypeId: string,
  body: ServiceTypeWebAiRequest,
) =>
  tenant<ServiceTypeWebAiResult>(`/service-types/${serviceTypeId}/web/ai-copy`, {
    method: "POST",
    body,
  });

export const publishServiceTypeWeb = (serviceTypeId: string) =>
  tenant<ServiceTypeWebTab>(`/service-types/${serviceTypeId}/web/publish`, {
    method: "POST",
    body: {},
  });

export const unpublishServiceTypeWeb = (serviceTypeId: string) =>
  tenant<ServiceTypeWebTab>(`/service-types/${serviceTypeId}/web/unpublish`, {
    method: "POST",
    body: {},
  });

export const uploadServiceTypeWebMedia = (
  serviceTypeId: string,
  body: {
    role: "COVER" | "ICON" | "GALLERY";
    data_url: string;
    original_name?: string;
  },
  onProgress?: (percent: number) => void,
) =>
  onProgress
    ? tenantWithProgress<ServiceTypeWebTab>(
        `/service-types/${serviceTypeId}/web/media`,
        body,
        onProgress,
      )
    : tenant<ServiceTypeWebTab>(`/service-types/${serviceTypeId}/web/media`, {
        method: "POST",
        body,
      });

export const removeServiceTypeWebMedia = (
  serviceTypeId: string,
  documentId: string,
) =>
  tenant<ServiceTypeWebTab>(
    `/service-types/${serviceTypeId}/web/media/${documentId}`,
    { method: "DELETE" },
  );

export const replaceServiceTypeWebFaq = (
  serviceTypeId: string,
  rows: ServiceTypeWebFaqRow[],
) =>
  tenant<{ faq: ServiceTypeWebFaqRow[]; tab: ServiceTypeWebTab }>(
    `/service-types/${serviceTypeId}/web/faq`,
    { method: "PUT", body: { rows } },
  );

export const replaceServiceTypeWebRelated = (
  serviceTypeId: string,
  relatedServiceTypeIds: string[],
) =>
  tenant<{ related: string[]; tab: ServiceTypeWebTab }>(
    `/service-types/${serviceTypeId}/web/related`,
    {
      method: "PUT",
      body: { related_service_type_ids: relatedServiceTypeIds },
    },
  );
