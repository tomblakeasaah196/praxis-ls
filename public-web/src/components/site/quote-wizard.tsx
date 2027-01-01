import * as React from "react";
import { withChunkReload } from "@/lib/report";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Honeypot, Input, Textarea } from "@/components/ui/field";
import { Stepper, type Step } from "@/components/ui/stepper";
import { cn } from "@/lib/cn";
import { ErrorState, SuccessState } from "@/components/state";
import { ArrowRightIcon } from "@/components/ui/icons";
import { quoteRequests, type QuoteRequest } from "@/lib/intake-api";
import type { HumanState } from "@/components/site/human-check";

/** The bot check (website v2, PR 2), loaded apart so the quote page's first
 *  paint stays inside its budget (check-bundle F-18). */
const HumanCheck = React.lazy(
  withChunkReload(() =>
    import("@/components/site/human-check").then((m) => ({ default: m.HumanCheck })),
  ),
);
import type { PlacePick, KnownPlace } from "@/lib/places-api";
import type { PlaceKind, PortChoice } from "@/lib/port-search";
import { sendIntake, useIntake } from "@/lib/use-intake";
import { useWizardDraft } from "@/lib/use-wizard-draft";
import { getLang } from "@/lib/i18n";
import { pickText, type QuoteFormService } from "@/lib/services-api";
import { WebsiteServiceStep } from "@/components/quote/website-service-step";
import type { QeAnswers, QeResult } from "@praxis/shared/rules/quote-engine";
import {
  asQuoteService,
  incotermToSend,
  INCOTERM_NOT_SURE,
  serviceName,
  type EnquiryShape,
  type QuoteCard,
  type QuoteService,
} from "@/lib/quote-scope";
import { useQuoteDocuments, type StageDocument } from "@/lib/use-quote-documents";
import { EMPTY_PICK, pickedService, pickProblems, type ServicePick } from "@/lib/quote-pick";
import type { PackageAnswer } from "@/lib/package-draft";

/**
 * The cards-and-flows first step and the Incoterm chips are drawn only for a
 * payload with no website services (an older API, a cached tab), so they load
 * on demand (website v2, PR 3) and the quote page stays inside its budget.
 */
const QuoteServiceStep = React.lazy(
  withChunkReload(() =>
    import("@/components/quote/quote-service-step").then((m) => ({ default: m.QuoteServiceStep })),
  ),
);
const IncotermChoice = React.lazy(
  withChunkReload(() =>
    import("@/components/quote/incoterm-choice").then((m) => ({ default: m.IncotermChoice })),
  ),
);
/** Asked of an air request only, so it loads with the one that needs it. */
const PackageSizes = React.lazy(
  withChunkReload(() =>
    import("@/components/quote/package-sizes").then((m) => ({ default: m.PackageSizes })),
  ),
);
// The shared quote steps' copy lives outside the entry dictionary; see
// quote-steps-i18n.ts. Imported for the side effect.
import "@/components/quote/quote-steps-i18n";

/**
 * The documents step — the file picker, its previews and the compressor — is
 * the fourth of five steps and the heaviest, so it is not in the quote page's
 * own payload (`check-bundle.mjs` caps that at 16 kB). The wizard starts the
 * fetch as soon as it is on screen (`prefetchDocumentsStep` below), so by the
 * time a visitor has answered three steps the chunk is in, and the Suspense
 * fallback is what someone sees only if they get there faster than a request.
 */
const loadDocumentsStep = () => import("@/components/quote/quote-documents");
/** The address search is the second step's, so it is not in the page's first load. */
const loadPlaceInput = () => import("@/components/ui/place-input");
const PlaceInput = React.lazy(withChunkReload(() => loadPlaceInput().then((m) => ({ default: m.PlaceInput }))));
/**
 * The port field carries the ranking the API uses (rules/place-search), so it is
 * a chunk of its own too, fetched as soon as a sea or air service is chosen.
 */
const loadPortInput = () => import("@/components/ui/port-input");
const PortInput = React.lazy(withChunkReload(loadPortInput));
/**
 * "Your Terms" (website v2, PR 3) carries the quote engine, so it is a chunk of
 * its own like the documents step, fetched as soon as the wizard is on screen.
 */
const loadTermsStep = () => import("@/components/quote/quote-terms-step");
/** Only a storage quote has a select (how long), on its second step. */
const loadSelect = () => import("@/components/ui/select-field");
const Select = React.lazy(withChunkReload(() => loadSelect().then((m) => ({ default: m.Select }))));
const QuoteTermsStep = React.lazy(withChunkReload(loadTermsStep));
const QuoteDocumentsStep = React.lazy(withChunkReload(loadDocumentsStep));

/**
 * The quote desk, as five short questions instead of one wall of fields: what
 * you need, the route, the cargo, the documents, and where to send the answer.
 *
 * ONE FORM, TWO DOORS (POR-01). The website draws it for a stranger; the client
 * portal draws the same component for somebody who has signed in, and passes a
 * `door` saying what that changes: who is asking is known, their files go up as
 * they are picked, and the request is sent through the portal. Everything a
 * reader answers is here, once.
 *
 * ── ONE INTAKE MODEL (tenant review, meeting 6, PR 2) ──────────────────────
 *
 * Before website services (14640) the first step was `quote-service-step`: six
 * cards — Sea, Air, Rail, Road under a "Transport" label, then Storage and
 * Customs — read off the tenant's published services, then the flow (Import, Export,
 * End-to-End, Inland, Hinterland) when the card holds more than one, then
 * "into or out of the hinterland" for a hinterland transit. The request then
 * carries the SERVICE TYPE itself (`service_type_id`); it used to post only the
 * service's name and drop the id it knew (item 2.1).
 *
 * The Incoterm is chosen from the terms the SERVICE offers, plus "Not sure"
 * (owner decision Q3) — no list is written into this file any more.
 *
 * Documents are a step of their own and strongly encouraged — the commercial
 * invoice is what lets the desk price — but stay optional: a stranger may not
 * have one yet and must not be turned away (owner decision Q6). They travel in
 * the request itself, with a 0→100 % bar while they go up, and every one lands
 * in the desk's Attachments tab (item 2.7).
 *
 * What was NOT taken from the tenant's old site, and still is not: an
 * `onsubmit="return false;"` that made every `required` decorative (each step
 * validates before it advances, and the same rules gate the final submit), a
 * third-party geocoder (ours goes through our own endpoint and is stored), and
 * `alert()` (errors are inline and designed).
 *
 * ── THE PRE-LAUNCH STATE ───────────────────────────────────────────────────
 *
 * A tenant whose service profiles are still drafts has a live quote page and
 * nothing published. The six cards are then all offered, the visitor types the
 * service in words, no service type is sent, and no Incoterm is asked (there is
 * no service to read the terms from) — the request is filed "to be determined"
 * and the desk follows up.
 */

const WAREHOUSE_DURATIONS = [
  "LESS_THAN_7_DAYS",
  "DAYS_7_TO_14",
  "DAYS_15_TO_30",
  "OVER_30_DAYS",
  "UNKNOWN",
] as const;

/** The website's document ceilings — the intake's own (public_intake.service). */
const DOCS_MAX = 3;
const DOC_MAX_BYTES = 8 * 1024 * 1024;
const DOCS_TOTAL_BYTES = 12 * 1024 * 1024;
/** What the intake can sniff: PDF and the two image formats (no WebP there). */
const DOC_TYPES = ["application/pdf", "image/png", "image/jpeg"];

const EMAIL_RE = /.+@.+\..+/;
const DRAFT_KEY = "praxis.quote.draft";

/** What opening the form from the client portal changes (POR-01). */
export type QuoteDoor = {
  /** Where an unfinished request is kept: one per person, never the website's. */
  draftKey: string;
  /** Who is asking, read off the sign-in: shown, not asked again. */
  requester: React.ReactNode;
  /** The one line of it they may correct for this request. */
  phone: string;
  /** Each file goes up as it is picked, and the request then names it. */
  documents: { maxFiles: number; maxBytes: number; stage: StageDocument };
  /** Must a sea or air request choose its ports from the list (PRT-05)? */
  mustPickPort: boolean;
  /** Their own places of collection and delivery, offered before any search. */
  places?: KnownPlace[];
  /**
   * Which of the company's offices should answer, when there is a choice to make
   * (27/12/2026). The door draws the question, so the website, which never asks
   * it, does not download it. "" is "let the team decide".
   */
  office?: { regions: string[]; ask: (region: string, onChange: (region: string) => void) => React.ReactNode };
  send: (body: object) => Promise<{ reference: string | null }>;
  errorText: (e: unknown) => string;
  /** Sent: the page behind the form shows the request. */
  onSent: () => void;
};

type Draft = ServicePick & {
  /** The website service picked (14640), when the tenant offers them. */
  websiteServiceId: string;
  /** The answers to the quote engine's questions for that service. */
  answers: QeAnswers;
  /** Typed only on the pre-launch fallback, where there is no service to pick. */
  service_category: string;
  origin_location: string;
  destination_location: string;
  /** The ports behind the two texts above, on a sea or air request. Kept with
   *  the draft, so a refresh does not turn a chosen port back into words. */
  origin_port: PortChoice | null;
  destination_port: PortChoice | null;
  delivery_location: string;
  warehouse_location: string;
  warehouse_duration: string;
  /** A code, or "" for "Not sure". */
  incoterm: string;
  estimated_weight: string;
  packages?: PackageAnswer;
  project_cargo_flag: boolean;
  cargo_description: string;
  additional_notes: string;
  requester_name: string;
  requester_company: string;
  requester_email: string;
  requester_phone: string;
  /** Asked in the portal only; "" leaves it to the team. */
  office_region: string;
};

const EMPTY: Draft = {
  ...EMPTY_PICK,
  websiteServiceId: "",
  answers: {},
  service_category: "",
  origin_location: "",
  destination_location: "",
  origin_port: null,
  destination_port: null,
  delivery_location: "",
  warehouse_location: "",
  warehouse_duration: "",
  incoterm: "",
  estimated_weight: "",
  project_cargo_flag: false,
  cargo_description: "",
  additional_notes: "",
  requester_name: "",
  requester_company: "",
  requester_email: "",
  requester_phone: "",
  office_region: "",
};

/** Which pair of route labels a card asks for — a port for sea, an airport for air, a place otherwise. */
function routeLabelKeys(card: QuoteCard | ""): { origin: string; destination: string } {
  if (card === "SEA") return { origin: "originPort", destination: "destinationPort" };
  if (card === "AIR") return { origin: "originAirport", destination: "destinationAirport" };
  return { origin: "originPlace", destination: "destinationPlace" };
}

/** What the request sends for a chosen port: its id, and the name it was shown by. */
const portPick = (port: PortChoice | null) => (port ? { geo_place_id: port.geo_place_id, query: port.name } : undefined);

const readAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(file);
  });

export function QuoteWizard({
  services: rows = [],
  /** The families the services page uses, for grouping the first question. */
  groups,
  /**
   * The service this form was opened FROM — a service page's own quote band.
   * The first step arrives already answered, and stays editable: somebody may
   * open the sea page and decide they want the air service.
   */
  preselect = null,
  /** Opened from the client portal; the website passes none. */
  door,
}: {
  services?: QuoteFormService[];
  groups?: { key: string | null; name_en: string | null; name_fr: string | null; services: QuoteFormService[] }[];
  preselect?: QuoteFormService | null;
  door?: QuoteDoor;
}) {
  const { t } = useTranslation();
  const lang = getLang();
  const services = React.useMemo<QuoteService[]>(() => rows.map(asQuoteService), [rows]);
  const fallback = services.length === 0;
  /**
   * WEBSITE SERVICES (14640): every published row carries the quote engine's
   * view of it, so the visitor picks "Sea Freight" and the engine, on the next
   * step, works out the exact service, the Incoterm and the scope. A payload
   * from before that (a cached tab, an older API) keeps the cards and flows.
   */
  const websitePath = rows.length > 0 && rows.every((r) => Boolean(r.quote));
  const [terms, setTerms] = React.useState<{ id: string; result: QeResult } | null>(null);
  const [f, setF, clearDraft] = useWizardDraft<Draft>(door ? door.draftKey : DRAFT_KEY, door ? { ...EMPTY, requester_phone: door.phone } : EMPTY);
  const [step, setStep] = React.useState(0);
  /** Whether the visitor has changed step yet — see `goTo`. */
  const [moved, setMoved] = React.useState(false);
  const [furthest, setFurthest] = React.useState(0);
  // Shown only after an attempt to advance: pointing at a field somebody has
  // not reached yet is nagging, not validating.
  const [showErrors, setShowErrors] = React.useState(false);
  const [originPick, setOriginPick] = React.useState<PlacePick | null>(null);
  const [destinationPick, setDestinationPick] = React.useState<PlacePick | null>(null);
  const [deliveryPick, setDeliveryPick] = React.useState<PlacePick | null>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  // The bot check on Submit (website v2, PR 2). "off" when the tenant has no
  // keys, and for somebody who has signed in.
  const [human, setHuman] = React.useState<HumanState>(door ? "off" : "pending");

  const docs = useQuoteDocuments({
    ...(door
      ? { maxBytes: door.documents.maxBytes, maxFiles: door.documents.maxFiles, upload: door.documents.stage }
      : { maxBytes: DOC_MAX_BYTES, maxTotalBytes: DOCS_TOTAL_BYTES, maxFiles: DOCS_MAX, types: DOC_TYPES }),
    messages: {
      badType: t("site.quote.fileType"),
      tooBig: t("site.quoteSteps.docsTooBig"),
      tooMany: t("site.quoteSteps.docsTooMany"),
      totalTooBig: t("site.quoteSteps.docsTotalTooBig"),
      unreadable: t("site.quoteSteps.docsUnreadable"),
    },
  });

  // Off the critical path, ahead of need — see `loadDocumentsStep`.
  React.useEffect(() => {
    void loadDocumentsStep();
    void loadSelect();
    void loadPlaceInput();
    if (websitePath) void loadTermsStep();
  }, [websitePath]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((s) => ({ ...s, [k]: v }));

  const intake = useIntake<{ reference: string | null }>({
    send: (body, startedAt) => {
      if (door) return door.send(body);
      const q = body as QuoteRequest;
      return sendIntake(quoteRequests, q, startedAt, (pct) => docs.setAllProgress(pct));
    },
    onRateLimited: t("site.quote.limited"),
    onFailed: t("site.quote.err"),
    errorText: door?.errorText,
  });

  const chosen = websitePath ? null : pickedService(services, f);
  const chosenWeb = websitePath ? rows.find((r) => r.service_type_id === f.websiteServiceId) || null : null;
  const asksTerms = Boolean(chosenWeb && chosenWeb.quote && chosenWeb.quote.asks);
  const termsResult = terms && chosenWeb && terms.id === chosenWeb.service_type_id ? terms.result : null;
  // The work ends at the client's door (their premises, or a term that
  // delivers there): the desk needs the address, not only the town (E2E-19).
  const toDoor = Boolean(termsResult && termsResult.scope && termsResult.scope.final_delivery);
  const onTermsResult = React.useCallback(
    (result: QeResult) => setTerms(chosenWeb ? { id: chosenWeb.service_type_id, result } : null),
    [chosenWeb],
  );

  /**
   * What this enquiry has to ask — the service's own answer (13774) where one
   * is chosen. On the pre-launch fallback the card is all there is: storage is
   * a place and a duration, anything else a route.
   */
  const shape: EnquiryShape = chosenWeb
    ? chosenWeb.enquiry_shape || "ROUTE"
    : chosen
      ? chosen.enquiry_shape
      : f.card === "STORAGE"
        ? "STORAGE"
        : "ROUTE";
  const warehousing = shape === "STORAGE";
  // A sea route runs port to port and an air route airport to airport: both
  // fields search the library of them, never towns (E2E-19, PRT-03).
  const routeCard = chosenWeb && chosenWeb.quote ? chosenWeb.quote.card : f.card;
  const portKind: PlaceKind | null = shape !== "ROUTE" ? null : routeCard === "SEA" ? "SEAPORT" : routeCard === "AIR" ? "AIRPORT" : null;
  /** The chosen port, while it is still the kind the route asks for: a seaport is
   *  no answer once the visitor has switched to air. */
  const portOf = (end: "origin" | "destination") => {
    const port = f[`${end}_port`];
    return port && port.kind === portKind ? port : null;
  };
  const [mustPickPort, setMustPickPort] = React.useState(door ? door.mustPickPort : false);
  const askMustPick = !door;
  React.useEffect(() => {
    if (!portKind) return;
    void loadPortInput();
    if (!askMustPick) return;
    void import("@/components/site/human-check")
      .then((m) => m.intakeConfig())
      .then((c) => setMustPickPort(c?.quote_port_must_pick === true))
      // class D, best-effort: typed ports are fine then, and the server has the last word.
      .catch(() => undefined);
  }, [portKind, askMustPick]);
  // An office kept in a draft and no longer offered is the team's to decide again.
  const officeRegion = door?.office?.regions.includes(f.office_region) ? f.office_region : "";
  /* No movement to describe, so no step to describe it in. */
  const noRoute = shape === "NONE";
  // Air freight is priced on weight and volume, so it asks for the packages (E2E-19).
  const byAir = routeCard === "AIR" && shape === "ROUTE";

  const preselectId = preselect?.service_type_id || "";
  React.useEffect(() => {
    if (!preselect || !preselectId) return;
    // Never over a draft in progress: somebody who half-filled this form and
    // came back through a different service page keeps what they chose.
    if (preselect.quote) {
      setF((prev) => (prev.websiteServiceId ? prev : { ...prev, websiteServiceId: preselect.service_type_id, answers: {} }));
      return;
    }
    const svc = asQuoteService(preselect);
    setF((prev) => (prev.serviceTypeId || prev.card ? prev : { ...prev, card: svc.card, serviceTypeId: svc.service_type_id, hinterland: "" }));
    // `preselectId` only — the row object is rebuilt on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectId]);

  /**
   * The steps this enquiry actually has. BUILT, not a constant: a no-movement
   * service drops the route step, and everything downstream reads positions
   * out of THIS array — validation switches on a step KEY, never an index.
   */
  const STEPS: Step[] = [
    { key: "need", label: t("site.quote.stepNeed") },
    ...(asksTerms ? [{ key: "terms", label: t("site.quoteSteps.stepTerms") }] : []),
    ...(noRoute ? [] : [{ key: "route", label: warehousing ? t("site.quote.stepStorage") : t("site.quote.stepRoute") }]),
    { key: "details", label: t("site.quote.stepDetails") },
    { key: "documents", label: t("site.quote.stepDocuments") },
    { key: "contact", label: t("site.quote.stepContact") },
  ];
  /* Clamped, because the list can shorten under somebody standing on its last
     step (switch to a no-movement service and the route step disappears). */
  const stepIndex = Math.min(step, STEPS.length - 1);
  const stepKey = STEPS[stepIndex].key;

  /**
   * What each step will not let through. One place, so the "next" button, the
   * step dots and the final submit all agree.
   */
  function problems(key: string): Record<string, string> {
    const out: Record<string, string> = {};
    if (key === "need") {
      if (websitePath) {
        if (!chosenWeb) out.service = t("site.quote.errService");
      } else {
        Object.assign(out, pickProblems(services, f, t));
        if (fallback && !f.service_category.trim()) out.service_category = t("site.quote.errService");
      }
    }
    if (key === "terms" && !(termsResult && termsResult.complete)) out.terms = t("site.quoteSteps.errTerms");
    if (key === "route") {
      if (warehousing) {
        if (f.warehouse_location.trim().length < 2) out.warehouse_location = t("site.quote.errWarehouse");
      } else {
        if (f.origin_location.trim().length < 2) out.origin_location = t("site.quote.errOrigin");
        if (f.destination_location.trim().length < 2) out.destination_location = t("site.quote.errDestination");
        if (portKind && mustPickPort) {
          const choose = t(portKind === "AIRPORT" ? "site.port.mustPickAir" : "site.port.mustPickSea");
          if (!portOf("origin")) out.origin_location = choose;
          if (!portOf("destination")) out.destination_location = choose;
        }
        if (toDoor && f.delivery_location.trim().length < 5) out.delivery_location = t("site.quote.errDeliveryAddress");
      }
    }
    // A flag: the question says what is missing, in words that load with it.
    if (key === "details" && byAir && f.packages?.ok === false) out.packages = "incomplete";
    if (key === "documents") {
      if (docs.busy) out.documents = t(door ? "site.quoteSteps.docsSending" : "site.quoteSteps.docsPreparing");
      // Sent without it, and the client would believe it went.
      else if (docs.failed) out.documents = t("site.quoteSteps.errDocsFailed");
    }
    if (key === "contact" && !door) {
      if (f.requester_name.trim().length < 2) out.requester_name = t("site.quote.errName");
      if (!EMAIL_RE.test(f.requester_email.trim())) out.requester_email = t("site.quote.errEmail");
    }
    return out;
  }

  const localErrors = showErrors ? problems(stepKey) : {};
  const err = (k: string) => localErrors[k] || intake.fields[k] || undefined;

  function goTo(index: number) {
    setStep(index);
    setShowErrors(false);
    // §8.3's step transition arms itself only once the visitor has MOVED, so
    // the first step paints at full opacity with no animation at all.
    setMoved(true);
    // Focus the new step's heading: a screen reader hears which question it
    // is on before being dropped into a field.
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }

  function next() {
    if (Object.keys(problems(stepKey)).length > 0) {
      setShowErrors(true);
      return;
    }
    advance();
  }

  function advance() {
    const to = Math.min(stepIndex + 1, STEPS.length - 1);
    setFurthest((v) => Math.max(v, to));
    goTo(to);
  }

  /** Another service asks other questions: its answers start again. */
  const chooseWebsiteService = (id: string) =>
    setF((prev) => ({ ...prev, websiteServiceId: id, answers: id === prev.websiteServiceId ? prev.answers : {} }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Every step, not just this one — the dots let somebody jump back and
    // leave an earlier one incomplete.
    for (let i = 0; i < STEPS.length; i += 1) {
      if (Object.keys(problems(STEPS[i].key)).length > 0) {
        goTo(i);
        setShowErrors(true);
        return;
      }
    }
    const weight = Number(f.estimated_weight);
    const kept = docs.items.filter((d) => d.state !== "error" && d.file);
    let documents: QuoteRequest["documents"];
    try {
      documents = kept.length && !door
        ? await Promise.all(kept.map(async (d) => ({ data_url: await readAsDataUrl(d.file as File), filename: d.name, document_kind: d.kind })))
        : undefined;
    } catch {
      documents = undefined;
    }
    const body: QuoteRequest = {
      ...(door
        ? {}
        : {
            requester_name: f.requester_name.trim(),
            requester_company: f.requester_company.trim() || undefined,
            requester_email: f.requester_email.trim(),
          }),
      requester_phone: f.requester_phone.trim() || undefined,
      ...(officeRegion ? { office_region: officeRegion } : {}),
      ...(chosenWeb
        ? {
            website_service_id: chosenWeb.service_type_id,
            // The engine's own normalised answers: only the questions that
            // applied, exactly as the server will ask them again.
            quote_answers: (termsResult ? termsResult.answers : {}) as QuoteRequest["quote_answers"],
            service_category: pickText(chosenWeb, "name", lang) || undefined,
          }
        : chosen
        ? {
            service_type_id: chosen.service_type_id,
            service_category: serviceName(chosen, lang),
            ...(f.hinterland ? { hinterland_direction: f.hinterland } : {}),
          }
        : { service_category: f.service_category.trim() }),
      cargo_description: f.cargo_description.trim() || undefined,
      additional_notes: f.additional_notes.trim() || undefined,
      project_cargo_flag: f.project_cargo_flag,
      estimated_weight: Number.isFinite(weight) && weight > 0 ? weight : undefined,
      ...(byAir ? f.packages?.send : {}),
      // The schema requires one. A service with no delivery term sends N/A,
      // "Not sure" — or the pre-launch form, which has no list to ask from —
      // sends TBD: both are answers, not blanks.
      // The engine decides the term for a website service (the server, not
      // this form); the older path still sends one.
      ...(chosenWeb || door
        ? {}
        : { incoterm: chosen ? incotermToSend(chosen, f.incoterm) : warehousing || noRoute ? "N/A" : INCOTERM_NOT_SURE }),
      ...(noRoute
        ? {}
        : warehousing
          ? {
              warehouse_location: f.warehouse_location.trim(),
              warehouse_duration: (f.warehouse_duration as QuoteRequest["warehouse_duration"]) || undefined,
            }
          : {
              origin_location: f.origin_location.trim(),
              destination_location: f.destination_location.trim(),
              // Sent only while the text still matches what was picked — the
              // picker clears these the moment the input is edited.
              origin_place: portKind ? portPick(portOf("origin")) : originPick || undefined,
              destination_place: portKind ? portPick(portOf("destination")) : destinationPick || undefined,
              ...(toDoor && f.delivery_location.trim()
                ? { delivery_location: f.delivery_location.trim(), delivery_place: deliveryPick || undefined }
                : {}),
            }),
      ...(documents ? { documents } : {}),
    };
    const staged = kept.flatMap((d) => (d.docId ? [{ doc_id: d.docId, document_kind: d.kind }] : []));
    const r = await intake.submit(staged.length ? { ...body, documents: staged } : body);
    if (r) {
      if (documents) docs.setAllProgress(100, true);
      // A submitted draft that survives is a form that reappears pre-filled
      // and invites a duplicate.
      clearDraft();
      docs.reset();
      setOriginPick(null);
      setDestinationPick(null);
      door?.onSent();
    }
  }

  // The thank-you replaces a form the visitor finished at its foot: bring it,
  // and its reference, into view (E2E-35).
  const doneRef = React.useRef<HTMLDivElement>(null);
  const submitted = Boolean(intake.result);
  React.useEffect(() => {
    if (!submitted || !doneRef.current) return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    doneRef.current.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "start" });
    doneRef.current.focus({ preventScroll: true });
  }, [submitted]);

  if (intake.result) {
    return (
      <div ref={doneRef} tabIndex={-1} className="scroll-mt-24 outline-none">
      <SuccessState
        title={t("site.quote.sent")}
        hint={
          intake.result.reference ? (
            <>
              {t("site.quote.reference")}{" "}
              <span className="num font-semibold text-foreground">{intake.result.reference}</span>
            </>
          ) : undefined
        }
      />
      </div>
    );
  }

  const labels = routeLabelKeys(routeCard);

  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      <Stepper
        steps={STEPS}
        current={stepIndex}
        furthest={Math.min(furthest, STEPS.length - 1)}
        onGoTo={goTo}
        label={t("site.quote.stepsLabel")}
        counter={t("site.quote.stepCounter", { step: stepIndex + 1, total: STEPS.length })}
      />


      {/* THE HEADING MOVES; THE FIELDS DO NOT. §8.3's rule is "never animate a
          field into place under a cursor", so the rise is confined to the
          heading and the panel below fades without a transform. */}
      <div key={`head-${stepKey}`} className={cn("text-center", moved && "step-head")}>
        <h3 ref={headingRef} tabIndex={-1} className="font-display text-h3 font-semibold tracking-tight outline-none">
          {STEPS[stepIndex].label}
        </h3>
        <p className="mx-auto mt-2 max-w-measure text-muted-foreground">
          {stepKey === "terms"
            ? t("site.quoteSteps.stepHintTerms")
            : stepKey === "route" && warehousing
              ? t("site.quoteSteps.stepHintStorage")
              : t(`site.quote.stepHint_${stepKey}`)}
        </p>
      </div>

      <div key={`panel-${stepKey}`} className={cn(moved && "step-panel")}>
        {stepKey === "need" && websitePath && (
          <WebsiteServiceStep
            groups={groups && groups.length ? groups : [{ key: null, name_en: null, name_fr: null, services: rows }]}
            value={f.websiteServiceId}
            onChange={chooseWebsiteService}
            onPick={(id) => {
              // The service is this step's only question, and it is answered.
              chooseWebsiteService(id);
              advance();
            }}
            error={err("service") || err("website_service_id")}
            idPrefix="quote"
          />
        )}

        {stepKey === "terms" && chosenWeb && (
          <React.Suspense fallback={<p className="text-sm text-muted-foreground">{t("common.loading")}</p>}>
            <QuoteTermsStep
              service={chosenWeb}
              answers={f.answers}
              onAnswers={(answers) => set("answers", answers)}
              onResult={onTermsResult}
              idPrefix="quote"
            />
            {err("terms") || Object.keys(intake.fields).find((k) => k.startsWith("quote_answers")) ? (
              <p role="alert" className="mt-3 text-sm text-[rgb(var(--bad))]">
                {err("terms") || t("site.quoteSteps.errTerms")}
              </p>
            ) : null}
          </React.Suspense>
        )}

        {stepKey === "need" && !websitePath && (
          <div className="space-y-4">
            <React.Suspense fallback={<p className="text-sm text-muted-foreground">{t("common.loading")}</p>}>
            <QuoteServiceStep
              services={services}
              value={f}
              onChange={(pick) => setF((prev) => ({ ...prev, ...pick, incoterm: pick.serviceTypeId === prev.serviceTypeId ? prev.incoterm : "" }))}
              idPrefix="quote"
              errors={{ card: err("card") || err("mode"), service: err("service") || err("service_type_id"), hinterland: err("hinterland") || err("hinterland_direction") }}
            />
            </React.Suspense>
            {fallback ? (
              <Input
                label={t("site.quote.service")}
                required
                placeholder={t("site.quote.servicePlaceholder")}
                value={f.service_category}
                error={err("service_category")}
                onChange={(e) => set("service_category", e.target.value)}
              />
            ) : chosen ? (
              <p className="rounded-[calc(var(--radius)-2px)] border bg-[var(--secondary)] px-3 py-2.5 text-sm">
                <span className="text-muted-foreground">{t("site.quote.service")}: </span>
                <span className="font-medium">{serviceName(chosen, lang)}</span>
              </p>
            ) : null}
          </div>
        )}

        {stepKey === "route" && !warehousing && (
          <React.Suspense fallback={<p className="min-h-24 text-sm text-muted-foreground">{t("common.loading")}</p>}>
          <div className="space-y-5">
            {portKind ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {(["origin", "destination"] as const).map((end) => (
                    <PortInput
                      key={end}
                      id={`q-${end}`}
                      label={t(`site.quote.${labels[end]}`)}
                      required
                      kind={portKind}
                      value={f[`${end}_location`]}
                      choice={portOf(end)}
                      onChange={(text, port) => setF((prev) => ({ ...prev, [`${end}_location`]: text, [`${end}_port`]: port }))}
                      mustPick={mustPickPort}
                      error={err(`${end}_location`)}
                      placeholder={t(`site.quote.${end}Placeholder`)}
                    />
                  ))}
                </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <PlaceInput
                  id="q-origin"
                  label={t(`site.quote.${labels.origin}`)}
                  required
                  value={f.origin_location}
                  onChange={(v) => set("origin_location", v)}
                  onPick={setOriginPick}
                  known={door?.places}
                  error={err("origin_location")}
                  hint={t("site.quote.placeHint")}
                  placeholder={t("site.quote.originPlaceholder")}
                />
                <PlaceInput
                  id="q-destination"
                  label={t(`site.quote.${labels.destination}`)}
                  required
                  value={f.destination_location}
                  onChange={(v) => set("destination_location", v)}
                  onPick={setDestinationPick}
                  known={door?.places}
                  error={err("destination_location")}
                  placeholder={t("site.quote.destinationPlaceholder")}
                />
              </div>
            )}
            {toDoor ? (
              <PlaceInput
                id="q-delivery"
                label={t("site.quote.deliveryAddress")}
                required
                value={f.delivery_location}
                onChange={(v) => set("delivery_location", v)}
                onPick={setDeliveryPick}
                known={door?.places}
                error={err("delivery_location")}
                placeholder={t("site.quote.deliveryAddressPlaceholder")}
              />
            ) : null}
            {websitePath ? null : (
              <React.Suspense fallback={null}>
                <IncotermChoice service={chosen} value={f.incoterm} onChange={(code) => set("incoterm", code)} idPrefix="quote" />
              </React.Suspense>
            )}
            {err("incoterm") ? (
              <p role="alert" className="text-sm text-[rgb(var(--bad))]">
                {err("incoterm")}
              </p>
            ) : null}
          </div>
          </React.Suspense>
        )}

        {stepKey === "route" && warehousing && (
          <React.Suspense fallback={<p className="min-h-24 text-sm text-muted-foreground">{t("common.loading")}</p>}>
          <div className="grid gap-4 sm:grid-cols-2">
            <PlaceInput
              id="q-warehouse"
              label={t("site.quote.warehouseLocation")}
              required
              value={f.warehouse_location}
              onChange={(v) => set("warehouse_location", v)}
              // Storage has no route, so nothing is geocoded here: the desk
              // needs the town, not a pin on a warehouse not yet chosen.
              onPick={() => undefined}
              error={err("warehouse_location")}
              placeholder={t("site.quote.warehousePlaceholder")}
            />
            <React.Suspense fallback={null}>
              <Select
                label={t("site.quote.warehouseDuration")}
                value={f.warehouse_duration}
                error={err("warehouse_duration")}
                onChange={(e) => set("warehouse_duration", e.target.value)}
                options={[
                  { value: "", label: t("site.quote.durationPick") },
                  ...WAREHOUSE_DURATIONS.map((d) => ({ value: d, label: t(`site.quote.duration${d}`) })),
                ]}
              />
            </React.Suspense>
          </div>
          </React.Suspense>
        )}

        {stepKey === "details" && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={t("site.quote.weight")}
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                hint={t("site.quote.weightHint")}
                value={f.estimated_weight}
                error={err("estimated_weight")}
                onChange={(e) => set("estimated_weight", e.target.value)}
              />
              <div className="flex items-end">
                <label className="flex cursor-pointer items-start gap-3 rounded-[calc(var(--radius)-2px)] border p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={f.project_cargo_flag}
                    onChange={(e) => set("project_cargo_flag", e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[rgb(var(--brand-orange))]"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium">{t("site.quote.projectCargo")}</span>
                    <span className="block text-muted-foreground">{t(byAir ? "site.quoteSteps.projectCargoHintAIR" : "site.quote.projectCargoHint")}</span>
                  </span>
                </label>
              </div>
            </div>
            {byAir ? (
              <React.Suspense fallback={<p className="text-sm text-muted-foreground">{t("common.loading")}</p>}>
                <PackageSizes
                  value={f.packages}
                  onChange={(v) => set("packages", v)}
                  wrong={Boolean(err("packages") || err("package_sizes"))}
                />
              </React.Suspense>
            ) : null}
            <Textarea
              label={t("site.quote.cargo")}
              hint={t(routeCard === "SEA" ? "site.quote.cargoHint" : `site.quoteSteps.cargoHint${byAir ? "AIR" : "Other"}`)}
              rows={4}
              maxLength={5000}
              value={f.cargo_description}
              error={err("cargo_description")}
              onChange={(e) => set("cargo_description", e.target.value)}
            />
          </div>
        )}

        {stepKey === "documents" && (
          <React.Suspense fallback={<p className="text-sm text-muted-foreground">{t("common.loading")}</p>}>
            <QuoteDocumentsStep docs={docs} variant="site" idPrefix="quote" error={err("documents")} />
          </React.Suspense>
        )}

        {stepKey === "contact" && (
          <div className="space-y-4">
            {door?.requester}
            {door?.office?.ask(officeRegion, (region) => set("office_region", region))}
            <div className="grid gap-4 sm:grid-cols-2">
              {door ? null : (
              <>
              <Input
                label={t("site.quote.name")}
                required
                autoComplete="name"
                value={f.requester_name}
                error={err("requester_name")}
                onChange={(e) => set("requester_name", e.target.value)}
              />
              <Input
                label={t("site.quote.company")}
                autoComplete="organization"
                value={f.requester_company}
                error={err("requester_company")}
                onChange={(e) => set("requester_company", e.target.value)}
              />
              <Input
                label={t("site.quote.email")}
                type="email"
                required
                autoComplete="email"
                value={f.requester_email}
                error={err("requester_email")}
                onChange={(e) => set("requester_email", e.target.value)}
              />
              </>
              )}
              <Input
                label={t("site.quote.phone")}
                type="tel"
                autoComplete="tel"
                value={f.requester_phone}
                error={err("requester_phone")}
                onChange={(e) => set("requester_phone", e.target.value)}
              />
            </div>
            <Textarea
              label={t("site.quote.notes")}
              hint={t("site.quote.notesHint")}
              rows={3}
              maxLength={5000}
              value={f.additional_notes}
              error={err("additional_notes")}
              onChange={(e) => set("additional_notes", e.target.value)}
            />
          </div>
        )}
      </div>

      {/* OUTSIDE the animated panel: the honeypot must be present and inert for
          a scraper on every step. Neither trap is for somebody who signed in. */}
      {door ? null : (
        <>
          <Honeypot value={intake.honeypot} onChange={intake.setHoneypot} />
          <React.Suspense fallback={null}>
            <HumanCheck action="quote" onState={setHuman} className="mt-2" />
          </React.Suspense>
        </>
      )}
      {human === "error" ? (
        <p role="alert" className="mt-2 text-sm text-[rgb(var(--bad))]">
          {t("errors.humanCheckUnavailable")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        {/* Beside Submit, not above the stepper: on the last step the top of
            the form is out of sight, so a refused send looked like a dead button. */}
        {intake.error ? <ErrorState message={intake.error} className="w-full" /> : null}
        <p className="text-xs text-muted-foreground">{t("site.quote.privacy")}</p>
        <div className="flex items-center gap-2">
          {stepIndex > 0 && (
            <Button type="button" variant="outline" onClick={() => goTo(stepIndex - 1)}>
              {t("common.back")}
            </Button>
          )}
          {/* Keyed: without it React turns the Continue button INTO the Submit
              button while its own click is still being handled, and the browser
              then submits a step nobody has read (E2E-57). */}
          {stepIndex < STEPS.length - 1 ? (
            <Button key="next" type="button" size="lg" onClick={next}>
              {t("site.quote.next")}
              <ArrowRightIcon size={16} className="ml-2" />
            </Button>
          ) : (
            <Button key="send" type="submit" size="lg" loading={intake.busy} disabled={intake.busy || (human !== "off" && human !== "ready")}>
              {intake.busy ? t("site.quote.sending") : t("site.quote.submit")}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
