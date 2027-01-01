/**
 * The public intake API — the four ways a stranger puts something INTO this
 * tenant's pipeline: `/api/tenant/public/intake/*`.
 *
 * ── THE SHAPE OF EVERY CALL HERE IS NOT A STYLE CHOICE ─────────────────────
 *
 * `public_intake.validator.js` parses each body with a Zod schema that ends in
 * `.strict()`. An unrecognised key is not ignored — it is a 422 with
 * `error.fields`, and the request never reaches the service. That is the right
 * boundary for an anonymous write endpoint, and it has one consequence a
 * frontend must respect:
 *
 *   **A form may send only the keys below. Not one more.**
 *
 * `client/src/features/public/public-site.tsx` sent `service_type` and
 * `estimated_weight` on the quote form when neither was in `schemas.quote`, so
 * every quote request from the shipped marketing page was refused with a
 * generic "Something went wrong" (see `public-web/README.md` › FINDINGS). WS2
 * took the other branch of that fix and GREW the schema: `estimated_weight`,
 * `project_cargo_flag`, `warehouse_location`, `warehouse_duration` and
 * `additional_notes` are accepted now, and all but the last were already
 * columns on `quote_request` (migration 0683) waiting for a caller.
 *
 * `service_type` remains absent on purpose. On that table it is the INCOTERM
 * under a misleading name, and `incoterm` is the field this form actually
 * sends.
 *
 * ── THE SPAM TRAP ───────────────────────────────────────────────────────────
 *
 * Every intake schema also accepts two trap fields:
 *   · `website_url` — a honeypot that must be absent or EMPTY (`max(0)`), and
 *     is deleted before the service sees it;
 *   · `form_started_at` — an int (ms), and the middleware rejects a submission
 *     that arrives less than 1500 ms after it, as `SPAM_REJECTED`.
 *
 * A bot posts the payload it scraped; a human takes longer than 1.5 seconds to
 * type a name. `useIntakeForm` therefore stamps the mount time and sends it. It
 * costs one number and it is the only reason a 5-per-hour rate limit (see the
 * routes) is not going to be tripped by the first scraper that finds the
 * endpoint — which matters because the limit is per-connection, and an office
 * behind one NAT address shares it.
 */
import { publicApi, PublicApiError, type FieldErrors } from "./api";
import { getLang } from "./i18n";
import type { PlacePick } from "./places-api";
import type { DocumentKind, HinterlandDirection } from "./quote-scope";
import type { PackageSize } from "@praxis/shared/rules/packages";

export type IntakeReceipt = { received: boolean; reference: string };

/** The honeypot + timing fields every intake schema accepts. */
export type Trap = { website_url?: ""; form_started_at?: number };

export type QuoteRequest = Trap & {
  requester_name?: string;
  requester_company?: string;
  requester_email?: string;
  requester_phone?: string;
  service_category?: string;
  /** The published service the visitor picked (meeting 6, PR 2) — the server
   *  stores it, and writes `service_category` from its name. */
  service_type_id?: string;
  /** For a hinterland transit: into it (import) or out of it (export). */
  hinterland_direction?: HinterlandDirection;
  /**
   * The website service the visitor picked and their answers to the quote
   * engine's questions (14640). The server runs the engine itself and decides
   * the service type, the Incoterm and the scope; nothing else is read for them.
   */
  website_service_id?: string;
  quote_answers?: Partial<Record<"direction" | "knows" | "incoterm" | "party" | "start" | "end" | "insured" | "member", string>>;
  origin_location?: string;
  destination_location?: string;
  /** The delivery address, asked when the work ends at the client's premises (E2E-19). */
  delivery_location?: string;
  delivery_place?: PlacePick;
  cargo_description?: string;
  incoterm?: string;
  /* ── WS2 (migration 12756 + the grown public schema) ───────────────────── */
  estimated_weight?: number;
  /** What the cargo is packed as (E2E-19): the server adds the rows up. */
  package_sizes?: PackageSize[];
  /** Typed only when the sizes do not give it. */
  volume_cbm?: number;
  project_cargo_flag?: boolean;
  warehouse_location?: string;
  warehouse_duration?:
    | "LESS_THAN_7_DAYS"
    | "DAYS_7_TO_14"
    | "DAYS_15_TO_30"
    | "OVER_30_DAYS"
    | "UNKNOWN";
  additional_notes?: string;
  /**
   * A place picked from `/public/places` — the provider's id and the text that
   * produced it, and deliberately NOT the coordinates the picker displayed.
   * The server re-asks the provider and stores ITS answer, so a body that could
   * carry a coordinate could carry any coordinate and have it stored as
   * provider-vouched. The schema rejects one if it is sent.
   */
  origin_place?: PlacePick;
  destination_place?: PlacePick;
  /**
   * Up to three documents, each a base64 data URL with what it is — strongly
   * encouraged, never required: a stranger may not have an invoice yet
   * (owner decision Q6). Every one reaches the desk's Attachments tab.
   */
  documents?: { data_url: string; filename?: string; document_kind?: DocumentKind }[];
};

/** A visitor's file, as the request carries it (SmartLS website v2, PR 2). */
export type IntakeDocument = { data_url: string; filename?: string };

export type ContactEnquiry = Trap & {
  name?: string;
  email?: string;
  phone?: string;
  company_name?: string;
  subject?: string;
  message: string;
  enquiry_type?: "GENERAL_ENQUIRY" | "PARTNERSHIP" | "CAREERS" | "MEDIA";
  /** Up to ten files, 20 MB in all; the server types them from their bytes. */
  documents?: IntakeDocument[];
  /** The site path the visitor wrote from, so the desk knows what they read. */
  origin_page?: string;
};

/** The floating message button: the same desk, and the email is required. */
export type WebsiteMessage = Trap & {
  email: string;
  message: string;
  name?: string;
  company_name?: string;
  phone?: string;
  documents?: IntakeDocument[];
  origin_page?: string;
};

/**
 * The body an intake endpoint receives: the form's fields and when it was
 * started, with the empties dropped. Shared with `sendIntake`, whose
 * document-carrying send must clean exactly as this one does.
 */
export const cleanIntake = <T>(body: T & Trap, startedAt: number | undefined): T & Trap =>
  // Empty strings are dropped: `.strict()` accepts the key, but the services
  // write `data.x || null` and an empty subject on a lead is noise in a queue.
  //
  // `false` and `0` are NOT dropped, and the filter is written to compare
  // against the three empties explicitly for that reason. `project_cargo_flag:
  // false` is a real answer to a real question — a filter on falsiness would
  // silently turn "no, this is ordinary cargo" into "unanswered".
  Object.fromEntries(
    Object.entries({ ...body, form_started_at: startedAt }).filter(
      ([, v]) => v !== "" && v !== undefined && v !== null,
    ),
  ) as T & Trap;

/** Which bot-check token each intake path carries (`X-Turnstile-Token`). */
export const HUMAN_ACTION_FOR = {
  "/public/intake/quote-requests": "quote",
  "/public/intake/contact-enquiries": "contact",
  "/public/intake/messages": "message",
} as const;

const submit = <T>(
  path: keyof typeof HUMAN_ACTION_FOR,
  body: T & Trap,
  startedAt: number | undefined,
): Promise<IntakeReceipt> =>
  publicApi<IntakeReceipt>(path, {
    method: "POST",
    body: cleanIntake(body, startedAt),
    human: HUMAN_ACTION_FOR[path],
    // The language the visitor reads the site in: their acknowledgement is
    // written in it (E2E-16). A query, not a body field: the shapes are strict.
    query: { lang: getLang() },
  });

export const quoteRequests = {
  path: "/public/intake/quote-requests" as const,
  /** Without documents. A form that carries some goes through `sendIntake`
   *  (`use-intake.ts`), which reports how far they are. */
  send: (body: QuoteRequest, startedAt?: number) =>
    submit("/public/intake/quote-requests", body, startedAt),
};

export const contactEnquiries = {
  path: "/public/intake/contact-enquiries" as const,
  send: (body: ContactEnquiry, startedAt?: number) =>
    submit("/public/intake/contact-enquiries", body, startedAt),
};

export const websiteMessages = {
  path: "/public/intake/messages" as const,
  send: (body: WebsiteMessage, startedAt?: number) =>
    submit("/public/intake/messages", body, startedAt),
};

/**
 * The 422 the middleware builds from `flatten().fieldErrors` — turned back into
 * per-field messages so a form can print them where the mistake is rather than
 * as one undifferentiated "Something went wrong".
 *
 * `ApiError.fields` is `Record<string, string[] | string>` because that is what
 * Zod emits and what the response contract sends; both shapes are normalised
 * here so no call site has to know.
 */
export function fieldErrorsOf(e: unknown): Record<string, string> {
  if (!(e instanceof PublicApiError) || !e.fields) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(e.fields as FieldErrors)) {
    out[key] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return out;
}
